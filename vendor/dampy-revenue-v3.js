(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports
      ? {
          royalty: require('./dampy-royalty.js'),
          select: require('./dampy-select.js')
        }
      : {
          royalty: root.DampyRoyalty,
          select: root.DampySelect
        }
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DampyRevenueV3 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (deps) {
  'use strict';

  const ADAPTER_ID = 'dampy_revenue_engine_adapter_v3';
  const DISCLAIMER = 'Deterministic scenario estimate from existing DAMPY engine — not a sales, tax, or payout forecast.';
  const TAX_UNKNOWN_WARNING = 'Withholding and/or other local taxes are unknown — net estimate excludes unconfigured tax obligations. Verify in KDP Tax Portal / with a tax advisor.';
  const STRICT_NUM_RE = /^-?\d+(?:\.\d+)?$/;
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const FORMATS = Object.freeze(['ebook', 'kenp', 'pb', 'hc']);
  const SCENARIOS = Object.freeze(['low', 'base', 'high']);
  const VALID_CURRENCIES = Object.freeze(new Set([
    'USD', 'GBP', 'INR', 'CAD', 'AUD', 'EUR', 'JPY', 'BRL', 'MXN', 'PLN', 'SEK'
  ]));

  const getRoyalty = (override) => override || (typeof globalThis !== 'undefined' ? globalThis.DampyRoyalty : null) || deps.royalty || null;
  const getSelect = (override) => override || (typeof globalThis !== 'undefined' ? globalThis.DampySelect : null) || deps.select || null;

  function isValidIsoDate(s) {
    if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
    const t = Date.parse(s + 'T00:00:00Z');
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
  }

  // Hardened CSV formula-injection defense (RRI-12):
  // Strips leading whitespace, quotes, and delimiter-adjacent commas/semicolons
  // before inspecting the first meaningful character for =, +, -, @, \t, \r.
  function neutralizeCsvText(v) {
    const raw = String(v ?? '');
    const stripped = raw.replace(/^[\s,"';]+/, '');
    const isFormulaStart = /^[=+\-@\t\r]/.test(stripped) || /^[\t\r]/.test(raw);
    if (isFormulaStart) {
      return { value: "'" + raw, neutralized: true };
    }
    return { value: raw, neutralized: false };
  }

  function parseStrictNumeric(v) {
    const trimmed = String(v ?? '').trim();
    if (trimmed === '') return { ok: true, value: null };
    if (!STRICT_NUM_RE.test(trimmed)) return { ok: false, value: null, error: 'Non-numeric or formula-like value rejected.' };
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return { ok: false, value: null, error: 'Number is not finite.' };
    return { ok: true, value: n };
  }

  function formatCsvCellSafe(v) {
    const raw = String(v ?? '');
    const isStrictNum = STRICT_NUM_RE.test(raw.trim()) && !/[\r\n,"';]/.test(raw);
    const safe = isStrictNum ? raw : neutralizeCsvText(raw).value;
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  }

  // RFC 4180 CSV parser preserving raw field values (handles quoted commas, "" escapes, CRLF/LF).
  function parseCsvRows(text) {
    const input = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (inQuotes) {
        if (ch === '"') {
          if (input[i + 1] === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && input[i + 1] === '\n') i++;
        row.push(cell);
        cell = '';
        if (row.some(c => c !== '')) rows.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
    row.push(cell);
    if (row.some(c => c !== '')) rows.push(row);
    return rows;
  }

  // Explicit read-only adapter over the ACTUAL DampyRoyalty.estimate() schema (RRI-01..RRI-06).
  // NEVER recomputes royalties, tax deductions, FX conversions, break-even math, or totals.
  function adaptRoyaltyEstimate(state, book = {}, costs = {}, cuts, opts = {}) {
    const engine = getRoyalty(opts.engine);
    if (!engine || typeof engine.estimate !== 'function') {
      return {
        adapter: ADAPTER_ID,
        ok: false,
        error: 'DampyRoyalty engine unavailable.',
        disclaimer: DISCLAIMER
      };
    }

    const raw = cuts ? engine.estimate(state, book, costs, cuts) : engine.estimate(state, book, costs);
    const targetCurrency = raw.planning;
    const taxUnknownWarnings = [];
    const partialItems = [];
    const storeRows = [];
    let excludedCount = 0;

    // Preserve engine's exact array-of-strings missing list.
    const engineMissingStrings = Array.isArray(raw.missing) ? raw.missing.slice() : [];

    for (const s of (Array.isArray(raw.stores) ? raw.stores : [])) {
      const sameCurrency = s.currency === targetCurrency;
      const fxRate = sameCurrency ? 1 : (s.fx ?? null);
      const withholdingUnknown = s.wht === null || s.wht === undefined;
      const otherTaxUnknown = raw.otherTax === null || raw.otherTax === undefined;

      if (withholdingUnknown) {
        taxUnknownWarnings.push(`${s.name} (${s.code}): withholding tax rate is unknown — royalties are before withholding tax.`);
      }
      if (fxRate === null && !sameCurrency) {
        partialItems.push({ type: 'fx', market: s.code, format: null, field: 'fx', reason: `Missing ${s.currency} -> ${targetCurrency} FX rate` });
      }

      const items = {};
      for (const f of FORMATS) {
        const it = s.items?.[f] || {};
        const available = !it.unavailable;
        const enteredSalesAny = SCENARIOS.some(k => s.scenarios?.[k]?.left?.includes(f));
        if (enteredSalesAny && it.unit === null) {
          excludedCount++;
          partialItems.push({
            type: it.unavailable ? 'unavailable' : 'input',
            market: s.code,
            format: f,
            field: 'unit',
            reason: it.problem || 'Missing input in engine'
          });
        }
        items[f] = {
          market: s.code,
          marketName: s.name,
          format: f,
          currency: s.currency,
          available,
          unavailableLabel: available ? null : 'Unavailable in Engine',
          unavailableReason: available ? null : (it.problem || 'Unavailable in this marketplace/format.'),
          perUnitRoyalty: it.unit ?? null,
          ratePct: it.rate ?? null,
          printCost: it.cost ?? null,
          deliveryFee: it.fee ?? null,
          problem: it.problem || null,
          check: it.check || null,
          missing: Boolean(it.missing),
          taxPct: it.tax ?? null,
          fxRate,
          fxSameCurrency: sameCurrency,
          withholdingStatus: withholdingUnknown ? 'unknown' : 'applied',
          otherTaxStatus: otherTaxUnknown ? 'unknown' : 'applied',
          range: it.range || null
        };
      }

      storeRows.push({
        code: s.code,
        name: s.name,
        currency: s.currency,
        fx: fxRate,
        fxSameCurrency: sameCurrency,
        wht: s.wht ?? null,
        withholdingStatus: withholdingUnknown ? 'unknown' : 'applied',
        otherTaxStatus: otherTaxUnknown ? 'unknown' : 'applied',
        items,
        scenarios: {
          low: s.scenarios?.low || { entered: false, by: {}, left: [], gross: 0, withheld: 0, net: 0, planning: null },
          base: s.scenarios?.base || { entered: false, by: {}, left: [], gross: 0, withheld: 0, net: 0, planning: null },
          high: s.scenarios?.high || { entered: false, by: {}, left: [], gross: 0, withheld: 0, net: 0, planning: null }
        }
      });
    }

    const otherTaxUnknownGlobal = raw.otherTax === null || raw.otherTax === undefined;
    if (otherTaxUnknownGlobal) {
      taxUnknownWarnings.push('Other local/income tax rate is not entered — Net Operating Estimate is before unknown taxes.');
    }

    const hasPartialTotal = SCENARIOS.some(k => Boolean(raw.totals?.[k]?.partial));
    const hasTaxUnknown = taxUnknownWarnings.length > 0;
    const netLabel = hasTaxUnknown ? 'Net (Before Unknown Taxes)' : 'Net Operating Estimate';

    // Exact passthrough of scenarios & totals — ZERO recomputation.
    const scenarios = {};
    for (const k of SCENARIOS) {
      const t = raw.totals?.[k] || { entered: false, partial: false, royalties: 0, after: 0, payback: null };
      scenarios[k] = {
        entered: Boolean(t.entered),
        isPartial: Boolean(t.partial),
        royalties: t.royalties,
        after: t.after,
        payback: t.payback ?? null,
        netLabel
      };
    }

    // Exact passthrough of breakEven keyed by format.
    const breakEven = {};
    for (const f of FORMATS) {
      if (raw.breakEven?.[f]) {
        breakEven[f] = {
          perMonth: raw.breakEven[f].perMonth ?? null,
          startup: raw.breakEven[f].startup ?? null
        };
      }
    }

    return {
      adapter: ADAPTER_ID,
      ok: true,
      planning: targetCurrency,
      planningMonth: raw.planningMonth,
      india: {
        status: raw.india?.status || 'hold',
        reason: raw.india?.reason || ''
      },
      select: Boolean(raw.select),
      pages: raw.pages ?? null,
      trim: raw.trim || 'regular',
      monthlyCosts: raw.monthly ?? 0,
      startupCost: raw.startup ?? 0,
      otherTax: raw.otherTax ?? null,
      stores: storeRows,
      active: storeRows.find(s => s.code === state?.market) || storeRows[0] || null,
      scenarios,
      totals: {
        targetCurrency,
        low: raw.totals?.low,
        base: raw.totals?.base,
        high: raw.totals?.high,
        isPartial: hasPartialTotal,
        excludedCount: Math.max(excludedCount, partialItems.length),
        partialBadge: hasPartialTotal ? `PARTIAL TOTAL · ${Math.max(1, partialItems.length || excludedCount)} item(s) excluded` : null,
        netLabel
      },
      missing: engineMissingStrings,
      partialItems,
      hasTaxUnknown,
      taxUnknownWarning: hasTaxUnknown ? TAX_UNKNOWN_WARNING : null,
      taxUnknownWarnings: [...new Set(taxUnknownWarnings)],
      breakEven,
      showLegacyLightGraph: false,
      disclaimer: DISCLAIMER,
      provenance: 'TESTED_ENGINE',
      rawEngine: raw
    };
  }

  // Strictly separated actuals CSV import + validation + safe overlap reconciliation (RRI-07..RRI-12).
  function importActualsCsv(csvText, opts = {}) {
    const engine = getRoyalty(opts.engine);
    const knownMarkets = new Set(Object.keys(engine?.STORES || { US: 1, GB: 1, IN: 1, CA: 1, AU: 1, DE: 1, FR: 1, ES: 1, IT: 1, NL: 1, IE: 1, BE: 1, JP: 1, BR: 1, MX: 1, PL: 1, SE: 1 }));
    const knownBooks = opts.knownBookIds ? new Set(Array.from(opts.knownBookIds).map(String)) : null;

    const matrix = parseCsvRows(csvText);
    if (!matrix.length) {
      return { ok: false, error: 'CSV is empty.', rows: [], invalidRows: [], unmappedRows: [], neutralizedCells: 0 };
    }

    const headers = matrix[0].map(h => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
    const findCol = (aliases) => headers.findIndex(h => aliases.includes(h));
    const idx = {
      bookId: findCol(['bookid', 'book', 'asin', 'id']),
      date: findCol(['date', 'day', 'period', 'saledate']),
      market: findCol(['market', 'marketplace', 'store', 'country']),
      format: findCol(['format', 'type', 'producttype']),
      currency: findCol(['currency', 'cur']),
      txType: findCol(['txtype', 'transactiontype', 'event', 'kind']),
      txId: findCol(['txid', 'transactionid', 'orderref', 'orderid', 'ref']),
      units: findCol(['units', 'copies', 'quantity', 'qty']),
      kenp: findCol(['kenp', 'pagesread', 'kenppages']),
      royalty: findCol(['royalty', 'amount', 'netroyalty', 'earnings']),
      note: findCol(['note', 'notes', 'title', 'comment', 'memo'])
    };

    const rows = [];
    const invalidRows = [];
    const unmappedRows = [];
    let neutralizedCells = 0;

    for (let r = 1; r < matrix.length; r++) {
      const lineNo = r + 1;
      const rawRow = matrix[r];
      const get = (c) => (c >= 0 && c < rawRow.length) ? rawRow[c] : '';
      const errors = [];

      const bookIdRaw = get(idx.bookId);
      const bookIdSafe = neutralizeCsvText(bookIdRaw);
      if (bookIdSafe.neutralized) neutralizedCells++;
      const bookId = bookIdSafe.value.trim();

      const dateRaw = get(idx.date);
      const dateCheck = neutralizeCsvText(dateRaw);
      if (dateCheck.neutralized) neutralizedCells++;
      const date = String(dateRaw || '').trim();
      if (!isValidIsoDate(date)) errors.push(`Invalid date "${date}" (expected YYYY-MM-DD).`);

      const market = String(get(idx.market) || '').trim().toUpperCase();
      if (market === 'UK') errors.push('Market "UK" rejected — use ISO code "GB".');
      else if (!knownMarkets.has(market)) errors.push(`Unsupported market "${market}".`);

      const currency = String(get(idx.currency) || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency) || !VALID_CURRENCIES.has(currency)) {
        errors.push(`Invalid currency "${currency}".`);
      }

      const format = String(get(idx.format) || 'ebook').trim().toLowerCase();
      if (!FORMATS.includes(format)) errors.push(`Invalid format "${format}".`);

      const txTypeSafe = neutralizeCsvText(get(idx.txType) || (format === 'kenp' ? 'kenp' : 'sale'));
      if (txTypeSafe.neutralized) neutralizedCells++;
      const txIdSafe = neutralizeCsvText(get(idx.txId));
      if (txIdSafe.neutralized) neutralizedCells++;
      const noteSafe = neutralizeCsvText(get(idx.note));
      if (noteSafe.neutralized) neutralizedCells++;

      // Numeric columns preserve legitimate negative refunds (-2, -6.84), reject formulas.
      const unitsNum = parseStrictNumeric(get(idx.units));
      const kenpNum = parseStrictNumeric(get(idx.kenp));
      const royaltyNum = parseStrictNumeric(get(idx.royalty));
      if (!unitsNum.ok) { errors.push(`units: ${unitsNum.error}`); neutralizedCells++; }
      if (!kenpNum.ok) { errors.push(`kenp: ${kenpNum.error}`); neutralizedCells++; }
      if (!royaltyNum.ok) { errors.push(`royalty: ${royaltyNum.error}`); neutralizedCells++; }

      if (errors.length) {
        invalidRows.push({ lineNo, raw: rawRow.map(c => neutralizeCsvText(c).value), errors });
        continue;
      }

      const parsed = {
        lineNo,
        bookId,
        date,
        market,
        format,
        currency,
        txType: txTypeSafe.value.trim(),
        txId: txIdSafe.value.trim(),
        units: unitsNum.value ?? 0,
        kenp: kenpNum.value ?? 0,
        royalty: royaltyNum.value ?? 0,
        note: noteSafe.value.trim(),
        hadNeutralizedText: bookIdSafe.neutralized || txTypeSafe.neutralized || txIdSafe.neutralized || noteSafe.neutralized
      };

      if (knownBooks && (!bookId || !knownBooks.has(bookId))) {
        unmappedRows.push({ lineNo, row: parsed, reason: `Unknown bookId "${bookId}".` });
        continue;
      }

      rows.push(parsed);
    }

    return { ok: true, rows, invalidRows, unmappedRows, neutralizedCells };
  }

  function rowValueSignature(r) {
    return `${r.units}|${r.kenp}|${Number(r.royalty).toFixed(4)}|${r.note}`;
  }

  function aggregatePeriodKey(r) {
    return `${r.bookId}|${r.date}|${r.market}|${r.format}|${r.currency}|${r.txType}`;
  }

  function stableTxKey(r) {
    return `TX|${r.txId}|${aggregatePeriodKey(r)}`;
  }

  // Overlap reconciliation (NO blind row-index deduping!):
  // 1) Stable transaction IDs: exact match -> skippedDuplicate; conflicting payload -> quarantinedAmbiguous.
  // 2) No transaction ID: aggregate period key match -> exact match skippedDuplicate;
  //    different payload/multiplicity in overlapping window -> quarantinedAmbiguous for owner review.
  function reconcileActualsLedger(existingRows = [], importResult) {
    const ledger = Array.isArray(existingRows) ? existingRows.map(r => ({ ...r })) : [];
    const byTx = new Map();
    const byAgg = new Map();

    for (const r of ledger) {
      if (r.txId) {
        byTx.set(stableTxKey(r), r);
      } else {
        const ak = aggregatePeriodKey(r);
        if (!byAgg.has(ak)) byAgg.set(ak, []);
        byAgg.get(ak).push(r);
      }
    }

    const importedRows = [];
    const skippedDuplicates = [];
    const quarantinedAmbiguous = [];

    for (const r of (importResult?.rows || [])) {
      if (r.txId) {
        const tk = stableTxKey(r);
        if (byTx.has(tk)) {
          const prev = byTx.get(tk);
          if (rowValueSignature(prev) === rowValueSignature(r)) {
            skippedDuplicates.push({ row: r, reason: 'Exact duplicate transaction ID.' });
          } else {
            quarantinedAmbiguous.push({ row: r, existing: prev, reason: 'Same transaction ID with conflicting figures — owner review required.' });
          }
          continue;
        }
        byTx.set(tk, r);
        ledger.push(r);
        importedRows.push(r);
      } else {
        const ak = aggregatePeriodKey(r);
        const existingGroup = byAgg.get(ak) || [];
        if (!existingGroup.length) {
          byAgg.set(ak, [r]);
          ledger.push(r);
          importedRows.push(r);
        } else {
          const exact = existingGroup.find(prev => rowValueSignature(prev) === rowValueSignature(r));
          if (exact) {
            skippedDuplicates.push({ row: r, reason: 'Exact match on aggregate period key (no transaction ID).' });
          } else {
            quarantinedAmbiguous.push({
              row: r,
              existing: existingGroup,
              reason: 'Ambiguous overlap on aggregate period key without stable transaction ID — quarantined instead of blind row-index deduping.'
            });
          }
        }
      }
    }

    // Separate net sums by currency (never blend currencies without explicit FX!)
    let netCopies = 0;
    let totalKenp = 0;
    const netRoyaltyByCurrency = {};
    for (const r of ledger) {
      netCopies += Number(r.units) || 0;
      totalKenp += Number(r.kenp) || 0;
      netRoyaltyByCurrency[r.currency] = Math.round(((netRoyaltyByCurrency[r.currency] || 0) + (Number(r.royalty) || 0)) * 10000) / 10000;
    }

    return {
      ledger,
      importedRows,
      skippedDuplicates,
      quarantinedAmbiguous,
      invalidRows: importResult?.invalidRows || [],
      unmappedRows: importResult?.unmappedRows || [],
      neutralizedCells: importResult?.neutralizedCells || 0,
      summary: {
        imported: importedRows.length,
        skipped: skippedDuplicates.length,
        quarantined: quarantinedAmbiguous.length,
        invalid: (importResult?.invalidRows || []).length,
        unmapped: (importResult?.unmappedRows || []).length,
        message: `Imported ${importedRows.length} new rows · Skipped ${skippedDuplicates.length} duplicate rows` +
          (quarantinedAmbiguous.length ? ` · Quarantined ${quarantinedAmbiguous.length} ambiguous overlap(s)` : ''),
        netCopies,
        totalKenp,
        netRoyaltyByCurrency
      }
    };
  }

  // Dual independent axes data builder for Graph 2 (RRI-09):
  // Left Y-axis: signed Copies Sold/Refunded (preserves negative refunds < 0)
  // Right Y-axis: KENP Pages Read (completely independent scale)
  function buildDualAxisSeries(actualsRows = []) {
    const byDate = new Map();
    for (const r of actualsRows) {
      if (!r || !isValidIsoDate(r.date)) continue;
      if (!byDate.has(r.date)) byDate.set(r.date, { date: r.date, copies: 0, kenp: 0 });
      const pt = byDate.get(r.date);
      pt.copies += Number(r.units) || 0;
      pt.kenp += Number(r.kenp) || 0;
    }
    const points = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (!points.length) {
      return { empty: true, points: [], leftAxis: { label: 'Copies Sold / Refunded (signed)', min: 0, max: 0 }, rightAxis: { label: 'KENP Pages Read', min: 0, max: 0 }, showLegacyLightGraph: false };
    }
    const copiesVals = points.map(p => p.copies);
    const kenpVals = points.map(p => p.kenp);
    return {
      empty: false,
      points,
      leftAxis: {
        label: 'Copies Sold / Refunded (signed)',
        min: Math.min(0, ...copiesVals),
        max: Math.max(0, ...copiesVals)
      },
      rightAxis: {
        label: 'KENP Pages Read',
        min: 0,
        max: Math.max(0, ...kenpVals)
      },
      showLegacyLightGraph: false
    };
  }

  // Fresh KDP Select exclusivity gate + confirmed never-enrolled pathway + print independence (RRI-13, RRI-14).
  function evaluateKdpSelectClearance(record, todayIso, plan = {}, opts = {}) {
    const S = getSelect(opts.select);
    const r = record || {};
    const status = r.enrollmentStatus || r.status || 'unset';
    const confirmedEndDate = r.confirmedEndDate || r.end || '';
    const autoRenewOff = r.autoRenewConfirmedOff === true || r.autoRenew === 'off';
    const lastVerifiedAt = r.lastVerifiedAt || r.released?.on || '';
    const today = todayIso || (S ? S.today() : new Date().toISOString().slice(0, 10));

    // Print distribution (paperback 6x9 no-bleed & hardcover) is ALWAYS independent of KDP Select eBook exclusivity.
    const printStatus = {
      pb: { unlocked: true, label: 'Print (PB 6×9 no-bleed): Independently Unlocked' },
      hc: { unlocked: true, label: 'Print (HC): Independently Unlocked' },
      independentOfSelect: true
    };

    const blockers = [];
    if (plan.title !== undefined && S && S.titleKey(r.title || plan.title) !== S.titleKey(plan.title)) {
      blockers.push('No KDP Select confirmation matches this book title.');
    }
    if (plan.selectInPlan) blockers.push('Book plan still marks KDP Select — untick it first.');
    if (plan.selectIntent) blockers.push('Production still includes Select preparation — untick it first.');

    // Pathway A: Confirmed Never-Enrolled
    if (status === 'never' || status === 'never_enrolled_confirmed') {
      const confirmedNever = r.neverEnrolledConfirmed === true || Boolean(r.released && r.released.kind === 'never' && (!S || r.released.basis === S.basis(r)));
      if (!confirmedNever) blockers.push('Confirm that this eBook was never enrolled in KDP Select.');
      return {
        pathway: 'never_enrolled',
        wideEbookUnlocked: blockers.length === 0,
        blockers,
        print: printStatus,
        prompt: blockers[0] || 'Confirmed never enrolled — wide eBook distribution unlocked (manual upload only).'
      };
    }

    // Pathway B: Past-Term Confirmed (fresh post-term verification REQUIRED)
    if (status === 'past_term_confirmed' || status === 'enrolled') {
      if (!isValidIsoDate(confirmedEndDate)) {
        blockers.push('Enter the confirmed KDP Select end date (YYYY-MM-DD).');
      } else {
        if (today <= confirmedEndDate) {
          blockers.push(`Enrollment term has not ended yet (confirmed end: ${confirmedEndDate}).`);
        }
        if (!autoRenewOff) {
          blockers.push('Confirm in KDP Dashboard that auto-renewal is switched OFF.');
        }
        if (!isValidIsoDate(lastVerifiedAt) || lastVerifiedAt < confirmedEndDate) {
          blockers.push(`Re-confirm in KDP Dashboard on or after ${confirmedEndDate} that the term ended without auto-renewal.`);
        }
      }
      if (status === 'enrolled' && r.enrollmentStatus !== 'past_term_confirmed' && !(r.released && r.released.kind === 'ended')) {
        blockers.push('Record explicit past-term confirmation in KDP Bookshelf.');
      }
      return {
        pathway: 'past_term_confirmed',
        wideEbookUnlocked: blockers.length === 0,
        blockers,
        print: printStatus,
        prompt: blockers[0] || `Fresh post-term confirmation verified on ${lastVerifiedAt} (end ${confirmedEndDate}). Wide eBook unlocked.`
      };
    }

    // Active / auto-renew on / unset
    blockers.push(status === 'active_auto_renew_on'
      ? 'KDP Select is active with auto-renewal ON — wide eBook remains locked.'
      : 'Confirm KDP Select enrollment status (Never Enrolled or Past-Term Confirmed) before unlocking wide eBook.');
    return {
      pathway: status,
      wideEbookUnlocked: false,
      blockers,
      print: printStatus,
      prompt: blockers[0]
    };
  }

  // Artwork license & effective placement PPI guard (RRI-15).
  function assessArtworkAsset(asset) {
    const licence = String(asset?.licence || asset?.license || '').trim();
    const upper = licence.toUpperCase();
    const blocked = /\bNC\b|NON[- ]?COMMERCIAL|WATERMARK|BM\s+Y_EA498|HOLD/i.test(upper + ' ' + String(asset?.notes || '') + ' ' + String(asset?.id || ''));
    const isShareAlike = /CC[\s-]*BY[\s-]*SA/i.test(upper) && !blocked;
    const pxW = Number(asset?.pxW) || 0;
    const pxH = Number(asset?.pxH) || 0;
    const placedW = Number(asset?.placedWIn) || 0;
    const placedH = Number(asset?.placedHIn) || 0;
    const effectivePpi = (pxW > 0 && pxH > 0 && placedW > 0 && placedH > 0)
      ? Math.round(Math.min(pxW / placedW, pxH / placedH))
      : null;
    const lowPpi = effectivePpi !== null && effectivePpi < 300;
    return {
      allowed: !blocked,
      licence,
      blocked,
      blockedReason: blocked ? 'NC / watermarked / HOLD assets cannot enter commercial marketing or print.' : null,
      shareAlikeRequired: isShareAlike,
      shareAlikeTerms: isShareAlike ? 'CC BY-SA: mandatory attribution + ShareAlike derivative terms apply.' : null,
      effectivePpi,
      ppiWarning: lowPpi ? `Effective placement PPI is ${effectivePpi} (< 300 PPI print threshold). Use a smaller inset or higher native resolution.` : null,
      protectedOriginal: asset?.protectedOriginal !== false
    };
  }

  return {
    ADAPTER_ID,
    DISCLAIMER,
    TAX_UNKNOWN_WARNING,
    VALID_CURRENCIES,
    isValidIsoDate,
    neutralizeCsvText,
    parseStrictNumeric,
    formatCsvCellSafe,
    parseCsvRows,
    adaptRoyaltyEstimate,
    importActualsCsv,
    reconcileActualsLedger,
    buildDualAxisSeries,
    evaluateKdpSelectClearance,
    assessArtworkAsset
  };
});
