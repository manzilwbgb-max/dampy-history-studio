// Screens for the royalty estimator, the KDP Select tracker with other-store packages, and the
// weekly research helper. The rules and sums live in dampy-royalty.js, dampy-select.js and
// dampy-research.js. This file only stores entries, draws the panels and calls the page's own
// EPUB, cover, ZIP and save functions.
(function(root){
  'use strict';
  const R = root.DampyRoyalty, S = root.DampySelect, Q = root.DampyResearch;
  const $ = id => document.getElementById(id);

  function h(tag, attrs, ...kids){
    const el = document.createElement(tag), a = attrs || {};
    for(const [k, v] of Object.entries(a)){
      if(v === null || v === undefined || v === false || k === 'value') continue;
      if(k === 'on') for(const [name, fn] of Object.entries(v)) el.addEventListener(name, fn);
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(3).filter(k => k !== null && k !== undefined && k !== false));
    if(a.value !== undefined) el.value = a.value;
    return el;
  }
  const link = (text, url) => h('a', {href:url, target:'_blank', rel:'noopener noreferrer'}, text + ' ↗');
  const button = (text, run, attrs) => h('button', {type:'button', class:'dampy-outline', ...attrs, on:{click:run}}, text);
  const field = (label, control, hint) => h('label', {class:'dpub-field'}, h('span', {}, label), control, hint && h('small', {}, hint));
  const select = (options, value, change, attrs) => h('select', {...attrs, value, on:{change}}, options.map(([v, t]) => h('option', {value:v}, t)));
  const number = (value, input, attrs) => h('input', {type:'number', inputmode:'decimal', min:'0', step:'any', autocomplete:'off', ...attrs, value, on:{input}});
  const list = (items, cls) => items.length ? h('ul', {class:'dpub-list ' + (cls || '')}, items.map(x => h('li', {}, x))) : null;
  const put = (host, ...kids) => host.replaceChildren(...kids.flat(3).filter(Boolean));
  const say = (id, text) => { const el = $(id); if(el) el.textContent = text; };

  // One saved record per feature. Each value is a JSON string under a dampy_ key, so the workspace
  // backup carries it. A copy changed elsewhere (a restore, another tab) is never overwritten.
  function store(key, blank, clean){
    let raw = null, data = null, unsaved = false;
    function load(){
      let now = null; try{ now = localStorage.getItem(key); }catch(e){ return data || (data = blank()); }
      if(data && now === raw && (now !== null || unsaved)) return data;
      raw = now; unsaved = false;
      if(now === null) return data = blank();
      try{ data = clean(JSON.parse(now)); }
      catch(e){ // Keep what could not be read instead of saving over it.
        try{ localStorage.setItem(key + '_unread', JSON.stringify(now)); }catch(x){ /* storage full */ }
        data = blank();
      }
      return data;
    }
    function save(){
      try{
        if(localStorage.getItem(key) !== raw){ load(); return false; }
        const next = JSON.stringify(data);
        unsaved = true; localStorage.setItem(key, next); raw = next; unsaved = false;
        return true;
      }catch(e){ stateSaveBlocked(true); return true; }
    }
    // True when storage no longer holds what the panel was drawn from.
    function moved(){ try{ return localStorage.getItem(key) !== raw; }catch(e){ return false; } }
    return {load, save, moved};
  }
  const text = (v, n) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n || 40) : '';
  const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const must = v => { if(!isObj(v)) throw Error('Unreadable saved data.'); return v; };

  // ==================== Royalties ====================
  const CURRENCIES = [...new Set(Object.values(R.STORES).map(s => s.currency))].sort();
  const FORMAT_NAMES = {ebook:'Kindle eBook', kenp:'Kindle Unlimited pages read', pb:'Paperback', hc:'Hardcover'};
  const SCENARIO_NAMES = {low:'Low', base:'Base', high:'High'};
  // What the old simulator shipped with. Only figures the user changed are carried over, because
  // the shipped sales numbers were samples.
  const OLD = {ebookPrice:6.99, ebookMb:12, ebookUnits:90, kenpPages:220, kenpRate:0.0045, kenpReaders:140, pbPrice:24.99, pbUnits:45, hcPrice:34.99, hcUnits:25};
  function firstRoyalty(){
    const r = R.blankState(), us = R.blankStore(), old = state.sim, own = k => R.num(old[k]) !== null && Number(old[k]) !== OLD[k] ? String(old[k]) : '';
    r.fileMb = own('ebookMb');
    Object.assign(us, {ebook:own('ebookPrice'), pb:own('pbPrice'), hc:own('hcPrice'), kenpRate:own('kenpRate')});
    const base = us.sales.base;
    if(own('ebookUnits')) base.ebook = own('ebookUnits');
    if(own('pbUnits')) base.pb = own('pbUnits');
    if(own('hcUnits')) base.hc = own('hcUnits');
    if(own('kenpReaders') && own('kenpPages')) base.kenp = String(old.kenpReaders * old.kenpPages);
    r.stores.US = us;
    return r;
  }
  function cleanRoyalty(x){
    must(x);
    const r = R.blankState(), pick = (v, ok, d) => ok.includes(v) ? v : d;
    r.market = pick(x.market, Object.keys(R.STORES), 'US'); r.planning = pick(x.planning, CURRENCIES, 'USD');
    r.option = pick(x.option, ['auto', '35', '70'], 'auto'); r.select = pick(x.select, ['auto', 'yes', 'no'], 'auto'); r.trim = pick(x.trim, ['', 'regular', 'large'], '');
    r.pbInk = pick(x.pbInk, Object.keys(R.INKS), 'premium'); r.hcInk = pick(x.hcInk, ['black', 'premium'], 'premium');
    r.publicDomain = x.publicDomain === true;
    for(const k of ['fileMb', 'pages', 'otherTax']) r[k] = text(x[k]);
    for(const code of Object.keys(R.STORES)){
      const s = x.stores && x.stores[code]; if(!isObj(s)) continue;
      const t = R.blankStore();
      for(const k of Object.keys(t)) if(k !== 'sales') t[k] = text(s[k]);
      for(const k of R.SCENARIOS) for(const f of R.FORMATS) if(text(s.sales?.[k]?.[f]) !== '') t.sales[k][f] = text(s.sales[k][f]);
      r.stores[code] = t;
    }
    return r;
  }
  const royalty = store('dampy_royalty_v1', firstRoyalty, cleanRoyalty);
  const kindleSelectNow = () => Boolean(state.pkg.kdpSelect) || S.isActive(record(), S.today());
  function royaltyResult(){
    return R.estimate(royalty.load(), {pages:state.pkg.pages, trim:state.pkg.trim, selectActive:kindleSelectNow()}, {ads:state.sim.profitAds, other:state.sim.profitCosts, startup:state.sim.profitStartup});
  }
  function editRoyalty(change, redraw){
    if(royalty.moved()){ showToast('These figures changed in another window. The newer copy is shown.'); redraw = true; }
    else{ change(royalty.load()); royalty.save(); }
    renderRoyalty(Boolean(redraw));
    renderHeaderAndBanner();
  }
  const storeOf = s => s.stores[s.market] || (s.stores[s.market] = R.blankStore());

  function royaltyForm(){
    const s = royalty.load(), x = {...R.blankStore(), ...s.stores[s.market]}, cur = R.STORES[s.market].currency, own = s.planning !== cur;
    const top = (label, key, hint, attrs) => field(label, number(s[key], e => editRoyalty(r => { r[key] = e.target.value; }), {id:'roy-' + key, ...attrs}), hint);
    const mine = (label, key, hint, attrs) => field(label, number(x[key], e => editRoyalty(r => { storeOf(r)[key] = e.target.value; }), {id:'roy-' + key, ...attrs}), hint);
    const date = (label, key) => field(label, h('input', {type:'date', id:'roy-' + key, value:x[key], on:{change:e => editRoyalty(r => { storeOf(r)[key] = e.target.value; })}}));
    const choose = (label, key, options, hint) => field(label, select(options, s[key], e => editRoyalty(r => { r[key] = e.target.value; }), {id:'roy-' + key}), hint);
    return [
      h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'The book'), h('div', {class:'dpub-grid'},
        top('eBook file size (MB)', 'fileMb', 'Price limits and the delivery cost depend on it.'),
        choose('eBook royalty option', 'option', [['auto', 'Whichever pays more'], ['70', '70%'], ['35', '35%']]),
        choose('In KDP Select?', 'select', [['auto', 'Follow my book'], ['yes', 'Yes'], ['no', 'No']], 'My book now: ' + (kindleSelectNow() ? 'yes' : 'no')),
        top('Print pages', 'pages', 'Blank uses the Book plan: ' + state.pkg.pages, {step:'1', placeholder:String(state.pkg.pages)}),
        choose('Trim size', 'trim', [['', 'Same as the Book plan'], ['regular', 'Regular, up to 6.12 × 9 in'], ['large', 'Large, above that']]),
        choose('Paperback printing', 'pbInk', Object.entries(R.INKS)),
        choose('Hardcover printing', 'hcInk', [['black', R.INKS.black], ['premium', R.INKS.premium]]),
        choose('Show totals in', 'planning', CURRENCIES.map(c => [c, c])),
        top('Your income tax (%)', 'otherTax', 'Optional. Your own assumption, taken off profit.', {max:'100'}),
        h('label', {class:'dpub-tick'}, h('input', {type:'checkbox', id:'roy-publicDomain', checked:s.publicDomain, on:{change:e => editRoyalty(r => { r.publicDomain = e.target.checked; })}}), ' Mostly public domain content (35% only)'))),
      h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Prices and sales, store by store'),
        h('div', {class:'dpub-grid'}, field('Amazon store', select(Object.entries(R.STORES).map(([c, v]) => [c, v.name + ' (' + v.currency + ')' + (s.stores[c] ? ', entered' : '')]), s.market, e => editRoyalty(r => { r.market = e.target.value; }, true), {id:'roy-market'}))),
        h('h4', {}, 'List prices in ' + cur), h('div', {class:'dpub-grid'},
          mine('Kindle eBook', 'ebook'), mine('VAT or GST inside that price (%)', 'vat', 'Leave blank if none is included.'), mine('Paperback', 'pb'), mine('Hardcover', 'hc')),
        h('h4', {}, 'Rates to look up yourself'), h('div', {class:'dpub-grid'},
          mine('Paperback: 60% starts at (' + cur + ')', 'pbCut', 'From KDP’s print royalty page for this store.'), mine('Hardcover: 60% starts at (' + cur + ')', 'hcCut'), date('Date you checked it', 'cutDate'),
          mine('Payout per page read (' + cur + ')', 'kenpRate', 'From your own KDP report. It changes every month.'), date('Month it is from', 'kenpDate')),
        h('h4', {}, 'Tax and currency'), h('div', {class:'dpub-grid'},
          mine('Tax Amazon withholds (%)', 'wht', 'From your KDP tax interview. Not tax advice.', {max:'100'}),
          own && mine('1 ' + cur + ' in ' + s.planning, 'fx', 'Type today’s rate.'), own && date('Date of that rate', 'fxDate')),
        h('h4', {}, 'Your sales a month'), h('p', {class:'dpub-note'}, 'Type your own numbers. Blank stays blank, and nothing here is a forecast.'),
        h('div', {class:'dpub-scroll'}, h('table', {class:'dpub-table'}, h('thead', {}, h('tr', {}, h('th', {}, ''), R.SCENARIOS.map(k => h('th', {scope:'col'}, SCENARIO_NAMES[k])))),
          h('tbody', {}, R.FORMATS.map(f => h('tr', {}, h('th', {scope:'row'}, FORMAT_NAMES[f]), R.SCENARIOS.map(k => h('td', {}, number(x.sales[k]?.[f] ?? '', e => editRoyalty(r => {
            const q = storeOf(r).sales; if(e.target.value === '') delete q[k][f]; else q[k][f] = e.target.value;
          }), {step:'1', id:'roy-' + k + '-' + f, 'aria-label':FORMAT_NAMES[f] + ', ' + SCENARIO_NAMES[k]})))))))),
        h('div', {class:'dpub-actions'}, button('Set low and high to 50% and 150% of base', () => editRoyalty(r => {
          const q = storeOf(r).sales;
          for(const f of R.FORMATS){ const n = R.num(q.base[f]); if(n !== null){ q.low[f] = String(Math.round(n * 0.5)); q.high[f] = String(Math.round(n * 1.5)); } }
        }, true)))),
      h('div', {class:'surface-card dpub-card', id:'royaltyResults', 'aria-live':'polite'}),
      h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Where the rates come from'),
        list(Object.values(R.SOURCES).map(x => [link(x.title, x.url), ' · ' + (x.copyDate ? 'copy dated ' + x.copyDate + ', ' : 'copy undated, ') + 'read ' + x.readOn])),
        h('h4', {}, 'Not confirmed on an official page'), list(R.MISSING.map(x => [h('b', {}, x.label + '. '), x.why + ' ', link('Open the page', x.url)]), 'dpub-warn'),
        h('p', {class:'dpub-note'}, R.FUND.label + ' for ' + R.FUND.month + ' were ' + R.FUND.amount + ', from Amazon’s page. That is the whole fund, not a rate per page, so no sum here uses it.'),
        h('p', {class:'dpub-note'}, 'Check a price in Amazon’s own calculator before you publish. ', link('KDP print calculator', 'https://kdp.amazon.com/en_US/royalty-calculator')))
    ];
  }
  function unitLine(f, i, cur){
    const m = v => R.money(v, cur), bits = [];
    if(i.unit !== null) bits.push(h('b', {}, f === 'kenp' ? cur + ' ' + i.unit + ' a page' : m(i.unit) + ' a sale'));
    if(i.rate) bits.push(i.rate + '%');
    if(i.fee) bits.push('delivery ' + m(i.fee));
    if(i.cost) bits.push('printing ' + m(i.cost));
    if(i.min50) bits.push('lowest price ' + m(i.min50) + ' at 50%, ' + m(i.min60) + ' at 60%');
    if(i.at50 !== undefined) bits.push('pays ' + m(i.at50) + ' at 50% or ' + m(i.at60) + ' at 60%');
    if(f === 'ebook' && i.unit !== null && i.why70) bits.push('no 70%: ' + i.why70);
    if(i.problem) bits.push(h('span', {class:i.missing ? 'dpub-missing' : 'dpub-problem'}, (i.missing ? 'Missing: ' : '') + i.problem));
    if(!bits.length) bits.push('No price entered');
    return h('li', {}, h('span', {class:'dpub-k'}, FORMAT_NAMES[f] + ': '), bits.flatMap((b, n) => n ? [' · ', b] : [b]));
  }
  function royaltyResults(r){
    const plan = v => R.money(v, r.planning), a = r.active;
    return [h('h3', {}, 'What each sale pays: ' + a.name), h('ul', {class:'dpub-list'}, R.FORMATS.map(f => unitLine(f, a.items[f], a.currency))),
      Object.keys(r.breakEven).length && (r.monthly || r.startup) ? [h('h4', {}, 'Sales in this store that cover your costs'), list(R.FORMATS.filter(f => r.breakEven[f]).map(f => {
        const b = r.breakEven[f], unit = f === 'kenp' ? ' pages read' : ' sales';
        return FORMAT_NAMES[f] + ': ' + [b.perMonth && b.perMonth.toLocaleString('en-US') + unit + ' a month', b.startup && b.startup.toLocaleString('en-US') + unit + ' for the one-time budget'].filter(Boolean).join(', ');
      }))] : null,
      r.stores.some(s => R.SCENARIOS.some(k => s.scenarios[k].entered)) ? [h('h4', {}, 'Royalties a month by store'), h('div', {class:'dpub-scroll'}, h('table', {class:'dpub-table'}, h('thead', {}, h('tr', {}, h('th', {}, 'Store'), R.SCENARIOS.map(k => h('th', {scope:'col'}, SCENARIO_NAMES[k])))),
        h('tbody', {}, r.stores.map(s => h('tr', {}, h('th', {scope:'row'}, s.name), R.SCENARIOS.map(k => { const c = s.scenarios[k]; return h('td', {}, c.entered ? R.money(c.net, s.currency) + (c.left.length ? ' *' : '') : '—'); }))),
          h('tr', {class:'dpub-total'}, h('th', {scope:'row'}, 'Total in ' + r.planning), R.SCENARIOS.map(k => h('td', {}, r.totals[k].entered ? plan(r.totals[k].royalties) + (r.totals[k].partial ? ' *' : '') : '—'))))))] : null,
      r.missing.length ? [h('h4', {}, 'Left out or assumed'), list(r.missing, 'dpub-warn')] : null,
      h('div', {class:'dpub-actions'}, button('Download as a spreadsheet (CSV)', () => saveBlob(new Blob(['\ufeff' + royaltyCsv()], {type:'text/csv'}), 'dampy-royalty-scenarios.csv', () => showToast('Royalty scenarios saved.'))))];
  }
  function renderRoyalty(rebuild){
    const r = royaltyResult(), money = v => R.money(v, r.planning), host = $('royaltyPanel'), any = R.SCENARIOS.some(k => r.totals[k].entered);
    for(const [id, k] of [['profitLow', 'low'], ['profitBase', 'base'], ['profitHigh', 'high']]){
      const t = r.totals[k];
      say(id, !t.entered && (any || !r.monthly) ? 'No sales entered' : money(t.after) + ' / month' + (t.partial ? ' *' : ''));
    }
    document.querySelectorAll('[data-roy-currency]').forEach(el => { el.textContent = r.planning; });
    const b = r.totals.base, star = R.SCENARIOS.some(k => r.totals[k].partial) ? ' * Some sales are left out, see the list below.' : '';
    say('profitPayback', (!b.entered ? 'Type your own monthly sales below to see the scenarios.' : b.payback !== null ? 'At base sales the one-time budget is earned back in ' + b.payback.toFixed(1) + ' months.' : b.after <= 0 ? 'Base sales don’t cover the monthly costs.' : 'Enter a one-time budget to see how long it takes to earn back.') + star);
    if(!host) return;
    if(rebuild || !host.firstChild) put(host, royaltyForm());
    put($('royaltyResults'), royaltyResults(r));
  }
  function royaltyBanner(){
    const r = royaltyResult(), t = r.totals.base;
    return t.entered ? R.money(t.after, r.planning) + '/mo' + (t.partial ? ' *' : '') : 'No sales entered';
  }
  const royaltyCsv = () => R.csv(royalty.load(), royaltyResult());
  function royaltySummary(){
    const r = royaltyResult();
    return R.SCENARIOS.map(k => '- **' + SCENARIO_NAMES[k] + ':** ' + (r.totals[k].entered ? R.money(r.totals[k].after, r.planning) + ' a month after costs' + (r.totals[k].partial ? ' (incomplete)' : '') : 'no sales entered')).join('\n') +
      '\n\nSales numbers were typed by the user and are not forecasts.' + (r.missing.length ? '\n\n' + r.missing.map(x => '- ' + x).join('\n') : '');
  }

  // ==================== KDP Select and other stores ====================
  const WIDE = ['language', 'publisher', 'date', 'isbn', 'printIsbn', 'series', 'seriesNo', 'price', 'territories', 'drm', 'ai', 'bookId'];
  function cleanSelect(x){
    must(x);
    const out = {v:1, books:{}};
    for(const r of Object.values(isObj(x.books) ? x.books : {})){
      if(!isObj(r) || !S.titleKey(text(r.title, 300))) continue;
      const b = S.blankRecord(text(r.title, 300));
      if(['unset', 'never', 'enrolled'].includes(r.status)) b.status = r.status;
      if(['unsure', 'on', 'off'].includes(r.autoRenew)) b.autoRenew = r.autoRenew;
      b.start = text(r.start, 10); b.end = text(r.end, 10);
      if(Number.isInteger(r.remindDays) && r.remindDays >= 1 && r.remindDays <= 60) b.remindDays = r.remindDays;
      if(isObj(r.released) && S.dayNo(r.released.on) !== null) b.released = {basis:text(r.released.basis, 400), on:r.released.on, kind:r.released.kind === 'never' ? 'never' : 'ended'};
      for(const k of WIDE) if(isObj(r.wide) && text(r.wide[k], 300)) b.wide[k] = text(r.wide[k], 300);
      out.books[S.titleKey(b.title)] = b;
    }
    return out;
  }
  const selects = store('dampy_kdp_select_v1', () => ({v:1, books:{}}), cleanSelect);
  const record = () => selects.load().books[S.titleKey(state.pkg.title)] || S.blankRecord(state.pkg.title);
  const planNow = () => ({title:state.pkg.title, selectInPlan:Boolean(state.pkg.kdpSelect), selectIntent:Boolean($('pubSelectIntent')?.checked)});
  function editRecord(change, redraw){
    const key = S.titleKey(state.pkg.title), moved = selects.moved(), all = selects.load();
    if(!key){ showToast('Give the book a title first.'); return; }
    const r = all.books[key] || S.blankRecord(state.pkg.title);
    if(moved){ showToast('This record changed in another window. The newer copy is shown.'); redraw = true; }
    else{ all.books[key] = change({...r, wide:{...r.wide}}); selects.save(); }
    renderSelect(redraw); renderNotice(); renderHeaderAndBanner();
  }
  const setDates = patch => editRecord(r => ({...r, ...patch, released:null}));

  function renderNotice(){
    const host = $('dampySelectNotice'); if(!host) return;
    const now = S.today(), due = Object.values(selects.load().books).map(r => S.reminder(r, now)).filter(Boolean);
    host.hidden = !due.length || host.dataset.hiddenOn === now;
    if(host.hidden) return put(host);
    put(host, h('div', {class:'dampy-readiness dpub-notice'}, list(due.map(d => d.text)),
      h('div', {class:'dpub-actions'}, button('Open the KDP Select tracker', () => { switchTab('weekly'); $('selectPanel').scrollIntoView({block:'start'}); }), button('Hide for today', () => { host.dataset.hiddenOn = now; renderNotice(); }))));
  }

  function selectForm(){
    const r = record(), others = Object.values(selects.load().books).filter(b => S.titleKey(b.title) !== S.titleKey(state.pkg.title));
    const known = Boolean(selects.load().books[S.titleKey(state.pkg.title)]);
    return h('div', {class:'surface-card dpub-card'}, h('div', {class:'dampy-eyebrow'}, 'KDP Select'), h('h3', {}, 'Enrollment for “' + (state.pkg.title || 'untitled') + '”'),
      !known && others.length ? field('Is this a book you already track under another title?', select([['', 'No, it is a different book'], ...others.map(b => [S.titleKey(b.title), b.title])], '', e => {
        const all = selects.load(), old = all.books[e.target.value]; if(!old) return;
        delete all.books[e.target.value]; all.books[S.titleKey(state.pkg.title)] = {...old, title:state.pkg.title.trim(), released:null};
        selects.save(); renderSelect(true); renderNotice(); showToast('Dates moved to the new title. Confirm the enrollment again before exporting.');
      }, {id:'sel-rename'})) : null,
      h('div', {class:'dpub-grid'},
        field('Has this eBook been in KDP Select?', select([['unset', 'Not answered'], ['never', 'Never enrolled'], ['enrolled', 'Enrolled now or before']], r.status, e => editRecord(x => ({...x, status:e.target.value, released:null}), true), {id:'sel-status'})),
        r.status === 'enrolled' && [
          field('Latest term started', h('input', {type:'date', id:'sel-start', value:r.start, on:{change:e => {
            const start = e.target.value, was = record(), end = !was.end || was.end === S.addDays(was.start, S.TERM_DAYS) ? S.addDays(start, S.TERM_DAYS) : was.end;
            setDates({start, end}); $('sel-end').value = record().end;
          }}})),
          field('Term ends', h('input', {type:'date', id:'sel-end', value:r.end, on:{change:e => setDates({end:e.target.value})}}), 'Filled in as day 90. Correct it to the date in your KDP Bookshelf.'),
          field('Automatic renewal in KDP', select([['unsure', 'Not sure'], ['on', 'On'], ['off', 'Off']], r.autoRenew, e => setDates({autoRenew:e.target.value}), {id:'sel-autoRenew'})),
          field('Remind me this many days before', number(r.remindDays, e => { const n = Number(e.target.value); if(Number.isInteger(n) && n >= 1 && n <= 60) editRecord(x => ({...x, remindDays:n})); }, {id:'sel-remindDays', step:'1', min:'1', max:'60'}))]),
      h('div', {id:'selectStatus', 'aria-live':'polite'}),
      others.length ? [h('h4', {}, 'Other books you track'), list(others.map(b => b.title + ': ' + (b.status === 'enrolled' ? 'term ends ' + (b.end || 'not entered') : b.status === 'never' ? 'never enrolled' : 'not answered')))] : null);
  }
  function selectStatus(){
    const r = record(), now = S.today(), p = S.phase(r, now), info = {
      unknown:'Answer the question above to start.', never:'Marked as never enrolled.', dates:'Enter the date the term started.', scheduled:'The term starts on ' + r.start + '.',
      active:'Day ' + p.day + ' of the term. It ends on ' + r.end + ', and the reminder starts on ' + p.remindOn + '.',
      due:'The term ends on ' + r.end + ', in ' + p.left + ' day' + (p.left === 1 ? '' : 's') + '. Decide on renewal in KDP before then.',
      renewed:'The end date has passed and the eBook may have renewed. Check your KDP Bookshelf.', over:'The end date has passed with renewal marked as off. Check your KDP Bookshelf.'}[p.id];
    const enrolled = r.status === 'enrolled' && !['dates', 'unknown'].includes(p.id);
    return [h('p', {class:'dpub-status'}, info),
      enrolled && h('div', {class:'dpub-actions'}, button('Download the calendar reminder', () => {
        try{ saveBlob(new Blob([S.calendar(record())], {type:'text/calendar'}), 'kdp-select-reminder.ics', () => showToast('Open the file to add it to your calendar.')); }
        catch(e){ showToast(e.message); }
      }, {id:'sel-calendar'}), ['due', 'renewed'].includes(p.id) && button('It renewed: start the next 90 days', () => { const x = record(); setDates({start:x.end, end:S.addDays(x.end, S.TERM_DAYS)}); renderSelect(true); }, {id:'sel-renewed'})),
      enrolled && h('p', {class:'dpub-note'}, 'DAMPY can only remind you while it is open: the notice shows at the top of every tab. When it is closed, nothing reaches you unless you add the calendar file, because then your phone’s own calendar alerts you.')];
  }
  function guardBox(){
    const r = record(), now = S.today(), why = S.guard(r, now, planNow()), p = S.phase(r, now), name = '“' + state.pkg.title + '”';
    const ready = why.length === 1 && /^Confirm /.test(why[0]), box = h('input', {type:'checkbox', id:'sel-confirm'});
    return h('div', {class:why.length ? 'dpub-locked' : 'dpub-open', id:'selectGuard'}, h('b', {}, why.length ? 'Other-store files are locked' : 'Other-store files are unlocked'),
      why.length ? list(why) : h('p', {}, 'You confirmed on ' + r.released.on + ' that this eBook ' + (r.released.kind === 'never' ? 'was never enrolled.' : 'is no longer enrolled.')),
      ready && [h('label', {class:'dpub-tick'}, box, ' ' + (p.id === 'never' ? name + ' has never been enrolled in KDP Select.' : 'I looked in my KDP Bookshelf today and ' + name + ' is no longer enrolled in KDP Select.')),
        h('div', {class:'dpub-actions'}, button('Confirm', () => {
          try{ const next = S.release(record(), S.today(), box.checked); editRecord(() => next); }catch(e){ showToast(e.message); }
        }, {id:'sel-release', class:'gold-btn dpub-btn'}))],
      !why.length && h('div', {class:'dpub-actions'}, button('Lock again', () => editRecord(x => ({...x, released:null})), {id:'sel-lock'})));
  }
  function details(r){
    const p = state.pkg, w = r.wide;
    return {title:p.title, subtitle:p.subtitle, author:p.author, description:$('pubStoryDescription').value.trim() || String(p.description || '').trim(), categories:p.categories.filter(Boolean),
      language:w.language || '', publisher:w.publisher || '', date:w.date || '', isbn:w.isbn || '', printIsbn:w.printIsbn || '', series:w.series || '', seriesNo:w.seriesNo || '', price:w.price || '', territories:w.territories || '', drm:w.drm || '', aiGenerated:w.ai === 'yes', bookId:w.bookId || ''};
  }
  const plateSizes = plates => plates.map(a => { const s = Math.min(1, 1280 / Math.max(a.width, a.height)); return {width:Math.round(a.width * s), height:Math.round(a.height * s)}; });
  function wideForm(){
    const w = record().wide, put1 = (label, key, hint, attrs) => field(label, h('input', {type:'text', id:'wide-' + key, autocomplete:'off', maxlength:'300', ...attrs, value:w[key] || '', on:{change:e => editRecord(x => { x.wide[key] = e.target.value.trim(); return x; })}}), hint);
    return h('div', {class:'surface-card dpub-card'}, h('div', {class:'dampy-eyebrow'}, 'Other stores'), h('h3', {}, 'Google Play Books, Kobo and Apple Books'),
      h('p', {class:'dpub-note'}, 'KDP Select asks for the eBook to be sold only on Amazon, so these files stay locked until you confirm it is free of it. Paperback and hardcover aren’t affected. Amazon’s current Select terms page wasn’t read again for this, so check it in KDP.'),
      h('div', {id:'selectGuardHost'}),
      h('h4', {}, 'Details the stores ask for'), h('p', {class:'dpub-note'}, 'Title, author, categories, description, cover and text come from Book plan and Production.'),
      h('div', {class:'dpub-grid'}, put1('Language code', 'language', 'For example en, bn or hi.', {maxlength:'12'}), put1('Publisher', 'publisher', 'Your own name is fine if you self-publish.'), put1('Publication date', 'date', '', {type:'date'}),
        put1('eBook ISBN', 'isbn', 'Optional. It can’t be the print ISBN.'), put1('Print ISBN', 'printIsbn', 'Optional, only to check the two differ.'), put1('Series', 'series'), put1('Number in the series', 'seriesNo'),
        put1('Price and currency', 'price'), put1('Territories you hold rights for', 'territories'),
        field('Copy protection (DRM)', select([['', 'Not decided'], ['Yes', 'Yes'], ['No', 'No']], w.drm || '', e => editRecord(x => { x.wide.drm = e.target.value; return x; }), {id:'wide-drm'})),
        field('AI-generated text, pictures or translation?', select([['', 'Not recorded'], ['yes', 'Yes'], ['no', 'No']], w.ai || '', e => editRecord(x => { x.wide.ai = e.target.value; return x; }), {id:'wide-ai'}))),
      h('div', {id:'wideStores'}), h('p', {id:'wideStatus', class:'dpub-status', role:'status'}));
  }
  function wideStores(){
    const r = record(), locked = S.guard(r, S.today(), planNow()).length > 0, p = pubReadInputs(), m = details(r);
    return Object.entries(S.STORES).map(([id, s]) => {
      const c = S.check(id, m, {text:p.manuscript, cover:{width:1600, height:2560, bytes:0}, images:[]});
      return h('div', {class:'dpub-store'}, h('h4', {}, s.name), list(c.errors, 'dpub-warn'), list(c.warnings),
        h('div', {class:'dpub-actions'}, button('Make the ' + s.name + ' files', () => exportStore(id), {id:'wide-make-' + id, disabled:locked, class:'gold-btn dpub-btn'})),
        h('details', {}, h('summary', {}, 'Store rules used'), list(s.sources.map(x => [link(x.title, x.url), ' · copy dated ' + x.copyDate]))));
    });
  }
  function renderSelect(rebuild){
    const host = $('selectPanel'); if(!host) return;
    if(rebuild || !host.firstChild || host.dataset.title !== S.titleKey(state.pkg.title)){ put(host, selectForm(), wideForm()); host.dataset.title = S.titleKey(state.pkg.title); }
    put($('selectStatus'), selectStatus()); put($('selectGuardHost'), guardBox()); put($('wideStores'), wideStores());
  }
  // Checked here as well as on the button, before any file is made and again before it is saved.
  function mayExport(){
    const why = S.guard(record(), S.today(), planNow());
    if(why.length) throw Error(why.join(' '));
  }
  async function buildStorePackage(id){
    mayExport();
    if(!record().wide.bookId) editRecord(x => { x.wide.bookId = 'urn:uuid:' + root.crypto.randomUUID(); return x; });
    const r = record(), m = details(r), p = pubReadInputs(), plates = pubSelectEpubPlates(p);
    let art = null;
    if(pubCoverDataUrl){ art = new Image(); await new Promise((ok, no) => { art.onload = ok; art.onerror = () => no(Error('Cover artwork could not be read.')); art.src = pubCoverDataUrl; }); }
    const cover = pubCanvasJpeg(pubDrawCover(1600, 2560, art, true, Boolean(p.coverPassthrough)));
    const checked = S.check(id, m, {text:p.manuscript, cover:{width:1600, height:2560, bytes:cover.length}, images:plateSizes(plates)});
    if(checked.errors.length) throw Error(checked.errors.join(' '));
    if(!art) checked.warnings.push('No cover artwork is imported, so the cover is a plain title card.');
    const map = p.placementMapRaw && plates.length ? pubParsePlacementMap(p.placementMapRaw, plates.length, pubSplitChapters(p.manuscript).length) : null;
    const kindle = await pubBuildEpub(p.manuscript, cover, plates, p.references, false, map);
    const edition = createZipBlob(S.adaptEpub(S.readStoredZip(new Uint8Array(await kindle.arrayBuffer())), m, checked.isbn)), names = S.fileNames(id, m, checked.isbn);
    const files = [{name:names.epub, data:new Uint8Array(await edition.arrayBuffer())}, {name:names.cover, data:cover}, {name:'Store_details.txt', data:S.metadataText(id, m, checked, names, r.released)}];
    mayExport();
    return {blob:createZipBlob(files), name:S.STORES[id].short + '_' + names.epub.replace(/\.epub$/, '') + '.zip'};
  }
  let exporting = false;
  async function exportStore(id){
    if(exporting) return;
    exporting = true; say('wideStatus', 'Making the ' + S.STORES[id].name + ' files…');
    try{
      const out = await buildStorePackage(id);
      saveBlob(out.blob, out.name, () => showToast(S.STORES[id].name + ' files saved.'));
      say('wideStatus', S.STORES[id].name + ' files are ready: the EPUB, the cover and the details to copy. Nothing was uploaded.');
    }catch(e){ say('wideStatus', 'No files were made. ' + e.message); }
    finally{ exporting = false; }
  }

  // ==================== Weekly research ====================
  function cleanResearch(x){
    must(x);
    const weeks = {};
    for(const [w, r] of Object.entries(isObj(x.weeks) ? x.weeks : {})){
      if(S.dayNo(w) === null || !isObj(r) || !Array.isArray(r.topics) || !isObj(r.outline) || typeof r.outline.text !== 'string') continue;
      const b = {...Q.newRun(w, text(r.area, 120), text(r.startedAt)), ...r, week:w, topics:r.topics.filter(t => isObj(t) && typeof t.title === 'string' && isObj(t.evidence) && Array.isArray(t.books))};
      if(!Number.isInteger(b.chosen) || !b.topics[b.chosen]) b.chosen = null;
      weeks[w] = b;
    }
    return {v:1, weeks:Q.trimWeeks(weeks), undo:isObj(x.undo) && isObj(x.undo.pkg) && Array.isArray(x.undo.added) ? x.undo : null};
  }
  const research = store('dampy_research_v1', () => ({v:1, weeks:{}, undo:null}), cleanResearch);
  const weekNow = () => dampyWeekStamp();
  let shownWeek = '', running = false, armed = '', note = '';
  const run = () => research.load().weeks[shownWeek] || null;
  const library = () => state.sources.filter(s => s.included && s.custom);
  function editRun(change, redraw){
    if(research.moved()){ showToast('This research changed in another window. The newer copy is shown.'); return renderResearch(); }
    const r = run(); if(!r) return;
    change(r); r.updatedAt = new Date().toISOString(); research.save();
    if(redraw !== false) renderResearch();
  }
  async function fetchJson(url){
    if(!Q.HOSTS.some(x => url.startsWith(x + '/'))) throw Error('Unexpected address.');
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
    try{
      const answer = await fetch(url, {headers:{Accept:'application/json'}, credentials:'omit', signal:stop.signal});
      if(!answer.ok) throw Object.assign(Error('Status ' + answer.status), {status:answer.status});
      return await answer.json();
    }finally{ clearTimeout(timer); }
  }
  async function measure(fresh){
    if(running) return;
    const area = ($('res-area')?.value || '').trim(), old = run(), week = weekNow().date;
    if(fresh){
      if(area.length < 3){ note = 'Type a subject first.'; return renderResearch(); }
      if(old && (old.outline.text || old.chosen !== null) && armed !== area){ armed = area; note = 'This replaces this week’s topics and outline. Press again to go ahead.'; return renderResearch(); }
      shownWeek = week;
      const all = research.load(); all.weeks[week] = Q.newRun(week, area, new Date().toISOString()); all.weeks = Q.trimWeeks(all.weeks); research.save();
    }
    const all = research.load(), r = all.weeks[shownWeek]; if(!r) return;
    running = true; armed = ''; note = ''; renderResearch();
    let stopped = false;
    try{
      await Q.measure(r, {fetchJson, now:() => Date.now(), pause:ms => new Promise(ok => setTimeout(ok, ms)), save(){
        // Stop if a restore, another tab or a new search replaced the record being filled.
        if(research.load() !== all || all.weeks[r.week] !== r || !research.save()){ stopped = true; return false; }
        progress(r); return true;
      }});
    }catch(e){ note = 'The research stopped: ' + e.message + ' What was saved is still here.'; }
    running = false; if(stopped) note = 'The research was changed elsewhere, so this run stopped.';
    renderResearch();
  }
  function progress(r){
    const left = Q.pending(r), all = r.topics.length * Object.keys(Q.METRICS).length;
    say('researchStatus', running ? (r.stage === 'discover' ? 'Looking for topics…' : 'Measuring: ' + (all - left) + ' of ' + all + ' figures. Each step is saved.') : r.problem || (left ? 'Some figures are missing. Resume to fetch the rest.' : 'All free figures were measured.'));
  }
  const day = iso => String(iso || '').slice(0, 10);
  function evidence(t){
    const market = $('launchMarket')?.value || 'US', q = encodeURIComponent(t.title);
    return [h('ul', {class:'dpub-list'}, Object.entries(Q.METRICS).map(([k, m]) => { const e = t.evidence[k];
      return h('li', {}, h('span', {class:'dpub-k'}, m.label + ': '), Q.isDone(e) ? [e.detail + ' · ', link(e.source, e.url), ', ' + day(e.at)] : h('span', {class:'dpub-missing'}, 'Unmeasured' + (e ? ': ' + e.reason + ' (' + day(e.at) + ')' : '')));
    }), Q.NEVER_MEASURED.map(x => h('li', {}, h('span', {class:'dpub-k'}, x + ': '), h('span', {class:'dpub-missing'}, 'Unmeasured: no free official source')))),
      h('p', {class:'dpub-note'}, 'Look yourself: ', link('Amazon listings', 'https://' + launchStoreHost(market) + '/s?i=digital-text&k=' + q), ' ', link('Google Trends', launchTrendsUrl(market, q)))];
  }
  function topicCards(r){
    return Q.rank(r.topics).map(({i, score}) => { const t = r.topics[i], on = r.chosen === i;
      return h('div', {class:'dpub-store' + (on ? ' dpub-on' : '')}, h('h4', {}, link(t.title, t.url)), h('p', {class:'dpub-note'}, score === null ? 'Not ranked: figures are missing.' : 'Sorting score ' + score + ', from the measured figures below only.'), evidence(t),
        h('div', {class:'dpub-actions'}, button(on ? 'Chosen' : 'Choose this topic', () => editRun(x => { x.chosen = i; }), {disabled:running || on, 'data-res-choose':String(i)})));
    });
  }
  function outlineCheck(r){
    const c = Q.checkOutline(r, library()), ok = Q.isApproved(r), box = h('input', {type:'checkbox', id:'res-read'});
    const all = research.load();
    return [c.errors.length ? [h('b', {}, 'Fix before approving'), list(c.errors, 'dpub-warn')] : null, c.warnings.length ? [h('b', {}, 'Worth a look'), list(c.warnings)] : null,
      h('div', {class:ok ? 'dpub-open' : 'dpub-locked', id:'researchApproval'}, h('b', {}, ok ? 'You approved this outline on ' + day(r.outline.approval.at) : 'Book steps are locked until you approve the outline'),
        !ok && !c.errors.length && [h('label', {class:'dpub-tick'}, box, ' I read this outline and want a book built from it.'), h('div', {class:'dpub-actions'}, button('Approve the outline', () => {
          try{ const x = run(); Q.approve(x, library(), box.checked, new Date().toISOString()); editRun(() => {}); }catch(e){ showToast(e.message); }
        }, {id:'res-approve', class:'gold-btn dpub-btn'}))],
        h('div', {class:'dpub-actions'}, button('Load into Book plan', loadPlan, {id:'res-load', disabled:!ok}), button('Download the writing brief', downloadBrief, {id:'res-brief', disabled:!ok}),
          all.undo && button('Undo the last load', undoPlan, {id:'res-undo'})))];
  }
  function chosenCard(r){
    const t = r.topics[r.chosen]; if(!t) return null;
    const lib = library(), sources = Q.sources(r, lib), area = h('textarea', {id:'res-outline', rows:'14', maxlength:'12000', value:r.outline.text, on:{input:e => { editRun(x => Q.setOutline(x, e.target.value, 'typed'), false); put($('researchCheck'), outlineCheck(run())); }}});
    const fill = (value, origin) => { if(r.outline.text.trim() && armed !== origin){ armed = origin; note = 'This replaces the outline you have. Press again to go ahead.'; return renderResearch(); } armed = ''; note = ''; editRun(x => Q.setOutline(x, value, origin)); };
    return h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Outline for ' + t.title),
      h('h4', {}, 'Sources to start from'), h('p', {class:'dpub-note'}, 'The label judges what kind of site it is, not whether the page is right. Add your own in the Sources tab.'),
      list(sources.map(s => [h('b', {}, s.id + ' '), link(s.title, s.url), ' · ' + Q.LEVEL[s.level] + ': ' + s.why])),
      field('What you saw yourself on Amazon or Google (optional)', h('textarea', {id:'res-observed', rows:'3', maxlength:'2000', value:r.observed || '', on:{change:e => editRun(x => { x.observed = e.target.value.slice(0, 2000); x.observedAt = new Date().toISOString(); })}}), r.observed ? 'Your own note, saved ' + day(r.observedAt) + '. It isn’t counted as measured.' : 'Kept as your own note, not as a measured figure.'),
      h('div', {class:'dpub-actions'}, button('Start from a blank outline', () => fill(Q.blankOutline(t), 'blank'), {id:'res-blank'}), button('Copy a prompt for your own AI', () => copyText(Q.prompt(run(), lib), 'Outline prompt'), {id:'res-prompt'}),
        button('Try the browser’s built-in AI', localAi, {id:'res-ai', disabled:running})),
      h('p', {class:'dpub-note'}, 'DAMPY has no paid AI. The built-in AI is free and stays on this device, where the browser has it. Otherwise paste an answer below or write your own.'),
      field('Outline', area, 'One line each: Title, Subtitle, Angle, then “Chapter 1: name | what it covers | S1, S2”.'), h('div', {id:'researchCheck', 'aria-live':'polite'}, outlineCheck(r)));
  }
  async function localAi(){
    const r = run(); if(running || !r) return;
    if(r.outline.text.trim()){ note = 'Clear the outline first, so the built-in AI doesn’t replace it.'; return renderResearch(); }
    const topic = r.chosen; running = true; note = 'Asking the built-in AI…'; renderResearch();
    try{
      const answer = await Q.askLocalAi(r, library(), root.LanguageModel);
      const x = run();
      if(!x || x.startedAt !== r.startedAt || x.chosen !== topic || x.outline.text.trim()) note = 'The outline changed meanwhile, so the answer was not used.';
      else{ Q.setOutline(x, answer, 'built-in AI'); research.save(); note = 'The built-in AI drafted this. Check every line before you approve it.'; }
    }catch(e){ note = 'No outline was made: ' + e.message + '. Your research is saved, and you can paste or write one instead.'; }
    running = false; renderResearch();
  }
  function loadPlan(){
    try{
      const r = run(), plan = Q.bookPlan(r, state.sources), all = research.load(), p = state.pkg, keep = {};
      for(const k of ['title', 'subtitle', 'badge', 'chapters', 'keywords', 'categories', 'keywordResearch', 'description']) if(p[k] !== undefined) keep[k] = p[k];
      const added = plan.sources.map((s, i) => ({id:'research-' + Date.now() + '-' + i, ...s}));
      all.undo = {title:plan.pkg.title, pkg:keep, added:added.map(s => s.id)};
      r.planned = {title:plan.pkg.title, at:new Date().toISOString()};
      research.save();
      // Keywords, categories and evidence of the earlier book don't describe this one.
      delete p.keywordResearch; delete p.description;
      Object.assign(p, plan.pkg, {badge:'', keywords:[], categories:[]});
      state.sources.unshift(...added); saveState();
      showToast('Outline loaded into the Book plan. Add keywords and categories next.'); switchTab('builder');
    }catch(e){ note = e.message; renderResearch(); }
  }
  function undoPlan(){
    const all = research.load(), u = all.undo; if(!u) return;
    if(state.pkg.title !== u.title){ note = 'The Book plan has a different title now, so nothing was undone.'; return renderResearch(); }
    delete state.pkg.keywordResearch; delete state.pkg.description;
    Object.assign(state.pkg, u.pkg); state.sources = state.sources.filter(s => !u.added.includes(s.id)); saveState();
    all.undo = null; research.save(); showToast('The earlier Book plan is back.'); renderResearch(); renderHeaderAndBanner();
  }
  function downloadBrief(){
    try{ saveBlob(new Blob([Q.writingBrief(run(), library())], {type:'text/markdown'}), 'writing-brief.md', () => showToast('Writing brief saved.')); }
    catch(e){ note = e.message; renderResearch(); }
  }
  function renderResearch(){
    const host = $('researchPanel'); if(!host) return;
    const week = weekNow(), weeks = research.load().weeks; if(!shownWeek || (!weeks[shownWeek] && shownWeek !== week.date)) shownWeek = week.date;
    const r = run(), now = shownWeek === week.date, idea = Q.AREAS[((week.index % Q.AREAS.length) + Q.AREAS.length) % Q.AREAS.length], typed = $('res-area')?.value;
    const names = [...new Set([week.date, ...Object.keys(weeks)])].sort().reverse();
    put(host, h('div', {class:'surface-card dpub-card'}, h('div', {class:'dampy-eyebrow'}, 'Free research helper'), h('h3', {}, 'Topics for the week of ' + shownWeek),
      h('p', {class:'dpub-note'}, 'Looks up Wikipedia, Wikimedia page views and Open Library, with no account, key or cost. Only the subject and topic names are sent.'),
      names.length > 1 ? field('Week', select(names.map(w => [w, w + (w === week.date ? ' (this week)' : '')]), shownWeek, e => { shownWeek = e.target.value; note = ''; armed = ''; renderResearch(); }, {id:'res-week', disabled:running})) : null,
      now ? field('Subject to explore', h('input', {type:'text', id:'res-area', maxlength:'120', autocomplete:'off', value:typed ?? r?.area ?? idea}), 'This week’s suggestion is a starting point, not a measured trend.') : null,
      h('div', {class:'dpub-actions'}, now && button(r ? 'Search again with this subject' : 'Find this week’s topics', () => measure(true), {id:'res-start', disabled:running, class:'gold-btn dpub-btn'}), r && Q.pending(r) ? button('Resume and fetch what’s missing', () => measure(false), {id:'res-resume', disabled:running}) : null),
      h('p', {id:'researchStatus', class:'dpub-status', role:'status'}), note && h('p', {class:'dpub-status dpub-missing', id:'researchNote', role:'status'}, note)),
      r && r.topics.length ? h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Topics and evidence'), topicCards(r)) : null, r && chosenCard(r));
    if(r) progress(r); else say('researchStatus', 'Nothing has been looked up for this week yet.');
  }

  function init(){
    renderNotice(); renderResearch();
    document.addEventListener('visibilitychange', () => { if(!document.hidden) renderNotice(); });
  }
  root.DampyPublishing = {init, renderRoyalty, royaltyBanner, royaltyCsv, royaltySummary, renderSelect, renderNotice, renderResearch, buildStorePackage, measure, loadPlan, downloadBrief};
})(window);
