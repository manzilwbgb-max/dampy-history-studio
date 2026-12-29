// Tests for the royalty estimator, the KDP Select tracker with other-store files, and the weekly
// research helper with chapter writing. They check that unknown figures stay missing, that the exclusivity lock opens
// only on the user's own confirmation, and that a used-up quota or a lost connection never leads
// to made-up research. All book content, sales and web answers are invented for the test.
//   node publishing-core.cjs            every test must pass
//   node publishing-core.cjs --prove    breaks the code in one place at a time: the named test must fail
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '../..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { if (!c) throw Error(m); };
const same = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ': got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b));
const near = (a, b, m) => ok(typeof a === 'number' && Math.abs(a - b) < 0.005, m + ': got ' + a + ', expected ' + b);
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + ': ' + (e ? e.message : 'nothing was refused')); };
const rejects = async (p, re, m) => { let e = null; try { await p; } catch (x) { e = x; } ok(e && re.test(e.message), m + ': ' + (e ? e.message : 'nothing was refused')); };

// ---- Files under test, with one optional break ----
let broken = null;
function source(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (!broken || broken.file !== file) return text;
  ok(text.split(broken.find).length === 2, 'The break "' + broken.name + '" no longer matches ' + file);
  return text.replace(broken.find, () => broken.put);
}
function load(name, win = {}) {
  const module = { exports: {} };
  if (name === 'weekly' && !win.DampyResearch) win.DampyResearch = load('research');
  if (!('crypto' in win)) win.crypto = require('crypto').webcrypto;
  new Function('module', 'window', source('vendor/dampy-' + name + '.js'))(module, win);
  return module.exports;
}
let base = '';
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html', file = path.join(ROOT, path.normalize(name));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  res.end(/^(index\.html|vendor\/dampy-(royalty|select|research|bookrun|weekly|pictures|ai|publishing-ui)\.js)$/.test(name) ? source(name) : fs.readFileSync(file));
});

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
// One device: saved data survives page reloads.
function device(seed = {}) {
  const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
  const indexedDB = new IDBFactory();
  let stored = { ...seed };
  return {
    async open(web = () => { throw new TypeError('offline'); }, extra) {
      const errors = [], vc = new VirtualConsole(), saved = [], calls = [];
      vc.on('jsdomError', (e) => { if (!/Not implemented|canvas|getContext|Could not load|Chart/i.test(String(e.message))) errors.push(String(e.message)); });
      const dom = new JSDOM(source('index.html'), { url: base + '/index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
        beforeParse(w) {
          w.indexedDB = indexedDB; w.IDBKeyRange = IDBKeyRange;
          for (const [k, v] of Object.entries(stored)) w.localStorage.setItem(k, v);
          // Only the research helper's own hosts reach the fake web. Everything else is offline.
          w.fetch = async (url) => {
            const u = String(url);
            if (!/^https:\/\/(en\.wikipedia\.org|wikimedia\.org)\//.test(u) && !/openlibrary\.org\/search\.json\?q=[^&]*&limit=20/.test(u)) throw new w.TypeError('offline');
            calls.push(u);
            const a = await web(u);
            return { ok: a.status === undefined || a.status === 200, status: a.status || 200, json: async () => a.body };
          };
          const timer = w.setTimeout.bind(w);
          w.setTimeout = (f, ms, ...a) => timer(f, ms === 1100 || ms === 150 || ms === 400 ? 1 : ms, ...a);
          w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = () => {};
          w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
          const ctx = () => new Proxy({}, { get: (t, p) => p in t ? t[p] : p === 'measureText' ? (s) => ({ width: String(s).length * 10 }) : p === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => undefined, set: (t, p, v) => { t[p] = v; return true; } });
          w.HTMLCanvasElement.prototype.getContext = ctx; w.HTMLCanvasElement.prototype.toDataURL = () => JPEG;
          w.TextEncoder = class { encode(s) { return new w.Uint8Array(Buffer.from(String(s), 'utf8')); } };
          w.TextDecoder = class { decode(v) { return v ? Buffer.from(v.buffer || v, v.byteOffset || 0, v.byteLength).toString('utf8') : ''; } };
          w.Blob = class { constructor(parts, o) { this.type = o?.type || ''; this.b = Buffer.concat(parts.map((p) => typeof p === 'string' ? Buffer.from(p, 'utf8') : p?.b ? p.b : ArrayBuffer.isView(p) ? Buffer.from(p.buffer, p.byteOffset, p.byteLength) : Buffer.from(new Uint8Array(p)))); this.size = this.b.length; }
            async arrayBuffer() { return new w.Uint8Array(this.b).buffer; } };
          Object.defineProperty(w.crypto, 'subtle', { value: require('crypto').webcrypto.subtle, configurable: true });
          if (extra) extra(w);
        } });
      const w = dom.window, d = w.document;
      await new Promise((r) => w.addEventListener('load', r));
      for (let i = 0; i < 80 && d.getElementById('publishing-production-studio').inert; i++) await wait(25);
      await wait(250); // the editor's own start-up finishes
      w.__saved = saved; w.eval('saveBlob=(blob,name)=>{window.__saved.push({blob,name});};');
      const s = { w, d, saved, calls, errors, $: (id) => d.getElementById(id), text: (id) => d.getElementById(id)?.textContent || '',
        tab: (t) => w.eval('switchTab(' + JSON.stringify(t) + ')'), plan: () => w.eval('state.pkg'), read: (k) => JSON.parse(w.localStorage.getItem(k)),
        // Types, pastes or deletes the way a browser reports it.
        edit(id, v, how) { const el = d.getElementById(id); el.value = v; el.dispatchEvent(new w.InputEvent('input', { bubbles: true, inputType: how })); },
        set(id, v, type = 'input') { const el = d.getElementById(id); ok(el, 'No field ' + id); el.value = v; el.dispatchEvent(new w.Event(type, { bubbles: true })); },
        tick(id, v = true) { const el = d.getElementById(id); ok(el, 'No box ' + id); el.checked = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); },
        press(id) { const el = d.getElementById(id); ok(el, 'No button ' + id); el.click(); },
        async until(f, m) { for (let i = 0; i < 400; i++) { if (f()) return; await wait(10); } throw Error('Timed out: ' + m); },
        close() { stored = {}; for (let i = 0; i < w.localStorage.length; i++) stored[w.localStorage.key(i)] = w.localStorage.getItem(w.localStorage.key(i)); w.close(); same(errors, [], 'Page errors'); } };
      return s;
    },
    stored: () => stored
  };
}

const tests = [];
const test = (id, name, fn) => tests.push({ id, name, fn });

// ==================== Royalties ====================
test('R1', 'royalties and print costs match the official tables and their conditions', () => {
  const R = load('royalty');
  near(R.printCost('hc', { store: 'US', ink: 'black', trim: 'regular', pages: 300 }).cost, 9.25, 'Black hardcover, 300 pages (KDP’s own example)');
  near(R.printCost('pb', { store: 'US', ink: 'premium', trim: 'regular', pages: 128 }).cost, 9.32, 'Premium paperback, 128 pages');
  near(R.printCost('pb', { store: 'US', ink: 'premium', trim: 'regular', pages: 127 }).cost, 9.32, 'An odd page count prints as the next even one');
  near(R.printCost('pb', { store: 'US', ink: 'black', trim: 'regular', pages: 100 }).cost, 2.3, 'Short book, flat cost');
  ok(R.printCost('hc', { store: 'IN', ink: 'premium', trim: 'regular', pages: 128 }).cost === null, 'No hardcover table for India');
  ok(R.printCost('hc', { store: 'US', ink: 'premium', trim: 'regular', pages: 60 }).cost === null, 'A hardcover under 75 pages has no cost');
  const e = R.ebook({ store: 'US', price: 6.99, fileMb: 12 });
  near(e.unit, 3.63, 'US eBook at 70%'); near(e.fee, 1.8, 'US delivery for 12 MB'); same(e.rate, 70, 'Rate');
  near(R.ebook({ store: 'US', price: 2.99, fileMb: 12 }).unit, 1.05, '35% wins on a heavy cheap file');
  same(R.ebook({ store: 'US', price: 14.99, fileMb: 2 }).rate, 35, 'Above the 70% price range');
  same(R.ebook({ store: 'IN', price: 299, vatPct: 0, fileMb: 2, select: false }).rate, 35, 'India without KDP Select');
  same(R.ebook({ store: 'IN', price: 299, vatPct: 0, fileMb: 2, select: true }).rate, 70, 'India with KDP Select');
  same(R.ebook({ store: 'US', price: 9.99, fileMb: 2, printPrice: 10 }).rate, 35, 'Less than 20% below print');
  ok(R.ebook({ store: 'US', price: 0.99, fileMb: 12 }).unit === null, 'Below the lowest price for a large file');
  near(R.ebook({ store: 'GB', price: 6, vatPct: 20, fileMb: 1 }).unit, 3.43, 'VAT comes off before the royalty');
  for (const x of Object.values(R.SOURCES)) ok(/^https:\/\/kdp\.amazon\.com\//.test(x.url) && /^\d{4}-\d\d-\d\d$/.test(x.readOn), 'Every rate names its official page and date');
});
const royaltyState = (R, us, more) => { const s = R.blankState(), x = R.blankStore(); Object.assign(x, us); s.fileMb = '2'; s.stores.US = x; return Object.assign(s, more); };
const PLAN = { pages: 128, trim: 'regular', selectActive: true };
const NONE = { pb: {}, hc: {} };
test('R2', 'a rate that isn’t confirmed stays missing and is left out of the totals', () => {
  const R = load('royalty'), s = royaltyState(R, { ebook: '6.99', pb: '24.99', sales: { low: {}, base: { ebook: '10', kenp: '1000', pb: '5' }, high: {} } });
  const r = R.estimate(s, PLAN, {}, NONE), i = r.active.items;
  ok(i.pb.unit === null && i.pb.missing, 'Paperback royalty without the 60% price point'); near(i.pb.at50, 3.18, 'At 50%'); near(i.pb.at60, 5.67, 'At 60%');
  ok(i.kenp.unit === null && i.kenp.missing, 'Page rate not entered');
  near(r.totals.base.royalties, 10 * i.ebook.unit, 'Only the known format counts'); ok(r.totals.base.partial, 'Total marked incomplete');
  ok(r.missing.some((m) => /paperback/.test(m)) && r.missing.some((m) => /pages read/.test(m)), 'Both gaps are listed');
  ok(!r.totals.low.entered && !r.totals.high.entered, 'Blank scenarios stay blank');
  ok(/MISSING/.test(R.csv(s, r)), 'The spreadsheet says MISSING');
  s.stores.US.pbCut = '9.99'; s.stores.US.kenpRate = '0.004';
  const full = R.estimate(s, PLAN, {}, NONE); near(full.active.items.pb.unit, 5.67, 'With the user’s price point'); near(full.totals.base.royalties, 10 * i.ebook.unit + 4 + 5 * 5.67, 'All counted'); ok(!full.totals.base.partial, 'Complete');
  s.select = 'no'; ok(R.estimate(s, PLAN).active.items.kenp.unit === null, 'No page royalties outside KDP Select');
});
// Dot's verified figures, typed here a second time so that a slip in the app's own table is caught.
const EURO = ['DE', 'FR', 'IT', 'ES', 'NL', 'IE', 'BE'];
const POINTS = {
  pb: { US: [9.98, 9.99], GB: [7.98, 7.99], CA: [13.98, 13.99], AU: [13.98, 13.99], JP: [999, 1000], PL: [39, 40], SE: [109, 110], ...Object.fromEntries(EURO.map((s) => [s, [9.98, 9.99]])) },
  hc: { US: [9.98, 9.99], GB: [7.98, 7.99], PL: [39, 40], SE: [98, 99], ...Object.fromEntries(EURO.map((s) => [s, [9.98, 9.99]])) }
};
test('R7', 'print royalties change from 50% to 60% at the confirmed price in every store and format', () => {
  const R = load('royalty'); let checked = 0; const currencies = new Set();
  for (const kind of ['pb', 'hc']) for (const store of Object.keys(R.STORES)) {
    const at = kind + ' ' + store, cur = R.STORES[store].currency, book = { store, ink: 'black', trim: 'regular', pages: kind === 'pb' ? 24 : 76 }, sell = (price) => R.print(kind, { ...book, price, cut: R.cutFor(kind, store) });
    if (!POINTS[kind][store]) { const r = sell(20); ok(r.unit === null && r.unavailable && !r.rate && !R.cutFor(kind, store), at + ' must stay unavailable'); continue; }
    const [low, high] = POINTS[kind][store], step = cur === 'JPY' ? 1 : 0.01, cost = R.printCost(kind, book).cost, r2 = (v) => cur === 'JPY' ? Math.round(Number(v.toPrecision(12))) : Math.round(Number((v * 100).toPrecision(12))) / 100;
    for (const [price, rate] of [[r2(low - step), 50], [low, 50], [high, 60], [r2(high + step), 60]]) {
      const r = sell(price), due = r2(price * rate / 100 - cost); same(r.rate, rate, at + ' at ' + price); checked++;
      if (due >= 0) near(r.unit, due, at + ' royalty at ' + price); else ok(r.unit === null && /minimum/.test(r.problem), at + ' below the minimum at ' + price);
    }
    currencies.add(cur);
  }
  same(checked, (14 + 11) * 4, 'Prices checked'); same([...currencies].sort(), ['AUD', 'CAD', 'EUR', 'GBP', 'JPY', 'PLN', 'SEK', 'USD'], 'Currencies');
  same(R.checkCuts(R.PRINT_CUT), [], 'The table'); same(R.missingCuts(), [], 'Nothing on sale is without a price point');
  for (const s of R.CUT_SOURCES) ok(s.verifiedBy === 'Dot' && s.verifiedOn === '2026-12-27' && !/[?#]/.test(s.url), 'Who verified it, when and where');
  const good = R.PRINT_CUT.pb.US, bad = (kind, store, e) => R.checkCuts({ [kind]: { [store]: { ...good, ...e } } }).length;
  ok(bad('pb', 'US', { source: { ...good.source, url: 'https://example.org/rates' } }) && bad('pb', 'US', { source: { ...good.source, verifiedOn: '' } }) && bad('pb', 'GB', {}) && bad('pb', 'US', { from: 9.995 }) && bad('hc', 'JP', { currency: 'JPY', from: 1000 }) && bad('pb', 'IN', { currency: 'INR' }), 'An entry without a source, a date, the right currency or a cost table is refused');
});
test('R12', 'every price below the 60% figure gets 50%, compared to the last decimal of the currency', async () => {
  const R = load('royalty'), rate = (kind, store, price, more) => R.print(kind, { store, ink: 'black', trim: 'regular', pages: 110, price, cut: R.cutFor(kind, store), ...more });
  for (const kind of ['pb', 'hc']) same([39, 39.5, 39.99, 40].map((p) => rate(kind, 'PL', p).rate), [50, 50, 50, 60], kind + ' PLN 39.00, 39.50, 39.99 and 40.00');
  same([109, 109.5, 109.99, 110].map((p) => rate('pb', 'SE', p).rate), [50, 50, 50, 60], 'Swedish paperback changes at 110'); same([98, 98.5, 98.99, 99].map((p) => rate('hc', 'SE', p).rate), [50, 50, 50, 60], 'Swedish hardcover changes at 99, not at 110');
  near(rate('pb', 'PL', 39.5).unit, 39.5 * 0.5 - rate('pb', 'PL', 39.5).cost, 'Royalty at PLN 39.50');
  same([['0.1', 'EUR'], [9.99, 'USD'], ['39.50', 'PLN'], [40, 'PLN'], ['40.00', 'PLN'], ['1000', 'JPY'], ['999.0', 'JPY']].map(([v, c]) => R.units(v, c)), [10, 999, 3950, 4000, 4000, 1000, 999], 'Exact units'); same([['39.995', 'PLN'], ['999.5', 'JPY'], ['', 'EUR'], ['1e3', 'EUR']].map(([v, c]) => R.units(v, c)), [null, null, null, null], 'Not exact');
  const yen = rate('pb', 'JP', 999.5); ok(yen.unit === null && yen.missing && !yen.rate && /Yen prices have no decimals/.test(yen.problem), 'A yen fraction is refused, not rounded'); ok(/at most two decimals/.test(rate('pb', 'PL', 39.995).problem) && rate('pb', 'PL', 39.995).missing, 'So is a third decimal');
  ok(/60% starts: Yen/.test(rate('pb', 'JP', 1000, { cut: { from: 999.5 } }).problem), 'And one in the user’s own price point'); ok(R.ebook({ store: 'JP', price: 499.5, fileMb: 1 }).missing, 'And in an eBook price');
  for (const store of ['CA', 'AU', 'JP', 'IN']) ok(rate('hc', store, 5000).unavailable, 'Hardcover stays out for ' + store); ok(!R.MISSING.some((m) => m.id === 'printGap'), 'No longer listed as unconfirmed');
  const u = new URL(R.BELOW_RULE.url); ok(u.host === 'www.kdpcommunity.com' && !/utm_/.test(R.BELOW_RULE.url) && R.BELOW_RULE.verifiedOn === '2026-12-27', 'The announcement is named with its date');
  const s = await device().open(); s.tab('revenue'); s.set('roy-market', 'JP', 'change'); s.set('roy-pb', '999.5'); s.set('roy-base-pb', '10'); ok(/Yen prices have no decimals/.test(s.text('royaltyResults')) && s.$('roy-pb').value === '999.5', 'Said on screen, with the typed price kept'); ok(/13 May 2025/.test(s.text('royaltyPanel')), 'Source on screen'); s.close();
});
test('R8', 'the print rate and royalty use the list price without tax, whatever the customer pays', () => {
  const R = load('royalty'), de = (price, printVat, more) => { const s = R.blankState(); s.market = 'DE'; s.pbInk = s.hcInk = 'black'; s.stores.DE = Object.assign(R.blankStore(), { pb: String(price), pbNet: 'yes', printVat, sales: { low: {}, base: { pb: '10' }, high: {} }, ...more }); return R.estimate(s, { pages: 110, trim: 'regular' }); }, pb = (...a) => de(...a).active.items.pb;
  for (const tax of ['', '7', '19']) { same([pb(9.98, tax).rate, pb(9.99, tax).rate], [50, 60], 'EUR 9.98 and 9.99 before tax, with ' + (tax || 'no') + ' tax added'); near(pb(9.98, tax).unit, 9.98 * 0.5 - 2.07, 'Royalty at 9.98'); near(pb(9.99, tax).unit, 9.99 * 0.6 - 2.07, 'Royalty at 9.99'); }
  near(pb(9.98, '7').customer, 10.68, 'The customer pays more than 9.99, and the rate stays at 50%');
  for (const [store, kinds] of [['GB', ['pb', 'hc']], ['JP', ['pb']], ['AU', ['pb']], ['CA', ['pb']], ['SE', ['pb', 'hc']]]) for (const kind of kinds) { const [low, high] = POINTS[kind][store], at = (price) => R.print(kind, { store, ink: 'black', trim: 'regular', pages: 110, price, taxPct: 25, cut: R.cutFor(kind, store) }); same([at(low).rate, at(high).rate], [50, 60], kind + ' ' + store + ' with 25% added'); ok(at(low).customer === undefined || at(low).customer > high, 'Retail price is above the point'); }
  const own = pb(12, '', { pbCut: '13' }); same([own.rate, own.cutBy], [50, 'you'], 'The user’s own price point is used and named'); ok(!/[?#]/.test(R.TAX_RULE.url) && R.TAX_RULE.verifiedOn === '2026-12-27', 'Source of the rule');
});
test('R10', 'eBook limits use the price with VAT or GST, and the royalty comes off the price without it, once', () => {
  const R = load('royalty'), e = (store, price, vatPct, more) => R.ebook({ store, price, vatPct, fileMb: 1, select: true, ...more }), r2 = (v) => Math.round(Number((v * 100).toPrecision(12))) / 100;
  same([['DE', 2.69, 12.99], ['GB', 1.77, 12.99], ['US', 2.99, 12.99]].filter(([s, lo, hi]) => R.EBOOK[s].min70 !== lo || R.EBOOK[s].max70 !== hi), [], 'The 70% limits Dot confirmed match the table');
  same(Object.keys(R.EBOOK_TAX).sort(), ['AU', 'DE', 'ES', 'FR', 'GB', 'IN', 'IT', 'JP', 'NL'], 'Stores the rule was confirmed for');
  for (const store of Object.keys(R.EBOOK_TAX)) { const t = R.EBOOK[store], step = store === 'JP' ? 1 : 0.01;
    for (const tax of [0, 7, 20]) { same([t.min70 - step, t.min70, t.max70, t.max70 + step].map((p) => e(store, r2(p), tax).why70 === null), [false, true, true, false], store + ' 70% limits with ' + tax + '% tax inside'); same([t.min35[0] - step, t.min35[0], t.max35, t.max35 + step].map((p) => e(store, r2(p), tax, { option: '35' }).unit !== null), [false, true, true, false], store + ' 35% limits with ' + tax + '% tax inside'); } }
  same([e('GB', 12.99, 20).rate, e('GB', 13.5, 20).rate, e('GB', 1.8, 20).rate], [70, 35, 70], 'GBP 13.50 is 11.25 without VAT and still over the limit, and GBP 1.80 is 1.50 without it and still inside');
  near(e('GB', 6, 20).unit, 3.43, '(6.00 / 1.20 - 0.10) x 70%'); near(e('GB', 6, 20, { option: '35' }).unit, 1.75, '6.00 / 1.20 x 35%'); near(e('GB', 6, 0).unit, 4.13, 'No VAT'); near(e('AU', 11, 10, { option: '35' }).unit, 3.5, 'GST in Australia'); near(e('IN', 118, 18, { option: '35' }).unit, 35, 'GST in India');
  for (const store of Object.keys(R.EBOOK_TAX).filter((c) => c !== 'JP')) { const r = e(store, R.EBOOK[store].min70, null); ok(r.unit === null && r.missing && /rate inside this price/.test(r.problem), store + ' has no built-in tax rate'); }
  const s = R.blankState(); s.market = 'GB'; s.fileMb = '1'; s.option = '70'; s.stores.GB = Object.assign(R.blankStore(), { ebook: '6', ebookTax: 'yes', vat: '20', printVat: '20', wht: '0', sales: { low: {}, base: { ebook: '10' }, high: {} } }); const est = R.estimate(s, { pages: 110, trim: 'regular' }); near(est.active.scenarios.base.net, 34.3, 'Ten sales, with the tax off once');
  ok(R.EBOOK_RULES.length === 6 && R.VERIFIED.every((x) => (x.url.endsWith('/GK7ZLSRK7P8B9TV7') ? x.verifiedOn === '2026-12-28' : x.verifiedOn === '2026-12-27') && !/utm_/.test(x.url)) && [...R.EBOOK_RULES, ...R.HC_RULES].every((x) => x.verifiedBy === 'Dot' && !/[?#]/.test(x.url)), 'Sources and dates');
});
test('R13', 'an eBook price saved before the field said “with VAT” is kept, and asked about before it counts', async () => {
  const sales = { low: {}, base: { ebook: '10' }, high: {} }, old = { v: 1, market: 'GB', planning: 'GBP', fileMb: '1', stores: { GB: { ebook: '6', sales }, DE: { ebook: '6', vat: '7', sales }, US: { ebook: '6', sales } } }, dev = device({ dampy_royalty_v1: JSON.stringify(old) });
  let s = await dev.open(); s.tab('revenue'); same(s.$('roy-ebook').value, '6', 'Kept'); ok(/£6\.00 was saved before/.test(s.text('roy-ebookAsk')) && /may leave out the VAT/.test(s.text('royaltyResults')) && /\*/.test(s.text('profitBase')), 'Asked and not counted'); same(s.read('dampy_royalty_v1').stores.GB.ebookTax, undefined, 'Opening the page answers nothing');
  s.press('roy-ebookYes'); ok(!s.$('roy-ebookAsk') && /Enter the VAT rate/.test(s.text('royaltyResults')), 'Then the rate is asked for, not filled in'); same([s.$('roy-ebook').value, s.$('roy-vat').value], ['6', ''], 'Nothing changed'); s.set('roy-vat', '20'); ok(/£3\.43 a sale/.test(s.text('royaltyResults')), 'Counted'); s.close();
  s = await dev.open(); s.tab('revenue'); ok(!s.$('roy-ebookAsk'), 'Not asked twice'); s.set('roy-market', 'DE', 'change'); ok(!s.$('roy-ebookAsk') && /70%/.test(s.text('royaltyResults')), 'A saved rate already said the tax was inside'); s.set('roy-market', 'US', 'change'); ok(!s.$('roy-ebookAsk') && /a sale/.test(s.text('royaltyResults')), 'Amazon.com needs no question');
  s.set('roy-market', 'AU', 'change'); ok(/with GST/.test(s.$('roy-ebook').closest('label').textContent), 'The label names the tax'); s.set('roy-ebook', '6'); same(s.read('dampy_royalty_v1').stores.AU.ebookTax, 'yes', 'A newly typed price includes it by its label'); s.close();
});
test('R14', 'hardcover shows where it is sold apart from a missing printing cost, and nothing stands in for the cost', async () => {
  const R = load('royalty'), hc = (store, more) => R.print('hc', { store, ink: 'black', trim: 'regular', pages: 110, price: 40, cut: { from: 13.99 }, ...more });
  for (const ink of ['black', 'premium']) for (const store of ['CA', 'AU']) { const r = hc(store, { ink }); ok(r.unit === null && r.cost === null && r.unavailable && !r.rate, store + ' has no estimate, even with a price point'); ok(r.problem.includes('no hardcover figure in ' + R.STORES[store].currency), 'The reason is the cost'); }
  ok(R.HC_SOLD.CA.sold && /through Amazon\.com/.test(hc('CA').problem) && !R.HC_SOLD.AU.sold && /isn’t on Amazon’s hardcover distribution list/.test(hc('AU').problem), 'Where it is sold is its own fact');
  const s = R.blankState(); s.market = 'CA'; s.planning = 'USD'; const sales = { low: {}, base: { hc: '10' }, high: {} }; s.stores = { CA: Object.assign(R.blankStore(), { hc: '40', hcNet: 'yes', fx: '0.7', sales }), US: Object.assign(R.blankStore(), { hc: '40', sales: { low: {}, base: {}, high: {} } }) };
  const est = R.estimate(s, { pages: 110, trim: 'regular' }); same([est.active.items.hc.unit, est.active.scenarios.base.gross, est.totals.base.partial], [null, 0, true], 'No US cost and no exchange rate is used'); ok(est.missing.some((m) => /hardcover sales are not counted/.test(m)), 'And the gap is named');
  const d = await device().open(); d.tab('revenue'); d.set('roy-market', 'CA', 'change'); ok(/Where it is sold: Sold in Canada through Amazon\.com/.test(d.text('roy-hcFacts')) && /Printing cost: Amazon’s cost table has no hardcover figure in CAD/.test(d.text('roy-hcFacts')) && !d.$('roy-hc') && d.$('roy-pb'), 'Two facts on screen'); d.set('roy-market', 'AU', 'change'); ok(/isn’t on Amazon’s hardcover distribution list/.test(d.text('roy-hcFacts')), 'Australia'); d.set('roy-market', 'US', 'change'); ok(!d.$('roy-hcFacts') && d.$('roy-hc'), 'Not shown where it can be estimated'); d.close();
});
test('R15', 'Japan’s limits include its 10% tax, and Canada, Brazil and Mexico keep an open tax basis', () => {
  const R = load('royalty'), e = (store, price, vatPct, more) => R.ebook({ store, price, vatPct, fileMb: 1, select: true, ...more });
  same([98, 99, 249, 250, 1650, 1651, 20000, 20001].map((p) => [e('JP', p, null, { option: '35' }).unit !== null, e('JP', p, null).why70 === null]), [[false, false], [true, false], [true, false], [true, true], [true, true], [true, false], [true, false], [false, false]], 'Both edges of the 35% and 70% ranges in yen');
  same([R.TAX_RATES.JP.rate, Object.keys(R.TAX_RATES).length, R.TAX_RATES.JP.source.url], [10, 1, 'https://kdp.amazon.com/en_US/help/topic/G201849770'], 'Only Japan has a rate with a source');
  near(e('JP', 1100, null).unit, 699, '(1,100 / 1.10 - 1) x 70%'); near(e('JP', 1100, null, { option: '35' }).unit, 350, '1,100 / 1.10 x 35%'); same(e('JP', 1100, null).unit, e('JP', 1100, 10).unit, 'Typing 10 doesn’t take it off again');
  same([...R.EBOOK_OPEN], ['CA', 'BR', 'MX'], 'Open stores');
  for (const store of R.EBOOK_OPEN) { const t = R.EBOOK[store], mid = Math.round((t.min70 + t.max70) / 2);
    const blank = e(store, mid, null); ok(blank.unit === null && blank.missing && /none is assumed/.test(blank.problem), store + ' assumes no 0% and no other rate'); ok(!e(store, t.min35[0] - 0.01, null).missing, store + ' too low either way');
    same([e(store, mid, 10).rate, e(store, mid, 10).check], [70, ''], store + ' is shown where tax changes no limit'); near(e(store, mid, 10, { option: '35' }).unit, Math.round(Number((mid / 1.1 * 35).toPrecision(12))) / 100, store + ' with the typed tax off once');
    const edge = Math.round(t.max70 * 1.05 * 100) / 100, r = e(store, edge, 10); same(r.rate, 35, store + ' counts the certain 35%'); ok(/70% isn’t confirmed/.test(r.check) && /check this price in KDP/.test(r.check), store + ' flags 70%'); ok(e(store, edge, 10, { option: '70' }).missing && e(store, edge, 10, { option: '35' }).check === '', store + ' 70% alone is left out, and 35% alone has no question');
    same(e(store, edge, 0).rate, 35, store + ' with no tax typed is simply above the range'); ok(e(store, t.min35[0], 10, { option: '35' }).missing, store + ' lowest price is met only with tax'); }
  same([e('US', 5, null).rate, e('US', 5, null).tax], [70, 0], 'Amazon.com prices carry no tax');
});
test('R16', '70% in stores that need KDP Select counts only a current enrollment with dates', async () => {
  const R = load('royalty'), S = load('select'), sales = { low: {}, base: { ebook: '10' }, high: {} }, NEED = ['IN', 'BR', 'JP', 'MX'], price = { IN: '299', BR: '9.99', JP: '999', MX: '99' };
  same(Object.keys(R.EBOOK).filter((c) => R.EBOOK[c].selectFor70).sort(), [...NEED].sort(), 'Brazil, Japan and Mexico, and India from our own dated table');
  for (const store of NEED) { const s = R.blankState(); s.market = store; s.fileMb = '1'; s.stores[store] = Object.assign(R.blankStore(), { ebook: price[store], ebookTax: 'yes', vat: '0', sales }); const run = (book, select = 'auto') => { s.select = select; return R.estimate(s, { pages: 110, trim: 'regular', ...book }).active.items.ebook; };
    same(run({ selectActive: true, selectConfirmed: true }).rate, 70, store + ' enrolled'); for (const [book, choice] of [[{}, 'auto'], [{ selectActive: true }, 'auto'], [{ selectActive: true }, 'yes'], [{}, 'yes'], [{ selectActive: true, selectConfirmed: true }, 'no']]) { const r = run(book, choice); ok(r.rate === 35 && /current KDP Select enrollment/.test(r.why70), store + ' without a confirmed term: ' + JSON.stringify([book, choice])); } }
  const rec = (more) => ({ ...S.blankRecord(), status: 'enrolled', start: '2026-12-01', end: '2027-03-01', endFrom: 'kdp', ...more }); same(['2026-12-01', '2027-02-20', '2027-03-01', '2027-03-02', '2026-11-30'].map((d) => S.isConfirmed(rec(), d)), [true, true, true, false, false], 'By the dates'); ok(!S.isConfirmed(rec({ autoRenew: 'on' }), '2027-03-10') && S.isActive(rec({ autoRenew: 'on' }), '2027-03-10'), 'An expected renewal keeps the lock but doesn’t confirm 70%'); ok(!S.isConfirmed(rec({ status: 'unset' }), '2026-12-10') && !S.isConfirmed(rec({ status: 'never' }), '2026-12-10'), 'Unknown or never');
  const s = await device().open(); s.plan().title = 'Invented Bells'; s.plan().kdpSelect = true; s.tab('revenue'); s.set('roy-fileMb', '1'); s.set('roy-market', 'JP', 'change'); s.set('roy-ebook', '999'); ok(/35%/.test(s.text('royaltyResults')) && /Pipeline tab doesn’t confirm one/.test(s.text('royaltyResults')), 'A ticked box alone isn’t enough'); ok(/Blank uses 10%/.test(s.text('royaltyPanel')) && s.$('roy-vat').value === '', 'The rate and its source are shown, and the field stays empty');
  s.tab('weekly'); s.set('sel-status', 'enrolled', 'change'); s.set('sel-start', S.addDays(S.today(), -5), 'change'); s.set('sel-end', S.addDays(S.today(), 85), 'change'); s.tab('revenue'); ok(/Kindle eBook: [^·]*· 70%/.test(s.text('royaltyResults')), 'Dates from KDP confirm it: ' + s.text('royaltyResults').slice(0, 160)); s.close();
});
test('R19', 'an estimated KDP Select term never confirms 70%, and never opens the other stores either', async () => {
  const R = load('royalty'), S = load('select'), start = '2026-12-01', end = '2027-03-01', at = ['2027-02-28', end, '2027-03-02'], plan = { title: 'Invented Bells', selectInPlan: false, selectIntent: false };
  const rec = (more) => ({ ...S.blankRecord('Invented Bells'), status: 'enrolled', start, end, ...more }), all = (x) => at.map((d) => S.enrollment(x, d)), locked = (x) => at.every((d) => S.guard(x, d, plan).length > 0);
  for (const autoRenew of ['unsure', 'on', 'off']) { const guess = rec({ autoRenew }), kdp = rec({ autoRenew, endFrom: 'kdp' }), after = autoRenew === 'off' ? 'none' : 'estimated';
    same(all(guess), ['estimated', 'estimated', after], 'Worked out, renewal ' + autoRenew); same(at.map((d) => S.isConfirmed(guess, d)), [false, false, false], 'Not confirmed on any day'); same(all(kdp), ['confirmed', 'confirmed', after], 'Copied from KDP, renewal ' + autoRenew); ok(locked(guess) && locked(kdp), 'Locked before, on and after the end date'); }
  ok(/worked out, not copied from KDP/.test(S.guard(rec(), at[0], plan)[0]) && !/worked out/.test(S.guard(rec({ endFrom: 'kdp' }), at[0], plan)[0]) && /worked out/.test(S.reminder(rec(), at[0]).text) && /worked out/.test(S.calendar(rec()).replace(/\r\n /g, '')), 'Lock, reminder and calendar file name an estimate as one');
  const sales = { low: {}, base: { ebook: '10', kenp: '100' }, high: {} }; for (const [store, price] of [['IN', '299'], ['BR', '9.99'], ['JP', '999'], ['MX', '99']]) { const s = R.blankState(); s.market = store; s.fileMb = '1'; s.stores[store] = Object.assign(R.blankStore(), { ebook: price, ebookTax: 'yes', vat: '0', kenpRate: '1', sales });
    const run = (book, option = 'auto', select = 'auto') => { s.option = option; s.select = select; return R.estimate(s, { pages: 110, trim: 'regular', ...book }); }, guess = { selectActive: true, selectEstimated: true }, e = run(guess), only70 = run(guess, '70');
    same([e.active.items.ebook.rate, run({ selectActive: true, selectConfirmed: true }).active.items.ebook.rate, run(guess, 'auto', 'no').active.items.ebook.check], [35, 70, ''], store + ' rates'); ok(/70% isn’t confirmed: .*end date.*Pipeline tab/.test(e.active.items.ebook.check) && e.missing.some((x) => /pages read are counted on an estimated KDP Select term/.test(x)), store + ' says what is estimated and what would confirm it'); ok(only70.active.items.ebook.unit === null && only70.active.items.ebook.missing && only70.totals.base.partial, store + ' 70% alone stays out of the total'); }
  // A record saved before this rule, without a word on where its date came from.
  const day = S.today(), old = { v: 1, books: { 'invented bells': { title: 'Invented Bells', status: 'enrolled', start: S.addDays(day, -5), end: S.addDays(day, 85), autoRenew: 'on', remindDays: 14 } } }, s = await device({ dampy_kdp_select_v1: JSON.stringify(old) }).open(undefined, guardSaves); s.plan().title = 'Invented Bells'; s.tab('revenue'); s.set('roy-fileMb', '1'); s.set('roy-market', 'JP', 'change'); s.set('roy-ebook', '999');
  ok(/· 35%/.test(s.text('royaltyResults')) && /70% isn’t confirmed/.test(s.text('royaltyResults')) && /yes, by an estimated date/.test(s.text('royaltyPanel')), 'An old record stops counting as confirmed'); s.tab('weekly'); same([s.$('sel-start').value, s.$('sel-end').value], [S.addDays(day, -5), S.addDays(day, 85)], 'And keeps its dates');
  s.w.__g.fail = 'full'; s.press('sel-copied'); ok(s.$('sel-copied') && s.$('sel-estimate'), 'A confirmation that isn’t saved doesn’t count'); s.w.__g.fail = ''; s.press('sel-copied'); ok(!s.$('sel-copied') && !s.$('sel-estimate') && s.read('dampy_kdp_select_v1').books['invented bells'].endFrom === 'kdp', 'The same date can be confirmed without retyping it'); ok(/KDP Select until/.test(s.w.eval("DampySelect.guard(JSON.parse(localStorage.getItem('dampy_kdp_select_v1')).books['invented bells'],DampySelect.today(),{title:'Invented Bells'})[0]")), 'The lock stays'); s.tab('revenue'); ok(/· 70%/.test(s.text('royaltyResults')), 'Now 70% counts'); s.close();
  // A term that rolled over by itself: the button confirms the new dates, not the old ones.
  const late = { v: 1, books: { 'invented bells': { ...old.books['invented bells'], start: S.addDays(day, -100), end: S.addDays(day, -10), endFrom: 'kdp' } } }, x = await device({ dampy_kdp_select_v1: JSON.stringify(late) }).open(); x.plan().title = 'Invented Bells'; x.tab('weekly'); ok(x.$('sel-copied').textContent.includes(S.addDays(day, 80)), 'Offers the expected date'); x.press('sel-copied'); const b = x.read('dampy_kdp_select_v1').books['invented bells']; same([b.start, b.end, b.endFrom, S.isConfirmed(b, day)], [S.addDays(day, -10), S.addDays(day, 80), 'kdp', true], 'Confirmed for the new term'); x.close();
});
test('R17', 'the cautious 20% check needs both tax bases, uses the cheapest print price and never touches 35%', () => {
  const R = load('royalty'), gb = (price, vatPct, printTax, more) => R.ebook({ store: 'GB', price, vatPct, fileMb: 1, printPrice: 10, printTax, ...more });
  same([gb(8, 0, 0).rate, gb(8.01, 0, 0).rate, gb(9.6, 20, 20).rate, gb(9.61, 20, 20).rate], [70, 35, 70, 35], 'Exactly 20% below passes, a penny over doesn’t');
  const gross = gb(9, 20, 0); same(gross.rate, 35, 'Passes only without tax'); ok(/only one of them passes/.test(gross.why70) && /our cautious check/.test(gross.why70), 'Named as our check, to verify in KDP'); const net = gb(8.5, 0, 20); same(net.rate, 35, 'Passes only with tax'); ok(/only one of them passes/.test(net.why70), 'Said'); ok(!/only one/.test(gb(9.9, 0, 0).why70), 'Fails both');
  const gap = gb(9, 20, null); same(gap.rate, 35, 'Without a print tax rate the certain 35% counts'); ok(/needs the tax added to your print price/.test(gap.check) && /check this price in KDP/.test(gap.check), 'And 70% is flagged'); ok(gb(9, 20, null, { option: '70' }).missing, '70% alone is left out'); same([gb(8, 20, null).rate, gb(8, 20, null).check], [70, ''], 'No rate is needed when any rate gives the same answer');
  ok(/may include tax/.test(gb(5, 20, 20, { printUnsure: true }).check), 'An unconfirmed print price can’t be compared'); for (const [p, tax, more] of [[9, 0], [9, null], [12, 0], [5, 20, { printUnsure: true }]]) same([gb(p, 20, tax, { option: '35', ...more }).rate, gb(p, 20, tax, { option: '35', ...more }).check], [35, ''], '35% is never blocked');
  const est = (code, x, others = {}) => { const s = R.blankState(); s.market = code; s.fileMb = '1'; s.stores = { [code]: Object.assign(R.blankStore(), { ebookTax: 'yes', pbNet: 'yes', hcNet: 'yes', sales: { low: {}, base: { ebook: '10' }, high: {} } }, x), ...others }; return R.estimate(s, { pages: 110, trim: 'regular' }); };
  same([est('US', { ebook: '9.99', pb: '12', hc: '30' }).active.items.ebook.rate, est('US', { ebook: '9.99', pb: '15', hc: '30' }).active.items.ebook.rate, est('US', { ebook: '9.99', pb: '30', hc: '12' }).active.items.ebook.rate], [35, 70, 35], 'The cheapest edition decides');
  const foreign = est('CA', { ebook: '9.99', vat: '0', fx: '0.7' }, { US: Object.assign(R.blankStore(), { pb: '10' }) }); same(foreign.active.items.ebook.rate, 70, 'No print price is converted from another store'); ok(est('CA', { ebook: '9.99', vat: '0', hc: '5' }).active.items.ebook.rate === 70, 'Nor taken from a format the store doesn’t sell in its currency');
  const flagged = est('GB', { ebook: '9', vat: '20', pb: '10' }); near(flagged.active.scenarios.base.gross, 26.3, 'The rest of the estimate still works'); ok(flagged.missing.some((m) => /Counted at 35%. 70% isn’t confirmed/.test(m)), 'And the flag is in the list'); ok(R.MISSING.some((m) => m.id === 'ebookPrint' && /not an Amazon-confirmed test/.test(m.why)), 'Worded as ours');
});
test('R11', 'a print price saved before the field said “without tax” is kept, and asked about before it counts', async () => {
  const old = { v: 1, market: 'DE', planning: 'EUR', pbInk: 'black', pages: '110', stores: { DE: { pb: '10.68', sales: { low: {}, base: { pb: '10' }, high: {} } }, US: { pb: '12', sales: { low: {}, base: { pb: '10' }, high: {} } } } }, dev = device({ dampy_royalty_v1: JSON.stringify(old) });
  let s = await dev.open(); s.tab('revenue'); same(s.$('roy-pb').value, '10.68', 'Kept as it was'); ok(/may include tax/.test(s.text('royaltyResults')) && /Paperback €10\.68/.test(s.text('roy-taxAsk')), 'Asked'); ok(/\*/.test(s.text('profitBase')), 'Not counted: ' + s.text('profitBase')); same(s.read('dampy_royalty_v1').stores.DE.pbNet, undefined, 'Opening the page answers nothing');
  s.press('roy-taxYes'); ok(!s.$('roy-taxAsk') && /60%/.test(s.text('royaltyResults')), 'Counted after the answer'); same(s.$('roy-pb').value, '10.68', 'Still the same price'); s.close();
  s = await dev.open(); s.tab('revenue'); ok(!s.$('roy-taxAsk'), 'Not asked twice'); s.set('roy-market', 'US', 'change'); ok(!s.$('roy-taxAsk') && /without tax/.test(s.$('roy-pb').closest('label').textContent), 'Amazon.com needs no question, and the label says it'); s.set('roy-market', 'FR', 'change'); s.set('roy-pb', '9.98'); same(s.read('dampy_royalty_v1').stores.FR.pbNet, 'yes', 'A newly typed price is without tax by its label'); s.close();
});
test('R9', 'the payout per page is only ever what the user typed, and can differ by scenario', async () => {
  const R = load('royalty'), sales = { low: { kenp: '1000' }, base: { kenp: '1000' }, high: { kenp: '1000' } }, r = (x) => R.estimate(royaltyState(R, { sales, ...x }), PLAN);
  let e = r({}); ok(e.active.items.kenp.missing && e.totals.base.royalties === 0 && e.totals.base.partial, 'Nothing typed'); e = r({ kenpRate: '0.004' }); same(['low', 'base', 'high'].map((k) => e.totals[k].royalties), [4, 4, 4], 'One payout');
  e = r({ kenpRate: '0.004', kenpLow: '0.003', kenpHigh: '0.005' }); same(['low', 'base', 'high'].map((k) => e.totals[k].royalties), [3, 4, 5], 'Three payouts');
  const s = await device().open(); s.tab('revenue'); same(s.$('roy-kenpRate').value, '', 'Blank to start'); ok(/no fixed rate is guaranteed/.test(s.text('royaltyPanel')), 'Said on screen');
  s.set('roy-market', 'IN', 'change'); ok(!s.$('roy-pb') && !s.$('roy-hc') && /Not available for Amazon\.in: paperback, hardcover/.test(s.text('roy-gone')), 'India has no print fields'); s.set('roy-market', 'JP', 'change'); ok(s.$('roy-pb') && !s.$('roy-hc'), 'Japan has paperback only');
  s.set('roy-market', 'PL', 'change'); ok(/50% below PLN.40\.00, 60% from PLN.40\.00/.test(s.text('royaltyPanel')) && /verified by Dot on 2026-12-27/.test(s.text('royaltyPanel')), 'Price point with its source'); s.set('roy-pbInk', 'black', 'change'); s.set('roy-pages', '110'); s.set('roy-pb', '39.50'); ok(/Paperback: [^·]*· 50% ·/.test(s.text('royaltyResults')), 'PLN 39.50 pays 50%: ' + s.text('royaltyResults').slice(0, 300)); s.close();
});
test('R3', 'scenarios, tax, currency and break-even follow the typed numbers', () => {
  const R = load('royalty'), s = royaltyState(R, { ebook: '6.99', wht: '15', sales: { low: { ebook: '50' }, base: { ebook: '100' }, high: { ebook: '200' } } }, { otherTax: '10' });
  s.stores.IN = Object.assign(R.blankStore(), { ebook: '299', sales: { low: {}, base: { ebook: '10' }, high: {} } });
  let r = R.estimate(s, PLAN, { ads: 100, other: 20, startup: 500 });
  const unit = r.active.items.ebook.unit; near(unit, 4.68, 'Unit'); near(r.active.scenarios.base.withheld, 70.2, 'Withheld');
  ok(r.missing.some((m) => /Amazon\.in is not in the USD total/.test(m)) && r.totals.base.partial, 'No exchange rate, so India is left out and said so');
  near(r.totals.base.after, (468 - 70.2 - 120) * 0.9, 'After costs and tax'); near(r.totals.low.after, 78.9 * 0.9, 'Low');
  near(r.totals.base.payback, 500 / r.totals.base.after, 'Payback'); same(r.breakEven.ebook, { perMonth: 31, startup: 126 }, 'Break-even sales');
  s.stores.IN.fx = '0.012'; r = R.estimate(s, PLAN, {}); near(r.totals.base.royalties, 397.8 + 10 * r.stores.find((x) => x.code === 'IN').items.ebook.unit * 0.012, 'India converted at the typed rate');
});
test('R4', 'a new workspace shows no invented sales, and typed ones survive a restart', async () => {
  const dev = device(); let s = await dev.open(); s.tab('revenue');
  same([s.text('profitLow'), s.text('profitBase'), s.text('profitHigh'), s.text('bannerRevenueReadout')], Array(4).fill('No sales entered'), 'Fresh start');
  same([...s.d.querySelectorAll('#royaltyPanel input[type=number]')].filter((x) => x.value !== '').map((x) => x.id), [], 'No figure is filled in');
  s.set('profitAds', '1000000'); ok(/^-\$1,000,000/.test(s.text('profitBase')), 'Costs alone show a loss: ' + s.text('profitBase')); s.set('profitAds', '0');
  s.set('roy-fileMb', '2'); s.set('roy-ebook', '6.99'); s.set('roy-base-ebook', '100');
  ok(/^\$468\.00/.test(s.text('profitBase')), 'Base scenario: ' + s.text('profitBase')); same(s.text('profitLow'), 'No sales entered', 'Low stays blank'); ok(/^\$468\.00\/mo/.test(s.text('bannerRevenueReadout')), 'Banner');
  ok(/Missing: Enter your payout per page/.test(s.text('royaltyResults')), 'Missing page rate shown');
  s.w.eval('downloadKdpUploadZip()'); const sheet = zipEntries(s.saved[0].blob.b)['07_2026_KDP_Revenue_and_Pricing_Sheet.csv'].toString(); ok(/^Amazon\.com,USD,Kindle eBook,6\.99,70%,0\.3,4\.68,,100,,/m.test(sheet) && /pages read,[^\n]*MISSING/.test(sheet), 'The planning ZIP carries the same figures'); ok(!sheet.includes('0.0045'), 'No invented page rate in the sheet');
  s.close(); s = await dev.open(); s.tab('revenue'); ok(/^\$468\.00/.test(s.text('profitBase')), 'After a restart'); same(s.$('roy-base-ebook').value, '100', 'Field'); s.close();
});
test('R5', 'only figures the user changed move over from the old simulator', async () => {
  const sim = { fxInr: 84.5, ebookPrice: 4.99, ebookMb: 12, ebookUnits: 90, kenpPages: 220, kenpRate: 0.0045, kenpReaders: 140, pbPrice: 24.99, pbUnits: 7, hcPrice: 34.99, hcUnits: 25 };
  const s = await device({ dampy_kdp_studio_v1: JSON.stringify({ sim }) }).open(); s.tab('revenue');
  same([s.$('roy-ebook').value, s.$('roy-pb').value, s.$('roy-kenpRate').value, s.$('roy-fileMb').value], ['4.99', '', '', ''], 'Prices');
  same([s.$('roy-base-ebook').value, s.$('roy-base-pb').value, s.$('roy-base-hc').value, s.$('roy-base-kenp').value], ['', '7', '', ''], 'Sales'); s.close();
});
test('R6', 'saved data fits the workspace backup, and an unreadable copy is kept', async () => {
  const dev = device({ dampy_royalty_v1: '{"stores":' }); const s = await dev.open(); s.tab('revenue'); s.set('roy-ebook', '5'); s.tab('weekly'); s.set('sel-status', 'never', 'change'); s.close();
  const kept = Object.entries(dev.stored()).filter(([k]) => /^dampy_(royalty|kdp_select|research)/.test(k)); ok(kept.length >= 3, 'Keys: ' + kept.map((x) => x[0]));
  for (const [k, v] of kept) { ok(/^dampy_[a-z0-9_]{1,60}$/.test(k), 'The backup would skip ' + k); JSON.parse(v); }
  same(JSON.parse(dev.stored().dampy_royalty_v1_unread), '{"stores":', 'Unreadable copy');
  const t = await dev.open(); t.tab('revenue'); t.w.localStorage.setItem('dampy_royalty_v1', JSON.stringify({ v: 1, market: 'GB', stores: { GB: { ebook: '3.33' } } })); t.set('roy-ebook', '9'); same(t.read('dampy_royalty_v1').stores, { GB: { ebook: '3.33' } }, 'A copy written elsewhere is not changed from an older form'); same(t.$('roy-ebook').value, '3.33', 'The newer copy is shown'); t.close();
});

// ==================== KDP Select ====================
const enrolled = (S, title, start, more) => ({ ...S.blankRecord(title), status: 'enrolled', start, end: S.addDays(start, 90), ...more });
test('S1', 'the term, the reminder window and the end date are counted in calendar days', () => {
  const S = load('select'); same(S.addDays('2027-12-01', 90), '2028-02-29', 'Across a leap day'); same(S.dayNo('2027-02-30'), null, 'Impossible date');
  const r = enrolled(S, 'Ferry', '2027-01-01'); same(r.end, '2027-04-01', 'End');
  same(['2026-12-31', '2027-01-01', '2027-03-17', '2027-03-18', '2027-04-01', '2027-04-02'].map((d) => S.phase(r, d).id), ['scheduled', 'active', 'active', 'due', 'due', 'renewed'], 'Phases');
  same(S.reminder(r, '2027-03-17'), null, 'Not yet'); ok(/14 days left/.test(S.reminder(r, '2027-03-18').text), 'First reminder'); ok(/may have renewed/.test(S.reminder(r, '2027-04-02').text), 'After the end');
  same(S.phase({ ...r, autoRenew: 'off' }, '2027-04-02').id, 'over', 'Renewal off');
});
test('S2', 'the lock opens only on a confirmation, and any change closes it again', () => {
  const S = load('select'), plan = { title: 'Ferry', selectInPlan: false, selectIntent: false }, late = '2027-06-01', r = enrolled(S, 'Ferry', '2027-01-01', { autoRenew: 'off' });
  ok(S.guard(r, late, plan).length, 'A passed end date alone must not open it'); throws(() => S.release(r, late, false), /Tick/, 'Untricked confirmation'); throws(() => S.release(r, '2027-02-01', true), /not ended/, 'During the term');
  const open = S.release(r, late, true); same(S.guard(open, late, plan), [], 'Open after confirming');
  ok(S.guard({ ...open, end: '2027-09-01' }, late, plan).length && S.guard({ ...open, end: '2027-05-30' }, late, plan).length && S.guard({ ...open, autoRenew: 'on' }, late, plan).length, 'Changed dates close it');
  ok(S.guard(open, late, { ...plan, title: 'Ferry 2' }).length, 'Another title'); ok(S.guard(open, late, { ...plan, selectInPlan: true }).length, 'Book plan says Select'); ok(S.guard(open, late, { ...plan, selectIntent: true }).length, 'Production says Select');
  ok(S.guard(S.blankRecord('Ferry'), late, plan).length, 'No answer yet'); throws(() => S.release(S.blankRecord('Ferry'), late, true), /not ended/, 'Nothing to confirm');
});
test('S8', 'a term marked to renew rolls on by 90 days, reminds 14 days before each end and never opens the lock', () => {
  const S = load('select'), r = enrolled(S, 'Ferry', '2027-01-01', { autoRenew: 'on' }), plan = { title: 'Ferry' }, at = (d) => { const p = S.phase(r, d); return [p.id, p.day, p.end, p.renewals]; };
  same([S.TERM_DAYS, r.remindDays], [90, 14], 'Confirmed rules'); ok(S.RULES.sources.length === 2 && S.RULES.sources.every((x) => /^https:\/\/kdp\.amazon\.com\/[^?#]+$/.test(x.url)) && S.RULES.verifiedOn === '2026-12-27' && /no time of day/.test(S.RULES.open), 'With their sources and what they leave open');
  same(at('2027-03-17'), ['active', 75, '2027-04-01', 0], '15 days before'); same(at('2027-03-18'), ['due', 76, '2027-04-01', 0], '14 days before'); same(at('2027-04-01'), ['due', 90, '2027-04-01', 0], 'Day 90'); same(at('2027-04-02'), ['active', 1, '2027-06-30', 1], 'Next term'); same(at('2027-06-16'), ['due', 76, '2027-06-30', 1], 'Next reminder'); same(at('2027-06-30'), ['due', 90, '2027-06-30', 1], 'Its last day'); same(at('2027-07-01'), ['active', 1, '2027-09-28', 2], 'Third term');
  ok(/expected to renew on 2027-06-30/.test(S.reminder(r, '2027-06-20').text) && /switch it off in KDP first/.test(S.reminder(r, '2027-03-20').text), 'Reminder text');
  for (const d of ['2027-04-02', '2027-07-01', '2029-01-01']) { ok(/expected to be in KDP Select until/.test(S.guard(r, d, plan)[0]), 'Locked on ' + d + ', with the reason'); throws(() => S.release(r, d, true), /not ended/, 'Confirming on ' + d); }
  const kdp = { ...r, end: '2027-04-03', endFrom: 'kdp' }; same([S.phase(kdp, '2027-04-03').id, S.phase(kdp, '2027-04-04').end, S.phase(kdp, '2027-03-20').id, S.phase(kdp, '2027-03-19').id], ['due', '2027-07-02', 'due', 'active'], 'The date copied from KDP counts, not day 90');
  const flat = S.calendar(r, new Date('2027-01-02T00:00:00Z')).replace(/\r\n /g, ''); same((flat.match(/RRULE:FREQ=DAILY;INTERVAL=90;COUNT=4/g) || []).length, 2, 'Calendar repeats'); ok(!/RRULE/.test(S.calendar({ ...r, autoRenew: 'off' })), 'Not when renewal is off');
});
test('S3', 'the calendar file is valid and carries both alarms', () => {
  const S = load('select'), ics = S.calendar(enrolled(S, 'Ferry, tides; ' + 'দীর্ঘ শিরোনাম '.repeat(6), '2027-01-01'), new Date('2027-01-02T00:00:00Z')), lines = ics.split('\r\n');
  ok(lines.every((l) => Buffer.byteLength(l) <= 75) && !/[^\r]\n/.test(ics), 'Line length and endings'); const flat = ics.replace(/\r\n /g, '');
  same((flat.match(/BEGIN:VALARM/g) || []).length, 2, 'Alarms'); ok(flat.includes('DTSTART;VALUE=DATE:20270318') && flat.includes('DTSTART;VALUE=DATE:20270401'), 'Days'); ok(flat.includes('Ferry\\, tides\\;'), 'Escapes'); ok(!flat.includes('\ufffd'), 'No broken letters');
});
test('S4', 'store rules catch missing details, wrong ISBNs and other sellers’ names', () => {
  const S = load('select'), m = { title: 'Ferry', author: 'A. Writer', language: 'en', description: 'A long enough invented description of a ferry that crosses a lake at night.', publisher: 'A. Writer', date: '2027-05-01', isbn: '', printIsbn: '', categories: ['History', 'Travel'] };
  const book = { text: 'Text', cover: { width: 1600, height: 2560, bytes: 1000 }, images: [] }, e = (id, x, b) => S.check(id, { ...m, ...x }, { ...book, ...b }).errors;
  for (const id of Object.keys(S.STORES)) { same(e(id), [], id + ' accepts a complete book'); ok(S.STORES[id].sources.every((x) => /^https:/.test(x.url) && x.copyDate), 'Dated store rules'); }
  ok(e('google', { isbn: '9780306406158' }).length && !e('google', { isbn: '978-0-306-40615-7' }).length, 'ISBN check digit'); ok(e('google', { isbn: '9780306406157', printIsbn: '978 0306406157' }).length, 'Print ISBN reused');
  ok(e('apple', { publisher: '' }).length && e('kobo', { date: '' }).length && e('apple', { categories: ['One'] }).length, 'Required details'); ok(e('apple', {}, { text: 'Read it free on Kindle Unlimited' }).length, 'Apple: other seller named'); ok(!e('apple', {}, { text: 'They crossed the Amazonian forest.' }).length, 'Ordinary words are fine');
});
const BOOK = 'Introduction\n\nThe lantern ferry left at dusk.\n\nChapter 1: The lake\n\nIt was calm.\n\nChapter 2: The far shore\n\nThey arrived.';
function fillBook(s, title = 'The Lantern Ferry') {
  Object.assign(s.plan(), { title, subtitle: 'An invented crossing', author: 'A. Writer', kdpSelect: false, categories: ['History', 'Travel', 'Boats'] }); s.w.eval('saveState()');
  s.$('pubManuscript').value = BOOK; s.$('pubStoryDescription').value = 'A long enough invented description of a ferry that crosses a lake at night.'; s.$('pubReferences').value = ''; s.$('pubIllustratedEpub').checked = false; s.tab('weekly');
}
function zipEntries(b) { const out = {}; let p = 0; while (b.readUInt32LE(p) === 0x04034b50) { const size = b.readUInt32LE(p + 18), n = b.readUInt16LE(p + 26), at = p + 30 + n + b.readUInt16LE(p + 28); out[b.toString('utf8', p + 30, p + 30 + n)] = b.subarray(at, at + size); p = at + size; } return out; }
test('S5', 'no store file can be made until the user confirms, even by calling the export directly', async () => {
  const s = await device().open(); fillBook(s); const make = () => s.w.eval("DampyPublishing.buildStorePackage('kobo')"), today = s.w.eval('DampySelect.today()'), ago = (n) => s.w.eval('DampySelect.addDays(DampySelect.today(),' + -n + ')');
  ok(s.$('wide-make-kobo').disabled, 'Button off'); await rejects(make(), /ever been in KDP Select/, 'Not answered');
  s.set('sel-status', 'enrolled', 'change'); s.set('sel-start', ago(10), 'change'); same(s.$('sel-end').value, s.w.eval("DampySelect.addDays('" + ago(10) + "',90)"), 'End date filled in'); ok(/worked out, not copied from KDP/.test(s.text('sel-estimate')), 'Marked as worked out'); await rejects(make(), /in KDP Select until/, 'During the term'); ok(!s.$('sel-confirm'), 'Nothing to confirm during the term');
  s.set('sel-end', ago(-70), 'change'); ok(!s.$('sel-estimate'), 'Copied from KDP'); s.set('sel-start', ago(200), 'change'); same(s.$('sel-end').value, ago(-70), 'A date copied from KDP is not replaced'); s.set('sel-end', ago(110), 'change'); await rejects(make(), /Confirm in your KDP Bookshelf/, 'Ended but not confirmed'); s.press('sel-release'); await rejects(make(), /Confirm/, 'Pressed without ticking');
  s.$('sel-confirm').checked = true; s.press('sel-release'); s.set('wide-language', 'en', 'change'); s.set('wide-date', today, 'change'); s.set('wide-publisher', 'A. Writer', 'change'); ok(!s.$('wide-make-kobo').disabled, 'Button on'); same((await make()).name, 'Kobo_the-lantern-ferry.zip', 'File');
  s.plan().kdpSelect = true; await rejects(make(), /Book plan still says/, 'Plan changed back'); s.plan().kdpSelect = false; s.plan().title = 'Another Ferry'; await rejects(make(), /No KDP Select answer|ever been/, 'Another book'); same(s.saved.length, 0, 'Nothing was saved by a refused export'); s.close();
});
test('S6', 'each store gets a complete EPUB with one lasting identifier, its cover first, and details to copy', async () => {
  const dev = device(); let s = await dev.open(); fillBook(s); s.set('sel-status', 'never', 'change'); s.$('sel-confirm').checked = true; s.press('sel-release');
  for (const [k, v] of Object.entries({ language: 'bn', date: '2027-05-01', publisher: 'Writer & Co' })) s.set('wide-' + k, v, 'change');
  const ids = new Set();
  for (const id of ['google', 'kobo', 'apple']) {
    const out = await s.w.eval("DampyPublishing.buildStorePackage('" + id + "')"), z = zipEntries(out.blob.b), epub = Object.keys(z).find((n) => n.endsWith('.epub')), e = zipEntries(z[epub]), opf = e['OEBPS/content.opf'].toString();
    same(Object.keys(z).length, 3, id + ' files'); if (id === 'google') ok(z['the-lantern-ferry_frontcover.jpg'], 'Google cover name'); same(Object.keys(e)[0], 'mimetype', 'mimetype first');
    ids.add(opf.match(/<dc:identifier id="bookid">([^<]*)/)[1]); ok(opf.includes('<dc:publisher>Writer &amp; Co</dc:publisher><dc:date>2027-05-01</dc:date>') && opf.includes('<dc:language>bn</dc:language>'), id + ' details'); ok(/<spine[^>]*><itemref idref="coverpage"\/>/.test(opf) && e['OEBPS/cover.xhtml'], id + ' cover page');
    for (const h of [...opf.matchAll(/href="([^"]+)"/g)].map((x) => x[1])) ok(e['OEBPS/' + h], id + ' lists a missing file ' + h);
    const info = z['Store_details.txt'].toString(); ok(/was never enrolled/.test(info) && /copy dated 2026/.test(info) && /has not uploaded/.test(info), 'Details file');
  }
  s.close(); s = await dev.open(); s.$('pubManuscript').value = BOOK; s.$('pubStoryDescription').value = 'A long enough invented description of a ferry that crosses a lake at night.'; s.$('pubIllustratedEpub').checked = false; s.tab('weekly');
  const again = zipEntries((await s.w.eval("DampyPublishing.buildStorePackage('kobo')")).blob.b); ids.add(zipEntries(again['the-lantern-ferry.epub'])['OEBPS/content.opf'].toString().match(/<dc:identifier id="bookid">([^<]*)/)[1]);
  same(ids.size, 1, 'The identifier must not change between stores or restarts'); ok(/^urn:uuid:/.test([...ids][0]), 'Identifier'); s.close();
});
test('S7', 'the reminder shows on every tab for any tracked book, and says it can’t reach a closed app', async () => {
  const S = load('select'), today = S.today(), start = S.addDays(today, -80), books = { ferry: enrolled(S, 'Ferry', start) }, dev = device({ dampy_kdp_select_v1: JSON.stringify({ v: 1, books }) });
  const s = await dev.open(); for (const t of ['home', 'production', 'revenue']) { s.tab(t); ok(!s.$('dampySelectNotice').hidden && /Ferry.*10 days left/.test(s.text('dampySelectNotice')), 'Notice on ' + t); }
  s.plan().title = 'Ferry'; s.tab('weekly'); ok(/only remind you while it is open/.test(s.text('selectStatus')), 'Limits stated'); s.press('sel-calendar'); ok(s.saved[0].name.endsWith('.ics') && s.saved[0].blob.b.includes('BEGIN:VALARM'), 'Calendar file');
  s.press('sel-renewed'); same(s.read('dampy_kdp_select_v1').books.ferry.start, S.addDays(start, 90), 'Next term'); ok(s.$('dampySelectNotice').hidden, 'Notice gone after renewal'); s.close();
});

// ==================== Research ====================
const pages = (names) => ({ body: { batchcomplete: true, query: { pages: names.map((title, i) => ({ pageid: i + 1, title, index: i + 1, langlinks: Array.from({ length: 9 + i }, (_, n) => ({ lang: 'l' + n, title })) })) } } });
function months() { const out = [], d = new Date(); for (let k = 15; k >= 1; k--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - k, 1)); out.push(x.getUTCFullYear() + String(x.getUTCMonth() + 1).padStart(2, '0') + '0100'); } return out; }
// Two references per topic: a paper with a DOI and a page of a public body. Their records name the topic.
const topicOf = (u) => new URL(u).searchParams.get('titles');
const record = (u) => { const asked = decodeURIComponent(u.split('/mediawiki/')[1]), [, n] = asked.match(/x(\d+)$/) || []; return { body: [asked.startsWith('10.') ? { title: 'A study of ferries, signals and bells ' + n, DOI: asked, url: 'https://doi.org/' + asked, publicationTitle: 'Journal of Invented Lakes', date: '2024-05', author: [['B.', 'Scholar'], ['C.', 'Reader']], abstractNote: 'In 1712 the lake had 14 ferries.' } : { title: 'Lake ferries, lantern signals and harbour bells', url: asked, websiteTitle: 'Invented Museum' }] }; };
const links = (u) => { const n = topicOf(u).length; return { body: { batchcomplete: true, query: { pages: [{ title: topicOf(u), extlinks: [{ url: 'https://doi.org/10.1234/x' + n }, { url: 'https://museum.example.edu/x' + n }, { url: 'https://example.com/blog' }] }] } } }; };
const fakeWeb = (over = {}) => (u) => {
  if (u.includes('/data/citation/')) return over.record ? over.record(u) : record(u);
  if (u.includes('action=parse')) return over.article ? over.article(u) : { body: { error: { code: 'missingtitle' } } };
  if (u.includes('prop=extlinks')) return over.links ? over.links(u) : links(u);
  if (u.startsWith('https://en.wikipedia.org')) return over.wiki ? over.wiki(u) : pages(['Lake ferries', 'Lantern signals', 'List of ferries', 'Harbour bells']);
  if (u.startsWith('https://wikimedia.org')) return over.views ? over.views(u) : { body: { items: months().map((timestamp, i) => ({ timestamp, views: i < 3 ? 1000 : 1500 })) } };
  return over.books ? over.books(u) : { body: { numFound: 12, docs: [{ key: '/works/OL1W', title: 'Ferries of the Invented Lake', author_name: ['B. Scholar'], first_publish_year: 2025, want_to_read_count: 7 }] } };
};
// The weekly run is off here, so that a test sees only the search it started.
const manual = () => device({ dampy_research_v1: JSON.stringify({ v: 1, auto: false, weeks: {} }) });
const started = (s) => { s.tab('trends'); s.set('res-area', 'night ferries'); s.press('res-start'); };
const idle = (s) => s.until(() => s.$('res-start') && !s.$('res-start').disabled && s.$('researchStatus').textContent !== '', 'research to finish');
test('Q1', 'every figure has its source, link and date, and only the subject is sent out', async () => {
  const s = await manual().open(fakeWeb()); s.plan().title = 'Private working title'; started(s); await idle(s); const run = Object.values(s.read('dampy_research_v1').weeks)[0];
  same(run.topics.map((t) => t.title), ['Lake ferries', 'Lantern signals', 'Harbour bells'], 'Topics, without list pages'); same(run.topics[0].evidence.views.value, 1500, 'Reads'); same(run.topics[0].evidence.views.change, 50, 'Change'); same(run.topics[1].evidence.languages.value, 11, 'Languages');
  for (const t of run.topics) for (const k of ['views', 'languages', 'books', 'readers', 'cited']) { const e = t.evidence[k]; ok(e.status === 'measured' && /^https:/.test(e.url) && e.source && /^\d{4}-\d\d-\d\dT/.test(e.at), k + ' without a source or date'); }
  ok(s.calls.length === 17 && s.calls.every((u) => /^https:\/\/(en\.wikipedia\.org|wikimedia\.org|openlibrary\.org)\//.test(u) && !/Private|key=|token/i.test(u)), 'Requests: ' + s.calls.length); ok(/Amazon sales and search volume: Unmeasured/.test(s.text('researchPanel')), 'Never-measured figures are labelled'); s.close();
});
test('Q2', 'a used-up quota keeps the checkpoint, invents nothing and resumes with the missing part only', async () => {
  let quota = true; const dev = manual(), web = fakeWeb({ views: (u) => quota ? { status: 429 } : fakeWeb()(u) }); let s = await dev.open(web); started(s); await idle(s);
  let run = Object.values(s.read('dampy_research_v1').weeks)[0]; ok(run.topics.every((t) => t.evidence.views.status === 'unmeasured' && /quota/.test(t.evidence.views.reason) && !('value' in t.evidence.views)), 'Marked unmeasured with the reason'); ok(run.topics.every((t) => t.evidence.books.status === 'measured'), 'The other source went on');
  same(s.calls.filter((u) => u.includes('wikimedia.org')).length, 1, 'No more calls to a source that is out of quota'); ok(/quota is used up/.test(s.text('researchStatus')) && /Not ranked/.test(s.text('researchPanel')), 'Said on screen, and nothing is ranked'); s.close();
  quota = false; s = await dev.open(web); s.tab('trends'); ok(/Lake ferries/.test(s.text('researchPanel')), 'Kept after a restart'); s.press('res-resume'); await idle(s); same(s.calls.filter((u) => !u.includes('wikimedia.org') && !u.includes('/data/citation/') && !u.includes('action=parse')).length, 0, 'Measured figures are not fetched again'); same(s.calls.filter((u) => u.includes('wikimedia.org')).length, 3, 'Only the missing ones');
  run = Object.values(s.read('dampy_research_v1').weeks)[0]; ok(run.topics.every((t) => t.evidence.views.value === 1500) && run.problem === '', 'Complete'); s.close();
});
test('Q3', 'offline, broken or empty answers give no topics and no figures', async () => {
  for (const [web, say] of [[undefined, /no connection/], [fakeWeb({ wiki: () => ({ body: { hello: 1 } }) }), /could not be read/], [fakeWeb({ wiki: () => ({ body: { batchcomplete: true } }) }), /no matching articles/]]) {
    const s = await manual().open(web); started(s); await idle(s); same(Object.values(s.read('dampy_research_v1').weeks)[0].topics, [], 'Topics'); ok(say.test(s.text('researchStatus')), 'Reason: ' + s.text('researchStatus')); s.close();
  }
  const s = await manual().open(fakeWeb({ books: () => ({ body: { numFound: 0, docs: [] } }), views: () => ({ status: 404 }) })); started(s); await idle(s); const t = Object.values(s.read('dampy_research_v1').weeks)[0].topics[0];
  same([t.evidence.books.value, t.evidence.views.status], [0, 'unmeasured'], 'A real zero is measured, an error is not'); s.close();
});
test('Q4', 'an interrupted run keeps every step already done, and Open Library gets one request a second', async () => {
  const dev = manual(); let n = 0; const s = await dev.open((u) => ++n > 4 ? new Promise(() => {}) : fakeWeb()(u)); started(s); await s.until(() => n === 5, 'the fifth request'); s.close();
  const run = Object.values(JSON.parse(dev.stored().dampy_research_v1).weeks)[0]; ok(['views', 'books', 'cited'].every((k) => run.topics[0].evidence[k].status === 'measured') && !run.topics[1].evidence.views, 'Saved up to the interruption');
  const Q = load('research'), pauses = []; await Q.measure(Q.newRun('2027-01-04', 'ferries', ''), { fetchJson: async (u) => fakeWeb()(u).body, save: () => true, now: () => Date.now(), pause: async (ms) => { pauses.push(ms); } }); same(pauses.filter((x) => x >= 1000).length, 3, 'Pauses');
});
const OUTLINE = ['Title: Signals Over Dark Water', 'Subtitle: An invented history', 'Angle: Told by the bell keepers', ...['First bell', 'The keeper', 'The storm', 'The inquiry', 'What the bells mean'].map((n, i) => 'Chapter ' + (i + 1) + ': ' + n + ' | What happens in part ' + (i + 1) + ' | S2')].join('\n');
test('Q5', 'nothing is built before the outline is approved, and an edit takes the approval back', async () => {
  const dev = manual(), s = await dev.open(fakeWeb()); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); await idle(s); const before = JSON.stringify(s.plan());
  s.set('res-outline', OUTLINE); ok(s.$('res-load').disabled && s.$('res-brief').disabled, 'Buttons off'); s.w.eval('DampyPublishing.loadPlan();DampyPublishing.downloadBrief()'); same([JSON.stringify(s.plan()), s.saved.length], [before, 0], 'Calling them directly does nothing either'); ok(/Approve the outline first/.test(s.text('researchNote')), 'Says why');
  s.press('res-approve'); ok(s.$('res-load').disabled, 'Approval needs the tick'); s.$('res-read').checked = true; s.press('res-approve'); ok(!s.$('res-load').disabled, 'Approved');
  s.set('res-outline', OUTLINE.replace('An invented history', 'A changed history')); ok(s.$('res-load').disabled, 'An edit takes the approval back'); s.w.eval('DampyPublishing.loadPlan()'); same(JSON.stringify(s.plan()), before, 'Still locked');
  s.$('res-read').checked = true; s.press('res-approve'); s.press('res-brief'); ok(/A changed history/.test(s.saved[0].blob.b.toString()) && /Do not invent/.test(s.saved[0].blob.b.toString()), 'Brief'); s.press('res-load');
  const p = s.plan(); same([p.title, p.chapters.length, p.keywords.length, p.categories.length], ['Signals Over Dark Water', 5, 0, 0], 'Book plan'); ok(s.w.eval('state.sources').some((x) => /OL1W/.test(x.url) && /Verify/.test(x.note)), 'Source added');
  s.tab('trends'); s.press('res-undo'); same(JSON.stringify(s.plan()), before, 'Undo brings the earlier plan back'); ok(!s.w.eval('state.sources').some((x) => /OL1W/.test(x.url)), 'Undo removes the added source'); s.close();
});
test('Q6', 'unfinished, copied or unsupported outlines are refused', () => {
  const Q = load('research'), run = Q.newRun('2027-01-04', 'x', ''); run.topics = [{ title: 'Lake ferries', url: 'https://en.wikipedia.org/wiki/Lake_ferries', books: [{ title: 'Ferries of the Invented Lake', author: 'B. Scholar', year: 2025, url: 'https://openlibrary.org/works/OL1W' }], evidence: {} }]; run.chosen = 0;
  const errors = (t) => { Q.setOutline(run, t, 'typed'); return Q.checkOutline(run, []).errors.join(' '); }; same(errors(OUTLINE), '', 'A finished outline'); ok(/bracketed/.test(errors(Q.blankOutline(run.topics[0]))), 'Blank form'); ok(/at least five/.test(errors(OUTLINE.split('\n').slice(0, 6).join('\n'))), 'Too short');
  ok(/not in the list: S9/.test(errors(OUTLINE.replace('S2', 'S9'))), 'Invented source'); ok(/too close/.test(errors(OUTLINE.replace('Signals Over Dark Water', 'The Invented Lake Ferries'))), 'Copied title'); throws(() => Q.approve(run, [], true, 'now'), /too close/, 'Approval refused');
  same(['https://t.co/x', 'https://en.wikipedia.org/wiki/X', 'https://www.jstor.org/stable/1', 'https://example.org/', 'javascript:1', 'https://jstor.org.evil.example/'].map((u) => Q.reliability(u).level), ['weak', 'start', 'strong', 'unrated', 'unrated', 'unrated'], 'Source labels');
});
test('Q7', 'without a usable built-in AI nothing is filled in and nothing is lost', async () => {
  const cases = [[undefined, /no built-in AI/], [{ availability: async () => 'downloadable', create: () => { throw Error('must not start a download'); } }, /not downloaded yet/], [{ availability: async () => 'available', create: async () => ({ prompt: async () => 'Sorry, I can’t.' }) }, /not a usable outline/], [{ availability: async () => 'available', create: async () => { throw Error('quota'); } }, /quota/]];
  for (const [model, say] of cases) { const s = await manual().open(fakeWeb(), (w) => { w.LanguageModel = model; }); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); await idle(s); s.press('res-ai'); await s.until(() => say.test(s.text('researchNote')), 'the reason ' + say); same(s.$('res-outline').value, '', 'Outline'); same(Object.values(s.read('dampy_research_v1').weeks)[0].topics.length, 3, 'Research kept'); s.close(); }
  const s = await manual().open(fakeWeb(), (w) => { w.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async () => OUTLINE }) }; }); started(s); await s.until(() => s.$('res-outline')?.value === OUTLINE, 'the draft for the suggested topic'); ok(s.$('res-load').disabled, 'An AI draft still needs approval'); s.close();
});
test('Q8', 'a new search doesn’t wipe this week’s outline without a second press', async () => {
  const s = await manual().open(fakeWeb()); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); await idle(s); s.set('res-outline', OUTLINE); const calls = s.calls.length; s.set('res-area', 'harbour lights'); s.press('res-start');
  same([s.calls.length, Object.values(s.read('dampy_research_v1').weeks)[0].outline.text], [calls, OUTLINE], 'First press changes nothing'); ok(/Press again/.test(s.text('researchNote')), 'Warns'); s.press('res-start'); await idle(s); same(Object.values(s.read('dampy_research_v1').weeks)[0].area, 'harbour lights', 'Second press starts over'); s.close();
});

const SECRET = 'zirconium';
test('Q9', 'the weekly run finds, measures and checks topics with nothing typed, and sends nothing private', async () => {
  const dev = device({ dampy_kdp_select_v1: JSON.stringify({ v: 1, books: { a: { title: 'Zirconium Keeper', status: 'never', wide: { series: 'Zirconium Tales' } } } }), dampy_kdp_studio_v1: JSON.stringify({ pkg: { title: 'The Zirconium Lantern', subtitle: 'A zirconium story', author: 'Z. Zirconium', chapters: [['Ch. 1: Zirconium', 'zirconium']], keywords: ['zirconium'], categories: [] }, sources: [{ id: 'z', title: 'Zirconium notes', url: 'https://zirconium.example.edu/', included: true, custom: true }] }) });
  const s = await dev.open(fakeWeb(), (w) => { w.addEventListener('DOMContentLoaded', () => { w.document.getElementById('pubManuscript').value = 'The zirconium lantern was lit at dusk by the keeper of the far shore.'; }); });
  const done = () => { const r = Object.values(s.read('dampy_research_v1')?.weeks || {})[0]; return r && r.stage === 'measure' && r.chosen !== null && !s.$('res-start').disabled; }; await s.until(done, 'the weekly run');
  const run = Object.values(s.read('dampy_research_v1').weeks)[0], Q = load('research'); ok(run.auto && run.areas.length === 3 && run.areas.every((x) => Q.AREAS.includes(x)), 'Three public areas'); same(s.calls.filter((u) => u.includes('gsrsearch=')).length, 3, 'One search each');
  ok(run.topics[run.suggested].leads.every((l) => l.check.status === 'confirmed'), 'Suggested topic has confirmed sources'); s.tab('trends'); ok(/Suggested: the best-ranked/.test(s.text('researchPanel')) && /While DAMPY is closed nothing runs/.test(s.text('res-when')), 'Said on screen'); same(s.$('res-area').value, '', 'No subject was needed');
  const n = s.calls.length; s.set('res-area', 'The Zirconium Lantern'); s.press('res-start'); ok(/one of your own titles/.test(s.text('researchNote')), 'Own title refused'); s.set('res-area', 'keeper of the far shore'); s.press('res-start'); ok(/in your manuscript/.test(s.text('researchNote')), 'Manuscript words refused'); s.set('res-area', 'one two three four five six seven eight nine'); s.press('res-start'); ok(/eight words/.test(s.text('researchNote')), 'Long text refused'); same(s.calls.length, n, 'Nothing was sent for these');
  ok(s.calls.length > 10 && s.calls.every((u) => !decodeURIComponent(u).toLowerCase().includes(SECRET)), 'No private word in any request'); s.close();
});
test('Q13', 'a source that runs out partway gives no suggestion until the rest is measured', async () => {
  let asked = 0, quota = true; const web = fakeWeb({ views: (u) => quota && asked++ ? { status: 429 } : fakeWeb()(u) }), s = await device().open(web), week = () => Object.values(s.read('dampy_research_v1')?.weeks || {})[0];
  await s.until(() => /quota/.test(week()?.problem || '') && s.$('res-start') && !s.$('res-start').disabled, 'the weekly run'); await new Promise((r) => setTimeout(r, 50));
  const Q = load('research'); ok(Q.recommend(week()) === 0, 'One topic already qualifies'); same(week().chosen, null, 'Nothing is chosen from half the figures');
  s.tab('trends'); ok(/best-ranked topic measured so far/.test(s.text('researchPanel')), 'The screen says the ranking is partial'); quota = false; s.press('res-resume'); await idle(s); await s.until(() => week().chosen !== null, 'the suggestion'); same(week().problem, '', 'Complete'); s.close();
});
test('Q10', 'the weekly run happens once, is tried again only after an hour, and can be switched off', async () => {
  const dev = device(); let s = await dev.open(fakeWeb()); await s.until(() => { const r = Object.values(s.read('dampy_research_v1')?.weeks || {})[0]; return r?.chosen !== null && r?.stage === 'measure' && !s.$('res-start').disabled; }, 'the first run'); s.close();
  s = await dev.open(fakeWeb()); await wait(60); same(s.calls.length, 0, 'Not again in the same week'); s.close();
  const hit = device(), limited = fakeWeb({ wiki: () => ({ status: 429 }) }); s = await hit.open(limited); await s.until(() => /quota/.test(Object.values(s.read('dampy_research_v1')?.weeks || {})[0]?.problem || ''), 'the quota'); same(s.calls.length, 1, 'One try'); s.close();
  s = await hit.open(fakeWeb()); await wait(60); same(s.calls.length, 0, 'Not within the hour'); s.close();
  const saved = JSON.parse(hit.stored().dampy_research_v1); Object.values(saved.weeks)[0].updatedAt = new Date(Date.now() - 3700000).toISOString(); s = await device({ dampy_research_v1: JSON.stringify(saved) }).open(fakeWeb()); await s.until(() => Object.values(s.read('dampy_research_v1').weeks)[0].topics.length, 'the resumed run'); s.tab('trends'); await idle(s); s.tick('res-auto', false); s.close();
  const off = manual(); s = await off.open(fakeWeb()); await wait(60); same([s.calls.length, Object.keys(s.read('dampy_research_v1').weeks).length], [0, 0], 'Switched off'); s.close();
  const Q = load('research'), wk = (n, text) => ['2027-01-' + String(n).padStart(2, '0'), { outline: { text } }]; same(Object.keys(Q.trimWeeks(Object.fromEntries([wk(1, 'Title: mine'), ...[2, 3, 4, 5, 6, 7, 8].map((n) => wk(n, ''))]))).sort(), ['2027-01-01', ...[3, 4, 5, 6, 7, 8].map((n) => '2027-01-0' + n)], 'An older week with an outline is not pushed out');
});
test('Q11', 'a source counts as confirmed only when its record exists, matches and is about the topic', async () => {
  const Q = load('research'), wrap = 'https://web.archive.org/web/20200101000000/';
  same(Q.leadsFrom([wrap + 'https://example.com/news', wrap + 'http://asi.gov.example/x', wrap + 'https://museum.example.edu/a', 'https://museum.example.edu/a', 'https://en.wikipedia.org/wiki/X', 'https://onlinelibrary.wiley.com/doi/abs/10.1000/q1', 'https://doi.org/10.1000/Q1']).map((l) => l.doi || l.host), ['museum.example.edu', '10.1000/q1'], 'An archive copy is judged by the page it copies, and repeats count once');
  const answers = { a: { body: [{ title: 'Ferry records', DOI: '10.1000/a' }] }, b: { body: [{ title: 'Ferry records', DOI: '10.1000/other' }] }, c: { status: 404 }, d: { body: [{ title: 'Page not found', DOI: '10.1000/d' }] }, e: { body: [{ title: 'Recipes for soup', DOI: '10.1000/e' }] }, f: { body: [{ title: 'Ferry museum', url: 'https://parked.example.com/' }] }, g: { body: { error: 'x' } } };
  const run = (refs) => { const r = Q.newRun('2027-01-04', 'ferries', ''); r.stage = 'measure'; r.topics = refs.map((list, i) => ({ title: 'Ferry ' + i, url: 'https://en.wikipedia.org/wiki/Ferry', books: [], article: { notes: [] }, leads: list.map((k) => k === 'f' ? { url: 'https://museum.example.edu/f', doi: '', host: 'museum.example.edu' } : k.startsWith('s') ? { url: 'https://doi.org/10.' + k.slice(1) + '/a', doi: '10.' + k.slice(1) + '/a', host: 'doi.org' } : { url: 'https://doi.org/10.1000/' + k, doi: '10.1000/' + k, host: 'doi.org' }), evidence: Object.fromEntries(Object.keys(Q.METRICS).map((m) => [m, { status: 'measured', value: 10, at: '' }])) })); return r; };
  const env = { fetchJson: async (u) => { const id = decodeURIComponent(u.split('/mediawiki/')[1]), x = answers[id.slice(-1)]; if (id.startsWith('10.') && id.endsWith('/a')) return [{ title: 'Ferry records', DOI: id }]; if (x.status) throw Object.assign(Error('x'), { status: x.status }); return x.body; }, save: () => true, now: () => Date.now(), pause: async () => {} };
  let r = await Q.measure(run([['a', 'b', 'c', 'd'], ['e', 'f', 'g']]), env); same(r.topics.map((x) => x.leads.map((l) => l.check.status === 'confirmed')), [[true, false, false, false], [false, false, false]], 'Only the matching record'); ok(/different work/.test(r.topics[0].leads[1].check.reason) && /no record/.test(r.topics[0].leads[2].check.reason) && /match the topic/.test(r.topics[1].leads[0].check.reason) && /another site/.test(r.topics[1].leads[1].check.reason), 'Each refusal says why'); same([Q.recommend(r), Q.pending(r)], [null, 0], 'One confirmed source is not enough to suggest a topic');
  same(Q.recommend(await Q.measure(run([['s1000'], ['s1000', 's1000']]), env)), null, 'Two from the same publisher are not enough'); same(Q.recommend(await Q.measure(run([['c'], ['s1000', 's2000']]), env)), 1, 'Two from different places are');
  r = run([['s1000', 's2000']]); let n = 0; await Q.measure(r, { ...env, fetchJson: async (u) => { if (++n === 2) throw Object.assign(Error('x'), { status: 429 }); return env.fetchJson(u); } }); same([Boolean(r.topics[0].leads[0].check), Boolean(r.topics[0].leads[1].check), Q.pending(r)], [true, false, 1], 'A quota leaves the rest for later'); await Q.measure(r, env); same([n, Q.pending(r)], [2, 0], 'Resumed');
});
test('Q12', 'the ranking explains itself, rewards credible sources and never fills a gap', () => {
  const Q = load('research'), t = (views, books, cited, languages = 20) => ({ evidence: { views: { status: 'measured', value: views, change: 0 }, books: { status: 'measured', value: books }, languages: { status: 'measured', value: languages }, cited: cited === null ? { status: 'unmeasured' } : { status: 'measured', value: cited } } });
  const r = Q.rank([t(5000, 50, 0), t(5000, 50, 8), t(5000, 50, null)]); same(r.map((x) => x.i), [1, 0, 2], 'Better sourced first'); same(r[2].parts.find((p) => p.name === 'credible sources').points, 0, 'An uncounted part earns nothing'); for (const x of r) same(x.parts.reduce((a, p) => a + p.points, 0), x.score, 'Parts add up'); same(r[0].parts.reduce((a, p) => a + p.max, 0), 100, 'Out of 100');
  same(Q.rank([{ evidence: { views: { status: 'unmeasured' }, books: { status: 'measured', value: 1 } } }])[0].score, null, 'No score without interest');
  const run = Q.newRun('2027-01-04', 'x', ''); run.topics = [{ title: 'Lake ferries', url: 'https://en.wikipedia.org/wiki/Lake_ferries', books: [], evidence: {}, leads: [{ url: 'https://doi.org/10.1/a', doi: '10.1/a', host: 'doi.org' }] }]; run.chosen = 0; const lib = [{ title: 'My own note', url: 'https://notes.example.edu/', included: true }];
  same(Q.sources(run, lib).map((s) => s.id), ['S2', 'S1'], 'Two sources'); run.topics[0].leads[0].check = { status: 'confirmed', title: 'Ferry records' }; same(Q.sources(run, []).map((s) => s.id + s.url.slice(8, 15)), ['S3doi.org', 'S1en.wiki'], 'A new source gets a new number, and no number is reused');
});

// ==================== Writing the book ====================
const PARA = (n) => Array.from({ length: 6 }, (_, k) => 'The keeper of bell ' + 'abcdefghijklmnopqrstuvwxyz'[n] + ' walked the shore in the ' + ['early', 'cold', 'quiet', 'misty', 'late', 'dark'][k] + ' hours and listened to the water below.').join(' ');
const planFor = (Q, chapters = 3) => ({ outline: { title: 'Signals Over Dark Water', subtitle: 'An invented history', angle: 'Told by the bell keepers', chapters: Array.from({ length: chapters }, (_, i) => ({ name: 'Bell ' + (i + 1), about: 'What happens in part ' + (i + 1), sources: ['S2'] })) }, sources: [{ id: 'S2', title: 'Ferries of the Invented Lake', url: 'https://openlibrary.org/works/OL1W', level: 'book' }], stamp: 'x', topic: 'Lake ferries', week: '2027-01-04', made: { origin: 'notes' } });
const own = (B, run, i, answer = 'author') => { B.sayOrigin(run, i, answer); return B.finish(run, i, true); };
const answer = (s, i, value = 'author') => { s.set('book-from-' + i, value, 'change'); s.press('book-from-' + i + '-save'); const box = s.$('book-done-' + i); if (box && !box.checked) s.tick('book-done-' + i); };
const package_ = async (s) => { const n = s.saved.length; await s.w.eval('DampyPublishing.downloadPackage()'); return s.saved.length > n ? JSON.parse(s.saved.pop().blob.b) : null; };
const noted = (B, run) => { run.chapters.forEach((c, i) => B.setNotes(run, i, 'The keeper walked the shore in 1712.')); return run; };
// ==================== Saving ====================
// A device whose storage can be made full, or refuse for another reason, for chosen records.
const guardSaves = (w) => {
  const real = w.Storage.prototype.setItem, g = { other: (k, v) => real.call(w.localStorage, k, v), fail: '', keys: /^dampy_(royalty|kdp_select|research|book_run)_v1/, tries: 0 }; w.__g = g;
  w.Storage.prototype.setItem = function (k, v) { if (g.fail && g.keys.test(k)) { g.tries++; throw g.fail === 'full' ? new w.DOMException('The quota has been exceeded.', 'QuotaExceededError') : new w.DOMException('The operation is insecure.', 'SecurityError'); } return real.call(this, k, v); };
};
const pick = (s) => { const b = s.d.querySelector('[data-res-choose="0"]'); if (b && !b.disabled) b.click(); };
const KEYS = { royalty: 'dampy_royalty_v1', select: 'dampy_kdp_select_v1', research: 'dampy_research_v1', book: 'dampy_book_run_v1' };
test('P1', 'research stops at a failed save, keeps the last checkpoint byte for byte and resumes from it', async () => {
  const dev = manual(); let s, at = 0, before = '', asked = []; const full = fakeWeb(), web = (u) => { if (s && ++at === 6) { before = s.w.localStorage.getItem(KEYS.research); s.w.__g.fail = 'full'; } return full(u); };
  s = await dev.open(web, guardSaves); started(s); await idle(s);
  same(s.calls.length, 6, 'No look-up after the failed save'); same(s.w.localStorage.getItem(KEYS.research), before, 'The checkpoint is untouched');
  ok(/storage on this device is full/.test(s.text('researchNote')) && !/changed elsewhere|is saved\b/.test(s.text('researchNote')), 'The real reason: ' + s.text('researchNote'));
  s.w.__g.fail = ''; asked = [...s.calls]; s.press('res-resume'); await idle(s); const run = Object.values(s.read(KEYS.research).weeks)[0]; ok(run.problem === '' && run.topics.every((t) => t.evidence.views.value === 1500), 'Complete after the retry');
  same(s.calls.length, 18, 'Only the unsaved step is asked again'); same(s.calls.slice(6).filter((u) => asked.slice(0, 5).includes(u)).length, 0, 'No saved step is repeated'); s.close();
});
test('P2', 'every record says it isn’t saved, with the real reason, and a retry stores exactly what is on screen', async () => {
  const dev = manual(), s = await dev.open(fakeWeb(), guardSaves), raw = (k) => s.w.localStorage.getItem(KEYS[k]), warn = () => s.text('dpubUnsaved'); s.plan().title = 'Invented Bells';
  s.tab('revenue'); s.set('roy-pb', '20'); s.tab('weekly'); s.set('sel-status', 'enrolled', 'change'); started(s); await idle(s); pick(s); ok(!s.$('dpubUnsaved'), 'No warning while saving works');
  for (const [fail, why] of [['full', /storage on this device is full/], ['refused', /this browser refused to save it \(The operation is insecure\.\)/]]) {
    const was = { royalty: raw('royalty'), select: raw('select'), research: raw('research') }; s.w.__g.fail = fail;
    s.tab('revenue'); s.set('roy-pb', fail === 'full' ? '21' : '23'); ok(/Royalty figures: the latest change is only on screen/.test(warn()) && why.test(warn()), 'Royalties, ' + fail + ': ' + warn()); ok(fail === 'full' || !/is full/.test(warn()), 'Only a full device is called full');
    s.tab('weekly'); s.set('sel-autoRenew', fail === 'full' ? 'on' : 'off', 'change'); ok(/KDP Select record: the latest change is only on screen/.test(warn()), 'Select'); s.tab('trends'); s.set('res-outline', 'Title: Typed ' + fail); ok(/Research: the latest change is only on screen/.test(warn()), 'Research');
    same({ royalty: raw('royalty'), select: raw('select'), research: raw('research') }, was, 'Stored copies are untouched, ' + fail); s.press('dpub-retry'); ok(/Royalty figures/.test(warn()), 'A retry that fails keeps the warning');
    s.w.__g.fail = ''; s.press('dpub-retry'); ok(!s.$('dpubUnsaved'), 'Warning gone once saved'); same([s.read(KEYS.royalty).stores.US.pb, s.read(KEYS.select).books['invented bells'].autoRenew, Object.values(s.read(KEYS.research).weeks)[0].outline.text], fail === 'full' ? ['21', 'on', 'Title: Typed full'] : ['23', 'off', 'Title: Typed refused'], 'Stored after the retry');
  } s.close();
});
test('P3', 'a step that isn’t saved is taken back: approval, Book plan, confirmation, new week and switch', async () => {
  const dev = manual(); let s = await dev.open(fakeWeb(), guardSaves); started(s); await idle(s); pick(s); s.set('res-outline', OUTLINE); const stored = () => s.w.localStorage.getItem(KEYS.research), week = () => Object.values(s.read(KEYS.research).weeks)[0]; let was = stored();
  s.w.__g.fail = 'full'; s.tick('res-read'); s.press('res-approve'); ok(/approval was not saved, so the book steps stay locked: storage on this device is full/.test(s.text('researchNote')), 'Said: ' + s.text('researchNote')); ok(s.$('res-load').disabled && s.$('res-brief').disabled && !s.$('book-start') && /locked until you approve/.test(s.text('researchApproval')), 'Later steps stay locked'); same(stored(), was, 'Stored copy');
  s.set('res-outline', OUTLINE.replace('First bell', 'Second bell')); s.tick('res-read'); s.press('res-approve'); s.w.__g.fail = ''; s.press('dpub-retry'); ok(/Second bell/.test(week().outline.text) && !week().outline.approval, 'A retry stores the typed text, never the approval that failed');
  s.tick('res-read'); s.press('res-approve'); ok(week().outline.approval && !s.$('res-load').disabled, 'Works once there is room'); was = stored();
  const plan = JSON.stringify(s.plan()); s.w.__g.fail = 'refused'; s.press('res-load'); ok(/refused to save it/.test(s.text('researchNote')) && !/space|full/.test(s.text('researchNote')), 'No talk of space when space isn’t the reason'); s.w.__g.fail = 'full'; s.press('res-load'); same(JSON.stringify(s.plan()), plan, 'The Book plan isn’t replaced without a way back'); ok(/way back to it could not be saved/.test(s.text('researchNote')), 'Said'); same(stored(), was, 'Stored copy, plan');
  s.press('book-start'); ok(/chapters were not set up/.test(s.text('researchNote')) && !s.$('bookHead') && s.w.localStorage.getItem(KEYS.book) === null, 'No book run without a record');
  s.tick('res-auto', true); ok(!s.$('res-auto').checked && /weekly switch was not changed/.test(s.text('researchNote')) && s.read(KEYS.research).auto === false, 'The switch shows what is stored');
  s.plan().title = 'Invented Bells'; s.plan().kdpSelect = false; s.w.__g.fail = ''; s.tab('weekly'); s.set('sel-status', 'never', 'change'); s.w.__g.fail = 'full'; s.tick('sel-confirm'); s.press('sel-release'); ok(/are locked/.test(s.text('selectGuard')) && !s.read(KEYS.select).books['invented bells'].released, 'Other stores stay locked'); await rejects(s.w.DampyPublishing.buildStorePackage('kobo'), /Confirm/, 'And no file is made');
  ok(s.$('wide-make-kobo').disabled, 'The button is off too'); s.set('sel-status', 'enrolled', 'change'); ok(/isn’t saved: storage on this device is full/.test(s.text('selectGuard')), 'An unsaved answer locks too'); s.w.__g.fail = ''; s.close();
  s = await device().open(fakeWeb(), (w) => { guardSaves(w); w.__g.fail = 'full'; }); await wait(300); same([s.calls.length, s.w.localStorage.getItem(KEYS.research)], [0, null], 'A week that can’t be saved looks nothing up'); started(s); await wait(100); same([s.calls.length, s.w.localStorage.getItem(KEYS.research)], [0, null], 'Nor does a search started by hand'); ok(/new search could not be saved: storage on this device is full/.test(s.text('researchNote')), 'Said why'); s.close();
});
test('P4', 'chapter writing stops at a failed save and resumes at that part, without a loss or a repeat', async () => {
  let n = 0; const model = (w) => { guardSaves(w); w.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async (p) => { if (/Answer only in this format/.test(p)) return OUTLINE; if (++n === 3) w.__g.fail = 'full'; return PARA(n); } }) }; };
  const s = await manual().open(fakeWeb(), model); started(s); await idle(s); if (!s.$('res-outline')) pick(s); s.set('res-outline', OUTLINE); s.tick('res-read'); s.press('res-approve'); s.press('book-start'); for (let i = 0; i < 5; i++) s.set('book-notes-' + i, 'The keeper rang the bell at dusk.');
  s.press('book-write'); await s.until(() => /last part could not be saved: storage on this device is full/.test(s.text('researchNote')), 'the stop'); same(n, 3, 'No further part is asked for'); same(s.read(KEYS.book).run.chapters[0].parts.length, 2, 'Two saved parts'); ok(/chapter 1, closing/.test(s.text('bookStatus')), 'The screen shows the saved place');
  const two = JSON.stringify(s.read(KEYS.book).run.chapters[0].parts); s.w.__g.fail = ''; s.press('book-write'); await s.until(() => s.read(KEYS.book).run.chapters.every((c) => c.parts.length === 3) && s.$('book-write'), 'the rest'); same(n, 16, 'One extra request for the lost part, none for saved ones'); same(JSON.stringify(s.read(KEYS.book).run.chapters[0].parts.slice(0, 2)), two, 'Saved parts are the same'); s.close();
});
test('P5', 'a newer copy from another tab wins, also between a failed save and the retry', async () => {
  const dev = manual(), s = await dev.open(fakeWeb(), guardSaves); s.tab('revenue'); s.set('roy-pb', '20'); s.w.__g.fail = 'full'; s.set('roy-pb', '21'); const other = s.read(KEYS.royalty); other.stores.US.pb = '30'; s.w.__g.other(KEYS.royalty, JSON.stringify(other)); s.w.__g.fail = '';
  s.press('dpub-retry'); same([s.read(KEYS.royalty).stores.US.pb, s.$('roy-pb').value], ['30', '30'], 'Royalties: the newer copy is kept and shown'); ok(!s.$('dpubUnsaved'), 'Nothing is left waiting'); s.set('roy-pb', '31'); same(s.read(KEYS.royalty).stores.US.pb, '31', 'And editing goes on from it');
  started(s); await idle(s); pick(s); s.w.__g.fail = 'full'; s.set('res-outline', 'Title: Mine'); const theirs = s.read(KEYS.research), w0 = Object.keys(theirs.weeks)[0]; theirs.weeks[w0].outline.text = 'Title: Theirs'; const raw = JSON.stringify(theirs); s.w.__g.other(KEYS.research, raw); s.w.__g.fail = ''; s.set('res-outline', 'Title: Mine again'); same(s.w.localStorage.getItem(KEYS.research), raw, 'Research: typing doesn’t overwrite it either'); same(s.$('res-outline').value, 'Title: Theirs', 'The newer text is shown'); ok(/Research: it was changed in another window.*your unsaved change is not in it/.test(s.text('dpubUnsaved')), 'And the loss is said'); s.press('dpub-hush'); ok(!s.$('dpubUnsaved'), 'Until closed'); s.close();
  let live, at = 0, newer = ''; const web = (u) => { if (live && ++at === 5) { const x = live.read(KEYS.research); x.weeks[Object.keys(x.weeks)[0]].observed = 'Seen in another tab'; newer = JSON.stringify(x); live.w.localStorage.setItem(KEYS.research, newer); } return fakeWeb()(u); };
  live = await manual().open(web); started(live); await idle(live); same(live.calls.length, 5, 'A run stops when its record changes elsewhere'); same(live.w.localStorage.getItem(KEYS.research), newer, 'And leaves the newer copy alone'); ok(/changed elsewhere/.test(live.text('researchNote')) && !/full/.test(live.text('researchNote')) && !live.$('dpubUnsaved'), 'With the right reason'); live.close();
});
test('P6', 'an unreadable record isn’t saved over until a copy of it is safe', async () => {
  const dev = device({ dampy_royalty_v1: '{"broken', dampy_research_v1: JSON.stringify({ v: 1, auto: false, weeks: {} }) }), s = await dev.open(undefined, (w) => { guardSaves(w); w.__g.fail = 'full'; });
  s.tab('revenue'); s.w.__g.keys = /_unread$/; s.set('roy-pb', '20'); same(s.w.localStorage.getItem(KEYS.royalty), '{"broken', 'The original stays'); ok(/storage on this device is full/.test(s.text('dpubUnsaved')), 'Said'); s.w.__g.fail = ''; s.press('dpub-retry'); same([JSON.parse(s.w.localStorage.getItem(KEYS.royalty + '_unread')), s.read(KEYS.royalty).stores.US.pb], ['{"broken', '20'], 'Then the copy and the new figures are both there'); s.close();
});
test('B1', 'writing stops on a used-up quota and resumes with the next part, without repeating or filling in', async () => {
  const B = load('bookrun'), run = noted(B, B.start(planFor(), 'now')); let calls = 0, saved = null; const prompts = [];
  const env = { approved: () => true, now: () => 'now', save: (r) => { saved = JSON.stringify(r); return true; }, ask: async (p) => { if (++calls === 5) throw Object.assign(Error('The quota is used up'), { name: 'QuotaExceededError' }); prompts.push(p); return PARA(prompts.length); } };
  await B.write(run, env); same(run.chapters.map((c) => c.parts.length), [3, 1, 0], 'Stopped after four parts'); ok(/chapter 2, middle/.test(run.problem) && /used up/.test(run.problem) && /Nothing was filled in/.test(run.problem), 'Says where and why: ' + run.problem);
  const back = B.restore(JSON.parse(saved)), before = JSON.stringify(back.chapters[0].parts) + back.chapters[1].parts[0].text; same(B.next(back), { chapter: 1, part: 1 }, 'Checkpoint'); await B.write(back, env);
  same([calls, prompts.length, back.problem], [10, 9, ''], 'Nine parts, each written once'); same(JSON.stringify(back.chapters[0].parts) + back.chapters[1].parts[0].text, before, 'Earlier parts untouched'); same(new Set(back.chapters.flatMap((c) => c.parts.map((p) => p.text))).size, 9, 'No repeats'); ok(/Do not repeat any of it/.test(prompts[4]) && prompts[4].includes(PARA(4).slice(-60)), 'The next part continues from the last one');
  const again = noted(B, B.start(planFor(), 'now')); await B.write(again, { ...env, ask: async () => PARA(1) }); same(again.chapters[0].parts.length, 1, 'A repeated answer is refused'); ok(/repeated text/.test(again.problem), 'And said'); await B.write(again, { ...env, ask: async () => 'Sorry.' }); ok(again.chapters[0].parts.length === 1 && /no usable text/.test(again.problem), 'So is an empty one');
});
test('B2', 'nothing is written without approval, a credible source and notes, or when it can’t be saved', async () => {
  const B = load('bookrun'); let calls = 0; const env = { approved: () => true, now: () => 'now', save: () => true, ask: async () => PARA(++calls) };
  const locked = noted(B, B.start(planFor(), 'now')); await B.write(locked, { ...env, approved: () => false }); same([calls, locked.chapters[0].parts.length], [0, 0], 'Not approved'); ok(/isn’t approved/.test(locked.problem), 'Said');
  let yes = true; await B.write(locked, { ...env, approved: () => yes, ask: async () => { yes = false; return PARA(9); } }); same(locked.chapters[0].parts.length, 0, 'Approval taken back while a part was being written'); calls = 0;
  const plan = planFor(); plan.outline.chapters[0].sources = []; const run = B.start(plan, 'now'); B.setNotes(run, 0, 'A note'); B.setNotes(run, 2, 'A note'); await B.write(run, env); same(run.chapters.map(B.status), ['source', 'notes', 'done'], 'Only the chapter with both'); same(calls, 3, 'Three parts'); throws(() => B.assemble(run), /no credible source/, 'Not put together with gaps');
  const full = noted(B, B.start(planFor(), 'now')); await B.write(full, { ...env, save: () => false }); same(full.chapters[0].parts.length, 0, 'An unsaved part doesn’t count'); ok(/could not be saved/.test(full.problem), 'Said');
});
test('B3', 'names, numbers and quotes that aren’t in the notes are listed and hold the book back', () => {
  const B = load('bookrun'), run = noted(B, B.start(planFor(null, 1), 'now')); B.setText(run, 0, 'In 1712 the keeper met Captain Marlow. By 1,845 there were bells. “The water never sleeps at night,” she said. [needs a source]', 'now'); own(B, run, 0);
  same(B.unsupported(run, 0), ['[needs a source]', '1,845', '“The water never sleeps at night,”', 'Captain Marlow'], 'Listed'); throws(() => B.assemble(run), /4 items to check/, 'Held back'); B.clearFlags(run, 0); same(B.unsupported(run, 0), ['[needs a source]'], 'A gap can’t be ticked away');
  B.setText(run, 0, 'In 1712 the keeper met Captain Marlow and Anna Reed.', 'now'); own(B, run, 0); same(B.unsupported(run, 0), ['Anna Reed'], 'New names are listed again'); B.setNotes(run, 0, 'In 1712 the keeper met Anna Reed.'); same(B.unsupported(run, 0), [], 'A fact added to the notes is fine');
  const out = B.assemble(run); ok(/^Chapter 1: Bell 1\n\nIn 1712/.test(out.manuscript), 'Manuscript'); same(out.references, '1 | Ferries of the Invented Lake | https://openlibrary.org/works/OL1W', 'Source lines');
});
test('B4', 'a changed outline keeps the drafts it still has and names the ones it would drop', () => {
  const B = load('bookrun'), old = noted(B, B.start(planFor(), 'now')); B.setText(old, 0, 'First', 'now'); B.setText(old, 1, 'Second', 'now'); old.chapters[2].parts = [{ text: 'Third, opening', at: '' }]; const plan = planFor(); plan.outline.chapters.reverse(); plan.outline.chapters[1] = { ...plan.outline.chapters[1], about: 'Something else' };
  same(B.dropped(plan, old), ['Bell 2'], 'Named'); const next = B.start(plan, 'now', old); same(next.chapters.map(B.draft), ['Third, opening', '', 'First'], 'Carried over'); B.setText(next, 0, 'Third, edited', 'now'); same([B.status(next.chapters[0]), B.next(next)], ['partial', { chapter: 0, part: 1 }], 'An edit in a half-written chapter keeps its place');
});
test('B5', 'the whole way in the app: approve, write, close, resume and send to Production', async () => {
  let n = 0, limit = 4; const prompts = [], model = (w) => { w.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async (p) => { if (/Answer only in this format/.test(p)) return OUTLINE; if (n >= limit) throw Error('quota'); prompts.push(p); return PARA(++n); } }) }; };
  const dev = manual(); let s = await dev.open(fakeWeb(), model); started(s); await s.until(() => s.$('res-outline')?.value === OUTLINE, 'the outline'); ok(!s.$('bookCard'), 'No writing before approval'); s.w.eval('DampyPublishing.startBook()'); same(s.w.localStorage.getItem('dampy_book_run_v1'), null, 'Not even by calling it directly');
  s.$('res-read').checked = true; s.press('res-approve'); s.press('book-start'); ok(s.$('book-write').disabled && /no notes to write from|Needs your notes/.test(s.text('bookCard')), 'Waits for notes'); for (let i = 0; i < 5; i++) s.set('book-notes-' + i, 'The keeper walked the shore.'); ok(!s.$('book-write').disabled, 'Ready'); const web = s.calls.length;
  s.press('book-write'); await s.until(() => /used up/.test(s.text('bookStatus')), 'the quota'); ok(/chapter 2, middle/.test(s.text('bookStatus')), 'Where it stopped'); same(s.calls.length, web, 'Writing sends nothing over the network'); s.close();
  limit = 99; s = await dev.open(fakeWeb(), model); s.tab('trends'); same(s.read('dampy_book_run_v1').run.chapters.map((c) => c.parts.length), [3, 1, 0, 0, 0], 'Kept after closing'); s.press('book-write'); await s.until(() => s.$('book-send') && !s.$('book-send').disabled, 'the finished book'); same([n, new Set(prompts).size], [15, 15], 'Each part once');
  s.press('book-send'); ok(/Load this outline into the Book plan first/.test(s.text('researchNote')), 'Title must match'); s.press('res-load'); s.tab('trends'); s.$('pubManuscript').value = 'Already here'; s.press('book-send'); same(s.$('pubManuscript').value, 'Already here', 'An existing manuscript is never replaced'); s.$('pubManuscript').value = ''; s.press('book-send'); ok(/^Chapter 1: First bell/.test(s.$('pubManuscript').value) && s.$('pubReferences').value.split('\n').length === 5, 'In Production'); same(s.w.eval("pubSplitChapters(document.getElementById('pubManuscript').value).length"), 5, 'Five chapters');
  s.tab('trends'); s.set('res-outline', OUTLINE + ' '); s.set('res-outline', OUTLINE.replace('First bell', 'Other bell')); s.w.eval('DampyPublishing.renderResearch()'); ok(/writing is locked/.test(s.text('bookCard')) && s.$('book-send').disabled, 'An edited outline locks it again'); s.close();
});

// ==================== One break at a time ====================
const ui = 'vendor/dampy-publishing-ui.js', roy = 'vendor/dampy-royalty.js', sel = 'vendor/dampy-select.js', res = 'vendor/dampy-research.js', bok = 'vendor/dampy-bookrun.js', wek = 'vendor/dampy-weekly.js', pic = 'vendor/dampy-pictures.js', aid = 'vendor/dampy-ai.js';
// ==================== The weekly job from topic to files ====================
// An invented article in the shape Wikipedia's parser answers with: old and new headings, short citations,
// and sentences that must be left out.
const SECTIONS = ['Origins', 'Construction', 'The keepers', 'Storm years', 'Decline', 'Rediscovery'];
const sup = (k) => '<sup id="cite_ref-' + k + '_1-0" class="reference"><a href="#cite_note-' + k + '-1"><span class="cite-bracket">[</span>1<span class="cite-bracket">]</span></a></sup>';
const articleHtml = () => '<div class="mw-content-ltr mw-parser-output" lang="en"><style>.x{}</style><p>Lead text without any source is long enough to be a sentence here.</p>' + SECTIONS.map((name, i) => (i % 2 ? '<h2><span class="mw-headline" id="S' + i + '">' + name + '</span></h2>' : '<div class="mw-heading mw-heading2"><h2 id="S' + i + '">' + name + '</h2></div>') +
  '<p>Part ' + (i + 1) + ' of the harbour was described by Dr. Marlow in ' + (1700 + i) + ' as a quiet place with bells.' + sup('a' + i) + ' The ferries kept to the northern shore during winter' + sup('a' + i) + ' and rang twice in fog.' + sup('b' + i) + '</p><h3>More on ' + name.toLowerCase() + '</h3><p>It was later rebuilt by the town after a long dispute over tolls.' + sup('a' + i) + ' Keepers of part ' + (i + 1) + ' wrote their logs in a cipher that nobody has read.<sup class="noprint Inline-Template Template-Fact">[<i>citation needed</i>]</sup>' + sup('a' + i) + ' Travellers of part ' + (i + 1) + ' praised the bells in letters that a blog collected.' + sup('blog') + '</p>').join('') +
  '<table><tbody><tr><td><p>A table cell about the harbour bells that has a citation of its own.' + sup('a0') + '</p></td></tr></tbody></table><h2 id="References">References</h2><p>Reference text that is long enough to look like a sentence in the page.' + sup('a0') + '</p><ol class="references">' +
  SECTIONS.map((_, i) => '<li id="cite_note-a' + i + '-1"><span class="reference-text"><cite class="citation journal cs1"><a rel="nofollow" class="external text" href="https://doi.org/10.5555/a' + i + '">"Harbour bells"</a></cite></span></li><li id="cite_note-b' + i + '-1"><span class="reference-text"><a href="#CITEREFScholar200' + i + '">Scholar 200' + i + '</a>, p. 3.</span></li>').join('') + '<li id="cite_note-blog-1"><span class="reference-text"><a class="external text" href="https://example.com/blog">Blog</a></span></li></ol><ul>' +
  SECTIONS.map((_, i) => '<li><cite id="CITEREFScholar200' + i + '" class="citation book cs1">Scholar. <a class="external text" href="//museum.example.edu/b' + i + '">Bells</a></cite></li>').join('') + '</ul></div>';
const withArticle = (over = {}) => fakeWeb({ article: () => ({ body: { parse: { title: 'Lake ferries', pageid: 1, revid: 4242, text: articleHtml() } } }), record: (u) => { const asked = decodeURIComponent(u.split('/mediawiki/')[1]); return /museum\.example\.edu\/b/.test(asked) ? { body: [{ title: 'Bells of the ferries and their signals', url: asked.replace(/^http:/, 'https:'), websiteTitle: 'Invented Museum' }] } : record(u); }, ...over });
const weekOf = (s) => Object.values(s.read(KEYS.research)?.weeks || {})[0];
const ready = async (s, m = 'the weekly job') => { await s.until(() => weekOf(s)?.outline.text && !s.$('res-start').disabled, m); s.tab('trends'); };
const stepsOf = (s) => Object.fromEntries([...s.d.querySelectorAll('.dpub-step')].map((e) => [e.id.slice(5), e.className.match(/dpub-step-(\w+)/)[1]]));
const readNotes = (html) => load('weekly').readArticle(new JSDOM(html).window.document);
test('W1', 'only sentences that cite a credible source become notes, each with that source', () => {
  const n = readNotes(articleHtml()); same([...new Set(n.map((x) => x.heading))], SECTIONS, 'Sections'); same(n.length, 12, 'Notes: ' + JSON.stringify(n.map((x) => x.text)));
  same(n[0].text, 'Part 1 of the harbour was described by Dr. Marlow in 1700 as a quiet place with bells.', 'A title with a dot doesn’t end a sentence'); same(n.find((x) => x.heading === 'Origins' && /ferries/.test(x.text)).links, ['https://doi.org/10.5555/a0', '//museum.example.edu/b0'], 'A short citation leads to its full source');
  ok(!n.some((x) => /cipher|blog|table cell|Reference text|Lead text|^It was/.test(x.text)), 'Unsourced, disputed, weak or unclear sentences are left out'); same(readNotes('<p>Nothing here.</p>'), [], 'An unknown page gives no notes');
  const W = load('weekly'), topic = { leads: [{ url: 'https://doi.org/10.5555/a', doi: '10.5555/a', check: { status: 'confirmed', title: 'x' } }, { url: 'https://doi.org/10.5555/b', doi: '10.5555/b', check: { status: 'unconfirmed', reason: 'x' } }], article: { notes: [{ id: 'N1', text: 'a', lead: 'doi:10.5555/a' }, { id: 'N2', text: 'b', lead: 'doi:10.5555/b' }, { id: 'N3', text: 'c', lead: 'doi:10.5555/gone' }] } };
  same([W.usable(topic).map((x) => x.id), W.rest(topic).map((x) => x.id)], [['N1'], ['N2', 'N3']], 'A note counts only when its source is confirmed');
});
test('W2', 'without AI and with nothing typed, the job goes from a topic to an outline that waits for approval, then to a finished package', async () => {
  const dev = device(), s = await dev.open(withArticle()); await ready(s); let r = weekOf(s);
  same([r.auto, r.outline.origin, r.outline.approval], [true, 'notes', null], 'Drafted, not approved'); ok(/Made without AI/.test(s.text('res-origin')) && /no built-in AI/.test(s.text('weeklyAi')), 'Said on screen');
  same(stepsOf(s), { topics: 'done', notes: 'done', outline: 'you', seo: 'wait', plan: 'wait', write: 'wait', money: 'wait', kindle: 'wait', wide: 'wait' }, 'Steps before approval'); const before = JSON.stringify(s.plan());
  for (const f of ['loadPlan', 'startBook', 'downloadPackage', 'downloadBrief']) await s.w.eval('DampyPublishing.' + f + '()'); same([JSON.stringify(s.plan()), s.saved.length, s.w.localStorage.getItem(KEYS.book)], [before, 0, null], 'Nothing goes on before the approval');
  const list = s.text('res-notes'); ok(/described by Dr\. Marlow/.test(list) && /S\d+, B\. Scholar and others, A study of ferries/.test(list) && /record confirmed/.test(list) && /CC BY-SA/.test(list) && s.$('res-notes').querySelector('a').href === 'https://en.wikipedia.org/w/index.php?oldid=4242', 'Notes with their source and the exact version read');
  ok(!s.$('res-approve').disabled && !/Fix before approving/.test(s.text('researchCheck')), 'Ready to approve: ' + s.text('researchCheck')); s.tick('res-read'); s.press('res-approve'); same([stepsOf(s).outline, stepsOf(s).seo], ['done', 'you'], 'After approval');
  const words = s.$('seo-words').value.split('\n'); ok(words.length >= 3 && words.length <= 7 && words.every((k) => k.length <= 50) && !words.some((k) => /\d/.test(k)) && /isn’t known/.test(s.text('seoCard')), 'Search words without any figure: ' + words); s.tick('seo-use'); same(stepsOf(s).seo, 'done', 'Checked by the user');
  s.press('res-load'); const p = s.plan(); same([p.keywords, p.categories[0]], [words, 'History'], 'Loaded with the plan'); ok(/Inside:/.test(p.description), 'Description'); s.tab('trends'); same(stepsOf(s).plan, 'done', 'Plan step');
  s.press('book-start'); let b = s.read(KEYS.book).run; same(b.chapters.length, 6, 'Chapters'); ok(b.chapters.every((c, i) => c.notes.includes('Part ' + (i + 1) + ' of the harbour') && /^S\d+: /.test(c.notes) && !SECTIONS.some((_, k) => k !== i && c.notes.includes('Part ' + (k + 1) + ' of'))), 'Each chapter gets its own cited notes');
  let pack = await package_(s); same([pack.status, pack.chapters[0].origins, await load('weekly').checkPackage(pack)], ['draft', [], []], 'A draft package says so');
  b.chapters.forEach((c, i) => s.set('book-text-' + i, 'The water stayed calm while the people of the shore waited for the morning light to arrive.')); same(stepsOf(s).write, 'you', 'Typed text is not finished by itself'); b.chapters.forEach((c, i) => answer(s, i)); s.set('book-text-0', 'The ferries kept to the northern shore during winter and rang twice in fog.'); ok(/Same words as your notes/.test(s.text('book-check-0')), 'Copied sentences are flagged'); same(stepsOf(s).write, 'you', 'Not finished yet');
  s.set('book-text-0', 'Nobody crossed that night, and the bell stayed silent.'); answer(s, 0); same(stepsOf(s).write, 'done', 'Written'); pack = await package_(s); same([pack.status, pack.book.keywords, pack.chapters[0].origins, pack.book.outlineOrigins[0].kind, pack.disclosure.aiGeneratedText, await load('weekly').checkPackage(pack)], ['ready', words, [{ kind: 'author', tool: '', parts: [] }], 'rules', 'none-recorded', []], 'Finished package');
  s.press('book-send'); s.tab('trends'); same([stepsOf(s).kindle, stepsOf(s).wide, stepsOf(s).money], ['you', 'you', 'you'], 'Files next'); ok(/Locked: /.test(s.text('step-wide')) && /never publishes or uploads/.test(s.text('weeklyCard')), 'Other stores stay locked');
  // Exercise the real Research → Production handoff without a stub package getter.
  const hybrid = await s.w.eval('hybridKit([])');
  same(hybrid.result.manuscriptSha256, pack.manuscript.sha256, 'Hybrid uses the exact approved manuscript');
  same(hybrid.result.disclosure, pack.disclosure, 'Hybrid retains the V2 disclosure');
  const docx = hybrid.files.find(f => f.name === '07_KINDLE_CREATE/Manuscript.docx');
  ok(docx && docx.data.length > 0, 'Editable DOCX returned');
  same(hybrid.result.files[0].sha256, require('node:crypto').createHash('sha256').update(docx.data).digest('hex'), 'Hybrid DOCX digest');
  const facts = s.text('weeklyFacts'); ok(/Future sales: DAMPY makes no forecast/.test(facts) && /How often the search words are used: no free official source/.test(facts) && !/a sale/.test(facts), 'No figure without a price'); s.tab('revenue'); s.set('roy-fileMb', '2'); s.set('roy-ebook', '6.99'); s.tab('trends'); ok(/Estimated.*Kindle eBook, Amazon\.com: \$4\.\d\d a sale\. From your price \$6\.99, Amazon’s 70% rate/.test(s.text('weeklyFacts')) && stepsOf(s).money === 'done', 'An estimate names its inputs: ' + s.text('weeklyFacts').slice(-900));
  ok(s.calls.every((u) => /^https:\/\/(en\.wikipedia\.org|wikimedia\.org|openlibrary\.org)\//.test(u)), 'Hosts'); s.close(); const again = await dev.open(withArticle()); await wait(150); same(again.calls.length, 0, 'The finished week isn’t repeated after a restart'); again.tab('trends'); same(stepsOf(again).write, 'done', 'And every step is still there');
  const S = load('select'); again.tab('weekly'); again.set('sel-status', 'enrolled', 'change'); again.set('sel-start', S.addDays(S.today(), -5), 'change'); again.tab('revenue'); again.set('roy-market', 'JP', 'change'); again.set('roy-ebook', '999'); again.tab('trends'); ok(/Counted at 35%\. 70% isn’t confirmed: .*Pipeline tab/.test(again.text('weeklyFacts')), 'An estimated enrollment is named on the weekly card'); again.close();
});
test('W3', 'the AI is described as it is on this device, and its failure leaves the outline from the notes', async () => {
  const model = (state, prompt) => (w) => { w.LanguageModel = { availability: async () => state, create: async () => ({ prompt }) }; };
  for (const [m, say] of [[undefined, /has no built-in AI/], [model('unavailable'), /can’t run/], [model('downloadable', () => { throw Error('must not start'); }), /isn’t downloaded.*never starts/], [model('surprise'), /has no built-in AI/]]) { const s = await device().open(withArticle(), m); await ready(s); ok(say.test(s.text('weeklyAi')), 'AI: ' + s.text('weeklyAi')); same(weekOf(s).outline.origin, 'notes', 'Outline without AI'); s.close(); }
  let asked = ''; let s = await device().open(withArticle(), model('available', async (p) => { asked = p; return OUTLINE; })); await s.until(() => weekOf(s)?.outline.origin === 'built-in AI', 'the AI draft'); ok(/Cited notes.*S\d+: Part 1 of the harbour/s.test(asked) && /Do not invent/.test(asked), 'The AI gets the cited notes'); same(weekOf(s).outline.approval, null, 'Still needs approval'); s.close();
  s = await device().open(withArticle(), model('available', async () => { throw Object.assign(Error('quota'), { name: 'QuotaExceededError' }); })); await ready(s, 'the fallback'); same(weekOf(s).outline.origin, 'notes', 'A used-up AI falls back to the notes'); ok(/No outline was made: quota.*drafted from the cited notes instead/.test(s.text('researchNote')), 'Said: ' + s.text('researchNote')); s.close();
});
test('W4', 'a quota at the article or at a note’s source leaves a gap, and resuming fetches only that', async () => {
  for (const stage of ['article', 'source']) {
    let quota = true; const base = withArticle(), hit = (u) => stage === 'article' ? u.includes('action=parse') : u.includes(encodeURIComponent('10.5555/a3')), web = (u) => quota && hit(u) ? { status: 429 } : base(u), dev = device(); let s = await dev.open(web); await s.until(() => /quota/.test(weekOf(s)?.problem || '') && !s.$('res-start').disabled, 'the quota'); await wait(40);
    same([weekOf(s).outline.text, s.calls.filter(hit).length], ['', 1], stage + ': no outline from half the notes, and one try'); s.tab('trends'); ok(stepsOf(s).notes !== 'done' && /quota is used up/.test(s.text('researchStatus')), 'Said'); if (stage === 'source') { s.d.querySelector('[data-res-choose="' + weekOf(s).topics.findIndex((x) => x.article) + '"]').click(); await idle(s); s.press('res-resume'); await idle(s); same([weekOf(s).chosen !== null, weekOf(s).outline.text], [true, ''], 'Choosing it by hand doesn’t draft from half the notes either'); } const asked = new Set(s.calls.filter((u) => !hit(u))); s.close();
    quota = false; s = await dev.open(web); s.tab('trends'); await wait(60); same(s.calls.length, 0, 'Not again within the hour'); s.press('res-resume'); await ready(s); same([s.calls.filter((u) => asked.has(u)).length, weekOf(s).problem], [0, ''], stage + ': nothing is fetched twice'); same(weekOf(s).topics[weekOf(s).chosen].article.notes.length, 12, 'All notes'); s.close();
  }
});
test('W5', 'a full device stops the job at each joined step and keeps the step before', async () => {
  let s, before = ''; const base = withArticle(), web = (u) => { if (s && !before && u.includes('action=parse')) { before = s.w.localStorage.getItem(KEYS.research); s.w.__g.fail = 'full'; } return base(u); };
  s = await manual().open(web, guardSaves); s.tab('trends'); s.press('res-find'); await s.until(() => /could not be saved: storage on this device is full/.test(s.text('researchNote')), 'the stop'); const n = s.calls.length; await wait(60); same([s.calls.length, s.w.localStorage.getItem(KEYS.research)], [n, before], 'Notes: stopped at the last checkpoint'); ok(!weekOf(s).outline.text, 'No outline');
  s.w.__g.fail = ''; const real = s.w.DampyWeekly.draftOutline; s.w.DampyWeekly.draftOutline = (...a) => { const x = real(...a); s.w.__g.fail = 'full'; return x; }; s.press('res-resume'); await s.until(() => /outline from the notes was not saved: storage/.test(s.text('researchNote')), 'the outline'); same([weekOf(s).outline.text, s.$('res-outline').value], ['', ''], 'Outline: not kept as if it were saved');
  s.w.DampyWeekly.draftOutline = real; s.w.__g.fail = ''; s.press('res-draft'); s.tick('res-read'); s.press('res-approve'); s.w.__g.fail = 'full'; s.tick('seo-use'); ok(/check was not saved, so these words are not used/.test(s.text('researchNote')) && !s.$('seo-use').checked && stepsOf(s).seo === 'you', 'Search words: not counted as checked'); s.w.__g.fail = ''; s.tick('seo-use'); ok(weekOf(s).seo.use, 'Works once there is room');
  s.set('seo-words', 'harbour bells'); ok(!weekOf(s).seo.use && !s.$('seo-use').checked, 'An edit needs a new check'); s.tick('seo-use'); s.set('res-outline', weekOf(s).outline.text + ' '); s.set('res-outline', weekOf(s).outline.text.replace('Origins', 'Beginnings')); same(s.$('seo-use').checked, false, 'So does a changed outline'); s.close();
  s = await device().open(withArticle(), (w) => { guardSaves(w); w.__g.fail = 'full'; }); const out = await s.w.eval('DampyPublishing.runDue()'); same([out.outcome, out.retryAfterMs, s.calls.length], ['storage', 3600000, 0], 'A background run says so too'); s.close();
});
// Two windows of one browser: one store for both, and one lock manager where the browser has it.
function browser(locks = true) {
  const kept = new Map(), held = new Set();
  return (w) => {
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); if (!kept.has(k)) kept.set(k, w.localStorage.getItem(k)); }
    const P = w.Storage.prototype; Object.assign(P, { getItem: (k) => kept.has(String(k)) ? kept.get(String(k)) : null, setItem: (k, v) => { kept.set(String(k), String(v)); }, removeItem: (k) => { kept.delete(String(k)); }, key: (i) => [...kept.keys()][i] ?? null }); Object.defineProperty(P, 'length', { get: () => kept.size });
    if (locks) Object.defineProperty(w.navigator, 'locks', { value: { request: async (name, o, f) => { if (held.has(name)) return f(null); held.add(name); try { return await f({ name }); } finally { held.delete(name); } } } });
    w.__kept = kept;
  };
}
const clock = (now) => (w) => { const D = w.Date, shift = Date.parse(now) - Date.now(); w.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + shift); } static now() { return D.now() + shift; } }; };
test('W6', 'one week gives one job: two windows, a crash, a wrong clock and a time zone change', async () => {
  for (const locks of [true, false]) {
    const share = browser(locks), dev = device(), [a, b] = await Promise.all([dev.open(withArticle(), share), dev.open(withArticle(), share)]); await a.until(() => weekOf(a)?.outline.text && !a.$('res-start').disabled && !b.$('res-start').disabled, 'one of the two'); await wait(100);
    const all = [...a.calls, ...b.calls]; same([all.length, Math.min(a.calls.length, b.calls.length), Object.keys(a.read(KEYS.research).weeks).length], [new Set(all).size, 0, 1], (locks ? 'Lock' : 'Lease') + ': every look-up once, all from one window'); ok(!a.w.localStorage.getItem('dpub_weekly_lease'), 'The lease is given back'); a.close(); b.close();
  }
  const W = load('weekly'), kept = new Map(), st = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }; let now = 1e12; const L = (id) => W.lease(st, 'l', id, () => now, async () => {});
  same([await L('a').take(), await L('b').take(), L('b').renew()], [true, false, false], 'Held'); now += W.LEASE + 1; same(await L('b').take(), true, 'A crashed window’s lease runs out'); kept.set('l', JSON.stringify({ id: 'z', until: now + 1e9 })); same(await L('c').take(), true, 'A lease from a wrong clock is ignored');
  // Cut off in the middle: goes on at once with the next step, not after an hour.
  let n = 0; const dev = device(); let s = await dev.open((u) => ++n > 7 ? new Promise(() => {}) : withArticle()(u)); await s.until(() => n === 8, 'the eighth request'); const first = s.calls.slice(0, 7); s.close(); s = await dev.open(withArticle(), browser()); await ready(s); same([s.calls.filter((u) => first.includes(u)).length, Object.keys(s.read(KEYS.research).weeks).length], [0, 1], 'Resumed after a crash without repeating'); s.close();
  {
    const baseNow = Date.now(); let shift = 0; const retry = []; let realSetTimeout;
    s = await device({ dpub_weekly_lease: JSON.stringify({ id: 'crashed', until: baseNow + 1200 }) }).open(withArticle(), (w) => {
      const D = w.Date; realSetTimeout = w.setTimeout.bind(w);
      w.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(baseNow + shift); } static now() { return baseNow + shift; } };
      w.setTimeout = (fn, ms, ...args) => { if (ms >= 1200 && ms <= 1300) { retry.push({ fn, ms, args }); return 999999; } return realSetTimeout(fn, ms, ...args); };
    });
    await s.until(() => retry.length === 1, 'retry scheduled while crashed lease is active');
    await wait(120);
    same(s.calls.length, 0, 'Another window seems to be at work');
    ok(retry[0].ms >= 1200, 'Retry waits until lease expiry');
    s.w.setTimeout = realSetTimeout;
    shift = retry[0].ms;
    retry[0].fn(...retry[0].args);
    await s.until(() => weekOf(s)?.outline.text, 'the run after the lease ran out'); s.close();
  }
  // The device's clock: back to an older week, and forward again.
  const done = dev.stored(); s = await device(done).open(withArticle(), clock(new Date(Date.now() - 15 * 86400000).toISOString())); await wait(120); same(s.calls.length, 0, 'An older week isn’t started by itself'); s.tab('trends'); ok(/later than this device’s date/.test(s.text('res-clock')), 'Said'); same((await s.w.eval('DampyPublishing.runDue()')).outcome, 'clock', 'Also to a scheduler'); s.close();
  s = await device(done).open(withArticle(), clock(new Date(Date.now() + 7 * 86400000).toISOString())); await s.until(() => Object.values(s.read(KEYS.research).weeks).length === 2 && !s.$('res-start').disabled, 'the next week'); s.close();
  // Monday starts at 18:30 UTC on Sunday, whatever time zone the device is set to.
  s = await device().open(); const at = (iso) => s.w.eval('dampyWeekStamp(' + Date.parse(iso) + ').date'); same([at('2027-01-03T18:29:59Z'), at('2027-01-03T18:30:00Z')], ['2026-12-28', '2027-01-04'], 'Week'); s.close(); const src = source('index.html').match(/function dampyWeekStamp[\s\S]*?\n {4}\}/)[0], zone = process.env.TZ, got = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'].map((z) => { process.env.TZ = z; return new Function(src + ';return dampyWeekStamp(' + Date.parse('2027-01-03T18:30:00Z') + ').date')(); }); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; same(got, Array(3).fill('2027-01-04'), 'Time zones');
});
test('W7', 'a week that ends during a run is finished as itself, and the next week gets its own job', async () => {
  let s, shift = 0; const roll = (w) => { const D = w.Date; w.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + shift); } static now() { return D.now() + shift; } }; }, base = withArticle({ views: () => { const d = new Date(), out = []; for (let k = 16; k >= -2; k--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - k, 1)); out.push({ timestamp: x.getUTCFullYear() + String(x.getUTCMonth() + 1).padStart(2, '0') + '0100', views: 1000 }); } return { body: { items: out } }; } }); let n = 0;
  s = await device().open((u) => { if (++n === 6) shift = 7 * 86400000; return base(u); }, roll); await s.until(() => weekOf(s)?.outline.text && !s.w.eval('DampyPublishing.dueStatus()').running, 'the first week'); const weeks = Object.keys(s.read(KEYS.research).weeks); same(weeks.length, 1, 'The run stays with its week'); await s.w.eval('DampyPublishing.autoWeek()');
  const both = s.read(KEYS.research).weeks; same(Object.keys(both).length, 2, 'Then the next week'); ok(Object.values(both).every((r) => r.topics.length && r.outline.text), 'Both complete'); const Q = load('research'), seven = Object.fromEntries(['2030-01-07', '2030-01-14', '2030-01-21', '2030-01-28', '2030-02-04', '2030-02-11', '2027-01-04'].map((w) => [w, { outline: { text: '' } }])); ok(Q.trimWeeks(seven, '2027-01-04')['2027-01-04'], 'Weeks saved by a wrong clock don’t push out the current one'); s.close();
});
test('W8', 'a scheduler gets one plain answer, a time limit that resumes, and nothing that needs the person', async () => {
  const hidden = (w) => Object.defineProperty(w.document, 'hidden', { get: () => true }), dev = device(); let s = await dev.open(withArticle(), hidden); await wait(60); same(s.calls.length, 0, 'A hidden page starts nothing by itself'); same(s.w.eval('DampyPublishing.dueStatus()').due, true, 'Due');
  const out = await s.w.eval('DampyPublishing.runDue({maxMs:60000})'), r = weekOf(s); same([out.v, out.outcome, out.needsPerson, out.retryAfterMs, out.stepsLeft, out.week], [1, 'finished', 'approve-outline', null, 0, r.week], 'Answer'); same(JSON.parse(JSON.stringify(out)), s.w.eval('DampyPublishing.lastRun()'), 'Plain data, kept for later');
  same([r.outline.approval, r.planned, s.w.localStorage.getItem(KEYS.book), s.saved.length], [null, null, null, 0], 'No approval, plan, chapter or file'); const calls = s.calls.length, twice = await s.w.eval('DampyPublishing.runDue()'); same([twice.outcome, s.calls.length], ['done', calls], 'A second call does nothing'); s.close();
  s = await device().open(withArticle(), (w) => { hidden(w); w.LanguageModel = { availability: async () => 'available', create: async () => { w.__ai = true; return { prompt: async () => OUTLINE }; } }; }); await s.w.eval('DampyPublishing.runDue()'); same([Boolean(s.w.__ai), weekOf(s).outline.origin], [false, 'notes'], 'The AI isn’t used in the background'); s.close();
  // Time is up after the first saved step. The next call goes on from there.
  const slow = device(); let shift = 0; const jump = (w) => { hidden(w); const D = w.Date; w.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + shift); } static now() { return D.now() + shift; } }; }, web = (u) => { shift += 4000; return withArticle()(u); }; s = await slow.open(web, jump); const part = await s.w.eval('DampyPublishing.runDue({maxMs:9000})'); same([part.outcome, part.retryAfterMs, s.calls.length], ['time', 60000, 3], 'Stopped after a saved step'); const seen = [...s.calls]; let more = part; for (let k = 0; k < 20 && more.outcome === 'time'; k++) more = await s.w.eval('DampyPublishing.runDue({maxMs:9000})'); same([more.outcome, new Set(s.calls).size === s.calls.length], ['finished', true], 'Finished in pieces, nothing twice'); s.close();
  // Delayed second run must not expose the first run's report from lastRun() while pending, and each run correlates with its own runId.
  const corr = device(); let gateRelease = null, gateHit = null, gateArmed = false; const newGate = () => new Promise((res) => { gateHit = res; });
  shift = 0; s = await corr.open(withArticle(), jump); const corrFetch = s.w.fetch; s.w.fetch = async (...args) => { shift += 4000; if (gateArmed) { const hit = gateHit; gateArmed = false; hit(); await new Promise((res) => { gateRelease = res; }); } return corrFetch(...args); };
  const first = await s.w.eval("DampyPublishing.runDue({maxMs:9000, runId:'first-run'})"); same([first.outcome, first.runId, s.w.eval('DampyPublishing.lastRun()').runId], ['time', 'first-run', 'first-run'], 'First run recorded');
  let gateWait = newGate(); gateArmed = true;
  const secondPromise = s.w.eval("DampyPublishing.runDue({maxMs:240000, runId:'second-run'})");
  const overlapPromise = s.w.eval("DampyPublishing.runDue({maxMs:240000, runId:'overlap-run'})");
  await gateWait;
  same(s.w.eval('DampyPublishing.lastRun()'), null, 'lastRun() is null while delayed second run is pending');
  same(s.w.eval("DampyPublishing.runResult('second-run')"), null, 'Pending second run has no result yet');
  same(s.w.eval("DampyPublishing.lastRun('second-run')"), null, 'lastRun(id) is null while pending');
  same(s.w.eval("DampyPublishing.runResult('overlap-run')"), null, 'Pending overlapping run has no result yet');
  same(s.w.eval("DampyPublishing.runResult('first-run')"), first, 'First run result stays correlated by id');
  gateRelease();
  const [second, overlap] = await Promise.all([secondPromise, overlapPromise]);
  same([second.runId, second.outcome, overlap.runId, overlap.outcome], ['second-run', 'finished', 'overlap-run', 'finished'], 'Each promise correlates with its own runId');
  same(s.w.eval("DampyPublishing.runResult('second-run')"), second, 'Second run correlated by runResult');
  same(s.w.eval("DampyPublishing.runResult('overlap-run')"), overlap, 'Overlap run correlated by runResult');
  same(s.w.eval('DampyPublishing.lastRun()'), overlap, 'lastRun() matches latest completed run');
  same(s.w.eval("DampyPublishing.runResult('first-run')"), first, 'First run still retained separately');
  s.close();
  // Auto-assigned runIds and reusing an explicit runId while a second run is delayed.
  const autoDev = device(); let autoHit = null, autoRelease = null, autoArmed = false; const newAutoGate = () => new Promise((res) => { autoHit = res; });
  shift = 0; s = await autoDev.open(withArticle(), jump); const autoFetch = s.w.fetch; s.w.fetch = async (...args) => { shift += 4000; if (autoArmed) { const hit = autoHit; autoArmed = false; hit(); await new Promise((res) => { autoRelease = res; }); } return autoFetch(...args); };
  const a1 = await s.w.eval('DampyPublishing.runDue({maxMs:9000})'); ok(typeof a1.runId === 'string' && a1.runId.length > 0, 'Auto runId assigned');
  let autoGate = newAutoGate(); autoArmed = true; const a2p = s.w.eval('DampyPublishing.runDue({maxMs:9000})');
  await autoGate;
  same(s.w.eval('DampyPublishing.lastRun()'), null, 'lastRun() clears for delayed auto-id second run');
  autoRelease(); const a2 = await a2p;
  ok(a2.runId !== a1.runId && a2.outcome === 'time', 'Delayed auto-id second run gets distinct runId');
  same(s.w.eval('DampyPublishing.runResult(' + JSON.stringify(a1.runId) + ')'), a1, 'Auto run 1 preserved');
  same(s.w.eval('DampyPublishing.lastRun()'), a2, 'lastRun() equals auto run 2');
  const rOld = await s.w.eval("DampyPublishing.runDue({maxMs:9000, runId:'reuse-me'})"); same(rOld.runId, 'reuse-me', 'Stored under reuse-me');
  autoGate = newAutoGate(); autoArmed = true; const rNewP = s.w.eval("DampyPublishing.runDue({maxMs:240000, runId:'reuse-me'})");
  await autoGate;
  same(s.w.eval("DampyPublishing.runResult('reuse-me')"), null, 'Reused runId cleared while pending');
  same(s.w.eval('DampyPublishing.lastRun()'), null, 'lastRun() cleared while reused runId is pending');
  autoRelease(); const rNew = await rNewP;
  same([rNew.runId, rNew.outcome], ['reuse-me', 'finished'], 'Reused runId resolves with new report');
  same(s.w.eval("DampyPublishing.runResult('reuse-me')"), rNew, 'Reused runId now holds new report');
  s.close();
  s = await device().open(undefined, hidden); same((await s.w.eval('DampyPublishing.runDue()')).outcome, 'quota', 'No answer from a source'); same((await s.w.eval('DampyPublishing.runDue()')).outcome, 'waiting', 'Then it waits'); s.close(); s = await manual().open(withArticle(), hidden); const off = await s.w.eval('DampyPublishing.runDue()'); same([off.outcome, off.retryAfterMs, s.calls.length], ['off', null, 0], 'Switched off'); s.close();
});
test('W9', 'search words are suggestions with a reason and never carry a figure or a store’s banned word', () => {
  const W = load('weekly'), Q = load('research'), run = { ...Q.newRun('2027-01-04', ['ancient trade routes'], ''), chosen: 0, topics: [{ title: 'Amber Road', url: 'https://en.wikipedia.org/wiki/Amber_Road', area: 'ancient trade routes', books: [{ title: 'Amber Road history', author: '', year: 2020, url: 'https://openlibrary.org/works/OL2W' }], evidence: {}, leads: [] }] };
  Q.setOutline(run, ['Title: Stones on the Move', 'Subtitle: Trade before money', 'Angle: [your angle]', 'Chapter 1: Best selling amber | x | S1', 'Chapter 2: The coast | x | S1', 'Chapter 3: [your chapter] | x |', 'Chapter 4: A chapter whose name is far too long to fit in the box that a store offers | x | S1'].join('\n'), 'typed');
  const s = W.seo(run, []); same(s.keywords, [{ text: 'amber road', basis: 'the topic’s name' }, { text: 'ancient trade routes', basis: 'the public subject area it was found in' }, { text: 'the coast amber road', basis: 'chapter 2 of your outline' }], 'Words with their basis, without an existing book’s title'); ok(!/\[/.test(s.description) && /Trade before money\./.test(s.description), 'No bracket in the description'); same(s.categories, ['History', 'Maritime history and exploration', 'Ancient history'], 'Subjects');
  ok(/longer than the 50/.test(W.seoProblems({ keywords: ['x'.repeat(51)], categories: [], description: '' })[0]) && /stores don’t want/.test(W.seoProblems({ keywords: ['free kindle book'], categories: [], description: '' })[0]), 'Limits');
  const figures = W.figures(run, [{ label: 'Kindle eBook', value: '', problem: 'no price entered' }]); ok(figures.every((f) => f.kind === 'measured' ? f.source && f.url && f.at : f.kind === 'estimated' ? f.inputs : f.reason) && !figures.some((f) => f.kind === 'measured'), 'Every figure has its source, inputs or reason');
});
test('W10', 'the book package and its result are checked field by field, and the documented samples are valid', async () => {
  const W = load('weekly'), dir = path.join(ROOT, 'docs/weekly-assistant'), pack = JSON.parse(fs.readFileSync(path.join(dir, 'sample-book-package.json'), 'utf8')), result = JSON.parse(fs.readFileSync(path.join(dir, 'sample-result.json'), 'utf8')), but = (x, f) => { const y = JSON.parse(JSON.stringify(x)); f(y); return y; };
  same([await W.checkPackage(pack), W.checkResult(result, pack)], [[], []], 'Samples'); same(await W.checkPackage(but(pack, (x) => { x.later = 1; })), [], 'A field from later is allowed');
  for (const [f, re] of [[(x) => { x.version = 3; }, /version 3/], [(x) => { x.version = 1; }, /version 1, which doesn’t say where the text came from/], [(x) => { x.manuscript.sha256 = ''; }, /needs a SHA-256/], [(x) => { delete x.manuscript; }, /needs a SHA-256/], [(x) => { x.chapters[0].origins = []; }, /origins must list/], [(x) => { x.chapters[0].origins = 'author'; }, /origins must list/], [(x) => { x.chapters[0].origins[0].kind = 'mine'; }, /origins must list/], [(x) => { x.disclosure.aiGeneratedText = 'none-recorded'; }, /doesn’t follow from the origins/], [(x) => { x.format = 'x'; }, /not a DAMPY/], [(x) => { x.approval = {}; }, /only an approved book/], [(x) => { x.chapters[1].number = 5; }, /number must be 2/], [(x) => { x.chapters[0].sources = ['src-99']; }, /not in sources/], [(x) => { x.sources[0].url = 'http://x'; }, /https/], [(x) => { x.sources[1].id = x.sources[0].id; }, /own id/], [(x) => { x.status = 'ready'; x.chapters[0].text = ''; }, /can’t be ready/], [(x) => { x.id = '../x'; }, /id is missing/]]) ok(re.test((await W.checkPackage(but(pack, f))).join(' ')), 'Package refused: ' + re);
  for (const [f, re] of [[(x) => { x.version = 1; }, /version 1/], [(x) => { x.manuscriptSha256 = 'a'.repeat(64); }, /these files hold another text/], [(x) => { delete x.manuscriptSha256; }, /manuscriptSha256/], [(x) => { x.packageId = 'other'; }, /not the package/], [(x) => { x.files[0].name = '../a.epub'; }, /files\[0\]/], [(x) => { x.files[1].name = x.files[0].name; }, /files\[1\]/], [(x) => { x.files[0].sha256 = 'x'; }, /SHA-256/], [(x) => { x.outcome = 'failed'; }, /say why/], [(x) => { x.files = []; }, /at least one file/]]) ok(re.test(W.checkResult(but(result, f), pack).join(' ')), 'Result refused: ' + re); ok(/draft result/.test(W.checkResult(result, but(pack, (x) => { x.status = 'draft'; })).join(' ')), 'A draft stays a draft');
  const run = { week: '2027-01-04', topics: [{ title: 'x' }], chosen: 0, outline: { text: 'x', approval: null } }; await rejects(W.toPackage({ run }), /Approve the outline first/, 'No package without approval');
});

test('O1', 'text from the built-in AI stays AI-generated through every edit, retype, move, restart and restore', async () => {
  const B = load('bookrun'), kinds = (c) => B.origins(c).map((o) => o.kind + (o.tool ? ':' + o.tool : '')), places = (c) => B.origins(c)[0]?.parts.map((p) => p.name + (p.edited ? ' edited' : '')), AI = 'ai:built-in'; let n = 0;
  const env = { approved: () => true, now: () => 'now', save: () => true, ask: async () => PARA(++n) }, run = noted(B, B.start(planFor(), 'now')); await B.write(run, env); const c = run.chapters[0], first = B.draft(c);
  same([places(c), B.disclosure(run)], [['opening', 'middle', 'closing'], 'yes'], 'As written');
  B.setText(run, 0, first.replace('early', 'dim'), 'now', 'insertText'); same([places(c), kinds(c)], [['opening edited', 'middle', 'closing'], [AI]], 'A typed edit marks its own part, and asks nothing');
  B.setText(run, 0, 'Every word of this was typed again by hand.', 'now', 'insertText'); same([places(c), kinds(c)[0]], [['opening edited', 'middle edited', 'closing edited'], AI], 'Retyped completely');
  B.setText(run, 0, '', 'now', 'deleteContentBackward'); same(B.origins(c), [], 'An empty chapter has no text to label'); B.setText(run, 0, 'New words', 'now', 'insertText'); same(kinds(c)[0], AI, 'But the record is still there'); B.sayOrigin(run, 0, 'author'); same(kinds(c), [AI, 'author'], 'An answer adds, and never replaces');
  const back = B.restore(JSON.parse(JSON.stringify(run))); same(back.chapters.map(kinds), run.chapters.map(kinds), 'After a restart'); const lost = B.restore({ ...JSON.parse(JSON.stringify(run)), chapters: run.chapters.map((x) => ({ ...x, ai: {}, said: ['author'], open: false })) }); same(lost.chapters.slice(1).map((x) => kinds(x)[0]), [AI, AI], 'A record that lost its label still has the parts');
  // The same sentences in another chapter, and in next week's book.
  const second = B.draft(run.chapters[1]), other = noted(B, B.start({ ...planFor(), week: '2027-01-11', outline: { ...planFor().outline, chapters: planFor().outline.chapters.map((x) => ({ ...x, name: 'New ' + x.name })) } }, 'now', back)); same(other.chapters.map(B.draft), ['', '', ''], 'A new outline'); B.setText(other, 2, 'My own start. ' + second.split('. ')[2] + '.', 'now', 'insertFromPaste'); B.sayOrigin(other, 2, 'author'); same([kinds(other.chapters[2]), places(other.chapters[2])], [[AI, 'author'], ['elsewhere edited']], 'One of its sentences is known again, whatever the answer says');
  const plan = planFor(); plan.outline.chapters.reverse(); same(B.start(plan, 'now', back).chapters.map((x) => kinds(x)[0]), [AI, AI, AI], 'Reordered');
  // The first of two parts edited while the chapter is half written.
  const half = noted(B, B.start(planFor(null, 1), 'now')); n = 5; await B.write(half, { ...env, stopped: () => half.chapters[0].parts.length === 2 }); B.setText(half, 0, 'Shortened.', 'now', 'deleteContentBackward'); await B.write(half, env); same([places(half.chapters[0]), B.status(half.chapters[0])], [['opening edited', 'middle edited', 'closing'], 'done'], 'Edited halfway, then finished');
  const bad = noted(B, B.start(planFor(null, 1), 'now')); await B.write(bad, { ...env, save: () => false }); same([bad.chapters[0].ai, bad.seen], [{}, []], 'A part that wasn’t saved leaves no record');
});
test('O2', 'pasted, large or unexplained text has no origin until the person says it, with nothing chosen beforehand', async () => {
  const B = load('bookrun'), make = () => noted(B, B.start(planFor(null, 1), 'now')), open = (r) => r.chapters[0].open; let r = make();
  B.setText(r, 0, 'A', 'now', 'insertText'); same([open(r), B.disclosure(r), B.status(r.chapters[0])], [true, 'unknown', 'open'], 'Typed text is asked about once too'); own(B, r, 0); same([open(r), B.disclosure(r), B.problems(r)], [false, 'none-recorded', []], 'Answered');
  B.setText(r, 0, 'As the bell rang', 'now', 'insertCompositionText'); same(open(r), false, 'Typing on asks nothing'); for (const [text, how] of [['As the bell rang twice', 'insertFromPaste'], ['As the bell rang once', 'insertFromDrop'], ['As the bell rang low', ''], ['As the bell rang low ' + 'and the water rose to the wall '.repeat(3), 'insertText']]) { B.setText(r, 0, text, 'now', how); same(open(r), true, 'Asked again: ' + (how || 'unknown')); throws(() => B.assemble(r), /say where its text came from/, 'Held back'); B.sayOrigin(r, 0, 'author'); } B.setText(r, 0, 'As', 'now', 'deleteContentBackward'); same(open(r), false, 'Deleting asks nothing');
  r = make(); B.setText(r, 0, 'Pasted', 'now', 'insertFromPaste'); own(B, r, 0, 'ai'); same([B.origins(r.chapters[0]), B.disclosure(r)], [[{ kind: 'ai', tool: 'other', parts: [] }], 'yes'], 'Another AI tool'); B.setText(r, 0, 'Changed by hand', 'now', 'insertFromPaste'); B.sayOrigin(r, 0, 'author'); same(B.origins(r.chapters[0]).map((o) => o.kind), ['ai', 'author'], 'Several origins are all listed, and the AI one stays'); throws(() => B.sayOrigin(r, 0, ''), /Choose/, 'No answer isn’t an answer');
  // Chapters saved before origins were kept.
  const old = (c) => B.restore({ title: 'x', week: '2027-01-04', chapters: [{ name: 'a', about: '', notes: 'n', sources: [], cleared: [], parts: [], text: '', ...c }] }), parts = [1, 2, 3].map((k) => ({ text: PARA(k), at: '' })), say = (x) => [B.origins(x.chapters[0]).map((o) => o.kind), x.chapters[0].open];
  same([say(old({ parts, origin: 'built-in AI' })), say(old({ parts, origin: 'you', text: 'Edited' })), say(old({ text: 'Typed', origin: 'you' })), old({}).outline.open], [[['ai'], false], [['ai', 'unconfirmed'], true], [['unconfirmed'], true], true], 'Only a saved AI part is trusted, the rest is asked again');
  // Titles are printed, so the outline has an origin too.
  const Q = load('research'), run = Q.newRun('2027-01-04', ['x'], ''); Q.setOutline(run, 'a', 'built-in AI'); Q.setOutline(run, 'b', 'typed'); same(run.outline.ai, true, 'An edited AI outline'); Q.setOutline(run, 'c', 'notes'); same(run.outline.ai, false, 'A new one from the notes'); const kinds = (made, was) => B.outlineOrigins(B.start({ ...planFor(), made }, 'now', was)).map((o) => o.kind); same([kinds({ origin: 'typed', ai: true }), kinds({ origin: 'typed' }), kinds({ origin: 'notes' }), kinds(undefined)], [['ai'], ['unconfirmed'], ['rules'], ['unconfirmed']], 'Outline origins');
  const wasAi = B.start({ ...planFor(), made: { origin: 'typed', ai: true } }, 'now'); same(kinds({ origin: 'notes' }, wasAi), ['ai'], 'A new outline for the same book keeps the AI record');
});
test('O3', 'on screen: the label survives an edit, a paste is asked about, KDP’s rule is said and the answer has to be saved', async () => {
  let n = 0; const model = (w) => { guardSaves(w); w.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async (p) => /Answer only in this format/.test(p) ? OUTLINE : PARA(++n) }) }; };
  const dev = manual(); let s = await dev.open(fakeWeb(), model); started(s); await s.until(() => s.$('res-outline')?.value === OUTLINE, 'the outline'); await idle(s); s.tick('res-read'); s.press('res-approve'); s.press('book-start'); for (let i = 0; i < 5; i++) s.set('book-notes-' + i, 'The keeper walked the shore.'); s.press('book-write'); await s.until(() => s.$('book-send') && !s.$('book-send').disabled, 'the book');
  ok(/built-in AI \(opening; middle; closing\)/.test(s.text('book-made-0')) && /answer yes/.test(s.text('book-disclosure')) && /Titles and outline: AI-generated/.test(s.text('book-outline-made')), 'Said'); s.edit('book-text-0', s.$('book-text-0').value.replace('early', 'dim'), 'insertText'); ok(/opening, edited; middle; closing/.test(s.text('book-made-0')) && !s.$('book-from-0'), 'Still AI-generated after an edit');
  let pack = await package_(s); same([pack.status, pack.disclosure.aiGeneratedText, pack.disclosure.rule.givenOn, pack.chapters[0].origins[0].parts[0]], ['ready', 'yes', '2026-12-27', { name: 'opening', edited: true }], 'In the package'); ok(!/https?:/.test(JSON.stringify(pack.disclosure)), 'No link was given, so none is named'); ok(/holds exactly this text/.test(s.text('book-packed')), 'Up to date');
  const receipt = new File([JSON.stringify({
    format: 'dampy.book-package-result', version: 2, packageId: pack.id, manuscriptSha256: pack.manuscript.sha256,
    outcome: 'ok', draft: false, problems: [], files: [{ role: 'details', name: 'output.txt', type: 'text/plain', bytes: 2,
      sha256: require('node:crypto').createHash('sha256').update('ok').digest('hex') }]
  })], 'result.json');
  async function inspectResult(bytes, expected) {
    const inp = s.$('book-result');
    Object.defineProperty(inp, 'files', { configurable: true, value: [receipt, new File([bytes], 'output.txt')] });
    inp.dispatchEvent(new s.w.Event('change', { bubbles: true }));
    await s.until(() => !inp.disabled, 'result verification');
    const status = inp.closest('details').querySelector('[role=status]').textContent;
    ok(expected.test(status), 'Result picker said ' + status);
  }
  await inspectResult('ok', /1 file matches this manuscript.*record is yes/);
  await inspectResult('no', /checksum mismatch/);

  s.edit('book-text-1', s.$('book-text-1').value + ' A pasted line.', 'insertFromPaste'); same([s.$('book-from-1').value, s.$('book-send').disabled], ['', true], 'Nothing is chosen beforehand, and the book waits'); ok(/out of date/.test(s.text('book-packed')), 'The old package is out of date'); s.press('book-from-1-save'); ok(s.$('book-from-1'), 'Saving without a choice changes nothing'); pack = await package_(s); same(pack.status, 'draft', 'Only a draft until it is answered');
  s.w.__g.fail = 'full'; s.set('book-from-1', 'other', 'change'); s.press('book-from-1-save'); ok(s.$('book-from-1') && s.read(KEYS.book).run.chapters[1].open, 'An answer that isn’t stored is taken back'); s.w.__g.fail = ''; answer(s, 1, 'other'); ok(/another person or source, as you said/.test(s.text('book-made-1')) && !s.$('book-send').disabled, 'Answered'); s.close();
  s = await dev.open(fakeWeb(), model); s.tab('trends'); ok(/opening, edited/.test(s.text('book-made-0')) && /another person/.test(s.text('book-made-1')), 'After a restart'); s.press('res-load'); ok(/DAMPY recorded AI-generated text/.test(s.w.eval('DampyPublishing.aiNote()')), 'Also in the KDP notes'); s.tab('weekly'); ok(/the files say yes/.test(s.text('selectPanel')), 'And in the store files');
  // The label follows the text, not the title.
  s.tab('trends'); s.press('book-send'); await s.until(() => /the harbour/i.test(s.$('pubManuscript').value) || s.$('pubManuscript').value.length > 400, 'the text in Production'); s.w.eval('state.pkg.title = "Quite another name"'); ok(/DAMPY recorded AI-generated text/.test(s.w.eval('DampyPublishing.aiNote()')), 'Also after the book got another title'); s.$('pubManuscript').value = 'Some other book, written by hand, with nothing from here in it.'; same(s.w.eval('DampyPublishing.aiNote()'), '', 'But not on another book'); s.close();
});
test('M1', 'a package holds the SHA-256 of its exact text, and any later change makes it out of date', async () => {
  const W = load('weekly'), dir = path.join(ROOT, 'docs/weekly-assistant'), pack = JSON.parse(fs.readFileSync(path.join(dir, 'sample-book-package.json'), 'utf8')), but = (f) => { const y = JSON.parse(JSON.stringify(pack)); f(y); return y; }, guide = fs.readFileSync(path.join(dir, 'book-package.md'), 'utf8');
  // Worked out again here from the guide's description, without the app's code.
  const net = (list) => Buffer.concat(list.flatMap((v) => { const b = Buffer.from(String(v), 'utf8'); return [Buffer.from(b.length + ':'), b, Buffer.from(',')]; })), from = (l) => [l.length, ...l.flatMap((o) => [o.kind, o.tool, o.parts.length, ...o.parts.flatMap((p) => [p.name, p.edited ? 'edited' : 'as written'])])];
  const items = ['dampy.manuscript/2', pack.book.title, pack.book.subtitle, ...from(pack.book.outlineOrigins), pack.chapters.length, ...pack.chapters.flatMap((c) => [c.number, c.title, c.text, ...from(c.origins)])]; same(require('crypto').createHash('sha256').update(net(items)).digest('hex'), pack.manuscript.sha256, 'The sample'); ok(guide.includes(pack.manuscript.sha256), 'The guide names the same value'); same(await W.checkPackage(pack), [], 'The app works out the same value');
  for (const [name, f] of [['one character', (x) => { x.chapters[1].text += '.'; }], ['a chapter title', (x) => { x.chapters[0].title += 's'; }], ['the book title', (x) => { x.book.title += '!'; }], ['the subtitle', (x) => { x.book.subtitle += '!'; }], ['the order', (x) => { x.chapters.reverse().forEach((c, i) => { c.number = i + 1; }); }], ['an origin', (x) => { x.chapters[1].origins[0].parts[0].edited = !x.chapters[1].origins[0].parts[0].edited; }], ['the outline’s origin', (x) => { x.book.outlineOrigins = [{ kind: 'author', tool: '', parts: [] }]; }], ['text moved between chapters', (x) => { x.chapters[0].text += x.chapters[1].title; x.chapters[1].title = 'x'; }]]) ok(/SHA-256 was made from/.test((await W.checkPackage(but(f))).join(' ')), 'Noticed: ' + name);
  const none = load('weekly', { crypto: undefined }), Q = load('research'), run = { ...Q.newRun('2027-01-04', ['x'], ''), chosen: 0, topics: [{ title: 'x', leads: [] }] }; Q.setOutline(run, 'x', 'notes'); run.outline.approval = { stamp: Q.stamp(run), at: '2027-01-05T00:00:00Z' };
  const book = { title: 'T\uD800', subtitle: '', topic: 'x', outlineOrigins: [{ kind: 'rules', tool: '', parts: [] }], chapters: [{ name: 'One', about: 'a', text: 'Line\r\nnext \uDC00 নদী', parts: [], status: 'done', toCheck: 0, sources: [], origins: [{ kind: 'author', tool: '', parts: [] }] }] }, ask = { run, library: [], book, plan: { author: '' }, words: { use: false }, language: '', createdAt: '2027-01-05T00:00:00Z', rule: {} };
  await rejects(none.toPackage(ask), /can’t be tied to this exact text/, 'No hash, no package'); const waiting = W.toPackage(ask); book.chapters[0].text = 'Changed while it was being made'; const made = await waiting; same([made.chapters[0].text, made.book.title, await W.checkPackage(JSON.parse(JSON.stringify(made)))], ['Line\nnext \uFFFD নদী', 'T\uFFFD', []], 'Copied before the wait, and readable after a round trip');
});
test('M2', 'a package can’t be ready with a partial, empty, unchecked or unconfirmed chapter, however it is made', async () => {
  const W = load('weekly'), pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/weekly-assistant/sample-book-package.json'), 'utf8')), crypto_ = require('crypto'), sign = (x) => { x.manuscript.sha256 = crypto_.createHash('sha256').update(Buffer.from(W.snapshot(x))).digest('hex'); return x; }, any = (l) => l.flat().some((o) => o.kind === 'ai') ? 'yes' : l.flat().some((o) => o.kind === 'unconfirmed') ? 'unknown' : 'none-recorded';
  for (const [f, why] of [[(c) => { c.status = 'partial'; }, /isn’t finished/], [(c) => { c.status = 'open'; }, /isn’t finished/], [(c) => { c.text = ' '; c.origins = []; }, /is empty/], [(c) => { c.toCheck = 2; }, /items left to check/], [(c) => { c.origins = [...c.origins, { kind: 'unconfirmed', tool: '', parts: [] }]; }, /unconfirmed origin/]]) for (const status of ['ready', 'draft']) {
    const x = JSON.parse(JSON.stringify(pack)); x.status = status; f(x.chapters[0]); x.disclosure.aiGeneratedText = any([x.book.outlineOrigins, ...x.chapters.map((c) => c.origins)]); const bad = (await W.checkPackage(sign(x))).join(' '); ok(status === 'draft' ? bad === '' : why.test(bad), status + ' ' + why + ': ' + bad); }
  const y = JSON.parse(JSON.stringify(pack)); y.book.outlineOrigins = [{ kind: 'unconfirmed', tool: '', parts: [] }]; ok(/outline’s origin is unconfirmed/.test((await W.checkPackage(sign(y))).join(' ')), 'Outline');
});
// A picture that is only a header: it says how large it is and holds no pixels, so no test needs the memory.
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 6; return b; };
const inSvg = (list, more = '') => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1900 1864">' + list.map((b, i) => '<image width="9" height="9" ' + (i % 2 ? 'xlink:' : '') + 'href="data:image/png;base64,\n' + b.toString('base64').replace(/(.{20})/g, '$1\n') + '"/>').join('') + '<path d="M0 0h9v9z"/>' + more + '</svg>';
const pictures = () => load('pictures', { DOMParser: new JSDOM('').window.DOMParser, File });
test('I1', 'a picture’s size is read from its header, and one that needs too much memory is refused before it is opened', async () => {
  const P = pictures(), file = (b, name = 'x.png') => new File([b], name), size = (b) => { const m = P.measure(new Uint8Array(b)); return m && [m.type, m.width, m.height]; };
  const jpg = Buffer.concat([Buffer.from('ffd8ffe10014', 'hex'), Buffer.from('ffc0001108ffffffff0300000000000000000000'.slice(0, 36), 'hex'), Buffer.from('ffc2001108232826ca03012200021101031101', 'hex')]), le = (n, k) => { const b = Buffer.alloc(k); b.writeUIntLE(n, 0, k); return b; };
  const webp = Buffer.concat([Buffer.from('RIFF'), le(60, 4), Buffer.from('WEBPVP8X'), le(10, 4), le(0, 4), le(99, 3), le(49, 3), Buffer.from('VP8L'), le(6, 4), Buffer.from([0x2f]), le(11999 + 8999 * 16384, 4), le(0, 1), Buffer.alloc(12)]);
  same([size(png(9712, 9933)), size(jpg), size(webp), size(Buffer.concat([Buffer.from('GIF89a'), le(7, 2), le(5, 2), le(0, 4)])), size(Buffer.from('hello, this is not a picture at all'))], [['png', 9712, 9933], ['jpeg', 9930, 9000], ['webp', 12000, 9000], ['gif', 7, 5], null], 'Headers, past a preview inside the JPEG and past a small WebP canvas');
  for (const [w, h] of [[8000, 8000], [10000, 6250], [16384, 3906], [1, 1]]) same((await P.prepare(file(png(w, h)))).width, w, 'Allowed: ' + w + ' × ' + h);
  // The file on the device could change after the check.
  let reads = 0; class Once extends File { arrayBuffer() { return reads++ ? Promise.reject(Error('gone')) : super.arrayBuffer(); } } const from = new Once([png(9, 9)], 'phone.png', { type: 'image/png', lastModified: 5 }), kept = (await P.prepare(from)).file;
  same([kept.name, kept.type, kept.lastModified, Buffer.from(await kept.arrayBuffer()).equals(png(9, 9)), reads], ['phone.png', 'image/png', 5, true, 1], 'What was checked is what the book gets, from one read');
  for (const [b, re] of [[png(8000, 8001), /64 megapixels.*244 MB.*original stays/], [png(16385, 1), /16,384 on one side/], [png(0xFFFFFFFF, 0xFFFFFFFF), /on one side/], [Buffer.alloc(32 * 1024 * 1024 + 1), /33 MB/], [Buffer.from('MZ not a picture'), /isn’t a JPG/]]) await rejects(P.prepare(file(b)), re, 'Refused ' + re);
});
test('I2', 'an SVG counts every picture inside it, together too, and only a safe one is drawn, once and at a bounded size', async () => {
  const P = pictures(), svg = (s, name = 'map.svg') => new File([s], name), drawn = [], draw = async (x) => { const s = P.outSize(x.width, x.height); drawn.push(s); return { blob: new Blob([png(s.width, s.height)]), ...s }; }, go = (s) => P.prepare(svg(s), draw);
  // The sizes that were measured in the real file.
  await rejects(go(inSvg([png(9712, 9933), png(14043, 9933)])), /2 pictures inside this SVG have 236 megapixels together \(about 900|2 pictures inside this SVG have 236 megapixels together \(about 9\d\d MB/, 'The real case'); await rejects(go(inSvg([png(9712, 9933), png(14043, 9933)])), /Import the PNG made from this SVG instead. The SVG stays as it is/, 'What to do');
  await rejects(go(inSvg([png(14043, 9933)])), /The picture inside this SVG is 14,043 × 9,933/, 'One too large'); await rejects(go(inSvg([png(6000, 6000), png(6000, 6000)])), /have 72 megapixels together/, 'Only too large together'); same(drawn, [], 'None of them was drawn');
  const text = inSvg([png(1000, 1000), png(2000, 1000)]), x = await go(text), sha = require('crypto').createHash('sha256').update(text).digest('hex'); same([x.file.name, x.width, x.height, x.from, x.file.type], ['map.svg-' + sha.slice(0, 8) + '.png', 3000, 2943, { name: 'map.svg', sha256: sha, inside: 2, pixels: 3e6 }, 'image/png'], 'A normal one becomes a PNG that names its source');
  same((await go('<?xml version="1.0"?><!-- a --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" width="90000px" height="45000px"><a href="https://example.org"><text>x</text></a></svg>')).height, 1500, 'A huge size in the file itself doesn’t count');
  const big = png(9000, 9000).toString('base64'), wrap = (s, a = '') => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" ' + a + '>' + s + '</svg>', times = (n, s) => Array(n).fill(s).join('');
  for (const [s, re] of [[wrap('<style>rect{fill:url("data:image/png;base64,' + big + '")}</style>'), /81 megapixels/], [wrap('<filter id="f"><feImage href="data:image/png;base64,' + big + '"/></filter>'), /81 megapixels/], [wrap('<rect style="background:url(data:image/png;base64,' + big + ')"/>'), /81 megapixels/], [wrap('<image href="data:image/svg+xml,%3Csvg/%3E"/>'), /size can’t be read/], [wrap('<image href="https://example.org/a.png"/>'), /somewhere else/], [wrap('<style>@import "https://example.org/a.css"</style>'), /somewhere else/], [wrap('<use href="other.svg#a"/>'), /somewhere else/], [wrap('<script>1</script>'), /script/], [wrap('<g/>', 'onload="x()"'), /script/], [wrap('<foreignObject/>'), /script or a web page/],
    ['<!DOCTYPE svg [<!ENTITY a "aaaa">]>' + wrap('&a;'), /entities/], [wrap('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'), /circle/], [wrap('<g id="g0"><rect/></g>' + [1, 2, 3, 4, 5, 6].map((k) => '<g id="g' + k + '">' + times(10, '<use href="#g' + (k - 1) + '"/>') + '</g>').join('')), /too many times/], ['<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>', /how large/], [wrap('<g>'), /can’t be read/]]) await rejects(go(s), re, 'Refused ' + re + s.slice(60, 110));
  same(drawn.length, 2, 'Only the two safe ones were drawn');
});
test('I3', 'on screen: an unsafe picture never reaches the book, the rest of the choice does, and the reason stays readable', async () => {
  const s = await device().open(), w = s.w, F = w.File, field = (id) => w.document.getElementById(id), pick = async (id, files) => { const f = field(id); Object.defineProperty(f, 'files', { value: files, configurable: true }); f.dispatchEvent(new w.Event('change', { bubbles: true })); await s.until(() => !w.eval('pubPendingDraftImages'), 'the pictures'); await wait(60); }, f = (b, name) => new F([b], name, { type: 'image/png' });
  F.prototype.arrayBuffer ??= function () { return new Promise((yes) => { const r = new w.FileReader(); r.onload = () => yes(r.result); r.readAsArrayBuffer(this); }); }; const jpg = Buffer.from(JPEG.split(',')[1], 'base64');
  same(['pubCoverUpload', 'pubPlateUpload', 'pubAplusUpload'].map((id) => /svg/.test(field(id).accept)), [true, true, false], 'Where an SVG can be chosen');
  await pick('pubAplusUpload', [f(jpg, 'one.jpg'), f(png(14043, 9933), 'huge.png'), f(jpg, 'two.jpg'), f(Buffer.from(inSvg([])), 'drawing.svg')]); same(w.eval('pubAplusAssets.map(a => a.name)'), ['one.jpg', 'two.jpg'], 'The safe ones, in order');
  ok(/huge\.png: This picture is 14,043 × 9,933/.test(s.text('pubAplusUpload-note')) && /drawing\.svg: /.test(s.text('pubAplusUpload-note')), 'Why the others were left out: ' + s.text('pubAplusUpload-note'));
  await pick('pubCoverUpload', [f(Buffer.from(inSvg([png(9712, 9933), png(14043, 9933)])), 'map.svg')]); same(w.eval('pubCoverDataUrl'), '', 'No cover'); ok(/236 megapixels/.test(s.text('pubCoverUpload-note')), 'Said under the cover'); await pick('pubCoverUpload', [f(jpg, 'cover.jpg')]); ok(w.eval('pubCoverDataUrl').startsWith('data:'), 'A safe cover'); same(s.text('pubCoverUpload-note'), '', 'The old reason is gone');
  for (const name of ['NotReadableError', 'NotFoundError']) { const gone = f(jpg, 'gone.jpg'), kept = w.eval('pubCoverDataUrl'); gone.arrayBuffer = async () => { throw Object.assign(Error('A browser’s own words'), { name }); }; await pick('pubCoverUpload', [gone]); same([s.text('pubCoverUpload-note'), w.eval('pubCoverDataUrl') === kept], ['Not added. gone.jpg: the file could not be read. Choose it again.', true], name); }
  w.eval('pubPlateAssets.push({name:"held", data:"x".repeat(357913900)})'); const n = w.eval('pubAplusAssets.length'); await pick('pubAplusUpload', [f(jpg, 'three.jpg')]); same(w.eval('pubAplusAssets.length'), n, 'Nothing over the total'); ok(/256 MB together/.test(s.text('pubAplusUpload-note')), 'Total said'); s.close();
});
test('G1', 'nothing in the app can call a paid AI: no key, no AI address, and only look-ups without a key leave the device', async () => {
  const files = ['index.html', 'sw.js', ...fs.readdirSync(path.join(ROOT, 'vendor')).filter((x) => /^dampy-.*\.js$/.test(x) && x !== 'dampy-print-font.js').map((x) => 'vendor/' + x)];
  for (const name of files) { const t = source(name); for (const re of [/generativelanguage|aiplatform\.googleapis|api\.openai|api\.anthropic|openrouter|api\.(?:groq|mistral|cohere|together|x)\./i, /\bAIza[\w-]{20,}|\bsk-[\w-]{20,}/, /x-goog-api-key|['"]?authorization['"]?\s*:|[?&](?:api_?)?key=/i, /gemini-\d/i]) ok(!re.test(t), name + ' holds ' + (t.match(re) || [''])[0]); }
  const page = source('index.html'); same((page.match(/connect-src ([^;]+);/) || [])[1], "'self' https://www.googleapis.com https://openlibrary.org https://en.wikipedia.org https://wikimedia.org", 'The page’s own list of addresses'); same([...page.matchAll(/https:\/\/www\.googleapis\.com[\w\/]*/g)].map((m) => m[0]).filter((u) => u !== 'https://www.googleapis.com'), ['https://www.googleapis.com/books/v1/volumes'], 'Google is only asked for book records');
  const seen = [], web = fakeWeb(), s = await manual().open(web, (w) => { const real = w.fetch; w.fetch = (url, o = {}) => { seen.push([String(url), o]); return real(url, o); }; }); started(s); await idle(s);
  ok(seen.length > 5, 'A whole week was run'); for (const [u, o] of seen) { ok(/^https:\/\/(www\.googleapis\.com\/books\/|openlibrary\.org\/|en\.wikipedia\.org\/|wikimedia\.org\/)/.test(u) && !/key=/i.test(u), 'Address: ' + u); ok((o.method || 'GET') === 'GET' && !o.body && !Object.keys(o.headers || {}).some((k) => /auth|key/i.test(k)) && o.credentials !== 'include', 'Only a plain question: ' + u); } s.close();
});
test('H1', 'the older saves say so too when the device is full, the weekly catalogue look-up is made once, and the offline list is complete', async () => {
  const full = (w) => { const set = w.Storage.prototype.setItem; w.Storage.prototype.setItem = function (k, v) { if (w.__full) throw new w.DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; };
  const s = await device().open(undefined, full); s.w.__full = true; const f = s.w.document.getElementById('launch-0-topic'); f.value = 'A topic'; f.dispatchEvent(new s.w.Event('input', { bubbles: true })); f.dispatchEvent(new s.w.Event('change', { bubbles: true })); ok(s.w.document.getElementById('stateSaveWarning'), 'A lost shortlist is said'); s.close();
  // Two windows of one browser share one lock.
  let held = Promise.resolve(), asked = 0, max = 0, now = 0; const locks = (w) => { Object.defineProperty(w.navigator, 'locks', { value: { request: (name, o, fn) => { const run = held.then(async () => { now++; max = Math.max(max, now); try { return await fn({}); } finally { now--; } }); held = run.catch(() => {}); return run; } } }); };
  const books = async (url) => { if (/googleapis|openlibrary\.org\/search/.test(url)) asked++; await wait(5); return { ok: true, status: 200, json: async () => ({ items: [{ volumeInfo: { title: 'Invented' } }] }) }; }, d = device({ dampy_research_v1: JSON.stringify({ v: 1, auto: false, weeks: {} }) }), share = browser(false), both = (w) => { share(w); locks(w); w.fetch = books; }, [a, b] = await Promise.all([d.open(undefined, both), d.open(undefined, both)]); const quiet = (s) => !/^Looking up/.test(s.text('dampyAutoWeekStatus')); await a.until(() => quiet(a) && quiet(b), 'both windows'); await wait(80);
  same([asked, max, a.text('dampyAutoWeekStatus')], [1, 1, b.text('dampyAutoWeekStatus')], 'One look-up, and the second window shows its saved answer'); a.close(); b.close();
  const list = source('sw.js'), page = source('index.html'); for (const m of page.matchAll(/<(?:script src|link rel="stylesheet" href)="(vendor\/[^"]+)"/g)) ok(list.includes("'" + m[1] + "'"), 'Kept for offline use: ' + m[1]);
});
// The door for a future AI service, with a mock service and a mock proof. The shipped file has no proof, so it stays shut.
const aiDoor = (proof) => { let src = source('vendor/dampy-ai.js'); if (proof) { ok(src.includes('const VERIFIERS = Object.freeze({});'), 'No proof is shipped'); src = src.replace('const VERIFIERS = Object.freeze({});', 'const VERIFIERS = window.__proof;'); } const module = { exports: {} }; new Function('module', 'window', src)(module, { DampyResearch: load('research'), __proof: proof }); return module.exports; };
const NOON = Date.parse('2027-01-05T12:00:00Z'), PROOF = { mock: async () => ({ freeTier: true, billing: 'disabled', provider: 'mock-ai', model: 'mock-1' }) };
function aiRig({ proof = PROOF, record = {}, context = {}, reply = {}, adapter = {} } = {}) {
  const A = aiDoor(proof), sent = [], s = { now: NOON, kept: { v: 1, on: true, optIn: { rules: 1, provider: 'mock-ai', model: 'mock-1', at: '2027-01-05T10:00:00Z' }, setup: { method: 'mock', provider: 'mock-ai', model: 'mock-1', checkedAt: '2027-01-05T10:00:00Z' }, perDay: 3, ...record }, full: false, reply };
  const ctx = { topics: [{ title: 'Lake ferries', url: 'https://en.wikipedia.org/wiki/Lake_ferries' }, { title: 'Secret harbour plan', url: 'https://example.org/Secret_harbour_plan' }], titles: ['Signals Over Dark Water'], text: 'The keeper rang the bronze bell twice at dusk.', notes: 'Ferry masters kept a hidden winter ledger.', ...context };
  const gate = A.open({ adapter: { id: 'mock-ai', model: 'mock-1', send: async (x) => { sent.push(x); if (s.reply instanceof Error) throw s.reply; return { text: 'Invented answer', billed: false, model: 'mock-1', ...s.reply }; }, ...adapter }, store: { read: () => s.kept && JSON.parse(JSON.stringify(s.kept)), write: (r) => { if (s.full) return false; s.kept = JSON.parse(JSON.stringify(r)); return true; } }, context: () => ctx, now: () => s.now });
  return Object.assign(s, { A, gate, sent, ask: (topic = 'Lake ferries', kind = 'questions') => gate.ask({ kind, topic }) });
}
test('A1', 'online AI is off: nothing loads it, and it stays shut until every condition is proven', async () => {
  const page = source('index.html'); ok(!/dampy-ai\.js|DampyAi/.test(page + source('sw.js') + source('vendor/dampy-publishing-ui.js') + source('vendor/dampy-weekly.js')), 'No page or script uses it'); const src = source('vendor/dampy-ai.js');
  ok(!/https?:\/\/(?!en\\?\.wikipedia)|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|gemini|google|openai|claude|anthropic|mistral|api[ _-]?key/i.test(src), 'No address, call, company or key');
  // The shipped file, with everything else in order, for every proof a record could name.
  for (const method of ['mock', 'owner-said-so', 'constructor', '__proto__', undefined]) { const x = aiRig({ proof: null, record: { setup: { method, provider: 'mock-ai', model: 'mock-1', checkedAt: '2027-01-05T10:00:00Z', freeTier: true, billing: 'disabled' } } }); same([(await x.gate.status()).reason, (await x.ask()).reason, x.sent.length, x.kept.used], ['setup', 'setup', 0, undefined], 'Shipped file, ' + method); }
  const opt = { rules: 1, provider: 'mock-ai', model: 'mock-1', at: '2027-01-05T10:00:00Z' }, set = { method: 'mock', provider: 'mock-ai', model: 'mock-1', checkedAt: '2027-01-05T10:00:00Z' };
  const cases = [['off', { on: undefined }], ['off', { on: 'true' }], ['off', { on: 1 }], ['off', { v: 2 }], ['opt-in', { optIn: undefined }], ['opt-in', { optIn: true }], ['opt-in', { optIn: { ...opt, rules: 0 } }], ['opt-in', { optIn: { ...opt, provider: 'other' } }], ['opt-in', { optIn: { ...opt, model: 'mock-2' } }], ['opt-in', { optIn: { ...opt, at: '' } }],
    ['setup', { setup: undefined }], ['setup', { setup: { ...set, model: 'mock-2' } }], ['setup', { setup: { ...set, provider: 'other' } }], ['setup', { setup: { ...set, checkedAt: '2026-12-01T10:00:00Z' } }], ['setup', { setup: { ...set, checkedAt: '2027-02-01T10:00:00Z' } }], ['setup', { setup: { ...set, checkedAt: undefined } }],
    ['quota', { perDay: undefined }], ['quota', { perDay: 0 }], ['quota', { perDay: 21 }], ['quota', { perDay: 1.5 }], ['quota', { perDay: Infinity }], ['quota', { used: { day: 'x', count: 0 } }], ['quota', { used: { day: 1, count: -5 } }]];
  for (const [reason, record] of cases) { const x = aiRig({ record }); same([(await x.gate.status()).reason, (await x.ask()).reason, x.sent.length], [reason, reason, 0], reason + ' ' + JSON.stringify(record)); }
  for (const bad of [{ freeTier: 'yes' }, { billing: 'enabled' }, { billing: undefined }, { model: 'mock-2' }, { provider: 'other' }]) { const x = aiRig({ proof: { mock: async () => ({ freeTier: true, billing: 'disabled', provider: 'mock-ai', model: 'mock-1', ...bad }) } }); same([(await x.ask()).reason, x.sent.length], ['setup', 0], 'Proof ' + JSON.stringify(bad)); }
  { const x = aiRig({ proof: { mock: async () => { throw Error('down'); } } }); same([(await x.ask()).reason, x.sent.length], ['setup', 0], 'A proof that fails is no proof'); }
  for (const adapter of [{ fallback: () => {} }, { key: 'k' }, { models: ['a', 'b'] }, { model: ['mock-1', 'mock-2'] }, { model: '' }, { send: null }]) { const x = aiRig({ adapter }); same([(await x.ask()).reason, x.sent.length], ['adapter', 0], 'Service ' + Object.keys(adapter)); }
  const x = aiRig(), a = await x.ask(); same([(await x.gate.status()).ready, a.ok, a.checked, a.origin, x.sent.length], [true, true, false, { kind: 'ai', tool: 'mock-ai', model: 'mock-1', at: '2027-01-05T12:00:00.000Z' }, 1], 'With a mock proof it answers once, marked as AI and unchecked');
  x.gate.turnOff(); same([(await x.ask()).reason, x.kept.on, x.kept.optIn, x.sent.length], ['off', false, null, 1], 'Turned off: the agreement is gone too');
});
test('A2', 'only a public topic can be asked about: no title, text, note or free prompt ever reaches the service', async () => {
  const x = aiRig(), no = async (q, reason) => { const a = await x.gate.ask(q); same([a.ok, a.reason, a.sent, x.sent.length, x.kept.used], [false, reason, false, 0, undefined], reason + ': ' + JSON.stringify(q)); };
  await no({ kind: 'questions', topic: 'Signals Over Dark Water' }, 'private'); await no({ kind: 'questions', topic: 'signals over dark water history' }, 'private'); await no({ kind: 'questions', topic: 'rang the bronze bell twice' }, 'private'); await no({ kind: 'questions', topic: 'kept a hidden winter ledger' }, 'private');
  await no({ kind: 'questions', topic: 'The keeper rang the bronze bell twice at dusk and then slept' }, 'private'); await no({ kind: 'questions', topic: 'bronze bell' }, 'topic'); await no({ kind: 'questions', topic: 'Secret harbour plan' }, 'topic'); await no({ kind: 'questions', topic: 'Lake ferries: rang the bell' }, 'topic'); await no({ kind: 'questions', topic: ['Lake ferries'] }, 'topic');
  for (const q of [{ kind: 'questions', topic: 'Lake ferries', prompt: 'Rewrite my chapter' }, { kind: 'questions', topic: 'Lake ferries', text: 'x' }, { kind: 'rewrite', topic: 'Lake ferries' }, { kind: 'constructor', topic: 'Lake ferries' }, 'Lake ferries', null]) await no(q, 'kind');
  // A topic that is public but is also the user's own title stays here, and so does everything when the private text can't be compared.
  for (const context of [{ titles: ['Lake Ferries'] }, { titles: undefined }, { text: undefined }, { notes: null }]) { const y = aiRig({ context }); same([(await y.ask()).reason, y.sent.length], ['private', 0], JSON.stringify(context)); }
  await x.ask('  lake FERRIES ', 'search'); await x.gate.ask({ kind: 'angles', topic: 'shipwreck discoveries' }); same(x.sent.map((s) => Object.keys(s)), [['model', 'prompt', 'maxAnswer', 'signal'], ['model', 'prompt', 'maxAnswer', 'signal']], 'Nothing else goes along');
  ok(/subject: Lake ferries\.$/.test(x.sent[0].prompt) && /subject: |book: shipwreck discoveries\./.test(x.sent[1].prompt), 'The public spelling is sent'); for (const w of ['Signals', 'bronze', 'keeper', 'ledger', 'harbour']) ok(!JSON.stringify(x.sent).includes(w), 'Private word: ' + w); ok(Object.isFrozen(x.sent[0]), 'The question can’t be added to');
});
test('A3', 'the limit is a hard stop, a cost or another model switches it off, and nothing is retried or sent elsewhere', async () => {
  let x = aiRig(); for (let i = 0; i < 3; i++) ok((await x.ask()).ok, 'Question ' + i); same([(await x.ask()).reason, (await x.gate.status()).reason, x.sent.length, x.kept.used.count], ['quota', 'quota', 3, 3], 'Three and no more');
  x.now -= 5 * 86400000; same([(await x.ask()).reason, x.sent.length], ['setup', 3], 'A clock set back before the proof'); x.now = NOON + 86400000; ok((await x.ask()).ok, 'The next day');
  x = aiRig({ record: { used: { day: Math.floor(NOON / 86400000) + 3, count: 3 } } }); same([(await x.ask()).reason, x.sent.length], ['quota', 0], 'A count for a later day still stands');
  x = aiRig({ record: { perDay: 1 } }); const two = await Promise.all([x.ask(), x.ask()]); same([two.map((a) => a.ok).sort(), x.sent.length], [[false, true], 1], 'Two at once');
  x = aiRig(); x.full = true; same([(await x.ask()).reason, x.sent.length], ['storage', 0], 'Counted before it is sent, or not sent');
  x = aiRig({ reply: Object.assign(Error('busy'), { status: 503 }) }); same([(await x.ask()).reason, x.sent.length, x.kept.used.count, x.kept.on], ['failed', 1, 1, true], 'A failed question counts and isn’t sent again');
  x = aiRig({ reply: Object.assign(Error('limit'), { status: 429 }) }); same([(await x.ask()).reason, (await x.ask()).reason, x.sent.length, x.kept.used.count], ['quota', 'quota', 1, 20], 'The service says stop'); x.reply = {}; same([(await x.ask()).reason, x.sent.length], ['quota', 1], 'And it stays stopped');
  for (const [reply, reason] of [[Object.assign(Error('pay'), { status: 402 }), 'billing'], [{ billed: true }, 'billing'], [{ billed: undefined }, 'billing'], [{ billed: 0 }, 'billing'], [{ model: 'mock-1-paid' }, 'model'], [{ model: undefined }, 'model']]) {
    x = aiRig({ reply }); const a = await x.ask(); same([a.ok, a.reason, a.text, x.kept.on, x.kept.optIn, x.kept.setup, x.kept.stopped], [false, reason, undefined, false, null, null, reason], 'Off after ' + reason); x.reply = {}; same([(await x.ask()).ok, x.sent.length], [false, 1], 'Nothing more is sent');
    x = aiRig({ reply }); const send = x.kept; x.kept = { ...send }; const p = x.ask(); await Promise.resolve(); x.full = false; await p; same((await x.ask()).ok, false, 'Still off in this window');
  }
});
test('C1', 'a cover credit is complete, missing or not needed, and is never guessed', () => {
  const C = pictures().coverCredit, c = (o) => C({ cover: 'data:', origin: 'authentic', creator: 'Invented Person', licence: 'CC BY-SA 4.0', source: 'https://example.org/map', finished: false, ...o });
  same([c({}).status, c({}).line], ['recorded', 'Front cover · cropped, with title text added — Invented Person, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), https://example.org/map'], 'Complete'); ok(/same licence/.test(c({}).hints.join()), 'Share-alike is said');
  same(c({ finished: true }).line, 'Front cover — Invented Person, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), https://example.org/map', 'A finished cover isn’t described as changed by DAMPY');
  same([C({ cover: 'data:', origin: '', creator: '', licence: '', source: '' }).missing, C({ cover: 'data:' }).status, C({ cover: '' }).status], [['where the picture comes from', 'creator', 'licence', 'source'], 'missing', 'no picture'], 'An older book');
  for (const v of ['', ' ', 'Unknown', 'n/a', '???', 'none', 'TBD', '-']) same([c({ creator: v }).status, c({ creator: v }).missing, c({ creator: v }).line, c({ creator: v }).credit], ['missing', ['creator'], '', ''], 'No creator: ' + v); same(c({ licence: '', source: '?' }).missing, ['licence', 'source'], 'Two missing'); same(c({ origin: 'guess' }).status, 'missing', 'An unknown origin');
  same([c({ origin: 'original', licence: '', source: '' }).line, c({ origin: 'ai', creator: 'Invented tool', licence: '', source: '' }).line], ['Front cover — Artwork by Invented Person', 'Front cover — AI-generated image, made with Invented tool'], 'Own work and AI'); ok(/commercial/.test(c({ licence: 'CC BY-NC 4.0' }).hints.join()) && /doesn’t allow changes/.test(c({ licence: 'CC BY-ND 4.0' }).hints.join()) && !c({ licence: 'Public domain' }).hints.length, 'Licences that don’t suit a cover');
});
test('C2', 'on screen: the cover credit is saved, printed with the sources, shown as missing, and cleared for another picture', async () => {
  const d = device(); let s = await d.open(), w = s.w; const F = w.File, jpg = Buffer.from(JPEG.split(',')[1], 'base64'), pick = async (b, name) => { const f = s.$('pubCoverUpload'); Object.defineProperty(f, 'files', { value: [new F([b], name, { type: 'image/jpeg' })], configurable: true }); f.dispatchEvent(new w.Event('change', { bubbles: true })); await s.until(() => !w.eval('pubPendingDraftImages'), 'the cover'); await wait(60); }, listed = () => { w.eval('pubShowInputChecklist()'); return [...s.$('pubInputChecklist').children].map((x) => x.textContent).filter((x) => /credit/.test(x)); };
  F.prototype.arrayBuffer ??= function () { return new Promise((yes) => { const r = new w.FileReader(); r.onload = () => yes(r.result); r.readAsArrayBuffer(this); }); };
  same([listed(), w.eval('pubReadInputs().coverCredit')], [[], ''], 'No picture, no credit needed'); await pick(jpg, 'map.jpg'); same(listed(), ['Missing: Cover picture credit (where the picture comes from, creator, licence, source)'], 'Missing'); ok(/^Missing for the cover picture: /.test(s.text('pubCoverCreditStatus')), 'Said under the picture');
  s.set('pubCoverOrigin', 'authentic', 'change'); s.set('pubCoverCreator', 'Invented & Person'); s.set('pubCoverLicence', 'CC BY 4.0'); s.set('pubCoverSource', 'https://example.org/map'); same(listed(), ['Added: Cover picture credit'], 'Added'); ok(/^Printed with the sources: Front cover/.test(s.text('pubCoverCreditStatus')), 'Shown as it is printed');
  const epub = async (credit) => { const b = await w.eval('pubBuildEpub("# One\\n\\nInvented text.",new Uint8Array([1]),[],"",false,null,' + credit + ')'); return Buffer.from(await b.arrayBuffer()).toString('utf8'); }; const book = await epub('pubReadInputs().coverCredit'); ok(/<h1>Sources<\/h1>[\s\S]*Front cover · cropped, with title text added — Invented &amp; Person, CC BY 4\.0/.test(book), 'In the Kindle book’s sources'); ok(!/<h1>Sources<\/h1>/.test(await epub('""')), 'No empty list without one');
  const parts = w.eval('JSON.stringify(pubPrintChapters({...pubReadInputs(),manuscript:"# One\\n\\nInvented text.",references:""},false,[{caption:"P",credit:"Q museum"}]).at(-1))'); ok(/"title":"Sources"/.test(parts) && /Front cover[\s\S]*Plate 1/.test(parts), 'In the print book’s sources, before the plates');
  // The test's own storage can't hold a picture, so only the typed credit is saved here.
  await w.eval('pubCoverDataUrl="";pubWriteDraft()'); s.close(); s = await d.open(); w = s.w; same(['pubCoverOrigin', 'pubCoverCreator', 'pubCoverLicence', 'pubCoverSource'].map((id) => s.$(id).value), ['authentic', 'Invented & Person', 'CC BY 4.0', 'https://example.org/map'], 'Saved with the draft'); w.File.prototype.arrayBuffer ??= F.prototype.arrayBuffer;
  const again = async (b, name) => { const f = s.$('pubCoverUpload'); Object.defineProperty(f, 'files', { value: [new w.File([b], name, { type: 'image/jpeg' })], configurable: true }); f.dispatchEvent(new w.Event('change', { bubbles: true })); await s.until(() => !w.eval('pubPendingDraftImages'), 'the cover'); await wait(60); };
  w.eval('pubCoverDataUrl=' + JSON.stringify('data:image/jpeg;base64,' + jpg.toString('base64'))); await again(jpg, 'same.jpg'); same(s.$('pubCoverCreator').value, 'Invented & Person', 'The same picture keeps its credit'); await again(Buffer.concat([jpg, Buffer.from([0])]), 'other.jpg'); same([s.$('pubCoverCreator').value, s.$('pubCoverOrigin').value], ['', ''], 'Another picture doesn’t inherit it'); ok(/another picture/.test(s.text('pubCoverCreditStatus')), 'Said'); s.close();
});
test('I4', 'a backup or an older app’s file with a picture that is too large is refused whole, before anything is written', async () => {
  const P = pictures(), url = (b, t = 'png') => 'data:image/' + t + ';base64,' + Buffer.from(b).toString('base64');
  same([P.problem({ cover: url(png(9, 9)), aplusAssets: [{ name: 'a', data: url(png(8000, 8000)) }] }), P.problem({ cover: '', aplusAssets: [] }), P.problem({})], ['', '', ''], 'Allowed'); ok(/^The cover is 14,043 × 9,933/.test(P.problem({ cover: url(png(14043, 9933)) })) && /^A\+ picture 2 \(big\) is 9,712/.test(P.problem({ aplusAssets: [{ name: 'ok', data: url(png(9, 9)) }, { name: 'big', data: url(png(9712, 9933)) }] })) && /can’t be read/.test(P.problem({ cover: url('nothing') })), 'Named');
  const s = await device().open(), w = s.w, d = w.document, reached = []; for (const [tag, id] of [['input', 'backupImport'], ['button', 'backupCancel'], ['button', 'backupExport'], ['p', 'backupStatus']]) if (!d.getElementById(id)) { const e = d.createElement(tag); e.id = id; d.body.append(e); }
  w.File.prototype.arrayBuffer ??= function () { return new Promise((yes) => { const r = new w.FileReader(); r.onload = () => yes(r.result); r.readAsArrayBuffer(this); }); };
  const field = s.$('backupImport'); field.addEventListener('change', () => reached.push(field.files[0])); const choose = async (text) => { Object.defineProperty(field, 'files', { value: [new w.File([text], 'b.json')], configurable: true }); field.dispatchEvent(new w.Event('change', { bubbles: true })); for (let i = 0; i < 100 && /^Checking/.test(s.text('backupStatus')); i++) await wait(10); await wait(30); };
  let cancelled = 0; s.$('backupCancel').addEventListener('click', () => cancelled++); const before = JSON.stringify(Object.entries(w.localStorage)), file = (cover, aplus = []) => JSON.stringify({ kind: 'dampy-workspace-backup', version: 2, keys: {}, draft: { cover, aplusAssets: aplus } });
  await choose(file(url(png(9712, 9933)))); same([reached.length, cancelled], [0, 1], 'The reader never sees it, and an earlier choice is dropped'); ok(/^The cover is 9,712 × 9,933.*not restored\. Nothing was changed\.$/.test(s.text('backupStatus')), 'Said: ' + s.text('backupStatus')); await choose(file('', [{ name: 'x', data: url(png(20000, 10)) }])); same(reached.length, 0, 'An A+ picture'); same(JSON.stringify(Object.entries(w.localStorage)), before, 'Nothing written');
  const fine = file(url(png(90, 90))); await choose(fine); same([reached.length, reached[0] && reached[0].size], [1, Buffer.byteLength(fine)], 'A safe one goes on, whole'); await choose('not json'); same(reached.length, 2, 'A damaged file is left to the reader, which says so');
  w.eval('pubCoverDataUrl=' + JSON.stringify(url(png(14043, 9933)))); s.$('backupExport').click(); await wait(30); ok(/will refuse to restore this backup/.test(s.text('backupStatus')), 'Said while the picture can still be replaced'); w.eval('pubCoverDataUrl=""');
  // A file from the 1.1 app.
  w.eval('DampyLegacyRestore={...DampyLegacyRestore,readLegacyPackage:async()=>({title:"Old",fields:{manuscript:"x"},notes:[],aplusAssets:[{name:"old.png",data:' + JSON.stringify(url(png(12000, 9000))) + '}]})}'); await w.eval('pubLegacyChoose([new File(["zip"],"old.zip")])'); ok(/A\+ picture 1 \(old\.png\) is 12,000 × 9,000.*Nothing was changed/.test(d.getElementById('pubLegacyRestore').textContent) && w.eval('pubLegacyPending') === null, 'Also refused'); s.close();
});
const BREAKS = [
  { name: 'wrong print rate', test: 'R1', file: roy, find: 'premium:{US:[[24,40,3.60,0,4.20,0],[42,828,1.00,0.065', put: 'premium:{US:[[24,40,3.60,0,4.20,0],[42,828,1.00,0.056' },
  { name: 'India pays 70% without Select', test: 'R1', file: roy, find: 'max70:599, perMb:7, minFee:1, selectFor70:true', put: 'max70:599, perMb:7, minFee:1' },
  { name: 'missing print rate guessed as 60%', test: 'R2', file: roy, find: 'const rate = cut === null ? null :', put: 'const rate = cut === null ? 0.6 :' },
  { name: 'blank counts as zero', test: 'R2', file: roy, find: "String(v).trim() === '') return null;", put: "String(v).trim() === '') return 0;" },
  { name: 'missing exchange rate taken as 1', test: 'R3', file: roy, find: 'cur === state.planning ? 1 : num(x.fx)', put: 'cur === state.planning ? 1 : num(x.fx) ?? 1' },
  { name: 'sample sales filled in', test: 'R4', file: ui, find: "own = k => R.num(old[k]) !== null && Number(old[k]) !== OLD[k] ? String(old[k]) : ''", put: "own = k => String(old[k])" },
  { name: 'old samples carried over', test: 'R5', file: ui, find: '&& Number(old[k]) !== OLD[k]', put: '' },
  { name: 'unreadable data overwritten', test: 'R6', file: ui, find: "localStorage.setItem(key + '_unread', JSON.stringify(unread));", put: '' },
  { name: 'older form writes over newer data', test: 'R6', file: ui, find: 'if(royalty.moved()){', put: 'if(false){' },
  { name: 'term is 89 days', test: 'S1', file: sel, find: 'if(t > end) return', put: 'if(t >= end) return' },
  { name: 'date alone opens the lock', test: 'S2', file: sel, find: "if(!why.length && !(r.released && r.released.basis === basis(r))){", put: "if(!why.length && p.id !== 'over' && !(r.released && r.released.basis === basis(r))){" },
  { name: 'confirmation survives edits', test: 'S2', file: sel, find: "if(!why.length && !(r.released && r.released.basis === basis(r))){", put: 'if(!why.length && !r.released){' },
  { name: 'calendar without alarms', test: 'S3', file: sel, find: "'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(summary), 'TRIGGER:PT9H', 'END:VALARM',", put: '' },
  { name: 'ISBN check digit ignored', test: 'S4', file: sel, find: "return sum % 10 === 0 ? s : null;", put: 'return s;' },
  { name: 'lock only on the button', test: 'S5', file: ui, find: "if(why.length) throw Error(why.join(' '));", put: '' },
  { name: 'new identifier each time', test: 'S6', file: ui, find: 'if(!record().wide.bookId) editRecord', put: 'editRecord' },
  { name: 'cover page left out of the reading order', test: 'S6', file: sel, find: `'<spine$1><itemref idref="coverpage"/>'`, put: `'<spine$1>'` },
  { name: 'reminder only for the open book', test: 'S7', file: ui, find: 'Object.values(selects.load().books).map(r => S.reminder', put: '[record()].map(r => S.reminder' },
  { name: 'evidence without a date', test: 'Q1', file: res, find: "({status:'measured', value, detail, source, url, at})", put: "({status:'measured', value, detail, source, url})" },
  { name: 'quota filled with a guess', test: 'Q2', file: res, find: 'catch(e){ const w = why(e); mark(w.text);', put: "catch(e){ const w = why(e); keys.forEach(k => { t.evidence[k] = measured(1000, 'estimate', 'estimate', t.url, at()); });" },
  { name: 'keeps calling after the quota ends', test: 'Q2', file: res, find: 'if(w.stop) stopped[host] = w.text;', put: '' },
  { name: 'offline topics made up', test: 'Q3', file: res, find: "}catch(e){ run.problem = 'Topics could", put: "}catch(e){ run.topics = [{title:run.area, url:WIKI, books:[], evidence:{}}]; run.problem = 'Topics could" },
  { name: "saved only at the end", test: 'Q4', file: res, find: "        if(!keep()) return run;\n      }\n    }\n    // False when", put: "      }\n    }\n    // False when" },
  { name: 'no approval needed', test: 'Q5', file: res, find: "if(!isApproved(run)) throw Error('Approve the outline first. Nothing was generated.');", put: '' },
  { name: 'approval survives edits', test: 'Q5', file: res, find: 'run.outline = {text:String(text).slice(0, 12000), origin, ai, approval:null}; return run;', put: 'run.outline = {...run.outline, text:String(text).slice(0, 12000), origin, ai}; if(run.outline.approval) run.outline.approval.stamp = stamp(run); return run;' },
  { name: 'invented sources accepted', test: 'Q6', file: res, find: "if(unknown.length) errors.push", put: 'if(false) errors.push' },
  { name: 'AI model download started', test: 'Q7', file: res, find: "if(ready !== 'available') throw", put: 'if(false) throw' },
  { name: 'wrong price point for Swedish hardcovers', test: 'R7', file: roy, find: "['SE','SEK',99]", put: "['SE','SEK',110]" },
  { name: 'price point itself paid at 50%', test: 'R7', file: roy, find: 'typed >= start ? 0.6', put: 'typed > start ? 0.6' },
  { name: 'whole-number prices only', test: 'R12', file: roy, find: 'typed >= start ? 0.6', put: 'Math.ceil(price) >= cut.from ? 0.6' },
  { name: 'yen fraction rounded away', test: 'R12', file: roy, find: 'return !m || rest.length > d ? null :', put: 'return !m ? null : rest.length > d ? Math.round(Number(value) * 10 ** d) :' },
  { name: 'older Swedish hardcover figure', test: 'R12', file: roy, find: "['SE','SEK',99]", put: "['SE','SEK',110]" },
  { name: 'Canadian hardcover offered without a cost table', test: 'R7', file: roy, find: "hc:cutRows(HC_CUT, [['US','USD',9.99],", put: "hc:cutRows(HC_CUT, [['US','USD',9.99], ['CA','CAD',13.99]," },
  { name: 'royalty on the price with tax', test: 'R8', file: roy, find: 'at = r => round(price * r', put: 'at = r => round(price * (1 + (taxPct || 0) / 100) * r' },
  { name: 'rate chosen by the price the customer pays', test: 'R8', file: roy, find: 'const typed = units(price, cur)', put: 'const typed = units(round(price * (1 + (taxPct || 0) / 100), cur), cur)' },
  { name: 'eBook limits checked without the tax', test: 'R10', file: roy, find: 'ok35 = fits35(price);', put: 'ok35 = fits35(price / (1 + (vatPct || 0) / 100));' },
  { name: '70% limits checked without the tax', test: 'R10', file: roy, find: '!fits70(price) && (inside || !fits70(bare))', put: '!fits70(bare)' },
  { name: 'eBook tax taken off twice', test: 'R10', file: roy, find: 'round((net - fee) * 0.70, cur)', put: 'round((net / (1 + (vatPct || 0) / 100) - fee) * 0.70, cur)' },
  { name: 'eBook royalty on the price with tax', test: 'R10', file: roy, find: 'round(net * 0.35, cur)', put: 'round(price * 0.35, cur)' },
  { name: 'missing eBook tax taken as none', test: 'R10', file: roy, find: '(inside || open ? null : 0)', put: '(open ? null : 0)' },
  { name: 'open store assumed to have no tax', test: 'R15', file: roy, find: '(inside || open ? null : 0)', put: '(inside ? null : 0)' },
  { name: 'open store given the EU rule', test: 'R15', file: roy, find: '(inside || !fits70(bare))', put: '(true)' },
  { name: 'Japan at the wrong tax rate', test: 'R15', file: roy, find: 'JP:Object.freeze({rate:10,', put: 'JP:Object.freeze({rate:8,' },
  { name: "estimated end date confirms 70%", test: 'R19', file: sel, find: "&& !p.expected && r.endFrom === 'kdp' ? 'confirmed'", put: "&& !p.expected ? 'confirmed'" },
  { name: "expected renewal confirms 70%", test: 'R19', file: sel, find: "&& !p.expected && r.endFrom === 'kdp' ? 'confirmed'", put: "&& r.endFrom === 'kdp' ? 'confirmed'" },
  { name: "lock opens on an estimated term", test: 'R19', file: sel, find: "if(p.id === 'active' || p.id === 'due') why.push(", put: "if(enrollment(r, now) === 'confirmed') why.push(" },
  { name: "70% alone counted on an estimate", test: 'R19', file: roy, find: "if(!why70 && t.selectFor70 && !select) doubt70", put: "if(false) doubt70" },
  { name: "pages counted on an estimate without saying so", test: 'R19', file: roy, find: "if(book.selectEstimated && SCENARIOS.some(", put: "if(false && SCENARIOS.some(" },
  { name: "confirmation counts though it wasn't saved", test: 'R19', file: ui, find: "endFrom:'kdp', released:null}), true, true)", put: "endFrom:'kdp', released:null}), true)" },
  { name: 'weekly card hides the open question', test: 'W2', file: ui, find: "(i.check ? '. ' + i.check.replace(", put: "(false ? '. ' + i.check.replace(" },
  { name: 'Select box counts as enrollment', test: 'R16', file: roy, find: 'select && Boolean(book.selectConfirmed)', put: 'select' },
  { name: '20% check with tax only', test: 'R17', file: roy, find: 'else if(without || withTax)', put: 'else if(withTax)' },
  { name: '20% check without tax only', test: 'R17', file: roy, find: 'else if(without || withTax)', put: 'else if(without)' },
  { name: 'unknown print tax ignored', test: 'R17', file: roy, find: 'else if(withTax === null && near(price, printPrice))', put: 'else if(false)' },
  { name: 'unconfirmed 70% counted', test: 'R17', file: roy, find: 'better70 && !doubt70 ? 70 : 35', put: 'better70 ? 70 : 35' },
  { name: 'old eBook price taken as with tax', test: 'R13', file: roy, find: "x.ebookTax !== 'yes' && !num(x.vat)", put: "x.ebookTax === 'no' && !num(x.vat)" },
  { name: 'US hardcover cost used for Canada', test: 'R14', file: roy, find: "const tableKey = store => STORES[store].currency === 'EUR' ? 'EUR' : store;", put: "const tableKey = store => STORES[store].currency === 'EUR' ? 'EUR' : store === 'CA' ? 'US' : store;" },
  { name: 'old price taken as without tax', test: 'R11', file: roy, find: "x[kind + 'Net'] !== 'yes' &&", put: "x[kind + 'Net'] === 'no' &&" },
  { name: 'built-in page payout', test: 'R9', file: roy, find: 'const kenp = {base:num(x.kenpRate),', put: 'const kenp = {base:num(x.kenpRate) ?? 0.0045,' },
  { name: 'renewal forgotten', test: 'S8', file: sel, find: "r.autoRenew === 'on' && t > entered ?", put: 'false ?' },
  { name: 'renewed term opens the lock', test: 'S8', file: sel, find: "if(p.id === 'active' || p.id === 'due') why.push(", put: "if((p.id === 'active' || p.id === 'due') && !p.expected) why.push(" },
  { name: 'own title sent as a subject', test: 'Q9', file: ui, find: 'const bad = Q.subjectProblem(area, ownWords());', put: "const bad = '';" },
  { name: "weekly run starts from the book title", test: 'Q9', file: ui, find: "fresh ? area : Q.areasFor(Math.floor(Date.parse(week + 'T00:00:00Z') / 604800000))", put: "fresh ? area : [state.pkg.title, 'x', 'y']" },
  { name: "runs again at every start", test: 'Q10', file: wek, find: "if(r.problem && since >= 0 && since < RETRY) return no('waiting', RETRY - since);", put: "" },
  { name: 'weekly run pushes out an outline', test: 'Q10', file: res, find: 'return Object.fromEntries([...all.slice(0, MAX_WEEKS), ...worked]);', put: 'return Object.fromEntries(all.slice(0, MAX_WEEKS));' },
  { name: 'archive copies all count as archives', test: 'Q11', file: res, find: 'if(copy) url =', put: 'if(false) url =' },
  { name: 'record of another work accepted', test: 'Q11', file: res, find: "return no('the record is for a different work');", put: ';' },
  { name: 'one source is enough', test: 'Q11', file: res, find: 'NEED_CONFIRMED = 2', put: 'NEED_CONFIRMED = 1' },
  { name: 'suggests from half the figures', test: 'Q13', file: res, find: 'run.halted = reasons.length > 0;', put: '' },
  { name: 'source numbers shift', test: 'Q12', file: res, find: "id:'S' + (t.ids[s.url] || (t.ids[s.url] = ++next))", put: "id:'S' + (list.indexOf(s) + 1)" },
  { name: 'resume starts the chapter again', test: 'B1', file: bok, find: 'part:run.chapters[i].parts.length};', put: 'part:0};' },
  { name: 'failed save reported as saved', test: 'P1', file: ui, find: "alert = name + ': the latest change is only on screen, because ' + fault + '.'; showUnsaved();\n        return false;", put: "alert = ''; return true;" },
  { name: 'failed save reported as saved, for every record', test: 'P2', file: ui, find: "alert = name + ': the latest change is only on screen, because ' + fault + '.'; showUnsaved();\n        return false;", put: "alert = ''; return true;" },
  { name: "unsaved step kept in memory", test: 'P1', file: ui, find: "+ '. The steps before it are kept.' + research.hint(); undoStep(); return", put: "+ '. The steps before it are kept.' + research.hint(); return" },
  { name: 'every failure called full', test: 'P2', file: ui, find: 'fault = isFull(e) ?', put: 'fault = true ?' },
  { name: 'unsaved approval counts', test: 'P3', file: ui, find: "x.outline.approval = before; note = 'The approval was not saved", put: "note = 'The approval was not saved" },
  { name: 'Book plan replaced without a way back', test: 'P3', file: ui, find: "if(!research.save()){ const why = research.why(), tip = research.hint(); undoStep(); throw", put: "if(!research.save() && false){ const why = '', tip = ''; throw" },
  { name: 'unsaved confirmation opens the lock', test: 'P3', file: ui, find: 'editRecord(() => next, false, true); }catch(e)', put: 'editRecord(() => next); selects.dirty = () => false; }catch(e)' },
  { name: "search started without a record", test: 'P3', file: ui, find: "if(!research.save()){ failedAt = Date.now(); note = 'Nothing was looked up, because the new search", put: "if(!research.save() && false){ failedAt = Date.now(); note = 'Nothing was looked up, because the new search" },
  { name: 'writing goes on after a failed save', test: 'P4', file: ui, find: 'if(!book.save()){ stopped', put: 'if(!book.save() && false){ stopped' },
  { name: 'older copy written over a newer one', test: 'P5', file: ui, find: "if(localStorage.getItem(key) !== raw){ load(); fault", put: "if(false){ load(); fault" },
  { name: 'unreadable record saved over', test: 'P6', file: ui, find: "if(unread !== null) throw Object.assign(", put: "if(false) throw Object.assign(" },
  { name: "weak source counts for a note", test: 'W1', file: wek, find: "const queues = [...sections.values()].map(q => q.filter(n => n.strong));", put: "const queues = [...sections.values()];" },
  { name: "disputed sentence becomes a note", test: 'W1', file: wek, find: "text += '\\u0003';", put: "text += '';" },
  { name: "note without a confirmed source is used", test: 'W1', file: wek, find: "const usable = topic => split(topic).filter(n => n.source?.check?.status === 'confirmed');", put: "const usable = topic => split(topic);" },
  { name: "package without approval", test: 'W10', file: wek, find: "if(!run || !Q.isApproved(run)) throw Error('Approve the outline first. No package was made.');", put: "" },
  { name: "outline from the notes approves itself", test: 'W2', file: ui, find: "const before = x.outline; Q.setOutline(x, text, 'notes');", put: "const before = x.outline; Q.setOutline(x, text, 'notes'); x.outline.approval = {stamp:Q.stamp(x), at:new Date().toISOString()};" },
  { name: "unchecked search words are loaded", test: 'W5', file: wek, find: "use:saved.use && saved.stamp === Q.stamp(run)}", put: "use:saved.use}" },
  { name: "copied sentences pass", test: 'W2', file: bok, find: "    out.push(...copied(run, i));\n", put: "" },
  { name: "every chapter gets all notes", test: 'W2', file: wek, find: "return (here.length ? here : mine).map(", put: "return all.map(" },
  { name: "made-up AI state", test: 'W3', file: wek, find: "includes(a) ? a : 'none'; }catch", put: "includes(a) ? a : 'available'; }catch" },
  { name: "AI failure leaves nothing", test: 'W3', file: ui, find: "&& draftFromNotes(x) && note)", put: "&& false && note)" },
  { name: "outline from half the notes", test: 'W4', file: ui, find: "if(r.chosen === null || r.outline.text.trim() || Q.pending(r)) return;", put: "if(r.chosen === null || r.outline.text.trim()) return;" },
  { name: "article given up after a quota", test: 'W4', file: res, find: "if(w.stop) stopped[WIKI] = w.text; else topic.article", put: "if(w.stop) stopped[WIKI] = w.text; topic.article" },
  { name: "unsaved outline kept", test: 'W5', file: ui, find: "if(research.dirty()){ x.outline = before; note = 'The outline from the notes", put: "if(false){ x.outline = before; note = 'The outline from the notes" },
  { name: "unsaved check of the search words counts", test: 'W5', file: ui, find: "if(editSeo(x => ({use:on, stamp:Q.stamp(x)})) === false && research.dirty()){", put: "if(editSeo(x => ({use:on, stamp:Q.stamp(x)})) === false && false){" },
  { name: "two windows run at once", test: 'W6', file: ui, find: "{ifAvailable:true}, held => held ? work() : null);", put: "{ifAvailable:true}, held => work());" },
  { name: "lease ignored", test: 'W6', file: wek, find: "if(taken(read())) return false;\n        if(!write())", put: "if(!write())" },
  { name: "crashed run waits an hour", test: 'W6', file: wek, find: "if(r.problem && since >= 0 && since < RETRY)", put: "if(since >= 0 && since < RETRY)" },
  { name: "older week started again", test: 'W6', file: wek, find: "if(!r && Object.keys(all.weeks).some(w => w > week)) return no('clock');", put: "" },
  { name: "current week pushed out by a wrong clock", test: 'W7', file: res, find: "(b[0] === current) - (a[0] === current) || ", put: "" },
  { name: "run moves to the new week", test: 'W7', file: ui, find: "all.weeks[r.week] !== r || (leased", put: "r.week !== weekNow().date || (leased" },
  { name: "time limit ignored", test: 'W8', file: ui, find: "if(stopAt && Date.now() >= stopAt && Q.pending(r)){", put: "if(false){" },
  { name: "AI used in the background", test: 'W8', file: ui, find: "if(!background && r.chosen === r.suggested", put: "if(r.chosen === r.suggested" },
  { name: "lastRun shows previous report while next run is pending", test: 'W8', file: ui, find: "lastReport = null;\n    const max", put: "const max" },
  { name: "reused runId leaks old result while pending", test: 'W8', file: ui, find: "runReports.delete(id);", put: "" },
  { name: "runId dropped from report", test: 'W8', file: ui, find: "{...report, runId:id}", put: "{...report}" },
  { name: "banned search words pass", test: 'W9', file: wek, find: "v.length > 50 || AVOID.test(v) ||", put: "v.length > 50 ||" },
  { name: "figure without a reason", test: 'W9', file: wek, find: "reason:s.problem || 'no price entered'}", put: "reason:''}" },
  { name: "unknown package version accepted", test: 'W10', file: wek, find: "if(x.version !== VERSION) return ['This package is version", put: "if(false) return ['This package is version" },
  { name: 'quota filled with placeholder text', test: 'B1', file: bok, find: 'catch(e){ return stop(', put: "catch(e){ text = 'x'.repeat(300); } if(false){ const e = Error(''); return stop(" },
  { name: 'writes without notes', test: 'B2', file: bok, find: "if(!c.notes.trim()) return 'notes';", put: '' },
  { name: 'goes on when saving fails', test: 'B2', file: bok, find: 'if(env.save(run) === false){', put: 'env.save(run); if(false){' },
  { name: 'unsupported names pass', test: 'B3', file: bok, find: "&& !low.includes(' ' + plain(m[0]) + ' ')) out.push(m[0]);", put: '&& false) out.push(m[0]);' },
  { name: 'drafts dropped without a word', test: 'B4', file: bok, find: 'return old.chapters.filter(c => draft(c) && !kept.has(keyOf(c))).map(c => c.name);', put: 'return [];' },
  { name: 'writing not tied to the approval', test: 'B5', file: ui, find: 'return Boolean(r && Q.isApproved(r) && Q.stamp(r) === b.stamp && !research.moved() && !research.dirty()); };', put: 'return true; };' },
  { name: 'edit clears the AI record', test: 'O1', file: bok, find: "if(!whole || !value.includes(p.text)) c.ai[PARTS[k]] = true;", put: "if(!whole || !value.includes(p.text)) delete c.ai[PARTS[k]];" },
  { name: 'clearing the text clears the record', test: 'O1', file: bok, find: "c.text = value; if(!value) c.parts = [];", put: "c.text = value; if(!value){ c.parts = []; c.ai = {}; }" },
  { name: 'an answer replaces the AI record', test: 'O1', file: bok, find: "c.open = false; return run;", put: "c.open = false; c.ai = {}; return run;" },
  { name: 'record lost when chapters move', test: 'O1', file: bok, find: "text:same.text, ai:{...same.ai}", put: "text:same.text, ai:{}" },
  { name: 'record lost on restore', test: 'O1', file: bok, find: "ai[PARTS[k]] = Boolean(ai[PARTS[k]] || !p.text || text && !text.includes(p.text)); });", put: "});" },
  { name: 'moved AI sentences not known again', test: 'O1', file: bok, find: "if(marks(value).some(m => seen.has(m) && !own.has(m))) c.ai[ELSEWHERE] = true;", put: "" },
  { name: 'unsaved part leaves a record', test: 'O1', file: bok, find: "c.ai = was.ai; run.seen = was.seen;", put: "" },
  { name: 'a paste counts as typing', test: 'O2', file: bok, find: "const typed = TYPING.test(how) &&", put: "const typed =" },
  { name: 'a large insert counts as typing', test: 'O2', file: bok, find: "&& value.length - before.length <= TYPED_MAX, whole", put: ", whole" },
  { name: 'unknown origin taken as the author’s', test: 'O2', file: bok, find: "c.text = value; if(!value) c.parts = [];", put: "c.text = value; if(!value) c.parts = []; if(c.open && !Object.keys(c.ai).length){ c.open = false; c.said = ['author']; }" },
  { name: 'old “yours” trusted', test: 'O2', file: bok, find: "open:old ? Boolean(text) &&", put: "open:old ? false &&" },
  { name: 'unconfirmed text can go to Production', test: 'O2', file: bok, find: "s === 'done' && c.open ?", put: "false ?" },
  { name: 'edited AI outline taken as typed', test: 'O2', file: res, find: "!['notes', 'blank'].includes(origin) && Boolean(run.outline.ai)", put: "false" },
  { name: 'typed outline not asked about', test: 'O2', file: bok, find: "open:!plan.made?.ai && !was?.ai &&", put: "open:false &&" },
  { name: 'an answer chosen beforehand', test: 'O3', file: ui, find: "'', () => {}, {id:id, disabled:writing}", put: "'author', () => {}, {id:id, disabled:writing}" },
  { name: 'unsaved answer shown as saved', test: 'O3', file: ui, find: "if(strict && book.dirty()) book.revert();", put: "" },
  { name: 'label tied to the book title', test: 'O3', file: ui, find: " || B.holdsAi(b, $('pubManuscript')?.value || '')", put: "" },
  { name: 'text not in the hash', test: 'M1', file: wek, find: "[c.number, c.title, c.text, ...from(c.origins)]", put: "[c.number, c.title, ...from(c.origins)]" },
  { name: 'origins not in the hash', test: 'M1', file: wek, find: "[c.number, c.title, c.text, ...from(c.origins)]", put: "[c.number, c.title, c.text]" },
  { name: 'items run together', test: 'M1', file: wek, find: "enc.encode(b.length + ':')", put: "enc.encode(':')" },
  { name: 'hash not checked', test: 'M1', file: wek, find: "return await sha256(snapshot(x)) === x.manuscript.sha256 ? []", put: "return true ? []" },
  { name: 'package without a hash', test: 'M1', file: wek, find: "if(!root.crypto?.subtle) throw Error('This device can’t make a SHA-256 here');", put: "if(!root.crypto?.subtle) return '0'.repeat(64);" },
  { name: 'another manuscript’s result accepted', test: 'W10', file: wek, find: "|| pack && x.manuscriptSha256 !== pack.manuscript?.sha256", put: "" },
  { name: 'partial chapter in a ready package', test: 'M2', file: wek, find: "const unready = c => c.status !== 'done' ?", put: "const unready = c => c.status === 'todo' ?" },
  { name: 'unconfirmed origin in a ready package', test: 'M2', file: wek, find: "|| c.origins.some(o => o?.kind === 'unconfirmed') ? 'has text", put: "? 'has text" },
  { name: 'version 1 still read', test: 'W10', file: wek, find: "if(x.version === 1) return ['This package is version 1", put: "if(x.version === 0) return ['This package is version 1" },
  { name: 'picture opened whatever its size', test: 'I1', file: pic, find: "return p.width * p.height > LIMITS.MAX_PIXELS ? what", put: "return false ? what" },
  { name: 'a preview inside a JPEG counted as the picture', test: 'I1', file: pic, find: "i += 2 + Math.max(2, u16(i + 2));", put: "i += 2;" },
  { name: 'small WebP canvas hides a large frame', test: 'I1', file: pic, find: "if(kind === 'VP8L'){", put: "if(false){" },
  { name: 'one long side allowed', test: 'I1', file: pic, find: "if(p.width > LIMITS.MAX_EDGE || p.height > LIMITS.MAX_EDGE)", put: "if(false)" },
  { name: 'picture read a second time after the check', test: 'I1', file: pic, find: "return {file:new root.File([b], file.name, {type:file.type, lastModified:file.lastModified}), ...p};", put: "return {file, ...p};" },
  { name: 'pictures in an SVG only counted one by one', test: 'I2', file: pic, find: "if(pixels > LIMITS.MAX_PIXELS) throw", put: "if(false) throw" },
  { name: 'only image tags counted', test: 'I2', file: pic, find: "for(const m of css.matchAll(", put: "for(const m of ''.matchAll(" },
  { name: 'missing outside picture not noticed', test: 'I2', file: pic, find: "if(!/^data:/i.test(u)) throw", put: "if(!/^data:/i.test(u)) return; if(false) throw" },
  { name: 'repeats not counted', test: 'I2', file: pic, find: "if(count(top) > LIMITS.MAX_DRAWN)", put: "if(count(top) > Infinity)" },
  { name: 'size taken from the SVG', test: 'I2', file: pic, find: "const s = LIMITS.MAX_OUT / Math.max(w, h);", put: "const s = 1;" },
  { name: 'source of the PNG not recorded', test: 'I2', file: pic, find: "'.svg-' + sha256.slice(0, 8) + '.png'", put: "'.png'" },
  { name: 'refused picture passed on', test: 'I3', file: pic, find: "good.push(x.file); if(x.from)", put: "if(x.from)" },
  { name: 'guard not connected', test: 'I3', file: ui, find: "    guardPictures();\n", put: "" },
  { name: 'no total for the book', test: 'I3', file: pic, find: "> LIMITS.MAX_TOTAL){", put: "> Infinity){" },
  { name: 'online Gemini call added', test: 'G1', file: res, find: "// Free on-device AI, where the browser has it.", put: "const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models'; //" },
  { name: 'AI address allowed by the page', test: 'G1', file: 'index.html', find: "connect-src 'self' https://www.googleapis.com ", put: "connect-src 'self' https://www.googleapis.com https://*.googleapis.com " },
  { name: 'look-up sent with a sign-in', test: 'G1', file: 'index.html', find: "fetch(url,{headers:{Accept:'application/json'},signal", put: "fetch(url,{credentials:'include',headers:{Accept:'application/json'},signal" },
  { name: 'shortlist lost in silence', test: 'H1', file: 'index.html', find: "catch(e){stateSaveBlocked(true);}", put: "catch(e){}" },
  { name: 'two windows ask at once', test: 'H1', file: 'index.html', find: "return navigator.locks?.request?navigator.locks.request('dampy-weekly-catalogue',{},dampyRunWeeklyResearch):dampyRunWeeklyResearch();", put: "return dampyRunWeeklyResearch();" },
  { name: 'offline list incomplete', test: 'H1', file: 'sw.js', find: "  'vendor/pdf-lib.min.js',\n", put: "" },
  { name: 'a proof accepted on its word', test: 'A1', file: aid, find: "|| !Object.hasOwn(VERIFIERS, s.method)) return false;", put: ") return false; if(!Object.hasOwn(VERIFIERS, s.method)) return s.freeTier === true;" },
  { name: 'agreement not needed', test: 'A1', file: aid, find: "|| !Number.isFinite(Date.parse(o.at))) return 'opt-in';", put: ") return '';" },
  { name: 'on by any value', test: 'A1', file: aid, find: "r.on !== true", put: "!r.on" },
  { name: 'old proof still counts', test: 'A1', file: aid, find: "age <= LIMITS.SETUP_DAYS * DAY", put: "true" },
  { name: 'service with a fallback accepted', test: 'A1', file: aid, find: "only(a, ['id', 'model', 'send']) &&", put: "" },
  { name: 'AI file loaded by the page', test: 'A1', file: 'index.html', find: '  <script src="vendor/dampy-pictures.js" defer></script>\n', put: '  <script src="vendor/dampy-pictures.js" defer></script>\n  <script src="vendor/dampy-ai.js" defer></script>\n' },
  { name: 'own words not compared', test: 'A2', file: aid, find: "if(check(q.topic,", put: "if(false && check(q.topic," },
  { name: 'notes not compared', test: 'A2', file: aid, find: "c.text + '\\n' + c.notes", put: "c.text" },
  { name: 'typed words sent', test: 'A2', file: aid, find: "KINDS[q.kind](topic), topic}", put: "KINDS[q.kind](q.topic), topic}" },
  { name: 'any web address makes a topic public', test: 'A2', file: aid, find: "wikiTitle(t.url) === t.title", put: "true" },
  { name: 'extra words allowed in a question', test: 'A2', file: aid, find: "!only(q, ['kind', 'topic']) ||", put: "" },
  { name: 'sent before it is counted', test: 'A3', file: aid, find: "return no('storage');", put: ";" },
  { name: 'no limit', test: 'A3', file: aid, find: "&& spent(r) < r.perDay;", put: ";" },
  { name: 'failed question sent again', test: 'A3', file: aid, find: "catch(e){ a = {error:true, status:e?.status}; }", put: "catch(e){ try{ a = await it.send({}); }catch(x){ a = {error:true, status:e?.status}; } }" },
  { name: 'service’s own limit ignored', test: 'A3', file: aid, find: "if(a?.status === 429){", put: "if(false){" },
  { name: 'unclear cost accepted', test: 'A3', file: aid, find: "a.billed !== false", put: "a.billed" },
  { name: 'another model accepted', test: 'A3', file: aid, find: "a.model !== it.model) return no(close", put: "false) return no(close" },
  { name: 'placeholder counts as a creator', test: 'C1', file: pic, find: ".test(s) || s.length < 2 ? '' : s;", put: ".test('') ? '' : s;" },
  { name: 'missing credit shown as complete', test: 'C1', file: pic, find: "const ok = needed && !missing.length", put: "const ok = needed" },
  { name: 'changes to a licensed picture not said', test: 'C1', file: pic, find: "(cc && !c.finished ? ' · cropped, with title text added' : '')", put: "''" },
  { name: 'cover credit left out of the Kindle book', test: 'C2', file: 'index.html', find: "(coverCredit?'<p>'+pubEsc(coverCredit)+'</p>':'')", put: "''" },
  { name: 'cover credit left out of the print book', test: 'C2', file: 'index.html', find: "if(p.coverCredit)images.unshift(p.coverCredit);", put: "" },
  { name: 'credit kept for another picture', test: 'C2', file: 'index.html', find: "const other=Boolean(pubCoverDataUrl)&&pubCoverDataUrl!==data;", put: "const other=false;" },
  { name: 'credit not saved', test: 'C2', file: 'index.html', find: ",\n      ['pubCoverOrigin','coverOrigin'], ['pubCoverCreator','coverCreator'], ['pubCoverLicence','coverLicence'], ['pubCoverSource','coverSource']", put: "" },
  { name: 'a missing file in the browser’s own words', test: 'I3', file: pic, find: " || err.name === 'NotFoundError'", put: "" },
  { name: 'backup pictures not measured', test: 'I4', file: pic, find: "typeof draft === 'object' ? problem(draft) : '';", put: "false ? '' : '';" },
  { name: 'earlier backup still waiting', test: 'I4', file: pic, find: "doc.getElementById('backupCancel')?.click();", put: "" },
  { name: 'older app’s pictures not measured', test: 'I4', file: 'index.html', find: "const bad=DampyPictures.problem(found.pkg);if(bad)throw new R.RestoreError(bad);", put: "" },
  { name: 'outline wiped on first press', test: 'Q8', file: ui, find: "&& armed !== area){", put: '&& false){' }
];

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  let bad = 0;
  const attempt = async (t) => { try { await t.fn(); return null; } catch (e) { return e; } };
  if (process.argv.includes('--prove')) {
    for (const b of BREAKS) {
      if (fs.readFileSync(path.join(ROOT, b.file), 'utf8').split(b.find).length !== 2) { bad++; console.log('FAIL  [' + b.test + '] the break "' + b.name + '" no longer matches ' + b.file); continue; }
      broken = b; const e = await attempt(tests.find((t) => t.id === b.test)); broken = null;
      if (!e || /no longer matches/.test(e.message)) { bad++; console.log('FAIL  [' + b.test + '] did not catch: ' + b.name + (e ? ' (' + e.message + ')' : '')); }
      else console.log('PASS  [' + b.test + '] catches: ' + b.name + ' -> ' + e.message.slice(0, 120));
    }
    for (const t of tests) if (!BREAKS.some((b) => b.test === t.id)) { bad++; console.log('FAIL  no break proves ' + t.id); }
  } else for (const t of tests) { const e = await attempt(t); if (e) bad++; console.log((e ? 'FAIL' : 'PASS') + '  [' + t.id + '] ' + t.name + (e ? '\n      ' + (process.env.TRACE ? e.stack : e.message) : '')); }
  console.log('RESULT: ' + (bad ? bad + ' FAILED' : 'OK')); process.exit(bad ? 1 : 0);
})();
