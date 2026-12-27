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
  new Function('module', 'window', source('vendor/dampy-' + name + '.js'))(module, win);
  return module.exports;
}
let base = '';
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html', file = path.join(ROOT, path.normalize(name));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  res.end(/^(index\.html|vendor\/dampy-(royalty|select|research|bookrun|weekly|publishing-ui)\.js)$/.test(name) ? source(name) : fs.readFileSync(file));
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
          if (extra) extra(w);
        } });
      const w = dom.window, d = w.document;
      await new Promise((r) => w.addEventListener('load', r));
      for (let i = 0; i < 80 && d.getElementById('publishing-production-studio').inert; i++) await wait(25);
      await wait(250); // the editor's own start-up finishes
      w.__saved = saved; w.eval('saveBlob=(blob,name)=>{window.__saved.push({blob,name});};');
      const s = { w, d, saved, calls, errors, $: (id) => d.getElementById(id), text: (id) => d.getElementById(id)?.textContent || '',
        tab: (t) => w.eval('switchTab(' + JSON.stringify(t) + ')'), plan: () => w.eval('state.pkg'), read: (k) => JSON.parse(w.localStorage.getItem(k)),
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
  ok(R.EBOOK_RULES.length === 6 && R.VERIFIED.every((x) => x.verifiedOn === '2026-12-27' && !/utm_/.test(x.url)) && [...R.EBOOK_RULES, ...R.HC_RULES].every((x) => x.verifiedBy === 'Dot' && !/[?#]/.test(x.url)), 'Sources and dates');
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
const planFor = (Q, chapters = 3) => ({ outline: { title: 'Signals Over Dark Water', subtitle: 'An invented history', angle: 'Told by the bell keepers', chapters: Array.from({ length: chapters }, (_, i) => ({ name: 'Bell ' + (i + 1), about: 'What happens in part ' + (i + 1), sources: ['S2'] })) }, sources: [{ id: 'S2', title: 'Ferries of the Invented Lake', url: 'https://openlibrary.org/works/OL1W', level: 'book' }], stamp: 'x', topic: 'Lake ferries', week: '2027-01-04' });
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
  const B = load('bookrun'), run = noted(B, B.start(planFor(null, 1), 'now')); B.setText(run, 0, 'In 1712 the keeper met Captain Marlow. By 1,845 there were bells. “The water never sleeps at night,” she said. [needs a source]', 'now');
  same(B.unsupported(run, 0), ['[needs a source]', '1,845', '“The water never sleeps at night,”', 'Captain Marlow'], 'Listed'); throws(() => B.assemble(run), /4 items to check/, 'Held back'); B.clearFlags(run, 0); same(B.unsupported(run, 0), ['[needs a source]'], 'A gap can’t be ticked away');
  B.setText(run, 0, 'In 1712 the keeper met Captain Marlow and Anna Reed.', 'now'); same(B.unsupported(run, 0), ['Anna Reed'], 'New names are listed again'); B.setNotes(run, 0, 'In 1712 the keeper met Anna Reed.'); same(B.unsupported(run, 0), [], 'A fact added to the notes is fine');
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
const ui = 'vendor/dampy-publishing-ui.js', roy = 'vendor/dampy-royalty.js', sel = 'vendor/dampy-select.js', res = 'vendor/dampy-research.js', bok = 'vendor/dampy-bookrun.js', wek = 'vendor/dampy-weekly.js';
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
  for (const f of ['loadPlan', 'startBook', 'downloadPackage', 'downloadBrief']) s.w.eval('DampyPublishing.' + f + '()'); same([JSON.stringify(s.plan()), s.saved.length, s.w.localStorage.getItem(KEYS.book)], [before, 0, null], 'Nothing goes on before the approval');
  const list = s.text('res-notes'); ok(/described by Dr\. Marlow/.test(list) && /S\d+, B\. Scholar and others, A study of ferries/.test(list) && /record confirmed/.test(list) && /CC BY-SA/.test(list) && s.$('res-notes').querySelector('a').href === 'https://en.wikipedia.org/w/index.php?oldid=4242', 'Notes with their source and the exact version read');
  ok(!s.$('res-approve').disabled && !/Fix before approving/.test(s.text('researchCheck')), 'Ready to approve: ' + s.text('researchCheck')); s.tick('res-read'); s.press('res-approve'); same([stepsOf(s).outline, stepsOf(s).seo], ['done', 'you'], 'After approval');
  const words = s.$('seo-words').value.split('\n'); ok(words.length >= 3 && words.length <= 7 && words.every((k) => k.length <= 50) && !words.some((k) => /\d/.test(k)) && /isn’t known/.test(s.text('seoCard')), 'Search words without any figure: ' + words); s.tick('seo-use'); same(stepsOf(s).seo, 'done', 'Checked by the user');
  s.press('res-load'); const p = s.plan(); same([p.keywords, p.categories[0]], [words, 'History'], 'Loaded with the plan'); ok(/Inside:/.test(p.description), 'Description'); s.tab('trends'); same(stepsOf(s).plan, 'done', 'Plan step');
  s.press('book-start'); let b = s.read(KEYS.book).run; same(b.chapters.length, 6, 'Chapters'); ok(b.chapters.every((c, i) => c.notes.includes('Part ' + (i + 1) + ' of the harbour') && /^S\d+: /.test(c.notes) && !SECTIONS.some((_, k) => k !== i && c.notes.includes('Part ' + (k + 1) + ' of'))), 'Each chapter gets its own cited notes');
  s.press('book-package'); let pack = JSON.parse(s.saved.pop().blob.b); same([pack.status, pack.chapters[0].writtenBy, load('weekly').checkPackage(pack)], ['draft', 'nobody', []], 'A draft package says so');
  b.chapters.forEach((c, i) => s.set('book-text-' + i, 'The water stayed calm while the people of the shore waited for the morning light to arrive.')); s.set('book-text-0', 'The ferries kept to the northern shore during winter and rang twice in fog.'); ok(/Same words as your notes/.test(s.text('book-check-0')), 'Copied sentences are flagged'); same(stepsOf(s).write, 'you', 'Not finished yet');
  s.set('book-text-0', 'Nobody crossed that night, and the bell stayed silent.'); same(stepsOf(s).write, 'done', 'Written'); s.press('book-package'); pack = JSON.parse(s.saved.pop().blob.b); same([pack.status, pack.book.keywords, pack.chapters[0].writtenBy, load('weekly').checkPackage(pack)], ['ready', words, 'author', []], 'Finished package');
  s.press('book-send'); s.tab('trends'); same([stepsOf(s).kindle, stepsOf(s).wide, stepsOf(s).money], ['you', 'you', 'you'], 'Files next'); ok(/Locked: /.test(s.text('step-wide')) && /never publishes or uploads/.test(s.text('weeklyCard')), 'Other stores stay locked');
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
  s = await device({ dpub_weekly_lease: JSON.stringify({ id: 'crashed', until: Date.now() + 1200 }) }).open(withArticle()); same(s.calls.length, 0, 'Another window seems to be at work'); await s.until(() => weekOf(s)?.outline.text, 'the run after the lease ran out'); s.close();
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
  s = await device().open(undefined, hidden); same((await s.w.eval('DampyPublishing.runDue()')).outcome, 'quota', 'No answer from a source'); same((await s.w.eval('DampyPublishing.runDue()')).outcome, 'waiting', 'Then it waits'); s.close(); s = await manual().open(withArticle(), hidden); const off = await s.w.eval('DampyPublishing.runDue()'); same([off.outcome, off.retryAfterMs, s.calls.length], ['off', null, 0], 'Switched off'); s.close();
});
test('W9', 'search words are suggestions with a reason and never carry a figure or a store’s banned word', () => {
  const W = load('weekly'), Q = load('research'), run = { ...Q.newRun('2027-01-04', ['ancient trade routes'], ''), chosen: 0, topics: [{ title: 'Amber Road', url: 'https://en.wikipedia.org/wiki/Amber_Road', area: 'ancient trade routes', books: [{ title: 'Amber Road history', author: '', year: 2020, url: 'https://openlibrary.org/works/OL2W' }], evidence: {}, leads: [] }] };
  Q.setOutline(run, ['Title: Stones on the Move', 'Subtitle: Trade before money', 'Angle: [your angle]', 'Chapter 1: Best selling amber | x | S1', 'Chapter 2: The coast | x | S1', 'Chapter 3: [your chapter] | x |', 'Chapter 4: A chapter whose name is far too long to fit in the box that a store offers | x | S1'].join('\n'), 'typed');
  const s = W.seo(run, []); same(s.keywords, [{ text: 'amber road', basis: 'the topic’s name' }, { text: 'ancient trade routes', basis: 'the public subject area it was found in' }, { text: 'the coast amber road', basis: 'chapter 2 of your outline' }], 'Words with their basis, without an existing book’s title'); ok(!/\[/.test(s.description) && /Trade before money\./.test(s.description), 'No bracket in the description'); same(s.categories, ['History', 'Maritime history and exploration', 'Ancient history'], 'Subjects');
  ok(/longer than the 50/.test(W.seoProblems({ keywords: ['x'.repeat(51)], categories: [], description: '' })[0]) && /stores don’t want/.test(W.seoProblems({ keywords: ['free kindle book'], categories: [], description: '' })[0]), 'Limits');
  const figures = W.figures(run, [{ label: 'Kindle eBook', value: '', problem: 'no price entered' }]); ok(figures.every((f) => f.kind === 'measured' ? f.source && f.url && f.at : f.kind === 'estimated' ? f.inputs : f.reason) && !figures.some((f) => f.kind === 'measured'), 'Every figure has its source, inputs or reason');
});
test('W10', 'the book package and its result are checked field by field, and the documented samples are valid', () => {
  const W = load('weekly'), dir = path.join(ROOT, 'docs/weekly-assistant'), pack = JSON.parse(fs.readFileSync(path.join(dir, 'sample-book-package.json'), 'utf8')), result = JSON.parse(fs.readFileSync(path.join(dir, 'sample-result.json'), 'utf8')), but = (x, f) => { const y = JSON.parse(JSON.stringify(x)); f(y); return y; };
  same([W.checkPackage(pack), W.checkResult(result, pack)], [[], []], 'Samples'); same(W.checkPackage(but(pack, (x) => { x.later = 1; })), [], 'A field from later is allowed');
  for (const [f, re] of [[(x) => { x.version = 2; }, /version 2/], [(x) => { x.format = 'x'; }, /not a DAMPY/], [(x) => { x.approval = {}; }, /only an approved book/], [(x) => { x.chapters[1].number = 5; }, /number must be 2/], [(x) => { x.chapters[0].sources = ['src-99']; }, /not in sources/], [(x) => { x.sources[0].url = 'http://x'; }, /https/], [(x) => { x.sources[1].id = x.sources[0].id; }, /own id/], [(x) => { x.status = 'ready'; x.chapters[0].text = ''; }, /can’t be ready/], [(x) => { x.id = '../x'; }, /id is missing/]]) ok(re.test(W.checkPackage(but(pack, f)).join(' ')), 'Package refused: ' + re);
  for (const [f, re] of [[(x) => { x.version = '1'; }, /version 1/], [(x) => { x.packageId = 'other'; }, /not the package/], [(x) => { x.files[0].name = '../a.epub'; }, /files\[0\]/], [(x) => { x.files[1].name = x.files[0].name; }, /files\[1\]/], [(x) => { x.files[0].sha256 = 'x'; }, /SHA-256/], [(x) => { x.outcome = 'failed'; }, /say why/], [(x) => { x.files = []; }, /at least one file/]]) ok(re.test(W.checkResult(but(result, f), pack).join(' ')), 'Result refused: ' + re); ok(/draft result/.test(W.checkResult(result, but(pack, (x) => { x.status = 'draft'; })).join(' ')), 'A draft stays a draft');
  const run = { week: '2027-01-04', topics: [{ title: 'x' }], chosen: 0, outline: { text: 'x', approval: null } }; throws(() => W.toPackage({ run }), /Approve the outline first/, 'No package without approval');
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
  { name: 'approval survives edits', test: 'Q5', file: res, find: 'run.outline = {text:String(text).slice(0, 12000), origin, approval:null};', put: 'run.outline = {...run.outline, text:String(text).slice(0, 12000), origin}; if(run.outline.approval) run.outline.approval.stamp = stamp(run);' },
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
  { name: "banned search words pass", test: 'W9', file: wek, find: "v.length > 50 || AVOID.test(v) ||", put: "v.length > 50 ||" },
  { name: "figure without a reason", test: 'W9', file: wek, find: "reason:s.problem || 'no price entered'}", put: "reason:''}" },
  { name: "unknown package version accepted", test: 'W10', file: wek, find: "if(x.version !== VERSION) return ['This package is version", put: "if(false) return ['This package is version" },
  { name: 'quota filled with placeholder text', test: 'B1', file: bok, find: 'catch(e){ return stop(', put: "catch(e){ text = 'x'.repeat(300); } if(false){ const e = Error(''); return stop(" },
  { name: 'writes without notes', test: 'B2', file: bok, find: "if(!c.notes.trim()) return 'notes';", put: '' },
  { name: 'goes on when saving fails', test: 'B2', file: bok, find: 'if(env.save(run) === false){', put: 'env.save(run); if(false){' },
  { name: 'unsupported names pass', test: 'B3', file: bok, find: "&& !low.includes(' ' + plain(m[0]) + ' ')) out.push(m[0]);", put: '&& false) out.push(m[0]);' },
  { name: 'drafts dropped without a word', test: 'B4', file: bok, find: 'return old.chapters.filter(c => draft(c) && !kept.has(keyOf(c))).map(c => c.name);', put: 'return [];' },
  { name: 'writing not tied to the approval', test: 'B5', file: ui, find: 'return Boolean(r && Q.isApproved(r) && Q.stamp(r) === b.stamp && !research.moved() && !research.dirty()); };', put: 'return true; };' },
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
