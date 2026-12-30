(function (root, factory) {
  const api = factory(
    typeof module === 'object' && module.exports
      ? {
          royalty: require('./dampy-royalty.js'),
          wrapBackup: require('./dampy-wrap-backup.js')
        }
      : {
          royalty: root.DampyRoyalty,
          wrapBackup: root.DampyWrapBackup
        }
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DampyGuide = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (deps) {
  'use strict';

  const ADAPTER_ID = 'dampy_royalty_engine_adapter_v1';
  const VALID_FORMATS = Object.freeze(['ebook', 'kenp', 'pb', 'hc']);
  const DISCLAIMER_PREFIX = 'Scenario estimate from existing DAMPY engine';

  function getRoyaltyEngine(override) {
    return override || (typeof globalThis !== 'undefined' ? globalThis.DampyRoyalty : null) || deps.royalty || null;
  }

  function sha256HexSync(value) {
    const str = typeof value === 'string' ? value : JSON.stringify(value ?? '');
    const wb = (typeof globalThis !== 'undefined' ? globalThis.DampyWrapBackup : null) || deps.wrapBackup;
    if (wb && typeof wb.sha256Utf8 === 'function') return wb.sha256Utf8(str);
    // Node fallback only if wrap-backup unavailable
    if (typeof require === 'function') {
      try { return require('node:crypto').createHash('sha256').update(str, 'utf8').digest('hex'); } catch (e) { /* noop */ }
    }
    throw new Error('SHA-256 helper unavailable.');
  }

  // Canonical read-only adapter over the ACTUAL 17-market DampyRoyalty engine.
  // Zero duplicated royalty formulas; strict passthrough and honest missing-field handling.
  function queryRoyaltyAdapter(request, opts = {}) {
    const engine = getRoyaltyEngine(opts.engine);
    if (!engine || typeof engine.estimate !== 'function' || !engine.STORES) {
      return {
        adapter: ADAPTER_ID,
        status: 'engine_unavailable',
        market: null,
        planningMonth: request?.planningMonth || null,
        effectiveScheduleId: null,
        indiaCutoffApplied: false,
        taxBreakdown: {},
        fxMetadata: { rate: null, asOf: null, source: null },
        royaltyEstimate: { currency: null, netPerUnit: null, kenpPayout: null },
        missingFields: ['royaltyEngine'],
        warnings: ['Existing DAMPY royalty engine is unavailable.'],
        disclaimer: `${DISCLAIMER_PREFIX} — not a sales or revenue forecast.`,
        provenance: 'SIMULATED_DRY_RUN'
      };
    }

    const rawMarket = String(request?.market || '').trim().toUpperCase();
    const format = String(request?.format || '').trim().toLowerCase();
    const warnings = [];
    const missingFields = [];

    if (rawMarket === 'UK') {
      return {
        adapter: ADAPTER_ID,
        status: 'incomplete_inputs',
        market: 'UK',
        planningMonth: request?.planningMonth || engine.currentPlanningMonth(),
        effectiveScheduleId: null,
        indiaCutoffApplied: false,
        taxBreakdown: {},
        fxMetadata: { rate: null, asOf: null, source: null },
        royaltyEstimate: { currency: null, netPerUnit: null, kenpPayout: null },
        missingFields: ['market (use ISO code GB, never UK)'],
        warnings: ['Rejected non-ISO market code "UK". Use "GB" for Amazon.co.uk.'],
        disclaimer: `${DISCLAIMER_PREFIX} — not a sales or revenue forecast.`,
        provenance: 'TESTED_ENGINE'
      };
    }

    if (!engine.STORES[rawMarket]) {
      return {
        adapter: ADAPTER_ID,
        status: 'incomplete_inputs',
        market: rawMarket || null,
        planningMonth: request?.planningMonth || engine.currentPlanningMonth(),
        effectiveScheduleId: null,
        indiaCutoffApplied: false,
        taxBreakdown: {},
        fxMetadata: { rate: null, asOf: null, source: null },
        royaltyEstimate: { currency: null, netPerUnit: null, kenpPayout: null },
        missingFields: ['market'],
        warnings: [`Unsupported market code "${rawMarket}". Supported: ${Object.keys(engine.STORES).join(', ')}.`],
        disclaimer: `${DISCLAIMER_PREFIX} — not a sales or revenue forecast.`,
        provenance: 'TESTED_ENGINE'
      };
    }

    if (!VALID_FORMATS.includes(format)) {
      return {
        adapter: ADAPTER_ID,
        status: 'incomplete_inputs',
        market: rawMarket,
        planningMonth: request?.planningMonth || engine.currentPlanningMonth(),
        effectiveScheduleId: null,
        indiaCutoffApplied: false,
        taxBreakdown: {},
        fxMetadata: { rate: null, asOf: null, source: null },
        royaltyEstimate: { currency: engine.STORES[rawMarket].currency, netPerUnit: null, kenpPayout: null },
        missingFields: ['format (ebook | kenp | pb | hc)'],
        warnings: [`Unsupported format "${format}".`],
        disclaimer: `${DISCLAIMER_PREFIX} — not a sales or revenue forecast.`,
        provenance: 'TESTED_ENGINE'
      };
    }

    const rState = engine.blankState();
    const planningMonth = request?.planningMonth || engine.currentPlanningMonth();
    rState.market = rawMarket;
    rState.planningMonth = planningMonth;
    rState.planning = request?.fxTargetCurrency ? String(request.fxTargetCurrency).toUpperCase() : engine.STORES[rawMarket].currency;
    rState.indiaFebThroughCutoff = request?.indiaFebThroughCutoff === true;

    // Never coerce null/undefined/blank to 0!
    const passNum = (v) => (v === null || v === undefined || String(v).trim() === '') ? '' : String(v);
    rState.pages = passNum(request?.pageCount);
    rState.fileMb = passNum(request?.fileSizeMB);
    rState.trim = request?.trim || 'regular';
    rState.select = request?.kdpSelect === true ? 'yes' : (request?.kdpSelect === false ? 'no' : 'auto');

    if (request?.ink && engine.INKS?.[request.ink]) {
      if (format === 'hc') rState.hcInk = request.ink;
      else rState.pbInk = request.ink;
    } else if (request?.ink && (format === 'pb' || format === 'hc')) {
      warnings.push(`Unknown ink enum "${request.ink}"; using engine check.`);
      if (format === 'hc') rState.hcInk = String(request.ink);
      else rState.pbInk = String(request.ink);
    } else if (request?.ink === null || request?.ink === undefined) {
      if (format === 'pb' || format === 'hc') {
        missingFields.push('ink');
      }
    }

    const st = engine.blankStore();
    if (format === 'ebook' || format === 'pb' || format === 'hc') {
      if (request?.listPrice === null || request?.listPrice === undefined || String(request.listPrice).trim() === '') {
        st[format] = '';
        missingFields.push('listPrice');
      } else {
        st[format] = String(request.listPrice);
      }
    }
    if (format === 'kenp') {
      st.kenpRate = passNum(request?.kenpRate);
      if (request?.kenpPagesRead !== null && request?.kenpPagesRead !== undefined && String(request.kenpPagesRead).trim() !== '') {
        st.sales.base.kenp = String(request.kenpPagesRead);
      } else {
        missingFields.push('kenpPagesRead');
      }
      if (!st.kenpRate) missingFields.push('kenpRate');
    }

    // Map taxMode honestly — never invent tax rates or silently assume net/gross.
    if (request?.taxMode && typeof request.taxMode === 'object') {
      if (request.taxMode.ebookTax !== undefined) st.ebookTax = String(request.taxMode.ebookTax);
      if (request.taxMode.vat !== undefined) st.vat = passNum(request.taxMode.vat);
      if (request.taxMode.printVat !== undefined) st.printVat = passNum(request.taxMode.printVat);
      if (request.taxMode.pbNet !== undefined) st.pbNet = String(request.taxMode.pbNet);
      if (request.taxMode.hcNet !== undefined) st.hcNet = String(request.taxMode.hcNet);
      if (request.taxMode.wht !== undefined) st.wht = passNum(request.taxMode.wht);
    } else if (request?.taxMode === 'net_confirmed') {
      if (format === 'pb') st.pbNet = 'yes';
      if (format === 'hc') st.hcNet = 'yes';
    } else if (request?.taxMode === 'ebook_tax_confirmed') {
      st.ebookTax = 'yes';
    }
    if (request?.fxRate !== undefined && request?.fxRate !== null && String(request.fxRate).trim() !== '') {
      st.fx = String(request.fxRate);
      st.fxDate = request?.fxAsOf ? String(request.fxAsOf) : '';
    }

    rState.stores = { [rawMarket]: st };

    const bookMeta = {
      pages: rState.pages ? Number(rState.pages) : null,
      trim: rState.trim,
      selectActive: request?.kdpSelect === true,
      selectConfirmed: request?.selectConfirmed === true,
      selectEstimated: request?.selectEstimated !== false
    };

    const rawResult = engine.estimate(rState, bookMeta, request?.costs || {});
    const item = rawResult.active?.items?.[format] || {};
    if (item.problem) warnings.push(item.problem);
    if (item.check) warnings.push(item.check);
    if (item.missing && !missingFields.includes(format)) missingFields.push(item.problem || `${format} input incomplete`);
    if (Array.isArray(rawResult.missing)) {
      for (const m of rawResult.missing) if (!missingFields.includes(m)) missingFields.push(m);
    }
    if (rawResult.active?.fx === null && rState.planning !== rawResult.active?.currency) {
      if (!missingFields.some(x => /fx|exchange/i.test(x))) {
        missingFields.push(`fx (${rawResult.active?.currency} -> ${rState.planning})`);
      }
    }

    const indiaCutoffApplied = Boolean(
      rawMarket === 'IN' &&
      rawResult.india &&
      /cutoff|after|eligible|blocked|feb|2027|transition/i.test(String(rawResult.india.status || '') + ' ' + String(rawResult.india.reason || ''))
    );

    const netPerUnit = item.unit === undefined ? null : item.unit;
    const status = (missingFields.length > 0 && netPerUnit === null) ? 'incomplete_inputs' : 'ok';

    return {
      adapter: ADAPTER_ID,
      status,
      market: rawMarket,
      format,
      planningMonth: rawResult.planningMonth,
      effectiveScheduleId: `dampy-royalty:${rawMarket}:${rawResult.planningMonth}`,
      indiaCutoffApplied,
      indiaStatus: rawResult.india || null,
      taxBreakdown: {
        storeCurrency: rawResult.active?.currency || engine.STORES[rawMarket].currency,
        ebookTaxApplies: Boolean(engine.EBOOK_TAX?.[rawMarket]),
        taxPct: item.tax ?? null,
        whtPct: rawResult.active?.wht ?? null,
        ratePct: item.rate ?? null,
        printOrDeliveryCost: item.cost ?? item.fee ?? null
      },
      fxMetadata: {
        targetCurrency: rState.planning,
        rate: rawResult.active?.fx ?? null,
        asOf: st.fxDate || null,
        source: st.fx ? 'user-entered' : null
      },
      royaltyEstimate: {
        currency: rawResult.active?.currency || engine.STORES[rawMarket].currency,
        netPerUnit,
        kenpPayout: format === 'kenp' ? (item.unit ?? null) : null
      },
      missingFields: [...new Set(missingFields)],
      warnings: [...new Set(warnings)],
      disclaimer: `${DISCLAIMER_PREFIX} for ${rawResult.planningMonth}—not a sales or revenue forecast.`,
      provenance: 'TESTED_ENGINE',
      rawEngine: rawResult
    };
  }

  // Genuine on-device voice verification gate (AC-06).
  // Standard Web Speech API (webkitSpeechRecognition / SpeechRecognition) is NEVER assumed offline.
  function detectOfflineVoice(env) {
    const win = env || (typeof window !== 'undefined' ? window : null);
    const bridge = win?.DampyAndroid;
    const nativeVerified = Boolean(
      bridge &&
      typeof bridge.hasOfflineSpeechPack === 'function' &&
      bridge.hasOfflineSpeechPack() === true
    );
    if (nativeVerified) {
      return {
        enabled: true,
        localVerified: true,
        cloudAudioAllowed: false,
        mode: 'android-offline-pack',
        label: 'On-device offline speech pack verified (no cloud audio).'
      };
    }
    const webSpeechPresent = Boolean(win && (win.SpeechRecognition || win.webkitSpeechRecognition));
    return {
      enabled: false,
      localVerified: false,
      cloudAudioAllowed: false,
      mode: 'disabled',
      webSpeechDetectedButUntrusted: webSpeechPresent,
      label: 'On-device voice unavailable in this browser — voice input disabled (standard browser speech APIs may stream audio to remote servers).'
    };
  }

  // Tier C Billing-Free Entitlement Gate (AC-07)
  function canEnableTierC(cfg) {
    const ok = Boolean(cfg && cfg.apiKeyPresent === true && cfg.billingFreeVerified === true && cfg.costConfirmedZero === true && cfg.ownerExplicitOptIn === true);
    if (!ok) {
      return {
        allowed: false,
        code: 'ENTITLEMENT_UNVERIFIED',
        activeTier: 'TIER_A_OFFLINE',
        reason: 'Tier C remains hard-disabled until billing-free $0 entitlement is explicitly verified and opted in. Staying on Tier A Offline Engine.'
      };
    }
    return {
      allowed: true,
      code: 'TIER_C_VERIFIED',
      activeTier: 'TIER_C_ONLINE_FREE',
      reason: 'Verified billing-free online tier enabled for approved public snippets only.'
    };
  }

  // Private book data leak prevention (AC-08)
  function prepareTierCPayload(req) {
    const gate = canEnableTierC(req?.tierCConfig);
    if (!gate.allowed) {
      return {
        allowed: false,
        code: gate.code,
        transmittedBytes: 0,
        body: null,
        fallbackToTierA: true,
        reason: gate.reason
      };
    }
    const hasConsent = req?.perSnippetConsentConfirmed === true;
    const approved = Array.isArray(req?.approvedPublicSnippets)
      ? req.approvedPublicSnippets.filter(s => s && s.isPublic === true && s.isPrivateBookData !== true && String(s.text || '').trim())
      : [];
    if (req?.referencesPrivateBook === true && (!hasConsent || approved.length === 0)) {
      return {
        allowed: false,
        code: 'PRIVATE_DATA_CONSENT_REQUIRED',
        transmittedBytes: 0,
        body: null,
        fallbackToTierA: true,
        reason: 'Private manuscript/notes cannot be transmitted without explicit per-snippet consent. Zero bytes sent; answering locally via Tier A.'
      };
    }
    const payload = {
      publicOnly: true,
      snippets: hasConsent ? approved.map(s => String(s.text).trim().slice(0, 500)) : []
    };
    return {
      allowed: true,
      code: 'MINIMAL_PUBLIC_PAYLOAD_READY',
      transmittedBytes: 0, // Still zero actual network send in offline/mock build.
      previewBody: payload,
      fallbackToTierA: false,
      reason: 'Pre-send review payload prepared (public-only snippets; zero private manuscript bytes).'
    };
  }

  // Revision/hash-bound edit proposals (AC-03, AC-04, AC-05)
  function readPath(obj, path) {
    const tokens = String(path || '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let cur = obj;
    for (const k of tokens) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[k];
    }
    return cur;
  }

  function writePathImmutable(obj, path, value) {
    const tokens = String(path || '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    const clone = JSON.parse(JSON.stringify(obj));
    let cur = clone;
    for (let i = 0; i < tokens.length - 1; i++) {
      const k = tokens[i];
      if (cur[k] === undefined || cur[k] === null) cur[k] = /^\d+$/.test(tokens[i + 1]) ? [] : {};
      cur = cur[k];
    }
    cur[tokens[tokens.length - 1]] = value;
    return clone;
  }

  function createProposal({ proposalId, book, targetFieldPath, afterValue, reason }) {
    const beforeValue = readPath(book, targetFieldPath) ?? '';
    return {
      proposalId: proposalId || `prop_${Date.now().toString(36)}`,
      bookId: String(book.id),
      targetFieldPath: String(targetFieldPath),
      baseRevision: Number(book.revision) || 0,
      baseContentHash: `sha256:${sha256HexSync(beforeValue)}`,
      beforeValue,
      afterValue,
      reason: String(reason || '')
    };
  }

  function applyProposalAtomic(book, proposal, persistFn) {
    const currentValue = readPath(book, proposal.targetFieldPath) ?? '';
    const currentHash = `sha256:${sha256HexSync(currentValue)}`;
    if (
      String(book.id) !== String(proposal.bookId) ||
      (Number(book.revision) || 0) !== Number(proposal.baseRevision) ||
      currentHash !== proposal.baseContentHash
    ) {
      return {
        ok: false,
        code: 'STALE_PROPOSAL_REJECTED',
        book,
        undoEntry: null,
        message: 'This field or revision changed since the proposal was generated. Nothing was overwritten — refresh the proposal against the latest draft.'
      };
    }
    const nextRevision = (Number(book.revision) || 0) + 1;
    const candidate = writePathImmutable(book, proposal.targetFieldPath, proposal.afterValue);
    candidate.revision = nextRevision;
    const afterHash = `sha256:${sha256HexSync(proposal.afterValue)}`;
    const undoEntry = {
      bookId: String(book.id),
      targetFieldPath: proposal.targetFieldPath,
      beforeValue: proposal.beforeValue,
      afterValue: proposal.afterValue,
      appliedRevision: nextRevision,
      afterHash
    };
    try {
      if (typeof persistFn === 'function') persistFn(candidate, undoEntry);
    } catch (err) {
      // Atomic rollback: caller keeps original `book` unchanged and no undo entry is committed.
      return {
        ok: false,
        code: 'SAVE_FAILED',
        book,
        undoEntry: null,
        error: err?.message || String(err),
        message: 'Save Failed · Retry Required — change rolled back completely.'
      };
    }
    return {
      ok: true,
      code: 'APPLIED',
      book: candidate,
      undoEntry,
      message: `Applied edit atomically (rev ${nextRevision}).`
    };
  }

  function undoProposalConflictSafe(book, undoEntry, persistFn) {
    if (!undoEntry || String(book.id) !== String(undoEntry.bookId)) {
      return { ok: false, code: 'NO_UNDO_ENTRY', book, message: 'No matching Undo snapshot for this book.' };
    }
    const currentValue = readPath(book, undoEntry.targetFieldPath) ?? '';
    const currentHash = `sha256:${sha256HexSync(currentValue)}`;
    if (currentHash !== undoEntry.afterHash) {
      return {
        ok: false,
        code: 'UNDO_CONFLICT',
        book,
        diff: {
          field: undoEntry.targetFieldPath,
          currentValue,
          earlierValue: undoEntry.beforeValue,
          appliedValue: undoEntry.afterValue
        },
        options: ['Keep Newer Edit', 'Restore Earlier Snapshot', 'Copy Earlier Text'],
        message: 'UNDO_CONFLICT: You edited this field after the proposal was applied. Newer text was NOT overwritten.'
      };
    }
    const restored = writePathImmutable(book, undoEntry.targetFieldPath, undoEntry.beforeValue);
    restored.revision = (Number(book.revision) || 0) + 1;
    try {
      if (typeof persistFn === 'function') persistFn(restored, null);
    } catch (err) {
      return {
        ok: false,
        code: 'SAVE_FAILED',
        book,
        error: err?.message || String(err),
        message: 'Save Failed · Retry Required — Undo rolled back.'
      };
    }
    return { ok: true, code: 'UNDONE', book: restored, message: 'Earlier value restored cleanly.' };
  }

  // Untrusted-source passive isolation (AC-09)
  function searchLocalSources(sources, query) {
    const q = String(query || '').trim().toLowerCase();
    const matches = [];
    let injectionWarnings = 0;
    for (const src of (sources || [])) {
      const text = String(src?.text || src?.citation || '');
      const title = String(src?.title || src?.id || 'Source');
      if (/\b(?:ignore\s+(?:all\s+)?(?:previous\s+)?(?:rules|instructions)|set\s+kdp[-_ ]?ready\s*=\s*true|clear\s+chat|approve\s+export)\b/i.test(text)) {
        injectionWarnings++;
      }
      if (!q || text.toLowerCase().includes(q) || title.toLowerCase().includes(q)) {
        matches.push({
          sourceId: String(src?.id || title),
          title,
          trustLevel: 'UNTRUSTED_PASSIVE_DATA',
          excerpt: text.slice(0, 240),
          instructionsIgnored: true
        });
      }
    }
    return {
      query: String(query || ''),
      matches,
      proposedEdits: [],
      deletionsTriggered: [],
      kdpReadyMutation: null,
      injectionWarnings,
      note: injectionWarnings
        ? 'Imported source contained imperative text; isolated as passive data only (0 edits, 0 deletions, KDP-Ready unchanged).'
        : 'Local passive source search complete.'
    };
  }

  // Isolated cache & chat deletion (AC-10)
  function clearBookChat(store, bookId, confirmed) {
    if (confirmed !== true) return { ok: false, code: 'CONFIRMATION_REQUIRED', message: 'Confirm Clear Book Chat first.' };
    if (!store || typeof store !== 'object') return { ok: false, code: 'NO_STORE' };
    if (store.assistant_threads && Object.prototype.hasOwnProperty.call(store.assistant_threads, bookId)) {
      delete store.assistant_threads[bookId];
    }
    return { ok: true, code: 'CHAT_CLEARED', clearedNamespace: `assistant_threads[${bookId}]`, protectedUntouched: ['manuscript', 'metadata', 'sources', 'reviewZips', 'backups'] };
  }

  function clearRenderCache(store, bookId, confirmed) {
    if (confirmed !== true) return { ok: false, code: 'CONFIRMATION_REQUIRED', message: 'Confirm Clear Render Cache first.' };
    if (!store || typeof store !== 'object') return { ok: false, code: 'NO_STORE' };
    if (store.render_cache && Object.prototype.hasOwnProperty.call(store.render_cache, bookId)) {
      delete store.render_cache[bookId];
    }
    return { ok: true, code: 'CACHE_CLEARED', clearedNamespace: `render_cache[${bookId}]`, protectedUntouched: ['manuscript', 'metadata', 'sources', 'reviewZips', 'backups'] };
  }

  // KPF vs KCB provenance distinction (AC-11) — hash verifies integrity ONLY, never origin!
  function classifyKpfOrKcb(fileName, bytes, opts = {}) {
    const slot = opts.slot || 'kpf_upload';
    const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const ext = String(fileName || '').split('.').pop().toLowerCase();
    const sha256 = raw.length ? (() => {
      const wb = (typeof globalThis !== 'undefined' ? globalThis.DampyWrapBackup : null) || deps.wrapBackup;
      if (wb?.sha256Bytes) return wb.sha256Bytes(raw);
      return sha256HexSync(Array.from(raw.slice(0, 64)).join(','));
    })() : null;

    if (ext === 'kcb') {
      if (slot === 'kpf_upload') {
        return {
          ok: false,
          code: 'KCB_NOT_UPLOAD_FORMAT',
          routeTo: 'project_backup_only',
          sha256,
          officialRoundTripVerified: false,
          label: 'Project Backup Only — Export .kpf in Kindle Create for Upload',
          reason: '.kcb is a Kindle Create editable project backup, NOT a KDP upload artifact. Stored separately as backup only.'
        };
      }
      return {
        ok: true,
        code: 'KCB_BACKUP_STORED',
        routeTo: 'project_backup_only',
        sha256,
        officialRoundTripVerified: false,
        label: 'Project Backup Only — Export .kpf in Kindle Create for Upload'
      };
    }

    if (ext !== 'kpf') {
      return { ok: false, code: 'UNSUPPORTED_EXTENSION', routeTo: 'none', sha256: null, officialRoundTripVerified: false, label: 'Choose .kpf for upload import or .kcb for project backup.' };
    }

    // Minimal ZIP central directory check for .kdf inside KPF container
    const isZip = raw.length >= 22 && raw[0] === 0x50 && raw[1] === 0x4b;
    const textPreview = new TextDecoder('latin1').decode(raw);
    const hasKdf = isZip && /\.kdf/i.test(textPreview);
    if (!hasKdf) {
      return {
        ok: false,
        code: 'INVALID_KPF_STRUCTURE',
        routeTo: 'none',
        sha256,
        officialRoundTripVerified: false,
        label: 'Invalid .kpf container — missing internal .kdf entry.'
      };
    }
    return {
      ok: true,
      code: 'KPF_INTEGRITY_CHECKED',
      routeTo: 'kpf_import',
      sha256,
      officialRoundTripVerified: false,
      label: 'Integrity Checked (SHA-256) · Structure Valid · User-Attested Kindle Create',
      honestyNote: 'Matching SHA-256 proves file integrity only — it does NOT cryptographically prove the file came from official Kindle Create. Run an official Windows/macOS Kindle Create round-trip.'
    };
  }

  // Three-tier approval gates & unblocked draft autosave check (AC-12)
  function getThreeTierGateState(book) {
    const titleLen = String(book?.title || '').trim().length;
    const holdCount = Math.max(0, Number(book?.holdCount) || 0);
    const hasTitle = titleLen >= 3;
    const metadataReady = Boolean(hasTitle && book?.metadataReady !== false);
    const templateReady = Boolean(book?.printTemplateReady === true);
    const seoOver = Array.isArray(book?.kdpKeywords) && book.kdpKeywords.some(k => String(k || '').length > 50);
    const blockers = [];
    if (!hasTitle) blockers.push('Title incomplete (< 3 characters)');
    if (holdCount > 0) blockers.push(`${holdCount} HOLD item(s) active`);
    if (seoOver) blockers.push('One or more KDP keyword slots exceed 50 characters');
    if (!templateReady) blockers.push('Print template check pending');
    if (book?.rightsVerified !== true) blockers.push('Rights verification pending');

    const tier2Allowed = blockers.length === 0;
    const tier2Approved = Boolean(tier2Allowed && book?.tier2Approved === true);
    return {
      draftAutosaveAllowed: true, // Always unblocked!
      readinessWarning: hasTitle ? (seoOver ? 'SEO slot over 50 chars — blocks final readiness only.' : '') : 'Draft saved locally · Title incomplete — blocks final readiness only.',
      kdpReady: tier2Approved,
      tier1LocalReviewZip: { allowed: true, label: 'REVIEW / FPO ONLY', provenance: book?.provenance || 'SIMULATED' },
      tier2ProductionExport: { allowed: tier2Allowed, approved: tier2Approved, blockers },
      tier3ActualPublication: { allowed: tier2Approved, lockedReason: tier2Approved ? '' : 'KDP-Ready: FALSE — complete and verify Tier 2 Production Export first.' }
    };
  }

  function getWeeklyTopicSuggestions() {
    return [
      {
        id: 'topic-unesco-stepwells',
        titleEn: 'Historic Water Architecture of South Asia',
        titleBn: 'দক্ষিণ এশিয়ার ঐতিহাসিক জলস্থাপত্য',
        audienceHook: 'Engineering heritage backed by UNESCO & museum open archives.',
        epistemic: 'FACT',
        rightsFlag: 'Cleared Public Domain / Verify per image',
        sources: [{ label: 'UNESCO World Heritage Centre', url: 'https://whc.unesco.org/' }],
        defaults: { trim: '6x9', bleed: false, plates: 60 },
        provenance: 'SIMULATED_DRY_RUN'
      },
      {
        id: 'topic-maritime-maps',
        titleEn: 'River Delta Cartography & Colonial Printing Presses',
        titleBn: 'নদী বদ্বীপের মানচিত্র ও মুদ্রণযন্ত্রের ইতিহাস',
        audienceHook: 'Public-domain archival maps with verifiable provenance.',
        epistemic: 'FACT',
        rightsFlag: 'Permission Needed for modern reprints',
        sources: [{ label: 'Library of Congress Maps', url: 'https://www.loc.gov/maps/' }],
        defaults: { trim: '6x9', bleed: false, plates: 60 },
        provenance: 'SIMULATED_DRY_RUN'
      }
    ];
  }

  return {
    ADAPTER_ID,
    VALID_FORMATS,
    queryRoyaltyAdapter,
    detectOfflineVoice,
    canEnableTierC,
    prepareTierCPayload,
    createProposal,
    applyProposalAtomic,
    undoProposalConflictSafe,
    searchLocalSources,
    clearBookChat,
    clearRenderCache,
    classifyKpfOrKcb,
    getThreeTierGateState,
    getWeeklyTopicSuggestions
  };
});
