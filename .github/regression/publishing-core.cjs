// Tests for the royalty estimator, the KDP Select tracker with other-store files, and the weekly
// research helper. They check that unknown figures stay missing, that the exclusivity lock opens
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
function load(name) {
  const module = { exports: {} };
  new Function('module', 'window', source('vendor/dampy-' + name + '.js'))(module, {});
  return module.exports;
}
let base = '';
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html', file = path.join(ROOT, path.normalize(name));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  res.end(/^(index\.html|vendor\/dampy-(royalty|select|research|publishing-ui)\.js)$/.test(name) ? source(name) : fs.readFileSync(file));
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
          w.setTimeout = (f, ms, ...a) => timer(f, ms === 1100 || ms === 150 ? 1 : ms, ...a);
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
  same(R.ebook({ store: 'IN', price: 299, fileMb: 2, select: false }).rate, 35, 'India without KDP Select');
  same(R.ebook({ store: 'IN', price: 299, fileMb: 2, select: true }).rate, 70, 'India with KDP Select');
  same(R.ebook({ store: 'US', price: 9.99, fileMb: 2, printPrice: 10 }).rate, 35, 'Less than 20% below print');
  ok(R.ebook({ store: 'US', price: 0.99, fileMb: 12 }).unit === null, 'Below the lowest price for a large file');
  near(R.ebook({ store: 'GB', price: 6, vatPct: 20, fileMb: 1 }).unit, 3.43, 'VAT comes off before the royalty');
  for (const x of Object.values(R.SOURCES)) ok(/^https:\/\/kdp\.amazon\.com\//.test(x.url) && /^\d{4}-\d\d-\d\d$/.test(x.readOn), 'Every rate names its official page and date');
});
const royaltyState = (R, us, more) => { const s = R.blankState(), x = R.blankStore(); Object.assign(x, us); s.fileMb = '2'; s.stores.US = x; return Object.assign(s, more); };
const PLAN = { pages: 128, trim: 'regular', selectActive: true };
test('R2', 'a rate Amazon doesn’t give stays missing and is left out of the totals', () => {
  const R = load('royalty'), s = royaltyState(R, { ebook: '6.99', pb: '24.99', sales: { low: {}, base: { ebook: '10', kenp: '1000', pb: '5' }, high: {} } });
  const r = R.estimate(s, PLAN), i = r.active.items;
  ok(i.pb.unit === null && i.pb.missing, 'Paperback royalty without the 60% price point'); near(i.pb.at50, 3.18, 'At 50%'); near(i.pb.at60, 5.67, 'At 60%');
  ok(i.kenp.unit === null && i.kenp.missing, 'Page rate not entered');
  near(r.totals.base.royalties, 10 * i.ebook.unit, 'Only the known format counts'); ok(r.totals.base.partial, 'Total marked incomplete');
  ok(r.missing.some((m) => /paperback/.test(m)) && r.missing.some((m) => /pages read/.test(m)), 'Both gaps are listed');
  ok(!r.totals.low.entered && !r.totals.high.entered, 'Blank scenarios stay blank');
  ok(/MISSING/.test(R.csv(s, r)), 'The spreadsheet says MISSING');
  s.stores.US.pbCut = '9.99'; s.stores.US.kenpRate = '0.004';
  const full = R.estimate(s, PLAN); near(full.active.items.pb.unit, 5.67, 'With the user’s price point'); near(full.totals.base.royalties, 10 * i.ebook.unit + 4 + 5 * 5.67, 'All counted'); ok(!full.totals.base.partial, 'Complete');
  s.select = 'no'; ok(R.estimate(s, PLAN).active.items.kenp.unit === null, 'No page royalties outside KDP Select');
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
  const s = await device().open(); fillBook(s); const make = () => s.w.eval("DampyPublishing.buildStorePackage('kobo')"), today = s.w.eval('DampySelect.today()'), ago = (n) => s.w.eval('DampySelect.addDays(DampySelect.today(),-' + n + ')');
  ok(s.$('wide-make-kobo').disabled, 'Button off'); await rejects(make(), /ever been in KDP Select/, 'Not answered');
  s.set('sel-status', 'enrolled', 'change'); s.set('sel-start', ago(10), 'change'); same(s.$('sel-end').value, s.w.eval("DampySelect.addDays('" + ago(10) + "',90)"), 'End date filled in'); await rejects(make(), /in KDP Select until/, 'During the term'); ok(!s.$('sel-confirm'), 'Nothing to confirm during the term');
  s.set('sel-start', ago(200), 'change'); await rejects(make(), /Confirm in your KDP Bookshelf/, 'Ended but not confirmed'); s.press('sel-release'); await rejects(make(), /Confirm/, 'Pressed without ticking');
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
const fakeWeb = (over = {}) => (u) => {
  if (u.startsWith('https://en.wikipedia.org')) return over.wiki ? over.wiki(u) : pages(['Lake ferries', 'Lantern signals', 'List of ferries', 'Harbour bells']);
  if (u.startsWith('https://wikimedia.org')) return over.views ? over.views(u) : { body: { items: months().map((timestamp, i) => ({ timestamp, views: i < 3 ? 1000 : 1500 })) } };
  return over.books ? over.books(u) : { body: { numFound: 12, docs: [{ key: '/works/OL1W', title: 'Ferries of the Invented Lake', author_name: ['B. Scholar'], first_publish_year: 2025, want_to_read_count: 7 }] } };
};
const started = (s) => { s.tab('trends'); s.set('res-area', 'night ferries'); s.press('res-start'); };
const idle = (s) => s.until(() => s.$('res-start') && !s.$('res-start').disabled && s.$('researchStatus').textContent !== '', 'research to finish');
test('Q1', 'every figure has its source, link and date, and only the subject is sent out', async () => {
  const s = await device().open(fakeWeb()); s.plan().title = 'Private working title'; started(s); await idle(s); const run = Object.values(s.read('dampy_research_v1').weeks)[0];
  same(run.topics.map((t) => t.title), ['Lake ferries', 'Lantern signals', 'Harbour bells'], 'Topics, without list pages'); same(run.topics[0].evidence.views.value, 1500, 'Reads'); same(run.topics[0].evidence.views.change, 50, 'Change'); same(run.topics[1].evidence.languages.value, 11, 'Languages');
  for (const t of run.topics) for (const k of ['views', 'languages', 'books', 'readers']) { const e = t.evidence[k]; ok(e.status === 'measured' && /^https:/.test(e.url) && e.source && /^\d{4}-\d\d-\d\dT/.test(e.at), k + ' without a source or date'); }
  ok(s.calls.length === 7 && s.calls.every((u) => /^https:\/\/(en\.wikipedia\.org|wikimedia\.org|openlibrary\.org)\//.test(u) && !/Private|key=|token/i.test(u)), 'Requests: ' + s.calls.length); ok(/Amazon sales and search volume: Unmeasured/.test(s.text('researchPanel')), 'Never-measured figures are labelled'); s.close();
});
test('Q2', 'a used-up quota keeps the checkpoint, invents nothing and resumes with the missing part only', async () => {
  let quota = true; const dev = device(), web = fakeWeb({ views: (u) => quota ? { status: 429 } : fakeWeb()(u) }); let s = await dev.open(web); started(s); await idle(s);
  let run = Object.values(s.read('dampy_research_v1').weeks)[0]; ok(run.topics.every((t) => t.evidence.views.status === 'unmeasured' && /quota/.test(t.evidence.views.reason) && !('value' in t.evidence.views)), 'Marked unmeasured with the reason'); ok(run.topics.every((t) => t.evidence.books.status === 'measured'), 'The other source went on');
  same(s.calls.filter((u) => u.includes('wikimedia.org')).length, 1, 'No more calls to a source that is out of quota'); ok(/quota is used up/.test(s.text('researchStatus')) && /Not ranked/.test(s.text('researchPanel')), 'Said on screen, and nothing is ranked'); s.close();
  quota = false; s = await dev.open(web); s.tab('trends'); ok(/Lake ferries/.test(s.text('researchPanel')), 'Kept after a restart'); s.press('res-resume'); await idle(s); same(s.calls.filter((u) => !u.includes('wikimedia.org')).length, 0, 'Measured figures are not fetched again'); same(s.calls.length, 3, 'Only the missing ones');
  run = Object.values(s.read('dampy_research_v1').weeks)[0]; ok(run.topics.every((t) => t.evidence.views.value === 1500) && run.problem === '', 'Complete'); s.close();
});
test('Q3', 'offline, broken or empty answers give no topics and no figures', async () => {
  for (const [web, say] of [[undefined, /no connection/], [fakeWeb({ wiki: () => ({ body: { hello: 1 } }) }), /could not be read/], [fakeWeb({ wiki: () => ({ body: { batchcomplete: true } }) }), /no matching articles/]]) {
    const s = await device().open(web); started(s); await idle(s); same(Object.values(s.read('dampy_research_v1').weeks)[0].topics, [], 'Topics'); ok(say.test(s.text('researchStatus')), 'Reason: ' + s.text('researchStatus')); s.close();
  }
  const s = await device().open(fakeWeb({ books: () => ({ body: { numFound: 0, docs: [] } }), views: () => ({ status: 404 }) })); started(s); await idle(s); const t = Object.values(s.read('dampy_research_v1').weeks)[0].topics[0];
  same([t.evidence.books.value, t.evidence.views.status], [0, 'unmeasured'], 'A real zero is measured, an error is not'); s.close();
});
test('Q4', 'an interrupted run keeps every step already done, and Open Library gets one request a second', async () => {
  const dev = device(); let n = 0; const s = await dev.open((u) => ++n > 4 ? new Promise(() => {}) : fakeWeb()(u)); started(s); await s.until(() => n === 5, 'the fifth request'); s.close();
  const run = Object.values(JSON.parse(dev.stored().dampy_research_v1).weeks)[0]; ok(run.topics[0].evidence.books.status === 'measured' && run.topics[1].evidence.views.status === 'measured' && !run.topics[1].evidence.books, 'Saved up to the interruption');
  const Q = load('research'), pauses = []; await Q.measure(Q.newRun('2027-01-04', 'ferries', ''), { fetchJson: async (u) => fakeWeb()(u).body, save: () => true, now: () => Date.now(), pause: async (ms) => { pauses.push(ms); } }); same(pauses.filter((x) => x >= 1000).length, 3, 'Pauses');
});
const OUTLINE = ['Title: Signals Over Dark Water', 'Subtitle: An invented history', 'Angle: Told by the bell keepers', ...['First bell', 'The keeper', 'The storm', 'The inquiry', 'What the bells mean'].map((n, i) => 'Chapter ' + (i + 1) + ': ' + n + ' | What happens in part ' + (i + 1) + ' | S2')].join('\n');
test('Q5', 'nothing is built before the outline is approved, and an edit takes the approval back', async () => {
  const dev = device(), s = await dev.open(fakeWeb()); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); const before = JSON.stringify(s.plan());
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
  for (const [model, say] of cases) { const s = await device().open(fakeWeb(), (w) => { w.LanguageModel = model; }); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); s.press('res-ai'); await s.until(() => say.test(s.text('researchNote')), 'the reason ' + say); same(s.$('res-outline').value, '', 'Outline'); same(Object.values(s.read('dampy_research_v1').weeks)[0].topics.length, 3, 'Research kept'); s.close(); }
  const s = await device().open(fakeWeb(), (w) => { w.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async () => OUTLINE }) }; }); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); s.press('res-ai'); await s.until(() => s.$('res-outline').value === OUTLINE, 'the draft'); ok(s.$('res-load').disabled, 'An AI draft still needs approval'); s.close();
});
test('Q8', 'a new search doesn’t wipe this week’s outline without a second press', async () => {
  const s = await device().open(fakeWeb()); started(s); await idle(s); s.d.querySelector('[data-res-choose="0"]').click(); s.set('res-outline', OUTLINE); const calls = s.calls.length; s.set('res-area', 'harbour lights'); s.press('res-start');
  same([s.calls.length, Object.values(s.read('dampy_research_v1').weeks)[0].outline.text], [calls, OUTLINE], 'First press changes nothing'); ok(/Press again/.test(s.text('researchNote')), 'Warns'); s.press('res-start'); await idle(s); same(Object.values(s.read('dampy_research_v1').weeks)[0].area, 'harbour lights', 'Second press starts over'); s.close();
});

// ==================== One break at a time ====================
const ui = 'vendor/dampy-publishing-ui.js', roy = 'vendor/dampy-royalty.js', sel = 'vendor/dampy-select.js', res = 'vendor/dampy-research.js';
const BREAKS = [
  { name: 'wrong print rate', test: 'R1', file: roy, find: 'premium:{US:[[24,40,3.60,0,4.20,0],[42,828,1.00,0.065', put: 'premium:{US:[[24,40,3.60,0,4.20,0],[42,828,1.00,0.056' },
  { name: 'India pays 70% without Select', test: 'R1', file: roy, find: 'max70:599, perMb:7, minFee:1, selectFor70:true', put: 'max70:599, perMb:7, minFee:1' },
  { name: 'missing print rate guessed as 60%', test: 'R2', file: roy, find: 'if(cut === null){', put: 'if(cut === null) cut = 9.99;\n    if(cut === null){' },
  { name: 'blank counts as zero', test: 'R2', file: roy, find: "String(v).trim() === '') return null;", put: "String(v).trim() === '') return 0;" },
  { name: 'missing exchange rate taken as 1', test: 'R3', file: roy, find: 'cur === state.planning ? 1 : num(x.fx)', put: 'cur === state.planning ? 1 : num(x.fx) ?? 1' },
  { name: 'sample sales filled in', test: 'R4', file: ui, find: "own = k => R.num(old[k]) !== null && Number(old[k]) !== OLD[k] ? String(old[k]) : ''", put: "own = k => String(old[k])" },
  { name: 'old samples carried over', test: 'R5', file: ui, find: '&& Number(old[k]) !== OLD[k]', put: '' },
  { name: 'unreadable data overwritten', test: 'R6', file: ui, find: "localStorage.setItem(key + '_unread', JSON.stringify(now));", put: '' },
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
  { name: 'saved only at the end', test: 'Q4', file: res, find: '        if(!keep()) return run;\n      }\n    }\n    const reasons', put: '      }\n    }\n    const reasons' },
  { name: 'no approval needed', test: 'Q5', file: res, find: "if(!isApproved(run)) throw Error('Approve the outline first. Nothing was generated.');", put: '' },
  { name: 'approval survives edits', test: 'Q5', file: res, find: 'run.outline = {text:String(text).slice(0, 12000), origin, approval:null};', put: 'run.outline = {...run.outline, text:String(text).slice(0, 12000), origin}; if(run.outline.approval) run.outline.approval.stamp = stamp(run);' },
  { name: 'invented sources accepted', test: 'Q6', file: res, find: "if(unknown.length) errors.push", put: 'if(false) errors.push' },
  { name: 'AI model download started', test: 'Q7', file: res, find: "if(ready !== 'available') throw", put: 'if(false) throw' },
  { name: 'outline wiped on first press', test: 'Q8', file: ui, find: "&& armed !== area){", put: '&& false){' }
];

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  let bad = 0;
  const attempt = async (t) => { try { await t.fn(); return null; } catch (e) { return e; } };
  if (process.argv.includes('--prove')) {
    for (const b of BREAKS) {
      broken = b; const e = await attempt(tests.find((t) => t.id === b.test)); broken = null;
      if (!e || /no longer matches/.test(e.message)) { bad++; console.log('FAIL  [' + b.test + '] did not catch: ' + b.name + (e ? ' (' + e.message + ')' : '')); }
      else console.log('PASS  [' + b.test + '] catches: ' + b.name + ' -> ' + e.message.slice(0, 120));
    }
    for (const t of tests) if (!BREAKS.some((b) => b.test === t.id)) { bad++; console.log('FAIL  no break proves ' + t.id); }
  } else for (const t of tests) { const e = await attempt(t); if (e) bad++; console.log((e ? 'FAIL' : 'PASS') + '  [' + t.id + '] ' + t.name + (e ? '\n      ' + (process.env.TRACE ? e.stack : e.message) : '')); }
  console.log('RESULT: ' + (bad ? bad + ' FAILED' : 'OK')); process.exit(bad ? 1 : 0);
})();
