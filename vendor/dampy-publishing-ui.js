// Screens for the royalty estimator, the KDP Select tracker with other-store packages, the weekly
// research helper and chapter writing. The rules and sums live in dampy-royalty.js, dampy-select.js,
// dampy-research.js, dampy-bookrun.js and dampy-weekly.js. This file only stores entries, draws the panels and calls the page's own
// EPUB, cover, ZIP and save functions.
(function(root){
  'use strict';
  const R = root.DampyRoyalty, S = root.DampySelect, Q = root.DampyResearch, B = root.DampyBookRun, W = root.DampyWeekly;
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
  // save() answers true only when the record is in storage. After a failed save the stored copy is as
  // it was, and the change is only on screen: dirty() is true and a warning stays until it is saved.
  // A step that others build on (an approval, a confirmation, a checkpoint) is taken back with revert().
  const stores = [];
  function store(key, name, blank, clean){
    let raw = null, data = null, unsaved = false, fault = '', alert = '', unread = null;
    const isFull = e => e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22 || e?.code === 1014;
    function load(){
      let now = null; try{ now = localStorage.getItem(key); }catch(e){ return data || (data = blank()); }
      if(data && now === raw && (now !== null || unsaved)) return data;
      const lost = unsaved; raw = now; unsaved = false; unread = null;
      if(lost){ alert = name + ': it was changed in another window. The newer copy is shown, and your unsaved change is not in it.'; showUnsaved(); }
      if(now === null) return data = blank();
      try{ data = clean(JSON.parse(now)); }
      catch(e){ unread = now; keepUnread(); data = blank(); }
      return data;
    }
    // What could not be read is copied aside first. Until that works, nothing is saved over it.
    function keepUnread(){ try{ localStorage.setItem(key + '_unread', JSON.stringify(unread)); unread = null; }catch(e){ /* tried again by save() */ } }
    function save(){
      try{
        if(localStorage.getItem(key) !== raw){ load(); fault = 'it was changed in another window, and the newer copy is shown'; alert = ''; showUnsaved(); return false; }
        if(unread !== null) keepUnread();
        if(unread !== null) throw Object.assign(Error('no room for a copy'), {name:'QuotaExceededError'});
        const next = JSON.stringify(data);
        unsaved = true; localStorage.setItem(key, next);
        if(localStorage.getItem(key) !== next) throw Error('the browser did not keep it');
        raw = next; unsaved = false; fault = alert = ''; showUnsaved();
        return true;
      }catch(e){
        unsaved = true; fault = isFull(e) ? 'storage on this device is full' : 'this browser refused to save it (' + (e?.message || 'unknown error') + ')';
        alert = name + ': the latest change is only on screen, because ' + fault + '.'; showUnsaved();
        return false;
      }
    }
    // Back to what storage holds. carry(new, old) may put typed text back, which then stays unsaved.
    function revert(carry){
      const old = data; data = null; unsaved = false;
      const now = load(); if(carry && carry(now, old)) unsaved = true;
      alert = name + ': the last step was not saved, because ' + fault + '.' + (unsaved ? ' Text you typed is still only on screen.' : ' What was saved before is unchanged.'); showUnsaved();
      return now;
    }
    // True when storage no longer holds what the panel was drawn from.
    function moved(){ try{ return localStorage.getItem(key) !== raw; }catch(e){ return false; } }
    const s = {load, save, revert, moved, dirty:() => unsaved, why:() => fault,
      // Freeing space helps only when the device is full.
      hint:() => /^storage/.test(fault) ? ' Free some space on this device, then try again.' : ' Try again.', alert:() => alert, hush:() => { alert = ''; }};
    stores.push(s); return s;
  }
  // The warning about these records. The app's own storage warning speaks only for the Book plan.
  function showUnsaved(){
    const lines = stores.map(s => s.alert()).filter(Boolean); let host = $('dpubUnsaved');
    if(!lines.length){ if(host) host.remove(); return; }
    if(!document.body) return;
    if(!host){ host = h('div', {id:'dpubUnsaved', class:'dpub-unsaved', role:'alert'}); document.body.appendChild(host); }
    const again = stores.some(s => s.dirty());
    put(host, h('b', {}, 'Not saved'), list(lines), h('div', {class:'dpub-actions'}, again ? button('Try saving again', () => { retrySaves(); }, {id:'dpub-retry'})
      : button('Close', () => { stores.forEach(s => s.hush()); showUnsaved(); }, {id:'dpub-hush'})));
  }
  // Saves what is only on screen. A record that was changed elsewhere meanwhile keeps the newer copy.
  function retrySaves(){
    const due = stores.filter(s => s.dirty()); if(!due.length) return;
    const left = due.filter(s => !s.save()), newer = left.filter(s => !s.dirty());
    showToast(newer.length ? 'Changed in another window meanwhile. The newer copy is shown, and your unsaved change is not in it.' : left.length ? 'Still not saved: ' + left[0].why() + '.' : 'Saved.');
    renderRoyalty(true); renderSelect(true); renderNotice(); renderResearch(); renderHeaderAndBanner();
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
    r.planningMonth = text(x.planningMonth);
    r.indiaFebThroughCutoff = x.indiaFebThroughCutoff === true;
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
  const royalty = store('dampy_royalty_v1', 'Royalty figures', firstRoyalty, cleanRoyalty);
  const kindleSelectNow = () => Boolean(state.pkg.kdpSelect) || S.isActive(record(), S.today());
  function royaltyResult(){
    return R.estimate(royalty.load(), {pages:state.pkg.pages, trim:state.pkg.trim, selectActive:kindleSelectNow(), selectConfirmed:!selects.dirty() && S.isConfirmed(record(), S.today()), selectEstimated:S.enrollment(record(), S.today()) === 'estimated'}, {ads:state.sim.profitAds, other:state.sim.profitCosts, startup:state.sim.profitStartup});
  }
  function editRoyalty(change, redraw){
    if(royalty.moved()){ showToast('These figures changed in another window. The newer copy is shown.'); redraw = true; }
    else{ change(royalty.load()); royalty.save(); }
    renderRoyalty(Boolean(redraw));
    renderHeaderAndBanner();
  }
  const storeOf = s => s.stores[s.market] || (s.stores[s.market] = R.blankStore());

  function royaltyForm(){
    const s = royalty.load(), x = {...R.blankStore(), ...s.stores[s.market]}, cur = R.STORES[s.market].currency, own = s.planning !== cur, sells = k => R.offered(k, s.market);
    // A print price typed here is without tax by its label, so it needs no question later.
    const paper = (label, key, hint) => field(label, number(x[key], e => editRoyalty(r => { storeOf(r)[key] = e.target.value; storeOf(r)[key + 'Net'] = 'yes'; }), {id:'roy-' + key}), hint);
    const ask = ['pb', 'hc'].filter(k => sells(k) && R.unsure(x, k, s.market));
    const gone = [!R.EBOOK[s.market] && 'Kindle eBook', !sells('pb') && 'paperback', !sells('hc') && !R.HC_SOLD[s.market] && 'hardcover'].filter(Boolean);
    const inside = R.EBOOK_TAX[s.market], askEbook = R.unsureEbook(x, s.market), hardcover = !sells('hc') && R.HC_SOLD[s.market];
    const month = s.planningMonth || R.currentPlanningMonth();
    const india = R.indiaDigitalStatus(month, s.indiaFebThroughCutoff);
    const top = (label, key, hint, attrs) => field(label, number(s[key], e => editRoyalty(r => { r[key] = e.target.value; }), {id:'roy-' + key, ...attrs}), hint);
    const mine = (label, key, hint, attrs) => field(label, number(x[key], e => editRoyalty(r => { storeOf(r)[key] = e.target.value; }), {id:'roy-' + key, ...attrs}), hint);
    const date = (label, key) => field(label, h('input', {type:'date', id:'roy-' + key, value:x[key], on:{change:e => editRoyalty(r => { storeOf(r)[key] = e.target.value; })}}));
    const choose = (label, key, options, hint) => field(label, select(options, s[key], e => editRoyalty(r => { r[key] = e.target.value; }), {id:'roy-' + key}), hint);
    return [
      h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'The book'), h('div', {class:'dpub-grid'},
        field('Planning month', h('input', {type:'month', id:'roy-planningMonth', value:month, on:{change:e => editRoyalty(r => { r.planningMonth = e.target.value; r.indiaFebThroughCutoff = false; }, true)}}), 'The month for the sales scenarios. Amazon.in digital sales and India Kindle Unlimited end after 26 February 2027.'),
        top('eBook file size (MB)', 'fileMb', 'Price limits and the delivery cost depend on it.'),
        choose('eBook royalty option', 'option', [['auto', 'Whichever pays more'], ['70', '70%'], ['35', '35%']]),
        choose('In KDP Select?', 'select', [['auto', 'Follow my book'], ['yes', 'Yes'], ['no', 'No']], 'My book now: ' + (kindleSelectNow() ? S.enrollment(record(), S.today()) === 'estimated' ? 'yes, by an estimated date' : 'yes' : 'no') + (R.EBOOK[s.market]?.selectFor70 ? '. For 70% in this store, only a current end date from KDP in the Pipeline tab counts.' : '')),
        top('Print pages', 'pages', 'Blank uses the Book plan: ' + state.pkg.pages, {step:'1', placeholder:String(state.pkg.pages)}),
        choose('Trim size', 'trim', [['', 'Same as the Book plan'], ['regular', 'Regular, up to 6.12 × 9 in'], ['large', 'Large, above that']]),
        choose('Paperback printing', 'pbInk', Object.entries(R.INKS)),
        choose('Hardcover printing', 'hcInk', [['black', R.INKS.black], ['premium', R.INKS.premium]]),
        choose('Show totals in', 'planning', CURRENCIES.map(c => [c, c])),
        top('Your income tax (%)', 'otherTax', 'Optional. Your own assumption, taken off profit.', {max:'100'}),
        h('label', {class:'dpub-tick'}, h('input', {type:'checkbox', id:'roy-publicDomain', checked:s.publicDomain, on:{change:e => editRoyalty(r => { r.publicDomain = e.target.checked; })}}), ' Mostly public domain content (35% only)'))),
      h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Prices and sales, store by store'),
        h('div', {class:'dpub-grid'}, field('Amazon store', select(Object.entries(R.STORES).map(([c, v]) => [c, v.name + ' (' + v.currency + ')' + (s.stores[c] ? ', entered' : '')]), s.market, e => editRoyalty(r => { r.market = e.target.value; }, true), {id:'roy-market'}))),
        s.market === 'IN' ? h('div', {class:'dpub-locked', id:'roy-india-transition'}, h('b', {}, 'India Kindle transition'), h('p', {}, india.reason, ' ', link('Amazon’s notice', R.INDIA_TRANSITION.url)),
          month === '2027-02' ? h('label', {class:'dpub-tick'}, h('input', {type:'checkbox', id:'roy-india-feb-confirm', checked:s.indiaFebThroughCutoff, on:{change:e => editRoyalty(r => { r.indiaFebThroughCutoff = e.target.checked; }, true)}}), ' My February sales and reads cover only activity through 26 February.') : null) : null,
        h('h4', {}, 'List prices in ' + cur), h('div', {class:'dpub-grid'},
          R.EBOOK[s.market] && (inside ? field('Kindle eBook list price, with ' + inside, number(x.ebook, e => editRoyalty(r => { storeOf(r).ebook = e.target.value; storeOf(r).ebookTax = 'yes'; }), {id:'roy-ebook'}), inside[0].toUpperCase() + inside.slice(1) + ' is part of this price, unlike print. Amazon’s price limits use it.') : mine('Kindle eBook', 'ebook')),
          R.EBOOK[s.market] && (inside ? mine(inside[0].toUpperCase() + inside.slice(1) + ' rate inside the eBook price (%)', 'vat', R.TAX_RATES[s.market] ? 'Blank uses ' + R.TAX_RATES[s.market].rate + '%, from Amazon’s page, verified by Dot on ' + R.TAX_RATES[s.market].source.verifiedOn + '. It comes off once.' : 'Your own entry, taken off once before the royalty. Type 0 if none applies.') : mine('Tax inside the eBook price (%)', 'vat', R.EBOOK_OPEN.includes(s.market) ? 'Your own entry. Type 0 if your price has none. Whether Amazon’s limits count tax here isn’t confirmed.' : 'Leave blank if none is included.')),
          sells('pb') && paper('Paperback list price, without tax', 'pb', 'The price you enter in KDP. VAT, GST or JCT is added to it for the customer.'), sells('hc') && paper('Hardcover list price, without tax', 'hc'),
          (sells('pb') || sells('hc')) && mine('VAT, GST or JCT added for the customer (%)', 'printVat', 'Shows what the customer pays, and helps check the eBook’s 70%. The print royalty doesn’t change.')),
        ask.length ? h('div', {class:'dpub-locked', id:'roy-taxAsk'}, h('b', {}, 'Is this saved price without tax?'), h('p', {}, ask.map(k => FORMAT_NAMES[k] + ' ' + R.money(R.num(x[k]), cur)).join(', ') + '. It was saved before this field said “without tax”, so it isn’t counted until you confirm it. Nothing was changed.'),
          h('div', {class:'dpub-actions'}, button('Yes, it is without tax', () => editRoyalty(r => { for(const k of ask) storeOf(r)[k + 'Net'] = 'yes'; }, true), {id:'roy-taxYes'}))) : null,
        askEbook ? h('div', {class:'dpub-locked', id:'roy-ebookAsk'}, h('b', {}, 'Does this saved eBook price include ' + inside + '?'), h('p', {}, R.money(R.num(x.ebook), cur) + ' was saved before this field said so, and it isn’t counted until you confirm it. If it leaves the tax out, type the price with tax instead. Nothing was changed.'),
          h('div', {class:'dpub-actions'}, button('Yes, it includes ' + inside, () => editRoyalty(r => { storeOf(r).ebookTax = 'yes'; }, true), {id:'roy-ebookYes'}))) : null,
        hardcover ? h('div', {id:'roy-hcFacts'}, h('h4', {}, 'Hardcover: no estimate'), list([[h('b', {}, 'Where it is sold: '), hardcover.text], [h('b', {}, 'Printing cost: '), R.noCost('hc', s.market)]])) : null,
        gone.length ? h('p', {class:'dpub-note', id:'roy-gone'}, 'Not available for ' + R.STORES[s.market].name + ': ' + gone.join(', ') + '. Amazon’s pages list no rates for ' + (gone.length > 1 ? 'them' : 'it') + ' here, so nothing is estimated.') : null,
        h('h4', {}, 'Payout per page read'), h('p', {class:'dpub-note'}, 'Your own editable estimate. Amazon sets it every month, and no fixed rate is guaranteed.'), h('div', {class:'dpub-grid'},
          mine('Payout per page (' + cur + ')', 'kenpRate', 'From your own KDP report.'), date('Month it is from', 'kenpDate'),
          mine('Lower payout for the low scenario', 'kenpLow', 'Blank uses the payout above.'), mine('Higher payout for the high scenario', 'kenpHigh', 'Blank uses the payout above.')),
        sells('pb') || sells('hc') ? h('details', {}, h('summary', {}, 'Print: where 60% starts in this store'), list(['pb', 'hc'].filter(k => sells(k) && R.cutFor(k, s.market)).map(k => { const c = R.cutFor(k, s.market), m = v => R.money(v, cur);
          return [FORMAT_NAMES[k] + ': 50% below ' + m(c.from) + ', 60% from ' + m(c.from) + '. ', link('Amazon’s page', c.source.url), ', verified by ' + c.source.verifiedBy + ' on ' + c.source.verifiedOn]; })),
          h('p', {class:'dpub-note'}, 'If Amazon changes a figure, type the new one here. Yours is used instead.'), h('div', {class:'dpub-grid'}, sells('pb') && mine('Paperback: 60% starts at (' + cur + ')', 'pbCut'), sells('hc') && mine('Hardcover: 60% starts at (' + cur + ')', 'hcCut'), date('Date you checked it', 'cutDate'))) : null,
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
        list(Object.values(R.SOURCES).map(x => [link(x.title, x.url), ' · ' + (x.copyDate ? 'copy dated ' + x.copyDate + ', ' : 'copy undated, ') + 'read ' + x.readOn]).concat(R.VERIFIED.map(x => [link(x.title, x.url), ' · verified ' + (x.verifiedBy ? 'by ' + x.verifiedBy + ' ' : '') + 'on ' + x.verifiedOn]))),
        h('h4', {}, 'Not confirmed on an official page'), list(R.MISSING.map(x => [h('b', {}, x.label + '. '), x.why + ' ', link('Open the page', x.url)]), 'dpub-warn'),
        h('p', {class:'dpub-note'}, R.FUND.label + ' for ' + R.FUND.month + ' were ' + R.FUND.amount + ', from Amazon’s page. That is the whole fund, not a rate per page, so no sum here uses it.'),
        h('p', {class:'dpub-note'}, 'Check a price in Amazon’s own calculator before you publish. ', link('KDP print calculator', 'https://kdp.amazon.com/en_US/royalty-calculator')))
    ];
  }
  function unitLine(f, i, cur){
    const m = v => R.money(v, cur), bits = [];
    if(i.unit !== null) bits.push(h('b', {}, f === 'kenp' ? cur + ' ' + i.unit + ' a page' : m(i.unit) + ' a sale'));
    if(i.range && (i.range.low !== i.unit || i.range.high !== i.unit)) bits.push('low ' + i.range.low + ', high ' + i.range.high);
    if(i.rate) bits.push(i.rate + '%' + (i.cutBy === 'you' ? ' (your price point)' : ''));
    if(i.fee) bits.push('delivery ' + m(i.fee));
    if(i.cost) bits.push('printing ' + m(i.cost));
    if(i.customer) bits.push('customer pays about ' + m(i.customer) + ' with tax');
    if(i.min50) bits.push('lowest price before tax ' + m(i.min50) + ' at 50%, ' + m(i.min60) + ' at 60%');
    if(i.at50 !== undefined) bits.push('pays ' + m(i.at50) + ' at 50% or ' + m(i.at60) + ' at 60%');
    if(f === 'ebook' && i.unit !== null && i.why70) bits.push('no 70%: ' + i.why70);
    if(i.check) bits.push(h('span', {class:'dpub-missing'}, i.check));
    if(i.problem) bits.push(h('span', {class:i.missing ? 'dpub-missing' : 'dpub-problem'}, (i.unavailable ? 'Not available: ' : i.missing ? 'Missing: ' : '') + i.problem));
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
      b.start = text(r.start, 10); b.end = text(r.end, 10); b.endFrom = r.endFrom === 'kdp' ? 'kdp' : '';
      if(Number.isInteger(r.remindDays) && r.remindDays >= 1 && r.remindDays <= 60) b.remindDays = r.remindDays;
      if(isObj(r.released) && S.dayNo(r.released.on) !== null) b.released = {basis:text(r.released.basis, 400), on:r.released.on, kind:r.released.kind === 'never' ? 'never' : 'ended'};
      for(const k of WIDE) if(isObj(r.wide) && text(r.wide[k], 300)) b.wide[k] = text(r.wide[k], 300);
      out.books[S.titleKey(b.title)] = b;
    }
    return out;
  }
  const selects = store('dampy_kdp_select_v1', 'KDP Select record', () => ({v:1, books:{}}), cleanSelect);
  const record = () => selects.load().books[S.titleKey(state.pkg.title)] || S.blankRecord(state.pkg.title);
  const planNow = () => ({title:state.pkg.title, selectInPlan:Boolean(state.pkg.kdpSelect), selectIntent:Boolean($('pubSelectIntent')?.checked)});
  // strict: the step counts only once it is saved, so a failed save takes it back.
  function editRecord(change, redraw, strict){
    const key = S.titleKey(state.pkg.title), moved = selects.moved(), all = selects.load();
    if(!key){ showToast('Give the book a title first.'); return; }
    const r = all.books[key] || S.blankRecord(state.pkg.title);
    if(moved){ showToast('This record changed in another window. The newer copy is shown.'); redraw = true; }
    else{
      const had = all.books[key]; all.books[key] = change({...r, wide:{...r.wide}});
      if(!selects.save() && strict && selects.dirty()){ showToast('Not saved, so nothing was changed: ' + selects.why() + '.'); selects.revert((now, old) => { if(had && JSON.stringify(now.books[key]) !== JSON.stringify(had)){ now.books = {...old.books, [key]:had}; return true; } }); redraw = true; }
    }
    renderSelect(redraw); renderNotice(); renderHeaderAndBanner();
  }
  // Why other-store files must not be made. An answer that isn't saved could be gone tomorrow, so it opens nothing.
  const lockedBy = () => [...(selects.dirty() ? ['Your latest KDP Select change isn’t saved: ' + selects.why() + '.' + selects.hint()] : []), ...S.guard(record(), S.today(), planNow())];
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
        const moved = selects.save(); if(!moved && selects.dirty()) selects.revert();
        renderSelect(true); renderNotice(); showToast(moved ? 'Dates moved to the new title. Confirm the enrollment again before exporting.' : 'The dates were not moved: ' + selects.why() + '.');
      }, {id:'sel-rename'})) : null,
      h('div', {class:'dpub-grid'},
        field('Has this eBook been in KDP Select?', select([['unset', 'Not answered'], ['never', 'Never enrolled'], ['enrolled', 'Enrolled now or before']], r.status, e => editRecord(x => ({...x, status:e.target.value, released:null}), true), {id:'sel-status'})),
        r.status === 'enrolled' && [
          field('Latest term started', h('input', {type:'date', id:'sel-start', value:r.start, on:{change:e => {
            const start = e.target.value, was = record(), end = was.endFrom !== 'kdp' ? S.addDays(start, S.TERM_DAYS) : was.end;
            setDates({start, end}); $('sel-end').value = record().end;
          }}})),
          field('Term ends', h('input', {type:'date', id:'sel-end', value:r.end, on:{change:e => setDates({end:e.target.value, endFrom:'kdp'})}}), 'Copy the end date your KDP Bookshelf shows. Until you do, it is worked out as the start plus 90 days.'),
          field('Automatic renewal in KDP', select([['unsure', 'Not sure'], ['on', 'On'], ['off', 'Off']], r.autoRenew, e => setDates({autoRenew:e.target.value}), {id:'sel-autoRenew'}), 'It renews by itself unless you switch it off in KDP.'),
          field('Remind me this many days before', number(r.remindDays, e => { const n = Number(e.target.value); if(Number.isInteger(n) && n >= 1 && n <= 60) editRecord(x => ({...x, remindDays:n})); }, {id:'sel-remindDays', step:'1', min:'1', max:'60'}))]),
      h('div', {id:'selectStatus', 'aria-live':'polite'}),
      others.length ? [h('h4', {}, 'Other books you track'), list(others.map(b => b.title + ': ' + (b.status === 'enrolled' ? 'term ends ' + (b.end || 'not entered') : b.status === 'never' ? 'never enrolled' : 'not answered')))] : null);
  }
  function selectStatus(){
    const r = record(), now = S.today(), p = S.phase(r, now), info = {
      unknown:'Answer the question above to start.', never:'Marked as never enrolled.', dates:'Enter the date the term started.', scheduled:'The term starts on ' + r.start + '.',
      active:'Day ' + p.day + ' of the term. It ends on ' + p.end + ', and the reminder starts on ' + p.remindOn + '.',
      due:'The term ends on ' + p.end + ', in ' + p.left + ' day' + (p.left === 1 ? '' : 's') + '. Decide on renewal in KDP before then.',
      renewed:'The end date has passed and the eBook may have renewed. Check your KDP Bookshelf.', over:'The end date has passed with renewal marked as off. Check your KDP Bookshelf.'}[p.id];
    const enrolled = r.status === 'enrolled' && !['dates', 'unknown'].includes(p.id);
    return [h('p', {class:'dpub-status'}, info),
      p.expected && h('p', {class:'dpub-note'}, 'This is the next term, worked out because you marked renewal as on. Check it against your KDP Bookshelf. Until you confirm it, it counts as an estimate.'),
      enrolled && !p.expected && r.endFrom !== 'kdp' && h('p', {class:'dpub-note dpub-missing', id:'sel-estimate'}, 'The end date is worked out, not copied from KDP, so it counts as an estimate. Enter the date KDP shows, or confirm this one if it is the same.'),
      enrolled && h('div', {class:'dpub-actions'}, ['active', 'due'].includes(p.id) && !S.isConfirmed(r, now) && button('My KDP Bookshelf shows ' + p.end, () => editRecord(x => ({...x, start:p.start, end:p.end, endFrom:'kdp', released:null}), true, true), {id:'sel-copied'}), button('Download the calendar reminder', () => {
        try{ saveBlob(new Blob([S.calendar(record())], {type:'text/calendar'}), 'kdp-select-reminder.ics', () => showToast('Open the file to add it to your calendar.')); }
        catch(e){ showToast(e.message); }
      }, {id:'sel-calendar'}), ['due', 'renewed'].includes(p.id) && button('It renewed: start the next 90 days', () => { const at = S.phase(record(), S.today()); setDates({start:at.end, end:S.addDays(at.end, S.TERM_DAYS), endFrom:''}); renderSelect(true); }, {id:'sel-renewed'})),
      enrolled && h('p', {class:'dpub-note'}, 'DAMPY can only remind you while it is open: the notice shows at the top of every tab. When it is closed, nothing reaches you unless you add the calendar file, because then your phone’s own calendar alerts you.'),
      h('details', {}, h('summary', {}, 'Renewal rules used'), h('p', {class:'dpub-note'}, S.RULES.text + ' ' + S.RULES.open), list(S.RULES.sources.map(x => [link(x.title, x.url), ' · verified by ' + S.RULES.verifiedBy + ' on ' + S.RULES.verifiedOn])))];
  }
  function guardBox(){
    const r = record(), now = S.today(), why = lockedBy(), p = S.phase(r, now), name = '“' + state.pkg.title + '”';
    const ready = why.length === 1 && /^Confirm /.test(why[0]), box = h('input', {type:'checkbox', id:'sel-confirm'});
    return h('div', {class:why.length ? 'dpub-locked' : 'dpub-open', id:'selectGuard'}, h('b', {}, why.length ? 'Other-store files are locked' : 'Other-store files are unlocked'),
      why.length ? list(why) : h('p', {}, 'You confirmed on ' + r.released.on + ' that this eBook ' + (r.released.kind === 'never' ? 'was never enrolled.' : 'is no longer enrolled.')),
      ready && [h('label', {class:'dpub-tick'}, box, ' ' + (p.id === 'never' ? name + ' has never been enrolled in KDP Select.' : 'I looked in my KDP Bookshelf today and ' + name + ' is no longer enrolled in KDP Select.')),
        h('div', {class:'dpub-actions'}, button('Confirm', () => {
          try{ const next = S.release(record(), S.today(), box.checked); editRecord(() => next, false, true); }catch(e){ showToast(e.message); }
        }, {id:'sel-release', class:'gold-btn dpub-btn'}))],
      !why.length && h('div', {class:'dpub-actions'}, button('Lock again', () => editRecord(x => ({...x, released:null})), {id:'sel-lock'})));
  }
  function details(r){
    const p = state.pkg, w = r.wide;
    return {title:p.title, subtitle:p.subtitle, author:p.author, description:$('pubStoryDescription').value.trim() || String(p.description || '').trim(), categories:p.categories.filter(Boolean),
      language:w.language || '', publisher:w.publisher || '', date:w.date || '', isbn:w.isbn || '', printIsbn:w.printIsbn || '', series:w.series || '', seriesNo:w.seriesNo || '', price:w.price || '', territories:w.territories || '', drm:w.drm || '', aiGenerated:w.ai === 'yes' || aiRecorded(), aiRecorded:aiRecorded(), bookId:w.bookId || ''};
  }
  const plateSizes = plates => plates.map(a => { const s = Math.min(1, 1280 / Math.max(a.width, a.height)); return {width:Math.round(a.width * s), height:Math.round(a.height * s)}; });
  function wideForm(){
    const w = record().wide, put1 = (label, key, hint, attrs) => field(label, h('input', {type:'text', id:'wide-' + key, autocomplete:'off', maxlength:'300', ...attrs, value:w[key] || '', on:{change:e => editRecord(x => { x.wide[key] = e.target.value.trim(); return x; })}}), hint);
    return h('div', {class:'surface-card dpub-card'}, h('div', {class:'dampy-eyebrow'}, 'Other stores'), h('h3', {}, 'Google Play Books, Kobo and Apple Books'),
      h('p', {class:'dpub-note'}, 'KDP Select asks for the eBook to be sold only on Amazon, so these files stay locked until you confirm it is free of it. A passed end date doesn’t unlock them, because the enrollment renews by itself. Paperback and hardcover aren’t affected.'),
      h('div', {id:'selectGuardHost'}),
      h('h4', {}, 'Details the stores ask for'), h('p', {class:'dpub-note'}, 'Title, author, categories, description, cover and text come from Book plan and Production.'),
      h('div', {class:'dpub-grid'}, put1('Language code', 'language', 'For example en, bn or hi.', {maxlength:'12'}), put1('Publisher', 'publisher', 'Your own name is fine if you self-publish.'), put1('Publication date', 'date', '', {type:'date'}),
        put1('eBook ISBN', 'isbn', 'Optional. It can’t be the print ISBN.'), put1('Print ISBN', 'printIsbn', 'Optional, only to check the two differ.'), put1('Series', 'series'), put1('Number in the series', 'seriesNo'),
        put1('Price and currency', 'price'), put1('Territories you hold rights for', 'territories'),
        field('Copy protection (DRM)', select([['', 'Not decided'], ['Yes', 'Yes'], ['No', 'No']], w.drm || '', e => editRecord(x => { x.wide.drm = e.target.value; return x; }), {id:'wide-drm'})),
        field('AI-generated text, pictures or translation?', select([['', 'Not recorded'], ['yes', 'Yes'], ['no', 'No']], w.ai || '', e => editRecord(x => { x.wide.ai = e.target.value; return x; }), {id:'wide-ai'}), aiRecorded() ? 'DAMPY recorded AI-generated text in this book, so the files say yes.' : '')),
      h('div', {id:'wideStores'}), h('p', {id:'wideStatus', class:'dpub-status', role:'status'}));
  }
  function wideStores(){
    const r = record(), locked = lockedBy().length > 0, p = pubReadInputs(), m = details(r);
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
    const why = lockedBy();
    if(why.length) throw Error(why.join(' '));
  }
  async function buildStorePackage(id){
    mayExport();
    if(!record().wide.bookId) editRecord(x => { x.wide.bookId = 'urn:uuid:' + root.crypto.randomUUID(); return x; }, false, true);
    if(!record().wide.bookId) throw Error('The book’s lasting identifier could not be saved: ' + selects.why() + '.' + selects.hint());
    const r = record(), m = details(r), p = pubReadInputs(), plates = pubSelectEpubPlates(p);
    let art = null;
    if(pubCoverDataUrl){ art = new Image(); await new Promise((ok, no) => { art.onload = ok; art.onerror = () => no(Error('Cover artwork could not be read.')); art.src = pubCoverDataUrl; }); }
    const cover = pubCanvasJpeg(pubDrawCover(1600, 2560, art, true, Boolean(p.coverPassthrough)));
    const checked = S.check(id, m, {text:p.manuscript, cover:{width:1600, height:2560, bytes:cover.length}, images:plateSizes(plates)});
    if(checked.errors.length) throw Error(checked.errors.join(' '));
    const credit = pubCoverCredit(); if(credit.status === 'missing') checked.warnings.push('The cover picture’s credit is missing: ' + credit.missing.join(', ') + '.');
    if(!art) checked.warnings.push('No cover artwork is imported, so the cover is a plain title card.');
    const map = p.placementMapRaw && plates.length ? pubParsePlacementMap(p.placementMapRaw, plates.length, pubSplitChapters(p.manuscript).length) : null;
    const kindle = await pubBuildEpub(p.manuscript, cover, plates, p.references, false, map, p.coverCredit);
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
      b.topics.forEach(t => { if(!Array.isArray(t.leads)) delete t.leads; if(!isObj(t.ids)) delete t.ids;
        if(!isObj(t.article) || !Array.isArray(t.article.notes)) delete t.article; else t.article.notes = t.article.notes.filter(n => isObj(n) && typeof n.text === 'string' && typeof n.lead === 'string'); });
      b.seo = W.cleanSeo(r.seo); b.outline.ai = r.outline.ai === true || r.outline.origin === 'built-in AI';
      if(!isObj(b.found)) b.found = {}; if(!Array.isArray(b.areas)) b.areas = [];
      weeks[w] = b;
    }
    return {v:1, auto:x.auto !== false, weeks:Q.trimWeeks(weeks, weekNow().date), undo:isObj(x.undo) && isObj(x.undo.pkg) && Array.isArray(x.undo.added) ? x.undo : null};
  }
  const research = store('dampy_research_v1', 'Research', () => ({v:1, auto:true, weeks:{}, undo:null}), cleanResearch);
  const book = store('dampy_book_run_v1', 'Book draft', () => ({v:1, run:null}), x => { must(x); return {v:1, run:x.run ? B.restore(x.run) : null}; });
  const weekNow = () => dampyWeekStamp();
  const AUTO_WAIT = 3600000; // an unfinished weekly run is tried again after an hour, never in a loop
  let current = null, stopAt = 0, background = false, lastReport = null, latestRunToken = 0, runSeq = 0, aiNow = 'checking'; // one run at a time in this window
  const runReports = new Map(), latestTokenById = new Map();
  let shownWeek = '', running = false, armed = '', note = '', writing = false, stopWriting = false, failedAt = 0;
  const run = () => research.load().weeks[shownWeek] || null;
  const library = () => state.sources.filter(s => s.included && s.custom);
  // The user's own words, compared on this device only, so that none of them is sent as a subject.
  const ownWords = () => ({titles:[state.pkg.title, state.pkg.subtitle, ...Object.values(selects.load().books).flatMap(b => [b.title, b.wide.series]), book.load().run?.title].filter(Boolean), text:$('pubManuscript')?.value || ''});
  // Numbers given to new sources are saved at once, because an outline refers to them.
  function sourcesNow(r, lib){
    const t = r.topics[r.chosen], had = Object.keys(t?.ids || {}).length, found = Q.sources(r, lib);
    if(t && Object.keys(t.ids).length !== had && !research.moved()) research.save();
    return found;
  }
  function editRun(change, redraw){
    if(research.moved()){ showToast('This research changed in another window. The newer copy is shown.'); return renderResearch(); }
    const r = run(); if(!r) return;
    change(r); r.updatedAt = new Date().toISOString(); const saved = research.save();
    if(redraw !== false) renderResearch();
    return saved;
  }
  // Text the user typed is carried over when a failed step is taken back.
  function keepTyped(now, old){
    let kept = false;
    for(const [w, r] of Object.entries(old?.weeks || {})){
      const x = now.weeks[w]; if(!x || x.startedAt !== r.startedAt) continue;
      if(x.outline.text !== r.outline.text){ x.outline = r.outline; kept = true; }
      if((x.observed || '') !== (r.observed || '')){ x.observed = r.observed; x.observedAt = r.observedAt; kept = true; }
      if(r.seo && JSON.stringify({...r.seo, use:false}) !== JSON.stringify({...x.seo, use:false})){ x.seo = {...r.seo, use:false}; kept = true; }
    }
    return kept;
  }
  const undoStep = () => { if(research.dirty()) research.revert(keepTyped); };
  // Later steps build on the approved outline, so they wait until it is really saved.
  function mustBeSaved(){ if(research.dirty()) throw Error('Your latest research change isn’t saved: ' + research.why() + '.' + research.hint()); }
  async function fetchJson(url){
    if(!Q.HOSTS.some(x => url.startsWith(x + '/'))) throw Error('Unexpected address.');
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
    try{
      const answer = await fetch(url, {headers:{Accept:'application/json'}, credentials:'omit', signal:stop.signal});
      if(!answer.ok) throw Object.assign(Error('Status ' + answer.status), {status:answer.status});
      return await answer.json();
    }finally{ clearTimeout(timer); }
  }
  // ---- One job a week, one window at a time ----
  const LOCK = 'dampy-weekly-research', pause = ms => new Promise(ok => setTimeout(ok, ms));
  const lease = W.lease({getItem:k => localStorage.getItem(k), setItem:(k, v) => localStorage.setItem(k, v), removeItem:k => localStorage.removeItem(k)}, 'dpub_weekly_lease', root.crypto?.randomUUID?.() || String(Math.random()), () => Date.now(), pause);
  let leased = false;
  // Answers null when another window has the job. The browser frees its lock when a window closes or crashes.
  async function alone(work){
    if(root.navigator.locks?.request) return root.navigator.locks.request(LOCK, {ifAvailable:true}, held => held ? work() : null);
    if(!await lease.take()) return null;
    leased = true;
    try{ return await work(); }finally{ leased = false; lease.drop(); }
  }
  const dueNow = () => W.due(research.load(), weekNow().date, Date.now(), root.navigator.onLine !== false);
  // Starts or resumes this week by itself: when DAMPY opens, comes back to the screen or gets a
  // connection. Nothing runs while it is closed.
  async function autoWeek(){
    if(running || document.hidden || research.dirty() || Date.now() - failedAt < AUTO_WAIT || !dueNow().due) return;
    const out = await measure(false, weekNow().date, {auto:true});
    // A window that crashed can leave its lease behind, so look again once that has run out.
    if(out?.outcome === 'busy' && lease.left()) root.setTimeout(() => void autoWeek(), lease.left() + 50);
  }
  // For a scheduler outside the page, such as Android’s. Does the same single run, also while the page is
  // hidden, and stops in front of everything that needs the person: it never approves, writes chapters,
  // loads the Book plan or makes files. Answers plain data carrying its own runId, also kept per runId
  // and for lastRun() (cleared synchronously when a new run starts so polling cannot see a prior report).
  function makeRunId(options){
    const raw = typeof options?.runId === 'string' ? options.runId.trim() : '';
    return raw ? raw.slice(0, 120) : 'run-' + (++runSeq);
  }
  function rememberRun(id, token, report){
    const copy = JSON.parse(JSON.stringify({...report, runId:id}));
    if(latestTokenById.get(id) === token){
      runReports.set(id, copy);
      while(runReports.size > 20){
        const oldest = runReports.keys().next().value;
        runReports.delete(oldest);
        latestTokenById.delete(oldest);
      }
    }
    if(latestRunToken === token) lastReport = copy;
    return copy;
  }
  async function runDue(options){
    const id = makeRunId(options), token = ++runSeq;
    latestRunToken = token;
    latestTokenById.set(id, token);
    runReports.delete(id);
    lastReport = null;
    const max = Math.min(3600000, Math.max(5000, Number(options?.maxMs) || 480000)), d = dueNow();
    let out;
    try{
      if(current){ stopAt = Date.now() + max; background = true; out = await current; }
      else if(running || writing) out = W.report('busy', d.week, research.load().weeks[d.week] || null);
      else if(!d.due) out = W.report(d.reason, d.week, research.load().weeks[d.week] || null, {retryAfterMs:d.retryAfterMs});
      else out = await measure(false, d.week, {auto:true, background:true, until:Date.now() + max});
    }catch(e){
      if(latestRunToken === token) lastReport = null;
      throw e;
    }
    if(!out) out = W.report('failed', d.week, research.load().weeks[d.week] || null);
    return rememberRun(id, token, out);
  }
  const dueStatus = () => JSON.parse(JSON.stringify({v:W.VERSION, ...dueNow(), running}));
  const runResult = runId => {
    const key = typeof runId === 'string' ? runId.trim().slice(0, 120) : '';
    const hit = key ? runReports.get(key) : null;
    return hit ? JSON.parse(JSON.stringify(hit)) : null;
  };
  const lastRun = runId => (runId !== undefined && runId !== null) ? runResult(runId) : (lastReport && JSON.parse(JSON.stringify(lastReport)));

  // An outline made here from the cited notes, without AI. It never replaces text that is already there.
  function draftFromNotes(x){
    const text = x.outline.text.trim() ? '' : W.draftOutline(x, library()); if(!text) return false;
    const before = x.outline; Q.setOutline(x, text, 'notes'); x.updatedAt = new Date().toISOString();
    if(research.save()) return true;
    if(research.dirty()){ x.outline = before; note = 'The outline from the notes was not saved: ' + research.why() + '.' + research.hint(); undoStep(); }
    return false;
  }
  // After a run that no source cut short: suggest the best supported topic, then draft an outline with a
  // free AI where one is ready, or from the notes.
  async function suggest(r){
    const i = Q.recommend(r);
    if(r.chosen === null && i !== null && !r.halted){ r.chosen = i; r.suggested = i; if(!research.save()){ note = 'The suggested topic was not saved: ' + research.why() + '.' + research.hint(); return undoStep(); } }
    if(r.chosen === null || r.outline.text.trim() || Q.pending(r)) return;
    if(!background && r.chosen === r.suggested && r.week === shownWeek && await W.aiState(root.LanguageModel) === 'available') await localAi();
    const x = research.load().weeks[r.week];
    if(x && x.startedAt === r.startedAt && x.chosen !== null && draftFromNotes(x) && note) note += ' An outline was drafted from the cited notes instead.';
  }
  function measure(fresh, only, options){
    if(running) return current || Promise.resolve(null);
    const work = go(fresh, only, options || {}); if(!running) return work;
    current = work.finally(() => { current = null; }); return current;
  }
  async function go(fresh, only, options){
    const area = ($('res-area')?.value || '').trim(), old = run(), week = only || (fresh ? weekNow().date : shownWeek), answer = outcome => W.report(outcome, week, research.load().weeks[week] || null);
    if(research.dirty() && !research.save()){ note = 'Nothing was looked up, because your latest change isn’t saved: ' + research.why() + '.' + research.hint(); renderResearch(); return answer('storage'); }
    if(fresh){
      const bad = Q.subjectProblem(area, ownWords());
      if(bad){ note = bad; renderResearch(); return null; }
      if(old && (old.outline.text || old.chosen !== null) && armed !== area){ armed = area; note = 'This replaces this week’s topics and outline. Press again to go ahead.'; renderResearch(); return null; }
    }
    running = true; stopAt = options.until || 0; background = Boolean(options.background); armed = ''; note = ''; renderResearch();
    let out = null, r = null;
    try{
      out = await alone(async () => {
        // Looked at again inside the lock, because another window may have finished the week meanwhile.
        if(options.auto){ const d = dueNow(); if(!d.due) return answer(d.reason); if(d.week !== week) return answer('changed'); }
        const all = research.load();
        if(fresh || !all.weeks[week]){
          if(!fresh && !options.auto && !options.create) return answer('changed');
          all.weeks[week] = Q.newRun(week, fresh ? area : Q.areasFor(Math.floor(Date.parse(week + 'T00:00:00Z') / 604800000)), new Date().toISOString()); all.weeks = Q.trimWeeks(all.weeks, week);
          if(!research.save()){ failedAt = Date.now(); note = 'Nothing was looked up, because the new search could not be saved: ' + research.why() + '.' + research.hint(); undoStep(); return answer('storage'); }
        }
        if(fresh || !shownWeek || !all.weeks[shownWeek]) shownWeek = week;
        r = all.weeks[week]; renderResearch();
        return answer(await collect(all, r));
      });
      if(!out){ out = answer('busy'); if(!options.auto) note = 'Another DAMPY window is doing this week’s research, so nothing was started here. Its steps show here once they are saved.'; }
    }catch(e){ note = 'The research stopped: ' + e.message + ' What was saved is still here.'; out = answer('failed'); }
    running = false;
    if(r && ['finished', 'quota', 'time'].includes(out.outcome)){ await suggest(r); out = answer(out.outcome); }
    background = false; stopAt = 0; renderResearch();
    return out;
  }
  // The look-ups of one record. Answers how they ended.
  async function collect(all, r){
    const seen = Object.values(all.weeks).filter(x => x !== r).flatMap(x => x.topics.map(t => t.title));
    let stopped = '';
    await Q.measure(r, {fetchJson, seen, now:() => Date.now(), pause, readArticle:html => W.readArticle(new DOMParser().parseFromString(html, 'text/html')), save(){
      // Stop if a restore, another tab or a new search replaced the record being filled, or if it can't be saved.
      if(research.load() !== all || all.weeks[r.week] !== r || (leased && !lease.renew())){ stopped = 'moved'; return false; }
      if(!research.save()){ stopped = research.dirty() ? 'failed' : 'moved'; return false; }
      progress(r);
      if(stopAt && Date.now() >= stopAt && Q.pending(r)){ stopped = 'time'; return false; }
      return true;
    }});
    if(stopped === 'moved'){ note = 'The research was changed elsewhere, so this run stopped.'; return 'changed'; }
    if(stopped === 'time') return 'time';
    if(stopped || research.dirty()){ failedAt = Date.now(); note = 'The research stopped, because the last step could not be saved: ' + research.why() + '. The steps before it are kept.' + research.hint(); undoStep(); return 'storage'; }
    return !r.topics.length ? /no matching articles/.test(r.problem) ? 'empty' : 'quota' : Q.pending(r) ? 'quota' : 'finished';
  }
  function progress(r){
    if(r.week !== shownWeek) return;
    const left = Q.pending(r), all = r.topics.length * Object.keys(Q.METRICS).length;
    say('researchStatus', running ? (r.stage === 'discover' ? 'Looking for topics…' : left && r.topics.every(t => Object.keys(Q.METRICS).every(k => t.evidence[k])) ? 'Checking sources: ' + left + ' to go. Each step is saved.' : 'Measuring: ' + Math.max(0, all - left) + ' of ' + all + ' figures. Each step is saved.')
      : r.problem || (left ? 'Some figures or source checks are missing. Resume to fetch the rest.' : 'All free figures were measured and the best topics’ sources were checked.' + (r.topics.length && Q.recommend(r) === null ? ' No topic has two confirmed sources from different sites yet, so none is suggested.' : '')));
  }
  const day = iso => String(iso || '').slice(0, 10);
  function evidence(t){
    const market = $('launchMarket')?.value || 'US', q = encodeURIComponent(t.title);
    return [h('ul', {class:'dpub-list'}, Object.entries(Q.METRICS).map(([k, m]) => { const e = t.evidence[k];
      return h('li', {}, h('span', {class:'dpub-k'}, m.label + ': '), Q.isDone(e) ? [e.detail + ' · ', link(e.source, e.url), ', ' + day(e.at)] : h('span', {class:'dpub-missing'}, 'Unmeasured' + (e ? ': ' + e.reason + ' (' + day(e.at) + ')' : '')));
    }), Q.NEVER_MEASURED.map(x => h('li', {}, h('span', {class:'dpub-k'}, x + ': '), h('span', {class:'dpub-missing'}, 'Unmeasured: no free official source')))),
      t.leads?.some(l => l.check) ? h('details', {}, h('summary', {}, 'Sources looked up: ' + Q.confirmed(t).length + ' of ' + t.leads.filter(l => l.check).length + ' confirmed'), list(t.leads.filter(l => l.check).map(l => l.check.status === 'confirmed' ? [link(l.check.title, l.url), ' · ' + [l.check.where, l.check.year].filter(Boolean).join(', ') + ', record confirmed ' + day(l.check.at)] : [link(l.doi || l.host, l.url), ' · ', h('span', {class:'dpub-missing'}, 'Not confirmed: ' + l.check.reason)])),
        h('p', {class:'dpub-note'}, 'Confirmed means that the page or DOI exists, is the work the link names, and mentions the topic or the claim it is cited for. It doesn’t mean its claims were checked.')) : null,
      h('p', {class:'dpub-note'}, 'Look yourself: ', link('Amazon listings', 'https://' + launchStoreHost(market) + '/s?i=digital-text&k=' + q), ' ', link('Google Trends', launchTrendsUrl(market, q)))];
  }
  function topicCards(r){
    const best = Q.recommend(r);
    return Q.rank(r.topics).map(({i, score, parts}, n) => { const t = r.topics[i], on = r.chosen === i;
      return h('div', {class:'dpub-store' + (on ? ' dpub-on' : '')}, h('h4', {}, score === null ? '' : (n + 1) + '. ', link(t.title, t.url)), i === best ? h('p', {class:'dpub-status'}, 'Suggested: the best-ranked topic' + (Q.figuresLeft(r) ? ' measured so far' : '') + ' with two confirmed sources from different sites.') : null,
        h('p', {class:'dpub-note'}, score === null ? 'Not ranked: figures are missing.' : 'Sorting score ' + score + ' of 100, from the measured figures below only: ' + parts.map(p => p.name + ' ' + p.points + ' of ' + p.max).join(', ') + '.'), evidence(t),
        h('div', {class:'dpub-actions'}, button(on ? 'Chosen' : 'Choose this topic', () => chooseTopic(i), {disabled:running || on, 'data-res-choose':String(i)})));
    });
  }
  // An outline belongs to its topic, so changing the topic asks first and then keeps the text for editing.
  function chooseTopic(i){
    const r = run(); if(!r) return;
    if(r.outline.text.trim() && armed !== 'topic' + i){ armed = 'topic' + i; note = 'You have an outline for ' + (r.topics[r.chosen]?.title || 'another topic') + '. Press again to switch. The text stays, but it needs approving again and its source numbers belong to the old topic.'; return renderResearch(); }
    armed = ''; note = '';
    const was = {chosen:r.chosen, approval:r.outline.approval};
    if(editRun(x => { x.chosen = i; x.outline.approval = null; }, false) === false && research.dirty()){ r.chosen = was.chosen; r.outline.approval = was.approval; note = 'The topic was not changed, because it could not be saved: ' + research.why() + '.' + research.hint(); undoStep(); }
    // A topic chosen by hand still needs its sources and notes.
    else if(r.chosen === i && Q.notesTarget(r) !== null && root.navigator.onLine !== false) return void measure(false, shownWeek);
    renderResearch();
  }
  function outlineCheck(r){
    const c = Q.checkOutline(r, library()), ok = Q.isApproved(r), box = h('input', {type:'checkbox', id:'res-read'});
    const all = research.load();
    return [c.errors.length ? [h('b', {}, 'Fix before approving'), list(c.errors, 'dpub-warn')] : null, c.warnings.length ? [h('b', {}, 'Worth a look'), list(c.warnings)] : null,
      h('div', {class:ok ? 'dpub-open' : 'dpub-locked', id:'researchApproval'}, h('b', {}, ok ? 'You approved this outline on ' + day(r.outline.approval.at) : 'Book steps are locked until you approve the outline'),
        !ok && !c.errors.length && [h('p', {class:'dpub-note'}, 'You are approving “' + c.outline.title + '”: ' + c.outline.chapters.length + ' chapters, ' + c.outline.chapters.filter(x => x.sound).length + ' with a credible source. Chapters without one can’t be written until you add it.'), h('label', {class:'dpub-tick'}, box, ' I read this outline and want a book built from it.'), h('div', {class:'dpub-actions'}, button('Approve the outline', () => {
          try{
            const x = run(), before = x.outline.approval; Q.approve(x, library(), box.checked, new Date().toISOString());
            // An approval that isn't stored would be gone after a restart, while the book went on.
            if(editRun(() => {}, false) === false && research.dirty()){ x.outline.approval = before; note = 'The approval was not saved, so the book steps stay locked: ' + research.why() + '.' + research.hint(); undoStep(); }
            else note = '';
            renderResearch();
          }catch(e){ showToast(e.message); }
        }, {id:'res-approve', class:'gold-btn dpub-btn'}))],
        h('div', {class:'dpub-actions'}, button('Load into Book plan', loadPlan, {id:'res-load', disabled:!ok || research.dirty()}), button('Download the writing brief', downloadBrief, {id:'res-brief', disabled:!ok || research.dirty()}),
          all.undo && button('Undo the last load', undoPlan, {id:'res-undo'})))];
  }
  function chosenCard(r){
    const t = r.topics[r.chosen]; if(!t) return null;
    const lib = library(), sources = sourcesNow(r, lib), area = h('textarea', {id:'res-outline', rows:'14', maxlength:'12000', value:r.outline.text, on:{input:e => { editRun(x => Q.setOutline(x, e.target.value, 'typed'), false); put($('researchCheck'), outlineCheck(run())); put($('seoCard'), seoCard(run())); renderWeekly(); }}});
    const fill = (value, origin) => { if(r.outline.text.trim() && armed !== origin){ armed = origin; note = 'This replaces the outline you have. Press again to go ahead.'; return renderResearch(); } armed = ''; note = ''; editRun(x => Q.setOutline(x, value, origin)); };
    return h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Outline for ' + t.title),
      h('h4', {}, 'Sources to start from'), h('p', {class:'dpub-note'}, 'The label judges what kind of site it is, not whether the page is right. Add your own in the Sources tab.'),
      list(sources.map(s => [h('b', {}, s.id + ' '), link(s.title, s.url), ' · ' + (s.check ? 'Record confirmed: read it before citing' : Q.LEVEL[s.level] + ': ' + s.why)])),
      notesList(r, lib),
      field('What you saw yourself on Amazon or Google (optional)', h('textarea', {id:'res-observed', rows:'3', maxlength:'2000', value:r.observed || '', on:{change:e => editRun(x => { x.observed = e.target.value.slice(0, 2000); x.observedAt = new Date().toISOString(); })}}), r.observed ? 'Your own note, saved ' + day(r.observedAt) + '. It isn’t counted as measured.' : 'Kept as your own note, not as a measured figure.'),
      h('div', {class:'dpub-actions'}, button('Draft from the cited notes, without AI', () => fill(W.draftOutline(run(), lib), 'notes'), {id:'res-draft', disabled:running || !W.usable(t).length}), button('Start from a blank outline', () => fill(Q.blankOutline(t), 'blank'), {id:'res-blank'}), button('Copy a prompt for your own AI', () => copyText(Q.prompt(run(), lib, W.noteLines(run(), lib)), 'Outline prompt'), {id:'res-prompt'}),
        button('Try the browser’s built-in AI', localAi, {id:'res-ai', disabled:running})),
      r.outline.origin === 'notes' && r.outline.text ? h('p', {class:'dpub-status', id:'res-origin'}, 'Made without AI: this follows the article’s sections that have cited notes. Rename and reorder the chapters in your own words before you approve it.') : null,
      h('p', {class:'dpub-note'}, 'DAMPY has no paid AI. The built-in AI is free and stays on this device, where the browser has it. Otherwise paste an answer below or write your own.'),
      field('Outline', area, 'One line each: Title, Subtitle, Angle, then “Chapter 1: name | what it covers | S1, S2”.'), h('div', {id:'researchCheck', 'aria-live':'polite'}, outlineCheck(r)), h('div', {id:'seoCard'}, seoCard(r)));
  }
  function notesList(r, lib){
    const t = r.topics[r.chosen], good = W.notes(r, lib), left = W.rest(t), a = t.article;
    return h('div', {id:'res-notes'}, h('h4', {}, 'Source notes'), good.length ? h('p', {class:'dpub-note'}, 'Sentences quoted from ', link('this version of the Wikipedia article', a.url), ', read ' + day(a.at) + ' (text under CC BY-SA 4.0), each with the source it cites. Read that source and use your own words.') : h('p', {class:'dpub-status dpub-missing'}, !a ? 'Not collected yet. Resume to fetch them.' : 'No note has a confirmed source' + (a.reason ? ': ' + a.reason : '') + '.'),
      list(good.map(n => [h('span', {class:'dpub-k'}, n.heading + ': '), '“' + n.text + '” ', link(n.sourceId + ', ' + n.source, n.url), ' · record confirmed ' + day(n.checkedAt)])),
      left.length ? h('details', {}, h('summary', {}, left.length + ' more left out, because the cited source isn’t confirmed'), list(left.map(n => ['“' + n.text + '” · ', h('span', {class:'dpub-missing'}, n.source?.check?.reason ? 'Not confirmed: ' + n.source.check.reason : 'Not looked up yet')]))) : null);
  }
  // ---- Search words, description and subjects ----
  function editSeo(change, redraw){
    const saved = editRun(x => { x.seo = {...W.seoNow(x, library()), ...change(x), at:new Date().toISOString()}; }, false);
    if(redraw !== false) put($('seoCard'), seoCard(run())); else put($('seoCheck'), seoCheck(run()));
    renderWeekly(); return saved;
  }
  function seoCheck(r){
    const s = W.seoNow(r, library()), bad = W.seoProblems(s), box = h('input', {type:'checkbox', id:'seo-use', checked:s.use, disabled:!s.use && bad.length > 0, on:{change:e => {
      const on = e.target.checked;
      if(editSeo(x => ({use:on, stamp:Q.stamp(x)})) === false && research.dirty()){ note = 'Your check was not saved, so these words are not used: ' + research.why() + '.' + research.hint(); undoStep(); renderResearch(); }
    }}});
    return [bad.length ? list(bad, 'dpub-warn') : null, h('label', {class:'dpub-tick'}, box, ' I checked these. Use them when I load the Book plan.')];
  }
  function seoCard(r){
    const s = W.seoNow(r, library()), from = W.seo(r, library()); if(!s) return null;
    const area = (id, label, key, rows, value, read, hint) => field(label, h('textarea', {id, rows, maxlength:'4000', value, on:{input:e => editSeo(() => ({[key]:read(e.target.value), use:false}), false)}}), hint), lines = v => v.split('\n').map(x => x.trim()).filter(Boolean);
    return [h('h4', {}, 'Search words and description'), h('p', {class:'dpub-note'}, 'Suggestions from the topic and your outline. How often anyone searches for them isn’t known, because no free official source says so.'),
      area('seo-words', 'Search words, one per line, up to seven', 'keywords', '7', s.keywords.join('\n'), lines, from.keywords.length ? 'Where they come from: ' + from.keywords.map(k => '“' + k.text + '” is ' + k.basis).join('; ') + '.' : ''),
      area('seo-subjects', 'Subjects, one per line, up to three', 'categories', '3', s.categories.join('\n'), lines, 'Plain subjects to look for in the store’s own list. The exact category names were not checked.'),
      area('seo-text', 'Description', 'description', '8', s.description, v => v, 'Built only from your subtitle, angle and chapter names.'), h('div', {id:'seoCheck'}, seoCheck(r))];
  }
  // ---- The weekly job from start to finish ----
  const FORMATS3 = ['ebook', 'pb', 'hc'];
  function salesNow(){
    const a = royaltyResult().active, s = royalty.load().stores[royalty.load().market] || {};
    return FORMATS3.filter(f => a.items[f] && !a.items[f].unavailable).map(f => { const i = a.items[f], price = R.num(s[f]);
      return {label:FORMAT_NAMES[f] + ', ' + a.name, value:i.unit === null || i.unit === undefined ? '' : R.money(i.unit, a.currency) + ' a sale', inputs:price === null ? '' : 'your price ' + R.money(price, a.currency) + ', Amazon’s ' + (i.rate ? i.rate + '% rate' : 'rates') + ' and cost tables, before your income tax' + (i.check ? '. ' + i.check.replace(/\.$/, '') : ''), problem:i.problem || 'no price entered'}; });
  }
  function weeklyNow(r){
    const b = book.load().run, mine = b && r && b.week === r.week, problems = mine ? B.problems(bookNow()) : [], title = r && Q.parseOutline(r.outline.text).title, same = Boolean(title) && S.titleKey(state.pkg.title) === S.titleKey(title);
    return {run:r, library:library(), planTitle:state.pkg.title, manuscript:Boolean(same && $('pubManuscript')?.value.trim()), ai:aiNow, sales:same ? salesNow() : [], wide:lockedBy(),
      book:!mine ? {state:'none'} : !approvedFor(b) ? {state:'stale'} : {state:problems.length ? 'writing' : 'done', total:b.chapters.length, left:b.chapters.filter((_, i) => B.chapterProblem(b, i).length).length, problem:b.problem}};
  }
  const GO = {topics:'researchStatus', notes:'res-notes', outline:'res-outline', seo:'seoCard', plan:'res-load', write:'bookCard'}, TAB = {money:'revenue', kindle:'production', wide:'weekly'};
  const STEP_STATE = {done:'Done', next:'Next', you:'Yours to do', wait:'Later'};
  function weeklyCard(r){
    const now = weeklyNow(r), all = W.steps(now), first = all.find(s => s.state === 'you' || s.state === 'next'), facts = W.figures(r, now.sales), of = kind => facts.filter(f => f.kind === kind);
    return [h('div', {class:'dampy-eyebrow'}, 'This week’s book'), h('h3', {}, 'From topic to files, week of ' + shownWeek), h('p', {class:'dpub-note', id:'weeklyAi'}, W.AI_TEXT[aiNow]),
      h('ol', {class:'dpub-steps'}, all.map(s => h('li', {class:'dpub-step dpub-step-' + s.state, id:'step-' + s.id, 'aria-current':s === first ? 'step' : null}, h('b', {}, s.label), h('span', {class:'dpub-chip'}, STEP_STATE[s.state]), h('span', {class:'dpub-note'}, s.detail),
        s === first ? button('Go to this step', () => { if(TAB[s.id]) switchTab(TAB[s.id]); else $(GO[s.id])?.scrollIntoView({behavior:'smooth', block:'center'}); }, {id:'step-go'}) : null))),
      h('p', {class:'dpub-note'}, 'DAMPY makes files only. It never publishes or uploads anything.'),
      facts.length ? h('details', {id:'weeklyFacts'}, h('summary', {}, 'What is known about this topic: ' + of('measured').length + ' measured, ' + of('estimated').length + ' estimated, ' + of('unavailable').length + ' unavailable'),
        h('h4', {}, 'Measured'), list(of('measured').map(f => [h('span', {class:'dpub-k'}, f.label + ': '), f.value + ' · ', link(f.source, f.url), ', ' + f.at])),
        h('h4', {}, 'Estimated'), list(of('estimated').map(f => [h('span', {class:'dpub-k'}, f.label + ': '), f.value + '. From ' + f.inputs + '.'])),
        h('h4', {}, 'Unavailable'), list(of('unavailable').map(f => [h('span', {class:'dpub-k'}, f.label + ': '), h('span', {class:'dpub-missing'}, f.reason)]))) : null];
  }
  function renderWeekly(){ const host = $('weeklyCard'); if(!host) return; const open = $('weeklyFacts')?.open; put(host, weeklyCard(run())); if(open && $('weeklyFacts')) $('weeklyFacts').open = true; }
  async function lookForAi(){ const was = aiNow; aiNow = await W.aiState(root.LanguageModel); if(aiNow !== was) renderWeekly(); }
  // ==================== Writing the book ====================
  // The saved book, with the outline's AI record from the research week it was built on.
  function bookNow(){ const b = book.load().run; if(b && research.load().weeks[b.week]?.outline.ai){ b.outline.ai = true; b.outline.open = false; } return b; }
  // Whether the book in the Book plan or in Production holds text that DAMPY knows to be AI-generated. A new title doesn't change that.
  const aiRecorded = () => { const b = bookNow(); return Boolean(b && (S.titleKey(b.title) === S.titleKey(state.pkg.title) && B.disclosure(b) === 'yes' || B.holdsAi(b, $('pubManuscript')?.value || ''))); };
  const aiNote = () => aiRecorded() ? 'DAMPY recorded AI-generated text in this book. Disclose it in KDP, even though you edited it.' : '';
  const approvedFor = b => { const r = research.load().weeks[b.week]; return Boolean(r && Q.isApproved(r) && Q.stamp(r) === b.stamp && !research.moved() && !research.dirty()); };
  // strict: an answer or a tick that isn't stored is taken back.
  function editBook(change, redraw, strict){
    if(book.moved()){ showToast('This draft changed in another window. The newer copy is shown.'); return renderResearch(); }
    const b = book.load().run; if(!b || writing) return;
    // Earlier typing that isn't stored yet must not be lost when a failed answer is taken back.
    if(strict && book.dirty() && !book.save()){ showToast('Not saved, so nothing was changed: ' + book.why() + '.'); return renderResearch(); }
    change(b); b.updatedAt = new Date().toISOString();
    if(!book.save()){ showToast('This change isn’t saved: ' + book.why() + '.'); if(strict && book.dirty()) book.revert(); }
    if(redraw !== false) renderResearch();
  }
  function startBook(){
    try{
      mustBeSaved(); const r = run(), c = Q.checkOutline(r, library()); if(!Q.isApproved(r) || c.errors.length) throw Error('Approve the outline first. Nothing was written.');
      const plan = {...c, stamp:Q.stamp(r), topic:r.topics[r.chosen].title, week:r.week, made:{origin:r.outline.origin, ai:r.outline.ai}, extra:W.chapterNotes(r, library(), c.outline.chapters)}, all = book.load(), lost = B.dropped(plan, all.run), at = 'book' + plan.stamp;
      if(lost.length && armed !== at){ armed = at; note = 'This leaves out drafts that aren’t in the approved outline: ' + lost.join(', ') + '. Download the draft first if you want to keep them. Press again to go ahead.'; return renderResearch(); }
      if(book.dirty() && !book.save()) throw Error('Your latest draft change isn’t saved, so the chapters were not set up again: ' + book.why() + '.' + book.hint());
      all.run = B.start(plan, new Date().toISOString(), all.run); armed = ''; note = '';
      if(!book.save()){ note = 'The chapters were not set up, because they could not be saved: ' + book.why() + '.' + book.hint(); if(book.dirty()) book.revert(); }
    }catch(e){ note = e.message; }
    renderResearch();
  }
  async function writeBook(){
    if(writing || running) return;
    if(book.dirty() && !book.save()){ note = 'Nothing was written, because your latest draft change isn’t saved: ' + book.why() + '.' + book.hint(); return renderResearch(); }
    const all = book.load(), b = all.run; if(!b) return;
    let stopped = ''; writing = true; stopWriting = false; note = ''; renderResearch();
    try{
      await B.write(b, {approved:approvedFor, ask:t => Q.askModel(root.LanguageModel, t), stopped:() => stopWriting, now:() => new Date().toISOString(), save(){
        if(book.load() !== all){ stopped = 'moved'; return false; }
        if(!book.save()){ stopped = book.dirty() ? 'failed' : 'moved'; return false; }
        stopped = '';
        const at = B.next(b); say('bookStatus', at ? 'Writing chapter ' + (at.chapter + 1) + ', ' + B.PARTS[at.part] + '. Every finished part is saved.' : ''); return true;
      }});
    }catch(e){ note = 'Writing stopped: ' + e.message; }
    writing = false;
    if(stopped === 'moved') note = 'The draft was changed in another window, so writing stopped. The newer copy is shown.';
    else if(stopped){ note = 'Writing stopped, because the last part could not be saved: ' + book.why() + '. The parts before it are kept.' + book.hint(); if(book.dirty()) book.revert(); }
    renderResearch();
  }
  function bookDraft(){
    const b = book.load().run;
    return b.chapters.map((c, i) => '# Chapter ' + (i + 1) + ': ' + c.name + '\n\n' + (B.draft(c) || '[not written yet]')).join('\n\n');
  }
  function sendBook(){
    try{
      if(book.dirty() && !book.save()) throw Error('Your latest draft change isn’t saved, so nothing went to Production: ' + book.why() + '.' + book.hint());
      const b = bookNow(); if(!approvedFor(b)) throw Error('Approve the outline again first.');
      const out = B.assemble(b), text = $('pubManuscript'), refs = $('pubReferences');
      if(S.titleKey(state.pkg.title) !== S.titleKey(b.title)) throw Error('Load this outline into the Book plan first, so the title matches.');
      if(text.value.trim()) throw Error('Production already holds a manuscript, so nothing was replaced. Download the draft instead.');
      const fill = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', {bubbles:true})); };
      fill(text, out.manuscript); if(!refs.value.trim()) fill(refs, out.references);
      showToast('The chapters are in Production. Read every page before you publish.'); switchTab('production');
    }catch(e){ note = e.message; renderResearch(); }
  }
  // Everything a packaging tool needs, as one file on this device. See docs/weekly-assistant/book-package.md.
  async function currentPackage(){
      const b = bookNow(); if(!b || !approvedFor(b)) throw Error('Approve the outline again first. No package was made.');
      const r = research.load().weeks[b.week], same = S.titleKey(state.pkg.title) === S.titleKey(b.title), at = new Date().toISOString();
      return W.toPackage({run:r, library:library(), rule:B.RULE, book:{...b, outlineOrigins:B.outlineOrigins(b), chapters:b.chapters.map((c, i) => ({...c, status:B.status(c), toCheck:flagsOf(b, i).length, origins:B.origins(c)}))}, plan:{author:same ? state.pkg.author : ''}, words:W.seoNow(r, library()), language:same ? record().wide.language || '' : '', createdAt:at});
  }
  function reviewFiles(){
    const input = h('input', {type:'file', id:'book-result', multiple:true});
    const message = h('p', {role:'status', class:'dpub-status'});
    input.addEventListener('change', async () => {
      const files = Array.from(input.files);
      if(!files.length) return;
      input.disabled = true;
      try {
        message.textContent = 'Checking the manuscript and every selected file…';
        const receipt = files.filter(f => f.name.endsWith('result.json'));
        if(receipt.length !== 1) throw Error('Select one result.json together with the files it lists.');
        const report = await root.DampyResult.verify(currentPackage, receipt[0], files.filter(f => f !== receipt[0]));
        message.textContent = report.files.length + (report.files.length === 1 ? ' file matches ' : ' files match ') + 'this manuscript. AI-generated text record is ' + report.aiGeneratedText + '. Publication checks remain open.';
      } catch(err) { message.textContent = err.message; }
      finally { input.value = ''; input.disabled = false; }
    });
    return h('details', {}, h('summary', {}, 'Check a V2 package result'), field('Choose result.json and its output files', input, 'Local verification only. No files are uploaded or added to the book.'), message);
  }
  async function downloadPackage(){
    if(packing) return; packing = true;
    try{
      const b = bookNow(), print = b && B.fingerprint(b), out = await currentPackage(), at = out.createdAt;
      saveBlob(new Blob([JSON.stringify(out, null, 2)], {type:'application/json'}), out.id + '-' + out.manuscript.sha256.slice(0, 8) + '.json', () => showToast(out.status === 'ready' ? 'Book package saved.' : 'Book package saved as a draft: ' + B.problems(b)[0]));
      // Remembered, so the screen can say when the book has moved on from the file.
      note = ''; const now = book.load().run, was = now?.packed, clean = !book.dirty();
      if(now && now.startedAt === b.startedAt){ now.packed = {id:out.id, sha256:out.manuscript.sha256, print, status:out.status, at};
        if(!book.save()){ now.packed = was || null; note = 'The package was made, but DAMPY can’t warn you when it is out of date: ' + book.why() + '.' + book.hint(); if(clean && book.dirty()) book.revert(); } }
    }catch(e){ note = e.message; }
    packing = false; renderResearch();
  }
  let packing = false;
  const ORIGIN = o => o.kind === 'ai' && o.tool === 'built-in' ? 'AI-generated by the built-in AI' + (o.parts.length ? ' (' + o.parts.map(p => (p.name === 'elsewhere' ? 'moved from another place' : p.name) + (p.edited ? ', edited' : '')).join('; ') + ')' : '') : {ai:'AI-generated by another tool, as you said', author:'written by you, as you said', other:'from another person or source, as you said', rules:'made by DAMPY’s own rules from the cited notes, without AI', unconfirmed:'not confirmed'}[o.kind];
  // The question about text that DAMPY didn't write. Nothing is chosen beforehand.
  function originBox(id, label, asked, answer){
    if(!asked) return null;
    const pick = select([['', 'Choose…'], ['author', 'I wrote it myself'], ['ai', 'An AI tool wrote it, also if I edited it'], ['both', 'Partly me, partly an AI tool'], ['other', 'Another person or source wrote it']], '', () => {}, {id:id, disabled:writing});
    return h('div', {class:'dpub-locked'}, field(label, pick, 'DAMPY can’t see where this text came from. An answer that names an AI stays with it, also after later edits.'),
      h('div', {class:'dpub-actions'}, button('Save this answer', () => { if(B.ANSWERS[pick.value]) answer(pick.value); else showToast('Choose where the text came from first.'); }, {id:id + '-save', disabled:writing})));
  }
  function bookOrigin(b, i){
    const c = b.chapters[i], from = B.origins(c), typed = from.length && c.parts.length < B.PARTS.length;
    return [from.length ? h('p', {class:'dpub-note', id:'book-made-' + i}, 'Where the text came from: ' + from.map(ORIGIN).join('; ') + '.') : null,
      from.length ? originBox('book-from-' + i, 'Where did the text you typed or pasted come from?', c.open, v => editBook(x => B.sayOrigin(x, i, v), true, true)) : null,
      typed ? h('label', {class:'dpub-tick'}, h('input', {type:'checkbox', id:'book-done-' + i, checked:c.finished, disabled:writing, on:{change:e => { const on = e.target.checked; editBook(x => B.finish(x, i, on), true, true); }}}), ' This chapter is finished.') : null];
  }
  function bookFacts(b){
    const d = B.disclosure(b), p = b.packed, made = $('pubManuscript')?.value.trim(), same = S.titleKey(state.pkg.title) === S.titleKey(b.title);
    return [h('p', {class:'dpub-note', id:'book-outline-made'}, 'Titles and outline: ' + (B.outlineOrigins(b).map(ORIGIN).join('; ') || 'not recorded') + '.'),
      originBox('book-from-outline', 'Where did the outline and its titles come from?', b.outline.open, v => editBook(x => B.sayOrigin(x, -1, v), true, true)),
      h('p', {class:'dpub-status' + (d === 'none-recorded' ? '' : ' dpub-missing'), id:'book-disclosure'}, d === 'yes' ? 'This book holds AI-generated text. In KDP, answer yes to the question about AI-generated text. Editing doesn’t change that. DAMPY can’t answer it for you, and pictures and translations are asked about separately.'
        : d === 'unknown' ? 'Whether KDP needs the AI disclosure isn’t known yet, because some text has no confirmed origin.' : 'No AI-generated text is recorded in this book. Answer KDP’s question from what you know yourself.'),
      p ? h('p', {class:'dpub-status' + (p.print === B.fingerprint(b) ? '' : ' dpub-missing'), id:'book-packed'}, p.print === B.fingerprint(b) ? 'The ' + (p.status === 'ready' ? 'finished' : 'draft') + ' package of ' + day(p.at) + ' holds exactly this text (SHA-256 starts with ' + p.sha256.slice(0, 8) + ').' : 'The package of ' + day(p.at) + ' (SHA-256 starts with ' + p.sha256.slice(0, 8) + ') is out of date: the text, a title, the order or an origin changed since. Make a new one, and don’t use files built from the old one.') : null,
      same && made && made !== B.manuscript(b).trim() ? h('p', {class:'dpub-status dpub-missing', id:'book-differs'}, 'Production holds a different text. The package uses the chapters here, not that one.') : null];
  }
  const STATUS = {open:'Not marked as finished', source:'Needs a credible source in the outline', notes:'Needs your notes', todo:'Ready to write', partial:'Partly written', done:'Written'};
  function bookCard(r){
    const b = bookNow(), approved = Q.isApproved(r), stale = b && !approvedFor(b);
    if(!approved && !b) return null;
    return h('div', {class:'surface-card dpub-card', id:'bookCard'}, h('h3', {}, b ? 'Writing “' + b.title + '”' : 'Write the book'),
      h('p', {class:'dpub-note'}, 'Each chapter is written only from your notes for it, in three parts, and every part is saved as it is finished. If the free AI stops or DAMPY closes, resuming goes on with the next part. The AI is the browser’s own, where it has one, and nothing leaves this device. Without it, copy a chapter’s prompt or type the text yourself.'),
      (!b || stale) && approved ? h('div', {class:'dpub-actions'}, button(b ? 'Use the newly approved outline' : 'Set up the chapters', startBook, {id:'book-start', class:'gold-btn dpub-btn', disabled:writing})) : null,
      stale && !approved ? h('p', {class:'dpub-status dpub-missing'}, 'The outline isn’t approved any more, so writing is locked. The drafts below are kept.') : null,
      b ? [h('div', {id:'bookHead'}, bookHead(b, stale)), b.chapters.map((c, i) => h('details', {class:'dpub-store', open:B.status(c) === 'partial' || flagsOf(b, i).length > 0}, h('summary', {id:'book-sum-' + i}, bookLine(b, i)),
        h('p', {class:'dpub-note'}, c.about), list(c.sources.map(s => [link(s.title, s.url), s.confirmed ? ' · record confirmed' : ''])),
        field('Your notes from these sources', h('textarea', {rows:'5', maxlength:'12000', id:'book-notes-' + i, disabled:writing, value:c.notes, on:{input:e => typeBook(i, x => B.setNotes(x, i, e.target.value))}}), 'The only facts the AI may use. Summaries from confirmed records are filled in where there are any.'),
        field('Text', h('textarea', {rows:'8', maxlength:'60000', id:'book-text-' + i, disabled:writing, value:B.draft(c), on:{input:e => typeBook(i, x => B.setText(x, i, e.target.value, new Date().toISOString(), e.inputType || ''))}}), 'Type or paste here if you don’t use the built-in AI. AI-generated text stays marked as that after you edit it.'),
        h('div', {id:'book-check-' + i, 'aria-live':'polite'}, bookOrigin(b, i), bookFlags(b, i)),
        h('div', {class:'dpub-actions'}, button('Copy this chapter’s prompt', () => copyText(B.chapterPrompt(book.load().run, i), 'Chapter prompt'), {id:'book-prompt-' + i}))))] : null);
  }
  const flagsOf = (b, i) => B.draft(b.chapters[i]) ? B.unsupported(b, i) : [];
  function bookLine(b, i){
    const c = b.chapters[i], st = B.status(c), n = flagsOf(b, i).length;
    return 'Chapter ' + (i + 1) + ': ' + c.name + ' · ' + STATUS[st] + (st === 'partial' ? ' (' + c.parts.length + ' of ' + B.PARTS.length + ' parts)' : '') + (n ? ' · ' + n + ' to check' : '');
  }
  function bookFlags(b, i){
    const flags = flagsOf(b, i);
    return flags.length ? h('div', {class:'dpub-locked'}, h('b', {}, 'Not in your notes'), list(flags, 'dpub-warn'), h('p', {class:'dpub-note'}, 'Add the fact to your notes, change the text, or confirm that you checked it. This only spots names, numbers and quotes, so read the rest yourself.'),
      h('div', {class:'dpub-actions'}, button('I checked these against my sources', () => editBook(x => B.clearFlags(x, i)), {id:'book-clear-' + i, disabled:writing}))) : null;
  }
  // Typing saves at once and refreshes only the lines around the text box.
  function typeBook(i, change){
    editBook(change, false);
    const b = bookNow(); if(!b || !$('bookHead')) return;
    renderWeekly(); put($('bookHead'), bookHead(b, !approvedFor(b))); say('book-sum-' + i, bookLine(b, i)); put($('book-check-' + i), bookOrigin(b, i), bookFlags(b, i));
  }
  function bookHead(b, stale){
    const at = B.next(b), left = B.problems(b);
    return [h('div', {class:'dpub-actions'}, writing ? button('Stop after this part', () => { stopWriting = true; say('bookStatus', 'Stopping…'); }, {id:'book-stop'}) : button(b.chapters.some(c => c.parts.length) ? 'Resume writing' : 'Write with the free AI', writeBook, {id:'book-write', disabled:!at || stale || running, class:'gold-btn dpub-btn'}),
          button('Download the draft', () => saveBlob(new Blob([bookDraft()], {type:'text/markdown'}), 'book-draft.md', () => showToast('Draft saved.')), {id:'book-download'}), button('Download the book package (JSON)', downloadPackage, {id:'book-package', disabled:stale || writing}), button('Put it in Production', sendBook, {id:'book-send', disabled:Boolean(left.length) || stale || writing})),
        h('p', {id:'bookStatus', class:'dpub-status', role:'status'}, writing ? 'Writing. Every finished part is saved.' : b.problem || (at ? 'Next: chapter ' + (at.chapter + 1) + ', ' + B.PARTS[at.part] + '.' : left.length ? left[0] : 'Every chapter is written and checked.')), ...bookFacts(b), reviewFiles()];
  }
  async function localAi(){
    const r = run(); if(running || writing || !r) return;
    if(r.outline.text.trim() && r.outline.origin !== 'notes'){ note = 'Clear the outline first, so the built-in AI doesn’t replace it.'; return renderResearch(); }
    const topic = r.chosen, before = r.outline; running = true; note = 'Asking the built-in AI…'; renderResearch();
    try{
      const answer = await Q.askLocalAi(r, library(), root.LanguageModel, W.noteLines(r, library()));
      const x = run();
      if(!x || x.startedAt !== r.startedAt || x.chosen !== topic || x.outline.text !== before.text || x.outline.approval) note = 'The outline changed meanwhile, so the answer was not used.';
      else{ Q.setOutline(x, answer, 'built-in AI'); note = 'The built-in AI drafted this. Check every line before you approve it.' + (research.save() ? '' : ' It isn’t saved yet: ' + research.why() + '.' + research.hint()); }
    }catch(e){ note = 'No outline was made: ' + e.message + '. Your research is saved, and you can use the notes, paste one or write your own.'; }
    running = false; renderResearch();
  }
  function loadPlan(){
    try{
      mustBeSaved(); const r = run(), plan = Q.bookPlan(r, state.sources), words = W.seoNow(r, library()), all = research.load(), p = state.pkg, keep = {};
      for(const k of ['title', 'subtitle', 'badge', 'chapters', 'keywords', 'categories', 'keywordResearch', 'description']) if(p[k] !== undefined) keep[k] = p[k];
      const added = plan.sources.map((s, i) => ({id:'research-' + Date.now() + '-' + i, ...s}));
      all.undo = {title:plan.pkg.title, pkg:keep, added:added.map(s => s.id)};
      r.planned = {title:plan.pkg.title, at:new Date().toISOString()};
      // The way back to the earlier Book plan is stored first. Without it, that plan is not replaced.
      if(!research.save()){ const why = research.why(), tip = research.hint(); undoStep(); throw Error('The Book plan was not changed, because the way back to it could not be saved: ' + why + '.' + tip); }
      // Keywords, categories and evidence of the earlier book don't describe this one.
      delete p.keywordResearch; delete p.description;
      Object.assign(p, plan.pkg, {badge:'', keywords:words.use ? words.keywords : [], categories:words.use ? words.categories : []}); if(words.use && words.description) p.description = words.description;
      state.sources.unshift(...added); saveState();
      showToast(words.use ? 'Outline, search words and description loaded into the Book plan.' : 'Outline loaded into the Book plan. Add keywords and categories next.'); switchTab('builder');
    }catch(e){ note = e.message; renderResearch(); }
  }
  function undoPlan(){
    const all = research.load(), u = all.undo; if(!u) return;
    if(state.pkg.title !== u.title){ note = 'The Book plan has a different title now, so nothing was undone.'; return renderResearch(); }
    delete state.pkg.keywordResearch; delete state.pkg.description;
    Object.assign(state.pkg, u.pkg); state.sources = state.sources.filter(s => !u.added.includes(s.id)); saveState();
    all.undo = null; if(!research.save() && research.dirty()) undoStep();
    showToast('The earlier Book plan is back.'); renderResearch(); renderHeaderAndBanner();
  }
  function downloadBrief(){
    try{ mustBeSaved(); saveBlob(new Blob([Q.writingBrief(run(), library())], {type:'text/markdown'}), 'writing-brief.md', () => showToast('Writing brief saved.')); }
    catch(e){ note = e.message; renderResearch(); }
  }
  function renderResearch(){
    const host = $('researchPanel'); if(!host) return;
    // A background run redraws this panel, so keep the place of someone who is typing in it.
    const at = host.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName) ? document.activeElement : null;
    const place = at && {id:at.id, value:at.value, from:at.selectionStart, to:at.selectionEnd, top:at.scrollTop, open:[...host.querySelectorAll('details')].map(d => d.open)};
    const week = weekNow(), weeks = research.load().weeks; if(!shownWeek || (!weeks[shownWeek] && shownWeek !== week.date)) shownWeek = week.date;
    const r = run(), now = shownWeek === week.date, typed = $('res-area')?.value, auto = research.load().auto;
    const names = [...new Set([week.date, ...Object.keys(weeks)])].sort().reverse();
    put(host, h('div', {class:'surface-card dpub-card', id:'weeklyCard'}, weeklyCard(r)), h('div', {class:'surface-card dpub-card'}, h('div', {class:'dampy-eyebrow'}, 'Free research helper'), h('h3', {}, 'Topics for the week of ' + shownWeek),
      h('p', {class:'dpub-note'}, 'Looks up Wikipedia, Wikimedia page views and Open Library, with no account, key or cost. It sends only public subjects, topic names and the public references of those topics. Your titles, manuscript and notes are never sent.'),
      h('p', {class:'dpub-note', id:'res-when'}, auto ? 'Runs by itself once a week, the first time DAMPY is open with a connection (weeks start on Monday, India time). While DAMPY is closed nothing runs, and an unfinished week goes on the next time you open it. This week’s areas: ' + (r?.auto ? r.area : Q.areasFor(week.index).join(', ')) + '.' : 'The weekly run is off. Nothing is looked up until you press a button.'),
      h('label', {class:'dpub-tick'}, h('input', {type:'checkbox', id:'res-auto', checked:auto, on:{change:e => { const on = e.target.checked; research.load().auto = on; note = '';
        if(!research.save()){ note = 'The weekly switch was not changed: ' + research.why() + '.' + research.hint(); undoStep(); }
        renderResearch(); if(on && !note) void autoWeek(); }}}), ' Find topics by itself every week'),
      !r && now ? h('div', {class:'dpub-actions'}, button('Find this week’s topics', () => measure(false, week.date, {create:true}), {id:'res-find', disabled:running, class:'gold-btn dpub-btn'})) : null,
      auto && !r && W.due(research.load(), week.date, Date.now()).reason === 'clock' ? h('p', {class:'dpub-status dpub-missing', id:'res-clock'}, 'The newest saved week is later than this device’s date, so the weekly run is waiting. Check the clock, or press the button above.') : null,
      names.length > 1 ? field('Week', select(names.map(w => [w, w + (w === week.date ? ' (this week)' : '')]), shownWeek, e => { shownWeek = e.target.value; note = ''; armed = ''; renderResearch(); }, {id:'res-week', disabled:running})) : null,
      now ? field('Your own subject (optional)', h('input', {type:'text', id:'res-area', maxlength:'120', autocomplete:'off', value:typed ?? (r && !r.auto ? r.area : '')}), 'Leave it blank to use the weekly run. Type a public subject, not your own title or text.') : null,
      h('div', {class:'dpub-actions'}, now && button('Look up my own subject', () => measure(true), {id:'res-start', disabled:running, class:'gold-btn dpub-btn'}), r && Q.pending(r) ? button('Resume and fetch what’s missing', () => measure(false), {id:'res-resume', disabled:running}) : null),
      h('p', {id:'researchStatus', class:'dpub-status', role:'status'}), note && h('p', {class:'dpub-status dpub-missing', id:'researchNote', role:'status'}, note)),
      r && r.topics.length ? h('div', {class:'surface-card dpub-card'}, h('h3', {}, 'Topics and evidence'), topicCards(r)) : null, r && chosenCard(r), r && bookCard(r));
    if(r) progress(r); else say('researchStatus', 'Nothing has been looked up for this week yet.');
    const back = place && place.id && $(place.id);
    if(back && !back.disabled){ if(back.id !== 'res-auto' && back.value !== place.value && back.id !== 'res-area') back.value = place.value; back.focus({preventScroll:true}); try{ back.setSelectionRange(place.from, place.to); }catch(e){ /* not a text field */ } back.scrollTop = place.top; }
  }

  // Every chosen picture is measured before it is opened. What was refused, or made from an SVG, stays readable under the field.
  function guardPictures(){
    root.DampyPictures.guardBackup(document, {pending:() => pubPendingDraftImages > 0, workspace:() => ({cover:pubCoverDataUrl, aplusAssets:pubAplusAssets,plateAssets:pubPlateAssets})});
    const size = s => Math.floor(String(s || '').length * 0.75);
    return root.DampyPictures.attach(document, {busy:n => { pubPendingDraftImages += n; }, plateSlots:()=>Math.max(0,200-pubPlateAssets.length-pubPendingPlateSlots),held:() => pubPendingPlateBytes+[pubCoverDataUrl, ...pubPlateAssets.map(a => a.data), ...pubAplusAssets.map(a => a.data)].reduce((n, d) => n + size(d), 0),
      say(field, bad, made){
        let p = $(field.id + '-note'); if(!p){ p = h('div', {id:field.id + '-note', class:'dpub-status', role:'alert'}); field.after(p); }
        put(p, ...bad.map(t => h('p', {class:'dpub-missing'}, 'Not added. ' + t)), ...made.map(t => h('p', {}, t)));
      }});
  }
  function init(){
    guardPictures();
    renderNotice(); renderResearch(); void lookForAi();
    const wake = () => { if(!document.hidden){ renderNotice(); void lookForAi(); void autoWeek(); } };
    // Another window saved a step of the same job.
    root.addEventListener('storage', e => { if(e.key === 'dampy_research_v1' && !running && !research.dirty()) renderResearch(); });
    document.addEventListener('visibilitychange', wake); root.addEventListener('online', wake);
    root.setInterval(wake, 1800000); void autoWeek();
  }
  root.DampyPublishing = {init, renderRoyalty, royaltyBanner, royaltyCsv, royaltySummary, renderSelect, renderNotice, renderResearch, buildStorePackage, measure, autoWeek, loadPlan, downloadBrief, startBook, writeBook, sendBook, downloadPackage, currentPackage, aiNote, runDue, dueStatus, lastRun, runResult};
})(window);
