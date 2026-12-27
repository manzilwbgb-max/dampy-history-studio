// Weekly topic research from free public sources, story outlines and the approval step.
// No page access here: fetching, saving and the clock are passed in, so every path can be tested.
//
// Each figure is stored with its source, link and date. A source that is offline or out of quota
// leaves "unmeasured" with the reason, never a guess, and the run is saved after every step so it
// can carry on from there. Nothing is written into the Book plan until the user approves an outline.
(function(root){
  'use strict';
  const WIKI = 'https://en.wikipedia.org', VIEWS = 'https://wikimedia.org', BOOKS = 'https://openlibrary.org';
  const MAX_TOPICS = 6, MAX_WEEKS = 6;
  // Starting areas, one per week in turn. They are subjects to look into, not measured trends.
  const AREAS = Object.freeze(['ancient water engineering','lost cities archaeology','shipwreck discoveries','ancient trade routes','forgotten women scientists','medieval medicine history','deciphered ancient scripts','history of mapmaking','ice age animals','ancient astronomy']);
  const METRICS = Object.freeze({
    views:{label:'Reader interest', host:VIEWS}, languages:{label:'Global reach', host:WIKI},
    books:{label:'Competing books', host:BOOKS}, readers:{label:'Book readers', host:BOOKS}
  });
  // Shown for every topic, because no free official source measures them.
  const NEVER_MEASURED = Object.freeze(['Amazon sales and search volume', 'Google search volume']);

  const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const measured = (value, detail, source, url, at) => ({status:'measured', value, detail, source, url, at});
  const unmeasured = (reason, at) => ({status:'unmeasured', reason, at});

  function newRun(week, area, at){
    return {v:1, week, area:clip(area, 120), stage:'discover', startedAt:at, updatedAt:at, problem:'', topics:[], chosen:null, observed:'', outline:{text:'', origin:'', approval:null}, ai:null, planned:null};
  }

  function why(error){
    if(error && error.status === 429) return {stop:true, text:'the free quota is used up for now'};
    if(error && error.status === 403) return {stop:true, text:'the source refused the request'};
    if(error && error.status >= 500) return {stop:true, text:'the source is having problems (' + error.status + ')'};
    if(error && error.status) return {stop:false, text:'the source answered with error ' + error.status};
    if(error && error.name === 'AbortError') return {stop:true, text:'the source took too long to answer'};
    if(error && error.shape) return {stop:false, text:'the source’s answer could not be read'};
    return {stop:true, text:'no connection to the source'};
  }
  const badShape = () => Object.assign(Error('Unexpected answer'), {shape:true});

  function discoverUrl(area, more){
    const p = new URLSearchParams({action:'query', format:'json', formatversion:'2', origin:'*', generator:'search', gsrsearch:area, gsrnamespace:'0', gsrlimit:'10', prop:'langlinks|pageprops', ppprop:'disambiguation', lllimit:'max', ...more});
    return WIKI + '/w/api.php?' + p;
  }
  async function discover(area, fetchJson, at){
    const pages = new Map(); let more = {}, complete = false;
    for(let i = 0; i < 6 && !complete; i++){
      const data = await fetchJson(discoverUrl(area, more));
      if(data && data.batchcomplete && !data.query) return [];
      if(!Array.isArray(data?.query?.pages)) throw badShape();
      for(const p of data.query.pages){
        const old = pages.get(p.pageid) || {title:p.title, index:p.index, languages:0, skip:false};
        old.languages += Array.isArray(p.langlinks) ? p.langlinks.length : 0;
        if(p.index) old.index = p.index;
        if(p.pageprops && 'disambiguation' in p.pageprops) old.skip = true;
        pages.set(p.pageid, old);
      }
      if(data.continue) more = data.continue; else complete = true;
    }
    return [...pages.values()].filter(p => p.title && !p.skip && !/^(list|outline|timeline|index) of /i.test(p.title))
      .sort((a, b) => (a.index || 99) - (b.index || 99)).slice(0, MAX_TOPICS).map(p => {
        const url = WIKI + '/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_'));
        return {title:clip(p.title, 160), url, books:[], evidence:{
          languages: complete ? measured(p.languages + 1, 'Wikipedia has an article in ' + (p.languages + 1) + ' language' + (p.languages ? 's' : ''), 'Wikipedia', url, at) : unmeasured('the source’s answer was cut short', at)}};
      });
  }

  // Whole months only: the last three, and the same three a year earlier.
  function viewMonths(now){
    const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), key = k => { const x = new Date(Date.UTC(y, m - k, 1)); return x.getUTCFullYear() + String(x.getUTCMonth() + 1).padStart(2, '0'); };
    return {from:key(15) + '01', to:key(1) + '28', recent:[3, 2, 1].map(key), before:[15, 14, 13].map(key)};
  }
  async function views(topic, fetchJson, at, now){
    const w = viewMonths(now), slug = encodeURIComponent(topic.title.replace(/ /g, '_'));
    const url = VIEWS + '/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/' + slug + '/monthly/' + w.from + '/' + w.to;
    const data = await fetchJson(url);
    if(!Array.isArray(data?.items)) throw badShape();
    const by = new Map(data.items.map(x => [String(x.timestamp).slice(0, 6), Number(x.views)]));
    const mean = keys => keys.every(k => Number.isFinite(by.get(k))) ? keys.reduce((a, k) => a + by.get(k), 0) / keys.length : null;
    const recent = mean(w.recent), before = mean(w.before);
    if(recent === null) return unmeasured('the source has no full figures for the last three months', at);
    const change = before ? Math.round((recent - before) / before * 100) : null, month = k => k.slice(0, 4) + '-' + k.slice(4);
    return {...measured(Math.round(recent), Math.round(recent).toLocaleString('en-US') + ' English Wikipedia reads a month (' + month(w.recent[0]) + ' to ' + month(w.recent[2]) + ')' +
      (change === null ? ', no figures from a year earlier' : ', ' + (change > 0 ? 'up ' : change < 0 ? 'down ' : '') + Math.abs(change) + '% on a year earlier'), 'Wikimedia pageviews', url, at), change};
  }
  async function books(topic, fetchJson, at, now){
    const url = BOOKS + '/search.json?' + new URLSearchParams({q:topic.title, limit:'20', fields:'key,title,author_name,first_publish_year,want_to_read_count,already_read_count'});
    const data = await fetchJson(url);
    if(!Array.isArray(data?.docs) || !Number.isFinite(Number(data.numFound))) throw badShape();
    const found = Number(data.numFound), page = BOOKS + '/search?' + new URLSearchParams({q:topic.title}), year = new Date(now).getUTCFullYear();
    const recent = data.docs.filter(d => d.first_publish_year >= year - 5 && d.first_publish_year <= year).length;
    const logs = data.docs.filter(d => Number.isFinite(d.want_to_read_count) || Number.isFinite(d.already_read_count));
    const readers = logs.reduce((a, d) => a + (Number(d.want_to_read_count) || 0) + (Number(d.already_read_count) || 0), 0);
    return {
      list:data.docs.slice(0, 8).filter(d => d.title && /^\/works\/OL\w+$/.test(d.key || '')).map(d => ({title:clip(d.title, 160), author:clip((d.author_name || [])[0], 80), year:Number(d.first_publish_year) || null, url:BOOKS + d.key})),
      books:measured(found, found.toLocaleString('en-US') + ' matching works in Open Library' + (data.docs.length ? ', ' + recent + ' of the top ' + data.docs.length + ' first published since ' + (year - 5) : ''), 'Open Library', page, at),
      readers:logs.length || !found ? measured(readers, readers.toLocaleString('en-US') + ' Open Library readers saved or read the top ' + data.docs.length + ' matches', 'Open Library', page, at) : unmeasured('the source gave no reader counts', at)
    };
  }

  const isDone = e => e && e.status === 'measured';
  const pending = run => run.stage === 'discover' ? 1 : run.topics.reduce((n, t) => n + Object.keys(METRICS).filter(k => !isDone(t.evidence[k])).length, 0);

  // Runs or resumes a week. env: {fetchJson(url), save(run) -> false to stop, now() -> ms, pause(ms)}
  async function measure(run, env){
    const at = () => new Date(env.now()).toISOString(), stopped = {};
    const keep = () => { run.updatedAt = at(); return env.save(run) !== false; };
    run.problem = '';
    if(run.stage === 'discover'){
      try{
        const topics = await discover(run.area, env.fetchJson, at());
        if(!topics.length){ run.problem = 'Wikipedia has no matching articles for “' + run.area + '”. Try another subject.'; keep(); return run; }
        run.topics = topics; run.stage = 'measure';
        if(!keep()) return run;
      }catch(e){ run.problem = 'Topics could not be looked up: ' + why(e).text + '. Nothing was filled in, and you can try again.'; keep(); return run; }
    }
    for(const t of run.topics){
      const steps = [['views', async () => { t.evidence.views = await views(t, env.fetchJson, at(), env.now()); }],
        ['books', async () => { const r = await books(t, env.fetchJson, at(), env.now()); t.books = r.list; t.evidence.books = r.books; t.evidence.readers = r.readers; }]];
      for(const [metric, run1] of steps){
        const keys = metric === 'books' ? ['books', 'readers'] : [metric];
        if(keys.every(k => isDone(t.evidence[k]))) continue;
        const host = METRICS[metric].host, mark = text => keys.forEach(k => { if(!isDone(t.evidence[k])) t.evidence[k] = unmeasured(text, at()); });
        if(stopped[host]) mark(stopped[host]);
        else{
          try{ await run1(); }
          catch(e){ const w = why(e); mark(w.text); if(w.stop) stopped[host] = w.text; }
          // Open Library allows one request a second without an account.
          await env.pause(host === BOOKS ? 1100 : 150);
        }
        if(!keep()) return run;
      }
    }
    const reasons = [...new Set(Object.values(stopped))];
    if(pending(run)) run.problem = 'Some figures are missing' + (reasons.length ? ': ' + reasons.join('; ') : '') + '. What was measured is saved. Resume to fetch only the rest.';
    keep();
    return run;
  }

  // A sorting aid built only from measured figures. Without interest and competition there is no rank.
  function rank(topics){
    return topics.map((t, i) => {
      const v = t.evidence.views, b = t.evidence.books, l = t.evidence.languages;
      if(!isDone(v) || !isDone(b)) return {i, score:null};
      const interest = Math.min(40, Math.log10(1 + v.value) * 8), growth = Number.isFinite(v.change) ? Math.max(-10, Math.min(10, v.change / 5)) : 0;
      const reach = isDone(l) ? Math.min(20, l.value / 4) : 0, room = Math.max(0, 30 - Math.log10(1 + b.value) * 8);
      return {i, score:Math.round(interest + growth + reach + room)};
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.i - b.i);
  }

  // How far a source can be leaned on, judged by what kind of site it is. Not a check of its content.
  const KINDS = [
    ['weak', 'Social post, forum or short link', /(^|\.)(facebook|instagram|x|twitter|tiktok|reddit|quora|pinterest|medium|blogspot|wordpress|tumblr)\.com$|(^|\.)(bit\.ly|t\.co|tinyurl\.com|share\.google|goo\.gl)$/],
    ['start', 'Encyclopedia: use it to find original sources', /(^|\.)(wikipedia\.org|britannica\.com|worldhistory\.org|encyclopedia\.com)$/],
    ['book', 'Library record: read the book before citing it', /(^|\.)(openlibrary\.org|worldcat\.org|books\.google\.com|goodreads\.com)$/],
    ['strong', 'Journal, archive, museum, university or public body', /(^|\.)(doi\.org|jstor\.org|cambridge\.org|oup\.com|nature\.com|science\.org|archive\.org|loc\.gov|unesco\.org|britishmuseum\.org|metmuseum\.org|si\.edu|nhm\.ac\.uk|bl\.uk)$|\.(edu|gov|museum|mil)$|\.(ac|edu|gov|nic)\.[a-z]{2}$/]
  ];
  const LEVEL = Object.freeze({strong:'Strong lead', book:'Read first', start:'Starting point', weak:'Weak', unrated:'Not rated'});
  function reliability(url){
    let host = '';
    try{ const u = new URL(url); if(u.protocol === 'https:' || u.protocol === 'http:') host = u.hostname.toLowerCase(); }catch(e){ /* unrated */ }
    const hit = host && KINDS.find(k => k[2].test(host));
    return hit ? {level:hit[0], why:hit[1]} : {level:'unrated', why:'Check who wrote it and what it is based on'};
  }
  function sources(run, library){
    const t = run.topics[run.chosen]; if(!t) return [];
    const list = [{title:'Wikipedia: ' + t.title, url:t.url}, ...t.books.map(b => ({title:[b.author, b.title, b.year].filter(Boolean).join(', '), url:b.url})),
      ...(library || []).filter(s => s.included && s.url).slice(0, 12).map(s => ({title:clip(s.title, 160), url:s.url}))];
    const seen = new Set();
    return list.filter(s => !seen.has(s.url) && seen.add(s.url)).map((s, i) => ({id:'S' + (i + 1), ...s, ...reliability(s.url)}));
  }

  // ---- Outlines ----
  function blankOutline(topic){
    return ['Title: [write your own title]', 'Subtitle: [what the reader gets]', 'Angle: [what makes this telling of ' + topic.title + ' yours]',
      'Chapter 1: [opening scene] | [the moment that pulls the reader in] |', 'Chapter 2: [the world before] | [who lived there and what they needed] |', 'Chapter 3: [the problem] | [what was at stake, for whom] |',
      'Chapter 4: [the turning point] | [what changed, and how we know] |', 'Chapter 5: [the evidence] | [what was found, and what is disputed] |', 'Chapter 6: [what it means now] | [why it still matters] |'].join('\n');
  }
  function parseOutline(text){
    const o = {title:'', subtitle:'', angle:'', chapters:[], junk:[]};
    for(const raw of String(text || '').replace(/\r/g, '').split('\n')){
      const line = raw.replace(/^[\s>*#-]+/, '').replace(/\*\*/g, '').trim();
      if(!line) continue;
      const head = line.match(/^(title|subtitle|angle)\s*:\s*(.*)$/i), ch = line.match(/^chapter\s+\d+\s*[:.\-–—]\s*(.+)$/i);
      if(head) o[head[1].toLowerCase()] = clip(head[2], 300);
      else if(ch){ const [name, about, src] = ch[1].split('|').map(x => x.trim()); o.chapters.push({name:clip(name, 160), about:clip(about, 600), sources:(src || '').toUpperCase().match(/\bS\d+\b/g) || []}); }
      else o.junk.push(clip(line, 80));
    }
    return o;
  }
  const words = s => new Set(String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(w => w.length > 2 && !/^(the|and|for|from|with|how|why|its|that|into)$/.test(w)));
  function tooClose(a, b){
    const x = words(a), y = words(b); if(!x.size || !y.size) return false;
    const both = [...x].filter(w => y.has(w)).length;
    return both / (x.size + y.size - both) >= 0.75;
  }
  function checkOutline(run, library){
    const o = parseOutline(run.outline.text), list = sources(run, library), errors = [], warnings = [];
    if(!run.outline.text.trim()) return {outline:o, sources:list, errors:['There is no outline yet.'], warnings};
    if(o.title.length < 5) errors.push('Add a title.');
    if(o.chapters.length < 5) errors.push('Plan at least five chapters.');
    if(/\[[^\]]*\]/.test(run.outline.text)) errors.push('Replace every [bracketed] part with your own words.');
    if(o.junk.length) errors.push('These lines are not in the outline format: ' + o.junk.slice(0, 3).join(' / '));
    if(new Set(o.chapters.map(c => c.name.toLowerCase())).size !== o.chapters.length) errors.push('Two chapters have the same name.');
    if(o.chapters.some(c => !c.name || !c.about)) errors.push('Give every chapter a name and a line on what it covers.');
    const ids = new Set(list.map(s => s.id)), unknown = [...new Set(o.chapters.flatMap(c => c.sources).filter(s => !ids.has(s)))];
    if(unknown.length) errors.push('These sources are not in the list: ' + unknown.join(', ') + '.');
    const same = (run.topics[run.chosen]?.books || []).find(b => tooClose(o.title, b.title));
    if(same) errors.push('The title is too close to an existing book, “' + same.title + '”. Choose your own.');
    o.chapters.forEach((c, i) => {
      const used = list.filter(s => c.sources.includes(s.id));
      if(!used.length) warnings.push('Chapter ' + (i + 1) + ' has no source yet.');
      else if(used.every(s => ['weak', 'start', 'unrated'].includes(s.level))) warnings.push('Chapter ' + (i + 1) + ' rests only on weak, unrated or starting-point sources.');
    });
    return {outline:o, sources:list, errors, warnings};
  }
  function prompt(run, library){
    const t = run.topics[run.chosen], list = sources(run, library);
    if(!t) throw Error('Choose a topic first.');
    return ['Plan an original non-fiction history book about: ' + t.title, '',
      'What was measured (nothing else is known about demand):', ...Object.entries(METRICS).map(([k, m]) => '- ' + m.label + ': ' + (isDone(t.evidence[k]) ? t.evidence[k].detail + ' [' + t.evidence[k].source + ', ' + t.evidence[k].at.slice(0, 10) + ']' : 'not measured')),
      ...NEVER_MEASURED.map(x => '- ' + x + ': not measured'), '', 'Sources you may name, by their number only:', ...list.map(s => s.id + ' = ' + s.title + ' (' + LEVEL[s.level].toLowerCase() + ')'), '',
      'Rules: write an original angle, structure and title, not a copy of any book above. Do not invent facts, quotes, sources, sales or search figures. Where a chapter needs evidence that is not listed, leave its source part empty.', '',
      'Answer only in this format, with 6 to 12 chapters:', 'Title: ...', 'Subtitle: ...', 'Angle: ...', 'Chapter 1: name | what it covers | S1, S2'].join('\n');
  }

  // Free on-device AI, where the browser has it. No account, key or upload. Never starts a download.
  async function askLocalAi(run, library, model){
    if(!model || typeof model.availability !== 'function') throw Error('this browser has no built-in AI');
    const ready = await model.availability();
    if(ready !== 'available') throw Error(ready === 'unavailable' ? 'this device can’t run the browser’s built-in AI' : 'the browser’s built-in AI is not downloaded yet');
    const session = await model.create();
    try{
      const answer = String(await session.prompt(prompt(run, library)) || '');
      if(parseOutline(answer).chapters.length < 5) throw Error('the built-in AI’s answer was not a usable outline');
      return answer.trim();
    }finally{ if(typeof session.destroy === 'function') session.destroy(); }
  }

  // ---- Approval ----
  function stamp(run){
    const text = run.outline.text.replace(/\s+/g, ' ').trim() + '#' + (run.topics[run.chosen]?.title || '');
    let h = 0x811c9dc5; for(let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36) + '.' + text.length;
  }
  function setOutline(run, text, origin){ run.outline = {text:String(text).slice(0, 12000), origin, approval:null}; return run; }
  const isApproved = run => Boolean(run.outline.approval && run.outline.approval.stamp === stamp(run));
  function approve(run, library, ticked, at){
    const c = checkOutline(run, library);
    if(c.errors.length) throw Error(c.errors[0]);
    if(!ticked) throw Error('Tick that you have read the outline first.');
    run.outline.approval = {stamp:stamp(run), at};
    return run;
  }
  function needApproval(run, library){
    if(!isApproved(run)) throw Error('Approve the outline first. Nothing was generated.');
    const c = checkOutline(run, library);
    if(c.errors.length) throw Error(c.errors[0]);
    return c;
  }
  function bookPlan(run, library){
    const c = needApproval(run, library), o = c.outline, used = new Set(o.chapters.flatMap(x => x.sources)), known = new Set((library || []).map(s => s.url));
    return {pkg:{title:o.title, subtitle:o.subtitle, chapters:o.chapters.map((x, i) => ['Ch. ' + (i + 1) + ': ' + x.name, x.about])},
      sources:c.sources.filter(s => used.has(s.id) && !known.has(s.url)).map(s => ({title:s.title, url:s.url, category:'Research lead', chapter:'Ch. ' + o.chapters.flatMap((x, i) => x.sources.includes(s.id) ? [i + 1] : []).join(', '), note:LEVEL[s.level] + ': ' + s.why + '. Verify before citing.', included:true, custom:true}))};
  }
  function writingBrief(run, library){
    const c = needApproval(run, library), o = c.outline, name = id => { const s = c.sources.find(x => x.id === id); return s.title + ' <' + s.url + '>'; };
    return ['# Writing brief: ' + o.title, o.subtitle, '', 'Outline approved by the author on ' + run.outline.approval.at.slice(0, 10) + '.', 'Angle: ' + o.angle, '',
      'Rules: use only facts supported by the sources you have read. Mark anything unsupported as [needs a source]. Do not invent quotes, dates or sources. Write original text, not a paraphrase of one book.', '',
      ...o.chapters.flatMap((x, i) => ['## Chapter ' + (i + 1) + ': ' + x.name, x.about, 'Sources: ' + (x.sources.length ? x.sources.map(name).join('; ') : '[needs a source]'), ''])].join('\n');
  }
  function trimWeeks(weeks){ return Object.fromEntries(Object.entries(weeks).sort((a, b) => b[0].localeCompare(a[0])).slice(0, MAX_WEEKS)); }

  const api = {AREAS, METRICS, NEVER_MEASURED, LEVEL, MAX_WEEKS, HOSTS:[WIKI, VIEWS, BOOKS], newRun, discoverUrl, viewMonths, measure, pending, isDone, rank, reliability, sources, blankOutline, parseOutline, checkOutline, prompt, askLocalAi, setOutline, isApproved, approve, bookPlan, writingBrief, trimWeeks, tooClose};
  root.DampyResearch = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
