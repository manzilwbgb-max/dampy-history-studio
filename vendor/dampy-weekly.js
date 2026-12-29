// The weekly job that joins topic research, cited source notes, the outline, search words, writing,
// royalties and the store files. No saving and no network here: this file reads the records of the other
// modules and says what is done, what is next and who has to do it.
//
// Every figure is one of three kinds: measured (a source and a date), estimated (its inputs are named)
// or unavailable (with the reason). An outline can be drafted here without AI, only from the cited
// notes. Approving it is always the user's own step, and nothing here publishes or uploads.
(function(root){
  'use strict';
  const Q = root.DampyResearch || (typeof require === 'function' ? require('./dampy-research.js') : null);
  const RETRY = 3600000, SOON = 60000, LEASE = 90000, PACKAGE = 'dampy.book-package', RESULT = 'dampy.book-package-result', VERSION = 2, SNAPSHOT = 'dampy.manuscript/2';
  const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const plain = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const day = iso => String(iso || '').slice(0, 10);
  const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  // ==================== Is a run due? ====================
  // One week gives one job: the record for a week is made once and only ever resumed.
  // all: the research record, week: the Monday of this week, now: ms.
  function due(all, week, now, online = true){
    const no = (reason, wait) => ({due:false, week, reason, retryAfterMs:wait ?? null}), r = all.weeks[week];
    if(!all.auto) return no('off');
    // A week that is later than today comes from a wrong clock. Starting an older one could repeat a finished week.
    if(!r && Object.keys(all.weeks).some(w => w > week)) return no('clock');
    if(r && !Q.pending(r)) return no('done');
    if(!online) return no('offline', RETRY);
    if(!r) return {due:true, week, reason:'new', retryAfterMs:0};
    // A source that was out of quota or offline is tried again after an hour. A run that was only cut off
    // (the app closed, or its time was up) has no problem noted and goes on at once.
    const since = now - Date.parse(r.updatedAt);
    if(r.problem && since >= 0 && since < RETRY) return no('waiting', RETRY - since);
    return {due:true, week, reason:'resume', retryAfterMs:0};
  }
  // What a finished, stopped or refused run tells its caller. Plain data, so it can cross into native code.
  const OUTCOMES = Object.freeze({finished:'This week’s research is finished.', done:'This week’s research was already finished.', off:'The weekly run is switched off.', clock:'The saved weeks are later than this device’s date. Check the clock.',
    offline:'There is no connection.', waiting:'A source was unavailable less than an hour ago.', busy:'Another DAMPY window is doing this week’s research.', quota:'A source is out of quota or unavailable. What was measured is saved.',
    time:'The time allowed was used up. Every finished step is saved.', storage:'The last step could not be saved, so the run stopped. The steps before it are kept.', changed:'The record was changed elsewhere, so the run stopped.', empty:'No matching topics were found.', failed:'The run stopped unexpectedly.'});
  function report(outcome, week, r, extra = {}){
    const wait = {off:null, clock:null, done:null, finished:null, empty:RETRY, time:SOON, busy:LEASE, changed:SOON, offline:RETRY, waiting:RETRY, quota:RETRY, storage:RETRY, failed:RETRY}[outcome];
    const t = r?.topics[r.chosen];
    return {v:1, week, outcome, message:OUTCOMES[outcome], retryAfterMs:extra.retryAfterMs ?? wait,
      // Only the person can do these, so a background run stops in front of them.
      needsPerson:!r || !r.topics.length || outcome === 'off' ? null : !t ? 'choose-topic' : !r.outline.text.trim() ? 'write-outline' : !Q.isApproved(r) ? 'approve-outline' : null,
      topics:r ? r.topics.length : 0, topic:t ? t.title : null, notes:t ? usable(t).length : 0, stepsLeft:r ? Q.pending(r) : null};
  }

  // ---- One run at a time ----
  // Where the browser has no lock that all windows share, a lease with an end time stands in for it. It is
  // not user data, so its name keeps it out of the backup. A lease that ends too far ahead comes from a
  // wrong clock and is ignored.
  function lease(store, key, id, now, pause){
    const read = () => { try{ const x = JSON.parse(store.getItem(key)); return x && typeof x.id === 'string' && Number.isFinite(x.until) ? x : null; }catch(e){ return null; } };
    const write = () => { try{ store.setItem(key, JSON.stringify({id, until:now() + LEASE})); return true; }catch(e){ return false; } };
    const taken = x => x && x.id !== id && x.until > now() && x.until <= now() + LEASE * 2;
    return {
      async take(){
        if(taken(read())) return false;
        if(!write()) return true; // a full device can't hold a lease, and the run itself stops at its first save
        await pause(60); const x = read(); return !x || x.id === id;
      },
      renew(){ if(taken(read())) return false; write(); return true; },
      left(){ const x = read(); return taken(x) ? x.until - now() : 0; },
      drop(){ try{ if(read()?.id === id) store.removeItem(key); }catch(e){ /* it ends by itself */ } }
    };
  }

  // ==================== Source notes ====================
  const SKIP = /^(see also|references?|notes?|citations?|sources?|bibliography|further reading|external links|gallery|works cited|footnotes|in popular culture|literature|publications)\b/i;
  const VAGUE = /^(it|he|she|they|we|this|these|those|its|his|her|their|there|however|thus|therefore|also|but|and|or|as such|in addition|for example|such|another|both|here|then|later)\b/i;
  // Reads one article that was parsed without running it: the sentences, their section and the links their citations lead to.
  function readArticle(doc){
    const page = doc.querySelector('.mw-parser-output') || doc.body; if(!page) return [];
    const ids = new Map([...page.querySelectorAll('[id]')].map(e => [e.id, e]));
    const target = a => { const v = (a.getAttribute('href') || '').slice(1); try{ return ids.get(v) || ids.get(decodeURIComponent(v)); }catch(e){ return ids.get(v); } };
    const outside = el => [...el.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(u => /^(https?:)?\/\//i.test(u));
    const cited = new Map();
    // A short citation (“Smith 2010”) points on to the full one.
    const linksOf = li => { if(!cited.has(li)) cited.set(li, [...outside(li), ...[...li.querySelectorAll('a[href^="#CITEREF"]')].map(target).filter(Boolean).flatMap(outside)]); return cited.get(li); };
    const out = []; let heading = '', sub = '', skip = false;
    for(const el of page.querySelectorAll('h2,h3,p')){
      if(el.tagName !== 'P'){
        const name = clip(el.textContent.replace(/\[edit\]/g, ''), 120);
        if(el.tagName === 'H2'){ heading = name; sub = ''; skip = SKIP.test(name); }else sub = SKIP.test(name) ? '' : name;
        continue;
      }
      if(skip || el.closest('table,blockquote,figure,li,.navbox,.infobox,.thumb,.hatnote,[role="note"]')) continue;
      const marks = []; let text = '';
      (function walk(node){
        for(const n of node.childNodes){
          if(n.nodeType === 3){ text += n.data; continue; }
          if(n.nodeType !== 1) continue;
          const c = n.classList;
          if(n.tagName === 'SUP' && c.contains('reference')){ const li = [...n.querySelectorAll('a[href^="#"]')].map(target).filter(Boolean); marks.push(li.flatMap(linksOf)); text += '\u0001' + (marks.length - 1) + '\u0002'; }
          // “Citation needed”, “disputed” and formulas make a sentence unusable.
          else if(c.contains('Inline-Template') || c.contains('mwe-math-element') || n.tagName === 'MATH') text += '\u0003';
          else if(!/^(STYLE|SCRIPT)$/.test(n.tagName) && !c.contains('noprint') && !c.contains('mw-editsection') && !/display:\s*none/i.test(n.getAttribute('style') || '')) walk(n);
        }
      })(el);
      const bits = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?]["”’)\]]?(?:\u0001\d+\u0002|\u0003)*) (?=["“‘(]?[\p{Lu}\d])/u), lines = [];
      for(const b of bits){
        const last = lines[lines.length - 1];
        if(last !== undefined && /(?:^|[\s(])(?:St|Dr|Mr|Mrs|Ms|Prof|Sir|Gen|Col|Capt|c|ca|No|Nos|vol|p|pp|fl|cf|b|d|r|ed|vs|\p{Lu})\.$/u.test(last)) lines[lines.length - 1] = last + ' ' + b; else lines.push(b);
      }
      for(const l of lines){
        const links = [...l.matchAll(/\u0001(\d+)\u0002/g)].flatMap(m => marks[Number(m[1])]), words = l.replace(/\u0001\d+\u0002/g, '').trim();
        if(links.length && !words.includes('\u0003') && words.length >= 45 && words.length <= 320 && /[.!?]["”’)\]]?$/.test(words) && !VAGUE.test(words)) out.push({heading, sub, text:words, links});
      }
    }
    return pick(out);
  }
  // Up to 30 sentences, taken from each section in turn, so that one long section can't use up the sources.
  function pick(all){
    const sections = new Map(), take = [];
    all.forEach((n, i) => { const k = n.heading || 'Overview'; if(!sections.has(k)) sections.set(k, []); sections.get(k).push({...n, heading:k, i, strong:Q.leadsFrom(n.links).length > 0}); });
    const queues = [...sections.values()].map(q => q.filter(n => n.strong));
    for(let k = 0; k < 6 && take.length < 30; k++) for(const q of queues) if(q[k] && take.length < 30) take.push(q[k]);
    return take.map(({heading, sub, text, links, i}) => ({heading, sub, text, links, i}));
  }
  // A note is usable only when the record of the source it cites was confirmed.
  function split(topic){
    const notes = topic?.article?.notes || [], leads = new Map((topic?.leads || []).map(l => [Q.keyOfLead(l), l]));
    return notes.map(n => ({...n, source:leads.get(n.lead) || null}));
  }
  const usable = topic => split(topic).filter(n => n.source?.check?.status === 'confirmed');
  const rest = topic => split(topic).filter(n => n.source?.check?.status !== 'confirmed');
  function notes(run, library){
    const t = run.topics[run.chosen]; if(!t) return [];
    const ids = new Map(Q.sources(run, library).map(s => [s.url, s]));
    return usable(t).map(n => ({id:n.id, heading:n.heading, sub:n.sub, text:n.text, sourceId:ids.get(Q.leadUrl(n.source))?.id || '', source:ids.get(Q.leadUrl(n.source))?.title || n.source.check.title, url:Q.leadUrl(n.source), checkedAt:n.source.check.at})).filter(n => n.sourceId);
  }
  const noteLines = (run, library) => notes(run, library).map(n => n.sourceId + ': ' + n.text);

  // ==================== Outline without AI ====================
  // Chapters follow the sections that have cited notes. Nothing is added to them, and what is missing is
  // left in [brackets], which can't be approved.
  function draftOutline(run, library){
    const t = run.topics[run.chosen], all = t ? notes(run, library) : []; if(!all.length) return '';
    const group = key => { const m = new Map(); for(const n of all){ const k = clip(key(n).replace(/[|[\]]/g, ' '), 100); if(!m.has(k)) m.set(k, []); m.get(k).push(n); } return [...m]; };
    let parts = group(n => n.heading);
    if(parts.length < 5) parts = group(n => n.sub && plain(n.sub) !== plain(n.heading) ? n.heading + ': ' + n.sub : n.heading);
    while(parts.length < 5){
      const k = parts.reduce((b, p, i) => p[1].length > parts[b][1].length ? i : b, 0), [name, list] = parts[k]; if(list.length < 4) break;
      const half = Math.ceil(list.length / 2); parts.splice(k, 1, [name + ', first part', list.slice(0, half)], [name + ', continued', list.slice(half)]);
    }
    parts = parts.slice(0, 12);
    const title = t.title + ': What the Evidence Shows', close = t.books.some(b => Q.tooClose(title, b.title));
    const lines = ['Title: ' + (close ? '[write your own title]' : title), 'Subtitle: A history built from cited sources', 'Angle: What the named sources record about ' + t.title + ', chapter by chapter',
      ...parts.map(([name, list], i) => 'Chapter ' + (i + 1) + ': ' + name + ' | Covers the ' + list.length + ' cited note' + (list.length === 1 ? '' : 's') + ' on this part | ' + [...new Set(list.map(n => n.sourceId))].join(', '))];
    for(let i = parts.length; i < 5; i++) lines.push('Chapter ' + (i + 1) + ': [your chapter] | [what it covers, from a source you add] |');
    return lines.join('\n');
  }
  // The notes each chapter may use: those of its own section where the name still matches, otherwise all from its sources.
  function chapterNotes(run, library, chapters){
    const all = notes(run, library);
    return chapters.map(c => {
      const mine = all.filter(n => c.sources.includes(n.sourceId)), name = plain(c.name).replace(/ (first part|continued)$/, ''), here = mine.filter(n => name === plain(n.heading) || name === plain(n.heading + ' ' + n.sub));
      return (here.length ? here : mine).map(n => n.sourceId + ': ' + n.text + ' (Wikipedia’s wording, citing ' + n.sourceId + ')').join('\n');
    });
  }

  // ==================== Search words, description and subjects ====================
  // Suggestions from the topic and the outline. How often anyone searches for them is never known here.
  const AVOID = /\b(free|best ?sell(?:er|ers|ing)|kindle|amazon|new release|on sale|top rated|unlimited)\b/i;
  const SUBJECTS = [[/water|engineering|bridge|metal|timekeeping|aqueduct|machine/, 'History of engineering and technology'], [/archaeolog|cit(?:y|ies)|rock art|scripts?|underground|forger/, 'Archaeology'], [/ship|polar|lighthouse|trade|travell|harbou?r|ferr|sea|map/, 'Maritime history and exploration'],
    [/scientist|astronomy|medicine|earthquake|tsunami/, 'History of science'], [/animal|bird|ice age|extinct/, 'Natural history'], [/ancient|roman|greek|egypt/, 'Ancient history'], [/medieval/, 'Medieval history']];
  function seo(run, library){
    const t = run.topics[run.chosen]; if(!t) return null;
    const o = Q.checkOutline(run, library).outline, name = clip(t.title, 50).toLowerCase(), area = (t.area || (run.areas?.length === 1 ? run.areas[0] : '') || '').toLowerCase(), found = [], seen = new Set();
    const add = (text, basis) => {
      const v = clip(text, 80).toLowerCase().replace(/[^\p{L}\p{N}' -]+/gu, ' ').replace(/\s+/g, ' ').trim(), key = [...new Set(v.split(' '))].sort().join(' ');
      if(v.length < 4 || v.length > 50 || AVOID.test(v) || seen.has(key) || found.length >= 7 || t.books.some(b => plain(b.title) === v)) return;
      seen.add(key); found.push({text:v, basis});
    };
    add(name, 'the topic’s name'); add(name + ' history', 'the topic’s name'); if(area) add(area, 'the public subject area it was found in');
    for(const [i, c] of o.chapters.entries()) if(!/\[/.test(c.name)) add(plain(c.name).includes(plain(name)) ? c.name : c.name.replace(/, (first part|continued)$/, '') + ' ' + name, 'chapter ' + (i + 1) + ' of your outline');
    const hay = (area + ' ' + name).toLowerCase(), chapters = o.chapters.filter(c => c.name && !/\[/.test(c.name)).map(c => '• ' + c.name);
    const open = [o.subtitle, o.angle].filter(x => x && !/\[/.test(x)).map(x => x.replace(/[.\s]*$/, '.'));
    return {keywords:found, description:chapters.length ? [...open, '', 'Inside:', ...chapters].join('\n').trim().slice(0, 3900) : '', categories:[...new Set(['History', ...SUBJECTS.filter(([re]) => re.test(hay)).map(x => x[1])])].slice(0, 3)};
  }
  // What the user keeps. use: their own tick that the words were checked, for the outline with this stamp.
  function cleanSeo(x){
    if(!isObj(x)) return null;
    const lines = (v, n, len) => (Array.isArray(v) ? v : []).filter(s => typeof s === 'string').map(s => clip(s, len)).filter(Boolean).slice(0, n);
    return {keywords:lines(x.keywords, 7, 80), categories:lines(x.categories, 3, 120), description:typeof x.description === 'string' ? x.description.slice(0, 4000) : '', use:x.use === true, stamp:clip(x.stamp, 40), at:clip(x.at, 40)};
  }
  function seoNow(run, library){
    const saved = cleanSeo(run.seo); if(saved) return {...saved, use:saved.use && saved.stamp === Q.stamp(run)}; // a changed outline needs a new check
    const s = seo(run, library); return s && {keywords:s.keywords.map(k => k.text), categories:s.categories, description:s.description, use:false, stamp:'', at:''};
  }
  function seoProblems(s){
    const out = [];
    if(!s.keywords.length) out.push('There are no search words yet.');
    s.keywords.forEach(k => { if(k.length > 50) out.push('“' + clip(k, 60) + '” is longer than the 50 characters KDP’s boxes take.'); if(AVOID.test(k)) out.push('“' + clip(k, 60) + '” uses a word stores don’t want in search words.'); });
    if(/\[[^\]]*\]/.test(s.description)) out.push('The description still has a [bracketed] part.');
    return out;
  }

  // ==================== The built-in AI, as it is on this device ====================
  async function aiState(model){
    if(!model || typeof model.availability !== 'function') return 'none';
    try{ const a = await model.availability(); return ['available', 'downloadable', 'downloading', 'unavailable'].includes(a) ? a : 'none'; }catch(e){ return 'none'; }
  }
  const AI_TEXT = Object.freeze({checking:'Checking whether this browser has a built-in AI…', none:'This browser has no built-in AI. Topics, notes and an outline from the notes still work. For chapters, type the text or use your own AI with the copied prompt.',
    unavailable:'This device can’t run the browser’s built-in AI. Topics, notes and an outline from the notes still work. For chapters, type the text or use your own AI with the copied prompt.',
    downloadable:'The browser offers a built-in AI, but it isn’t downloaded. DAMPY never starts that download.', downloading:'The browser is still downloading its built-in AI.', available:'The browser’s built-in AI is ready. It can draft an outline and chapters on this device, and every line needs your check.'});

  // ==================== Measured, estimated or unavailable ====================
  // sales: [{label, value, inputs, problem}] from the royalty module, for this book only.
  function figures(run, sales = []){
    const t = run?.topics[run.chosen]; if(!t) return [];
    const score = Q.rank(run.topics).find(x => x.i === run.chosen);
    return [...Object.entries(Q.METRICS).map(([k, m]) => { const e = t.evidence[k]; return Q.isDone(e) ? {kind:'measured', label:m.label, value:e.detail, source:e.source, url:e.url, at:day(e.at)} : {kind:'unavailable', label:m.label, reason:e?.reason || 'not measured yet'}; }),
      score && score.score !== null ? {kind:'estimated', label:'Topic score', value:score.score + ' of 100', inputs:'DAMPY’s own sum of the measured figures: ' + score.parts.map(p => p.name + ' ' + p.points).join(', ')} : {kind:'unavailable', label:'Topic score', reason:'reader interest or competing books isn’t measured'},
      ...sales.map(s => s.value ? {kind:'estimated', label:s.label, value:s.value, inputs:s.inputs} : {kind:'unavailable', label:s.label, reason:s.problem || 'no price entered'}),
      ...Q.NEVER_MEASURED.map(x => ({kind:'unavailable', label:x, reason:'no free official source'})), {kind:'unavailable', label:'How often the search words are used', reason:'no free official source'}, {kind:'unavailable', label:'Future sales', reason:'DAMPY makes no forecast'}];
  }

  // ==================== The joined steps ====================
  // now: {run, library, book:{state:'none'|'stale'|'writing'|'done', left, total, problem}, planTitle, manuscript, ai, sales, wide:[reasons], covered}
  // state: done, next (DAMPY or the user can do it now), you (waits for the user), wait (an earlier step first).
  function steps(now){
    const r = now.run, t = r?.topics[r.chosen], ok = r && Q.isApproved(r), out = [], good = t ? usable(t).length : 0;
    const add = (id, label, state, detail) => out.push({id, label, state, detail});
    const left = r ? Q.pending(r) : 0;
    add('topics', 'Find and rank topics', !r || !r.topics.length ? 'next' : t && !Q.figuresLeft(r) ? 'done' : t || !left ? 'you' : 'next',
      !r ? 'Nothing has been looked up yet.' : !r.topics.length ? r.problem || 'Looking for topics.' : t ? t.title + (Q.figuresLeft(r) ? ', with some figures missing' : '') : left ? r.problem || 'Measuring.' : 'No topic has two confirmed sources yet. Choose one yourself.');
    add('notes', 'Collect cited notes', !t ? 'wait' : good && !left ? 'done' : left ? 'next' : 'you', !t ? 'Needs a topic.' : good ? good + ' note' + (good === 1 ? '' : 's') + ' with a confirmed source' : left ? 'Not finished.' : 'No note has a confirmed source' + (t.article?.reason ? ': ' + t.article.reason : '') + '. Add your own sources in the Sources tab.');
    add('outline', 'Approve the outline', !t ? 'wait' : ok ? 'done' : 'you', !t ? 'Needs a topic.' : ok ? 'You approved it on ' + day(r.outline.approval.at) + '.' : r.outline.text.trim() ? (r.outline.origin === 'notes' ? 'Drafted from the notes, without AI.' : r.outline.origin === 'built-in AI' ? 'Drafted by the built-in AI.' : 'Your own text.') + ' Only you can approve it.' : 'There is no outline yet.');
    const words = t && seoNow(r, now.library || []);
    add('seo', 'Check search words and description', !ok ? 'wait' : words.use ? 'done' : 'you', !ok ? 'Needs the approved outline.' : words.use ? 'You checked them.' : 'Suggested from the topic and outline. No search figures are known.');
    const planned = ok && r.planned && plain(now.planTitle) === plain(r.planned.title) && plain(r.planned.title) === plain(Q.parseOutline(r.outline.text).title);
    add('plan', 'Load the Book plan', !ok ? 'wait' : planned ? 'done' : 'you', !ok ? 'Needs the approved outline.' : planned ? 'The Book plan holds this book.' : 'Replaces the Book plan. Undo brings the earlier one back.');
    const b = now.book || {state:'none'};
    add('write', 'Write the chapters', !ok ? 'wait' : b.state === 'done' ? 'done' : 'you', !ok ? 'Needs the approved outline.' : b.state === 'none' ? 'Set up the chapters first.' : b.state === 'stale' ? 'The outline changed since the chapters were set up.' : b.state === 'done' ? b.total + ' chapters written and checked.' : b.problem || (b.total - b.left) + ' of ' + b.total + ' chapters ready.' + (b.left ? '' : ' Say where the outline came from.') + (now.ai === 'available' ? '' : ' Waiting for your text, because no built-in AI is ready.'));
    add('money', 'Look at the royalties', !planned ? 'wait' : (now.sales || []).some(s => s.value) ? 'done' : 'you', !planned ? 'Needs the Book plan.' : (now.sales || []).some(s => s.value) ? 'Estimate: ' + now.sales.filter(s => s.value).map(s => s.label + ' ' + s.value).join(', ') : 'Type a price to see an estimate.');
    add('kindle', 'Make the Kindle and print files', !planned || b.state !== 'done' ? 'wait' : 'you', !planned || b.state !== 'done' ? 'Needs the Book plan and the finished chapters.' : now.manuscript ? 'The text is in Production. Add the cover, then make the files there.' : 'Put the chapters in Production first.');
    const locked = now.wide || [];
    add('wide', 'Make files for other stores', !planned || !now.manuscript ? 'wait' : 'you', !planned || !now.manuscript ? 'Needs the text in Production.' : locked.length ? 'Locked: ' + locked[0] : 'Unlocked. DAMPY makes the files and uploads nothing.');
    return out;
  }

  // ==================== The book package for other tools ====================
  // One JSON file that holds everything a packager needs and nothing private beyond the book itself.
  // Version 2 ties it to the exact manuscript: a SHA-256 over the titles, the order, the text and the origins.
  // Each item is written as its length in UTF-8 bytes, a colon, the bytes and a comma (a netstring).
  const whole = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
  function snapshot(x){
    const from = list => [list.length, ...list.flatMap(o => [o.kind, o.tool, o.parts.length, ...o.parts.flatMap(p => [p.name, p.edited ? 'edited' : 'as written'])])];
    const enc = new TextEncoder(), out = [];
    for(const v of [SNAPSHOT, x.book.title, x.book.subtitle, ...from(x.book.outlineOrigins), x.chapters.length, ...x.chapters.flatMap(c => [c.number, c.title, c.text, ...from(c.origins)])]){ const b = enc.encode(String(v)); out.push(enc.encode(b.length + ':'), b, enc.encode(',')); }
    const all = new Uint8Array(out.reduce((n, b) => n + b.length, 0)); let at = 0; for(const b of out){ all.set(b, at); at += b.length; }
    return all;
  }
  async function sha256(bytes){
    if(!root.crypto?.subtle) throw Error('This device can’t make a SHA-256 here');
    return [...new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Why a chapter can't be part of a finished book, or ''.
  const unready = c => c.status !== 'done' ? 'isn’t finished' : !str(c.text) || !c.text.trim() ? 'is empty' : c.toCheck !== 0 ? 'has items left to check' : !Array.isArray(c.origins) || !c.origins.length || c.origins.some(o => o?.kind === 'unconfirmed') ? 'has text of unconfirmed origin' : '';
  const aiText = lists => { const all = lists.flat(), has = k => all.some(o => o?.kind === k); return has('ai') ? 'yes' : has('unconfirmed') ? 'unknown' : 'none-recorded'; };
  // book: a copy of the chapters with their origins. Everything is copied before the first wait, so typing
  // during it can't slip into the file.
  async function toPackage({run, library, book, plan, words, language, createdAt, rule}){
    if(!run || !Q.isApproved(run)) throw Error('Approve the outline first. No package was made.');
    const urls = new Map(), chapters = book.chapters.map((c, i) => {
      const text = whole(c.text || c.parts.map(p => p.text).filter(Boolean).join('\n\n'));
      return {number:i + 1, title:whole(c.name), summary:whole(c.about), text, status:c.status, toCheck:c.toCheck, origins:JSON.parse(JSON.stringify(c.origins)),
        sources:c.sources.map(s => { if(!urls.has(s.url)) urls.set(s.url, {id:'src-' + (urls.size + 1), title:s.title, url:s.url, recordConfirmed:s.confirmed === true}); return urls.get(s.url).id; })};
    });
    const out = {format:PACKAGE, version:VERSION, createdAt, id:'dampy-' + run.week + '-' + Q.stamp(run).replace(/\W/g, '-'), status:chapters.every(c => !unready(c)) && !book.outlineOrigins.some(o => o.kind === 'unconfirmed') ? 'ready' : 'draft', manuscript:{sha256:'', covers:SNAPSHOT},
      book:{title:whole(book.title), subtitle:whole(book.subtitle), outlineOrigins:JSON.parse(JSON.stringify(book.outlineOrigins)), author:clip(plan.author, 200), language:clip(language, 12), topic:book.topic, description:words.use ? words.description : '', keywords:words.use ? words.keywords : [], subjects:words.use ? words.categories : []},
      approval:{outlineApprovedAt:run.outline.approval.at, searchWordsChecked:words.use}, disclosure:{aiGeneratedText:aiText([book.outlineOrigins, ...chapters.map(c => c.origins)]), rule}, chapters, sources:[...urls.values()]};
    try{ out.manuscript.sha256 = await sha256(snapshot(out)); }catch(e){ throw Error('No package was made, because it can’t be tied to this exact text: ' + e.message + '.'); }
    const bad = await checkPackage(out); if(bad.length) throw Error('The package would not be valid: ' + bad[0]);
    return out;
  }
  const str = v => typeof v === 'string', texts = v => Array.isArray(v) && v.every(str);
  const KINDS = Object.freeze(['ai', 'author', 'other', 'rules', 'unconfirmed']), PLACES = Object.freeze(['opening', 'middle', 'closing', 'elsewhere']);
  const goodOrigins = v => Array.isArray(v) && v.every(o => isObj(o) && KINDS.includes(o.kind) && (o.kind === 'ai' ? ['built-in', 'other'] : ['']).includes(o.tool) && Array.isArray(o.parts) && o.parts.every(p => isObj(p) && PLACES.includes(p.name) && typeof p.edited === 'boolean')) && new Set(v.map(o => o.kind + o.tool)).size === v.length;
  // Problems that stop a reader, in words. It answers a promise, because the SHA-256 is worked out again from
  // the content. Fields it doesn't know are allowed, so version 2 can grow.
  async function checkPackage(x){
    const bad = packageProblems(x); if(bad.length) return bad;
    try{ return await sha256(snapshot(x)) === x.manuscript.sha256 ? [] : ['The text, a title, the order or an origin is not what the SHA-256 was made from.']; }
    catch(e){ return ['The manuscript could not be checked: ' + e.message + '.']; }
  }
  function packageProblems(x){
    const bad = []; if(!isObj(x) || x.format !== PACKAGE) return ['This is not a DAMPY book package.'];
    if(x.version === 1) return ['This package is version 1, which doesn’t say where the text came from or which exact text it holds. Make it again in DAMPY.'];
    if(x.version !== VERSION) return ['This package is version ' + clip(x.version, 10) + ', and only version ' + VERSION + ' can be read.'];
    if(!str(x.id) || !/^[\w.-]{3,120}$/.test(x.id)) bad.push('id is missing or has other characters than letters, digits, dot, dash and underscore.');
    if(!['draft', 'ready'].includes(x.status)) bad.push('status must be draft or ready.');
    if(!str(x.createdAt) || !Number.isFinite(Date.parse(x.createdAt))) bad.push('createdAt must be a date.');
    const b = x.book; if(!isObj(b)) bad.push('book is missing.');
    else{ if(!str(b.title) || !b.title.trim()) bad.push('book.title is empty.'); for(const k of ['subtitle', 'author', 'language', 'topic', 'description']) if(!str(b[k])) bad.push('book.' + k + ' must be text.'); for(const k of ['keywords', 'subjects']) if(!texts(b[k])) bad.push('book.' + k + ' must be a list of texts.'); }
    if(!isObj(x.manuscript) || x.manuscript.covers !== SNAPSHOT || !/^[0-9a-f]{64}$/.test(x.manuscript.sha256 || '')) bad.push('manuscript needs a SHA-256 over “' + SNAPSHOT + '”.');
    if(isObj(b) && (!goodOrigins(b.outlineOrigins) || !b.outlineOrigins.length)) bad.push('book.outlineOrigins must say where the titles came from.');
    else if(x.status === 'ready' && isObj(b) && b.outlineOrigins.some(o => o.kind === 'unconfirmed')) bad.push('The outline’s origin is unconfirmed, so the package can’t be ready.');
    if(!isObj(x.approval) || !Number.isFinite(Date.parse(x.approval.outlineApprovedAt))) bad.push('approval.outlineApprovedAt is missing: only an approved book can be packaged.');
    const ids = new Set(); if(!Array.isArray(x.sources)) bad.push('sources must be a list.');
    else x.sources.forEach((s, i) => { if(!isObj(s) || !str(s.id) || ids.has(s.id)) bad.push('sources[' + i + '] needs its own id.'); else ids.add(s.id); if(!str(s?.title) || !/^https:\/\//.test(s?.url || '') || typeof s?.recordConfirmed !== 'boolean') bad.push('sources[' + i + '] needs a title, an https address and recordConfirmed.'); });
    if(!Array.isArray(x.chapters) || !x.chapters.length) bad.push('There are no chapters.');
    else x.chapters.forEach((c, i) => {
      const at = 'chapters[' + i + ']'; if(!isObj(c)) return bad.push(at + ' is not a chapter.');
      if(c.number !== i + 1) bad.push(at + '.number must be ' + (i + 1) + '.'); if(!str(c.title) || !c.title.trim() || !str(c.text) || !str(c.summary)) bad.push(at + ' needs a title, a summary and text.');
      if(!STATES.includes(c.status)) bad.push(at + '.status must be one of ' + STATES.join(', ') + '.'); if(!Number.isInteger(c.toCheck) || c.toCheck < 0) bad.push(at + '.toCheck must be a whole number.');
      if(!goodOrigins(c.origins) || Boolean(c.origins.length) !== Boolean(str(c.text) && c.text.trim())) bad.push(at + '.origins must list where its text came from.');
      if(!texts(c.sources) || c.sources.some(s => !ids.has(s))) bad.push(at + ' names a source that is not in sources.');
      else if(x.status === 'ready' && unready(c)) bad.push(at + ' ' + unready(c) + ', so the package can’t be ready.');
    });
    if(!bad.length && x.disclosure?.aiGeneratedText !== aiText([b.outlineOrigins, ...x.chapters.map(c => c.origins)])) bad.push('disclosure.aiGeneratedText doesn’t follow from the origins.');
    return bad;
  }
  const STATES = Object.freeze(['done', 'partial', 'open', 'todo', 'notes', 'source']);
  // What a packager answers. It lists files and problems, and has no field for an upload, because it must not make one.
  const ROLES = Object.freeze(['epub', 'cover', 'print-interior', 'print-cover', 'details', 'other']);
  function checkResult(x, pack){
    if(!isObj(x) || x.format !== RESULT) return ['This is not a DAMPY package result.'];
    if(x.version !== VERSION) return ['This result is version ' + clip(x.version, 10) + ', and only version ' + VERSION + ' can be read.'];
    const bad = [], names = new Set();
    if(!['ok', 'failed'].includes(x.outcome)) bad.push('outcome must be ok or failed.');
    if(!str(x.packageId) || pack && x.packageId !== pack.id) bad.push('packageId is not the package that was sent.');
    if(!/^[0-9a-f]{64}$/.test(x.manuscriptSha256 || '') || pack && x.manuscriptSha256 !== pack.manuscript?.sha256) bad.push('manuscriptSha256 is not the manuscript that was sent, so these files hold another text.');
    if(!texts(x.problems)) bad.push('problems must be a list of texts.'); else if(x.outcome === 'failed' && !x.problems.length) bad.push('A failed result has to say why.');
    if(!Array.isArray(x.files)) bad.push('files must be a list.');
    else{ x.files.forEach((f, i) => { if(!isObj(f) || !ROLES.includes(f.role) || !str(f.name) || !/^[^\\/:*?"<>|]{1,150}$/.test(f.name) || /^\.+$/.test(f.name) || names.has(f.name) || !str(f.type) || !Number.isInteger(f.bytes) || f.bytes < 1 || !/^[0-9a-f]{64}$/.test(f.sha256 || '')) bad.push('files[' + i + '] needs a role, its own plain file name, a type, its size and a SHA-256.'); else names.add(f.name); });
      if(x.outcome === 'ok' && !x.files.length) bad.push('An ok result needs at least one file.'); if(x.outcome === 'ok' && pack?.status === 'draft' && !x.draft) bad.push('A draft package gives a draft result.'); }
    return bad;
  }

  const api = {RETRY, LEASE, OUTCOMES, due, report, lease, readArticle, usable, rest, notes, noteLines, draftOutline, chapterNotes, seo, seoNow, cleanSeo, seoProblems, aiState, AI_TEXT, figures, steps, PACKAGE, RESULT, VERSION, SNAPSHOT, snapshot, toPackage, checkPackage, checkResult};
  root.DampyWeekly = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
