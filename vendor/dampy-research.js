// Weekly topic research from free public sources, story outlines and the approval step.
// No page access here: fetching, saving and the clock are passed in, so every path can be tested.
//
// Each figure is stored with its source, link and date. A source that is offline or out of quota
// leaves "unmeasured" with the reason, never a guess, and the run is saved after every step so it
// can carry on from there. Nothing is written into the Book plan until the user approves an outline.
(function(root){
  'use strict';
  const WIKI = 'https://en.wikipedia.org', VIEWS = 'https://wikimedia.org', BOOKS = 'https://openlibrary.org';
  const MAX_TOPICS = 8, MAX_WEEKS = 6, MAX_KEPT = 12, WEEK_AREAS = 3, CHECK_TOPICS = 3, CHECK_LEADS = 4, NEED_CONFIRMED = 2, NOTE_SOURCES = 10;
  // Public subject areas, three a week in turn. They are places to look, not measured trends. The
  // weekly run starts only from these, so nothing about the user's own books is ever sent.
  const AREAS = Object.freeze(['ancient water engineering','lost cities archaeology','shipwreck discoveries','ancient trade routes','forgotten women scientists','medieval medicine history','deciphered ancient scripts','history of mapmaking',
    'ice age animals','ancient astronomy','underground cities','famous archaeological forgeries','lighthouse history','ancient sports and games','history of timekeeping','rock art sites',
    'lost libraries','ancient earthquakes and tsunamis','polar exploration history','history of bridges','ancient metalworking','medieval travellers','history of spices','extinct birds']);
  const areasFor = week => { const n = AREAS.length / WEEK_AREAS, k = ((week % n) + n) % n; return AREAS.slice(k * WEEK_AREAS, (k + 1) * WEEK_AREAS); };
  const METRICS = Object.freeze({
    views:{label:'Reader interest', host:VIEWS}, languages:{label:'Global reach', host:WIKI},
    books:{label:'Competing books', host:BOOKS}, readers:{label:'Book readers', host:BOOKS},
    cited:{label:'Credible sources', host:WIKI}
  });
  // Shown for every topic, because no free official source measures them.
  const NEVER_MEASURED = Object.freeze(['Amazon sales and search volume', 'Google search volume']);

  const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const measured = (value, detail, source, url, at) => ({status:'measured', value, detail, source, url, at});
  const unmeasured = (reason, at) => ({status:'unmeasured', reason, at});

  // areas: one subject the user typed, or the week's public areas.
  function newRun(week, areas, at){
    const all = (Array.isArray(areas) ? areas : [areas]).map(a => clip(a, 120)).filter(Boolean);
    return {v:1, week, area:clip(all.join(', '), 200), areas:all, auto:Array.isArray(areas), found:{}, stage:'discover', startedAt:at, updatedAt:at, problem:'', topics:[], chosen:null, observed:'', outline:{text:'', origin:'', approval:null}, ai:null, planned:null};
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
  // A typed subject goes to Wikipedia, Wikimedia and Open Library, so it must be a public one.
  // own: {titles:[...], text:'...'} are the user's own titles and manuscript, compared on this device.
  const plain = s => ' ' + String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  function subjectProblem(subject, own = {}){
    const s = plain(subject), count = s.trim().split(' ').length;
    if(s.trim().length < 3) return 'Type a subject first.';
    if(count > 8) return 'Use a short public subject, eight words at most. Your own text is never looked up.';
    const mine = (own.titles || []).map(plain).find(t => t.trim() && (t === s || (t.trim().includes(' ') && s.includes(t))));
    if(mine) return 'That is one of your own titles, so it isn’t sent. Type a general public subject instead.';
    if(count >= 4 && plain(own.text).includes(s)) return 'Those words are in your manuscript, so they aren’t sent. Type a general public subject instead.';
    return '';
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
      .sort((a, b) => (a.index || 99) - (b.index || 99)).slice(0, MAX_TOPICS).map(p => { // topics in the order Wikipedia ranks them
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

  // ---- Source checks ----
  // The Wikipedia article is only the way to its references. Each reference is judged by the site it is
  // on, and the best ones are looked up through Wikipedia's citation service: does the DOI or page
  // exist, is it what the link says, and is it about the topic? Nobody has read them, so the author must.
  function unwrap(link){
    let url = String(link || ''); if(url.startsWith('//')) url = 'https:' + url;
    // A web archive copy is as good as the page it copies, not as good as the archive.
    const copy = url.match(/^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\/(.+)$/i);
    if(copy) url = /^https?:\/\//i.test(copy[1]) ? copy[1] : 'http://' + copy[1];
    return url;
  }
  function doiIn(url){
    let path = ''; try{ const u = new URL(url); path = decodeURIComponent(u.pathname); }catch(e){ return ''; }
    const hit = path.match(/\/(10\.\d{4,9}\/[^\s]+)$/);
    return hit ? hit[1].replace(/\/(?:full|abstract|pdf|epdf|summary|meta)$/i, '').replace(/\.pdf$/i, '').replace(/\/$/, '') : '';
  }
  const hostOf = url => { try{ return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); }catch(e){ return ''; } };
  function leadsFrom(links){
    const seen = new Set(), out = [];
    for(const raw of links){
      const url = unwrap(raw); if(reliability(url).level !== 'strong') continue;
      const doi = doiIn(url), host = hostOf(url), key = doi ? doi.toLowerCase() : host + url.replace(/^https?:\/\/[^/]+/i, '').replace(/[#?].*$/, '').replace(/\/$/, '').toLowerCase();
      if(!seen.has(key)){ seen.add(key); out.push({url:url.slice(0, 500), doi:doi.slice(0, 200), host}); }
    }
    return out;
  }
  // DOIs first, then one page per site before a second from the same site.
  function bestLeads(all){
    const nth = {}, order = all.map((l, i) => { const k = l.doi ? 'doi' : l.host; nth[k] = (nth[k] || 0) + 1; return {l, i, turn:l.doi ? 0 : nth[k]}; });
    return order.sort((a, b) => a.turn - b.turn || a.i - b.i).slice(0, 8).map(x => x.l);
  }
  async function cited(topic, fetchJson, at){
    const url = WIKI + '/w/api.php?' + new URLSearchParams({action:'query', format:'json', formatversion:'2', origin:'*', prop:'extlinks', titles:topic.title, ellimit:'max'});
    const data = await fetchJson(url), page = data?.query?.pages?.[0];
    if(!page || page.missing) throw badShape();
    const links = Array.isArray(page.extlinks) ? page.extlinks.map(x => x.url) : [], all = leadsFrom(links), sites = new Set(all.map(siteOf)).size;
    return {leads:bestLeads(all), cited:measured(all.length, all.length + ' journal, archive, museum, university or official source' + (all.length === 1 ? '' : 's') + ' cited, from ' + sites + ' publisher' + (sites === 1 ? '' : 's') + ' or site' + (sites === 1 ? '' : 's') + (data.continue ? ', counting the first 500 links' : ''), 'Wikipedia references', topic.url + '#References', at)};
  }
  const entity = s => String(s || '').replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff))).replace(/&#(\d{1,7});/g, (m, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, '\u2019').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/<[^>]*>/g, '');
  const NOT_A_PAGE = /^(?:error\b|(?:page |file )?not found|404\b|403\b|access denied|forbidden|just a moment|attention required|are you a robot|robot check|sign in|log ?in\b|redirecting|untitled$|home ?page$|home$)/i;
  // A lead that came with a note may match the claim it is cited for instead of the topic's name.
  async function confirm(lead, topic, fetchJson, at){
    const no = reason => ({status:'unconfirmed', reason, at});
    const data = await fetchJson(WIKI + '/api/rest_v1/data/citation/mediawiki/' + encodeURIComponent(lead.doi || lead.url));
    const c = Array.isArray(data) ? data[0] : null, title = clip(entity(c?.title), 240);
    if(!c) return no('the citation service’s answer could not be read');
    if(!title || NOT_A_PAGE.test(title) || /^https?:/i.test(title)) return no('no page with a title was found there');
    if(lead.doi && String(c.DOI || '').toLowerCase() !== lead.doi.toLowerCase()) return no('the record is for a different work');
    if(!lead.doi && hostOf(c.url) !== lead.host) return no('the link now leads to another site');
    const abstract = clip(entity(c.abstractNote), 1500), about = [...words(topic.title + ' ' + (lead.claim || ''))].some(w => words(title + ' ' + abstract).has(w));
    if(!about) return no('its record doesn’t match the topic');
    const who = Array.isArray(c.author) && Array.isArray(c.author[0]) ? clip(c.author[0].filter(Boolean).join(' '), 80) + (c.author.length > 1 ? ' and others' : '') : '';
    return {status:'confirmed', title, who, where:clip(entity(c.publicationTitle || c.websiteTitle || c.publisher || lead.host), 120), year:(String(c.date || '').match(/\b\d{4}\b/) || [''])[0], abstract, at};
  }

  const isDone = e => e && e.status === 'measured';
  const confirmed = t => (t?.leads || []).filter(l => l.check?.status === 'confirmed');
  const siteOf = l => l.doi ? l.doi.split('/')[0] : l.host;
  // The topics whose sources get looked up: the best three, and any topic the user chose.
  function toCheck(run){
    const best = rank(run.topics).filter(x => x.score !== null).slice(0, CHECK_TOPICS).map(x => x.i);
    if(run.chosen !== null && !best.includes(run.chosen)) best.push(run.chosen);
    return best.flatMap(i => (run.topics[i]?.leads || []).filter((l, k) => (k < CHECK_LEADS || l.claim) && !l.check).map(lead => ({topic:run.topics[i], lead})));
  }
  // ---- Source notes ----
  // One article is read for the chosen or suggested topic: only its sentences that cite a journal,
  // archive, museum, university or official source are kept, each with that source. The sources are
  // then looked up like the others, and a note whose source isn't confirmed is never built on.
  const keyOfLead = l => l.doi ? 'doi:' + l.doi.toLowerCase() : l.url;
  const leadUrl = l => l.doi ? 'https://doi.org/' + encodeURI(l.doi) : l.url.replace(/^http:/, 'https:');
  const articleUrl = title => WIKI + '/w/api.php?' + new URLSearchParams({action:'parse', format:'json', formatversion:'2', origin:'*', page:title, prop:'text|revid', redirects:'1', disabletoc:'1', disableeditsection:'1'});
  function notesTarget(run){
    if(run.stage === 'discover') return null;
    const i = run.chosen === null ? recommend(run) : run.chosen;
    return i !== null && run.topics[i] && !run.topics[i].article ? i : null;
  }
  function addNotes(topic, found, page, at){
    const notes = [], used = new Set(); topic.leads = topic.leads || [];
    for(const n of found){
      const lead = leadsFrom(n.links)[0]; if(!lead) continue;
      const key = keyOfLead(lead); if(!used.has(key) && used.size >= NOTE_SOURCES) continue;
      used.add(key); let known = topic.leads.find(l => keyOfLead(l) === key);
      if(!known) topic.leads.push(known = lead);
      if(!known.check && !known.claim) known.claim = clip(n.text, 400);
      notes.push({id:'N' + (notes.length + 1), heading:clip(n.heading, 120), sub:clip(n.sub, 120), text:clip(n.text, 400), lead:key});
    }
    topic.article = {title:clip(page.title || topic.title, 160), url:page.revid ? WIKI + '/w/index.php?oldid=' + Number(page.revid) : topic.url, at, notes, reason:notes.length ? '' : 'the article has no sentence that cites such a source'};
  }
  const figuresLeft = run => run.topics.reduce((n, t) => n + Object.keys(METRICS).filter(k => !isDone(t.evidence[k])).length, 0);
  const pending = run => run.stage === 'discover' ? 1 : figuresLeft(run) + toCheck(run).length + (notesTarget(run) === null ? 0 : 1);

  // Runs or resumes a week. env: {fetchJson(url), save(run) -> false to stop, now() -> ms, pause(ms),
  // seen: titles already offered in earlier weeks, readArticle(html) -> sentences with their links}
  async function measure(run, env){
    const at = () => new Date(env.now()).toISOString(), stopped = {};
    const keep = () => { run.updatedAt = at(); return env.save(run) !== false; };
    run.problem = '';
    if(run.stage === 'discover'){
      const areas = run.areas?.length ? run.areas : [run.area]; run.found = run.found || {};
      try{
        for(const a of areas){
          if(run.found[a]) continue;
          run.found[a] = (await discover(a, env.fetchJson, at())).map(x => ({...x, area:a}));
          if(!keep()) return run;
          if(areas.length > 1) await env.pause(150);
        }
        // One from each area in turn, without repeats. Topics from earlier weeks go last.
        const names = new Set(), all = [], old = new Set(env.seen || []);
        for(let i = 0; i < MAX_TOPICS; i++) for(const a of areas){ const t = run.found[a][i]; if(t && !names.has(t.title)){ names.add(t.title); all.push(t); } }
        const topics = [...all.filter(t => !old.has(t.title)), ...all.filter(t => old.has(t.title))].slice(0, areas.length > 1 ? MAX_TOPICS : 6);
        if(!topics.length){ run.found = {}; run.problem = 'Wikipedia has no matching articles for “' + run.area + '”. Try another subject.'; keep(); return run; }
        run.topics = topics; run.found = {}; run.stage = 'measure';
        if(!keep()) return run;
      }catch(e){ run.problem = 'Topics could not be looked up: ' + why(e).text + '. Nothing was filled in, and you can try again.'; keep(); return run; }
    }
    for(const t of run.topics){
      const steps = [['views', async () => { t.evidence.views = await views(t, env.fetchJson, at(), env.now()); }],
        ['books', async () => { const r = await books(t, env.fetchJson, at(), env.now()); t.books = r.list; t.evidence.books = r.books; t.evidence.readers = r.readers; }],
        ['cited', async () => { const r = await cited(t, env.fetchJson, at()); if(!t.leads) t.leads = r.leads; t.evidence.cited = r.cited; }]];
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
    // False when the run has to end because a step wasn't saved.
    async function checkLeads(){
      for(const {topic, lead} of stopped[WIKI] ? [] : toCheck(run)){
        try{ lead.check = await confirm(lead, topic, env.fetchJson, at()); }
        catch(e){
          // A missing or blocked page is an answer about that page. A quota or a lost connection is not.
          if(e?.status && e.status !== 429) lead.check = {status:'unconfirmed', reason:e.status === 404 ? 'no record was found' : 'the page could not be opened for checking (' + e.status + ')', at:at()};
          else{ stopped[WIKI] = why(e).text; break; }
        }
        if(!keep()) return false;
        await env.pause(400);
      }
      return true;
    }
    if(!await checkLeads()) return run;
    const read = Object.keys(stopped).length || !env.readArticle ? null : notesTarget(run);
    if(read !== null){
      const topic = run.topics[read];
      try{
        const data = await env.fetchJson(articleUrl(topic.title)), page = data?.parse;
        if(data?.error || typeof page?.text !== 'string') throw badShape();
        addNotes(topic, env.readArticle(page.text), page, at());
      }catch(e){
        const w = why(e);
        if(w.stop) stopped[WIKI] = w.text; else topic.article = {title:topic.title, url:topic.url, at:at(), notes:[], reason:w.text};
      }
      if(!keep()) return run;
      await env.pause(400);
      if(!await checkLeads()) return run;
    }
    const reasons = [...new Set(Object.values(stopped))]; run.halted = reasons.length > 0;
    if(pending(run)) run.problem = 'Some figures or source checks are missing' + (reasons.length ? ': ' + reasons.join('; ') : '') + '. What was measured is saved. Resume to fetch only the rest.';
    keep();
    return run;
  }

  // A sorting score out of 100, built only from measured figures. Without interest and competition
  // there is no rank. An unmeasured part earns nothing and is named, never estimated.
  function rank(topics){
    return topics.map((t, i) => {
      const v = t.evidence.views, b = t.evidence.books, l = t.evidence.languages;
      if(!isDone(v) || !isDone(b)) return {i, score:null, parts:null};
      const c = t.evidence.cited, interest = Math.min(35, Math.log10(1 + v.value) * 7), growth = Number.isFinite(v.change) ? Math.max(-10, Math.min(10, v.change / 5)) : 0;
      const reach = isDone(l) ? Math.min(15, l.value / 5) : 0, room = Math.max(0, 20 - Math.log10(1 + b.value) * 5), sound = isDone(c) ? Math.min(20, c.value * 2) : 0;
      const parts = [['reader interest', interest, 35], ['growth', growth, 10], ['languages', reach, 15], ['room among books', room, 20], ['credible sources', sound, 20]].map(([k, n, max]) => ({name:k, points:Math.round(n), max}));
      return {i, score:Math.max(0, parts.reduce((a, p) => a + p.points, 0)), parts};
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.i - b.i);
  }

  // The topic to suggest: the best-ranked one with at least two confirmed sources from different sites.
  function recommend(run){
    const hit = rank(run.topics).find(x => x.score !== null && new Set(confirmed(run.topics[x.i]).map(siteOf)).size >= NEED_CONFIRMED);
    return hit ? hit.i : null;
  }

  // How far a source can be leaned on, judged by what kind of site it is. Not a check of its content.
  const KINDS = [
    ['weak', 'Social post, forum or short link', /(^|\.)(facebook|instagram|x|twitter|tiktok|reddit|quora|pinterest|medium|blogspot|wordpress|tumblr)\.com$|(^|\.)(bit\.ly|t\.co|tinyurl\.com|share\.google|goo\.gl)$/],
    ['start', 'Encyclopedia: use it to find original sources', /(^|\.)(wikipedia\.org|britannica\.com|worldhistory\.org|encyclopedia\.com)$/],
    ['book', 'Library record: read the book before citing it', /(^|\.)(openlibrary\.org|worldcat\.org|books\.google\.com|goodreads\.com)$/],
    ['strong', 'Journal, archive, museum, university or public body', /(^|\.)(doi\.org|jstor\.org|cambridge\.org|oup\.com|nature\.com|science\.org|wiley\.com|springer\.com|sciencedirect\.com|tandfonline\.com|sagepub\.com|pnas\.org|plos\.org|degruyter\.com|brill\.com|persee\.fr|archive\.org|loc\.gov|unesco\.org|britishmuseum\.org|metmuseum\.org|si\.edu|nhm\.ac\.uk|bl\.uk)$|\.(edu|gov|museum|mil)$|\.(ac|edu|gov|nic)\.[a-z]{2}$/]
  ];
  const LEVEL = Object.freeze({strong:'Strong lead', book:'Read first', start:'Starting point', weak:'Weak', unrated:'Not rated'});
  function reliability(url){
    let host = '';
    try{ const u = new URL(unwrap(url)); if(u.protocol === 'https:' || u.protocol === 'http:') host = u.hostname.toLowerCase(); }catch(e){ /* unrated */ }
    const hit = host && KINDS.find(k => k[2].test(host));
    return hit ? {level:hit[0], why:hit[1]} : {level:'unrated', why:'Check who wrote it and what it is based on'};
  }
  function sources(run, library){
    const t = run.topics[run.chosen]; if(!t) return [];
    const list = [{title:'Wikipedia: ' + t.title, url:t.url}, ...t.books.map(b => ({title:[b.author, b.title, b.year].filter(Boolean).join(', '), url:b.url})),
      ...(library || []).filter(s => s.included && s.url).slice(0, 12).map(s => ({title:s.title, url:s.url, fromLibrary:true})),
      ...confirmed(t).map(l => ({title:[l.check.who, l.check.title, l.check.where, l.check.year].filter(Boolean).join(', '), url:leadUrl(l), check:l.check}))];
    // A source keeps its number for good, so an outline that cites S5 still means the same source later.
    t.ids = t.ids || {}; let next = Math.max(0, ...Object.values(t.ids));
    // Loading the plan also adds a local copy of each lead. Keep the checked
    // record for an exact duplicate without moving its ID or trusting a changed title.
    const records = new Map(list.filter(s => s.check?.status === 'confirmed').map(s => [s.url, s]));
    const seen = new Set(), rated = list.filter(s => !seen.has(s.url) && seen.add(s.url)).map(s => {
      const checked = records.get(s.url);
      // Match before display clipping. A shared 160-character prefix is insufficient.
      const fallback = s.fromLibrary ? {title:clip(s.title, 160), url:s.url} : s;
      const source = checked && checked.title === s.title ? checked : fallback;
      return {id:'S' + (t.ids[s.url] || (t.ids[s.url] = ++next)), ...source, ...reliability(s.url)};
    });
    const order = {strong:1, book:2, start:3, unrated:4, weak:5};
    return rated.sort((a, b) => (a.check ? 0 : order[a.level]) - (b.check ? 0 : order[b.level]) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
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
      c.sound = used.some(s => s.level === 'strong' || s.level === 'book');
      if(!used.length) warnings.push('Chapter ' + (i + 1) + ' has no source yet.');
      else if(used.every(s => ['weak', 'start', 'unrated'].includes(s.level))) warnings.push('Chapter ' + (i + 1) + ' rests only on weak, unrated or starting-point sources.');
    });
    if(o.chapters.length && !o.chapters.some(c => c.sound)) errors.push('Name a credible source for at least one chapter. Wikipedia alone isn’t enough.');
    return {outline:o, sources:list, errors, warnings};
  }
  // notes: the cited notes to hand over, as lines that start with their source number.
  function prompt(run, library, notes = []){
    const t = run.topics[run.chosen], list = sources(run, library);
    if(!t) throw Error('Choose a topic first.');
    return ['Plan an original non-fiction history book about: ' + t.title, '',
      'What was measured (nothing else is known about demand):', ...Object.entries(METRICS).map(([k, m]) => '- ' + m.label + ': ' + (isDone(t.evidence[k]) ? t.evidence[k].detail + ' [' + t.evidence[k].source + ', ' + t.evidence[k].at.slice(0, 10) + ']' : 'not measured')),
      ...NEVER_MEASURED.map(x => '- ' + x + ': not measured'), '', 'Sources you may name, by their number only:', ...list.map(s => s.id + ' = ' + s.title + ' (' + (s.check ? 'record confirmed' : LEVEL[s.level].toLowerCase()) + ')'), '',
      ...(notes.length ? ['Cited notes. Plan the chapters around these, and take no other facts for granted:', ...notes, ''] : []),
      'Rules: write an original angle, structure and title, not a copy of any book above. Do not invent facts, quotes, sources, sales or search figures. Where a chapter needs evidence that is not listed, leave its source part empty.', '',
      'Answer only in this format, with 6 to 12 chapters:', 'Title: ...', 'Subtitle: ...', 'Angle: ...', 'Chapter 1: name | what it covers | S1, S2'].join('\n');
  }

  // Free on-device AI, where the browser has it. No account, key or upload. Never starts a download.
  async function askModel(model, text){
    if(!model || typeof model.availability !== 'function') throw Error('this browser has no built-in AI');
    const ready = await model.availability();
    if(ready !== 'available') throw Error(ready === 'unavailable' ? 'this device can’t run the browser’s built-in AI' : 'the browser’s built-in AI is not downloaded yet');
    const session = await model.create();
    try{
      return String(await session.prompt(text) || '').trim();
    }finally{ if(typeof session.destroy === 'function') session.destroy(); }
  }
  async function askLocalAi(run, library, model, notes){
    const answer = await askModel(model, prompt(run, library, notes));
    if(parseOutline(answer).chapters.length < 5) throw Error('the built-in AI’s answer was not a usable outline');
    return answer;
  }

  // ---- Approval ----
  function stamp(run){
    const text = run.outline.text.replace(/\s+/g, ' ').trim() + '#' + (run.topics[run.chosen]?.title || '');
    let h = 0x811c9dc5; for(let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36) + '.' + text.length;
  }
  function setOutline(run, text, origin){
    // Once the built-in AI drafted it, an edit keeps that on record. Only a draft made without AI, or a blank one, starts afresh.
    const ai = origin === 'built-in AI' || !['notes', 'blank'].includes(origin) && Boolean(run.outline.ai);
    run.outline = {text:String(text).slice(0, 12000), origin, ai, approval:null}; return run;
  }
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
  // current: the week being worked on, which stays even when a wrong clock saved later ones.
  // The newest weeks stay, and so does any older week the user has worked on, because the weekly run
  // adds a week by itself and must not push out an outline.
  function trimWeeks(weeks, current){
    const all = Object.entries(weeks).sort((a, b) => (b[0] === current) - (a[0] === current) || b[0].localeCompare(a[0]));
    const older = all.slice(MAX_WEEKS).filter(([, r]) => r.outline?.text?.trim()), mine = ([, r]) => Boolean(r.outline.approval) || !['notes', 'built-in AI'].includes(r.outline.origin);
    // Outlines the user typed or approved are kept before drafts that DAMPY made by itself.
    const worked = [...older.filter(mine), ...older.filter(x => !mine(x))].slice(0, MAX_KEPT);
    return Object.fromEntries([...all.slice(0, MAX_WEEKS), ...worked]);
  }

  const api = {AREAS, areasFor, subjectProblem, METRICS, NEVER_MEASURED, LEVEL, MAX_WEEKS, HOSTS:[WIKI, VIEWS, BOOKS], NOTE_SOURCES, keyOfLead, leadUrl, notesTarget, newRun, unwrap, leadsFrom, figuresLeft, confirmed, recommend, askModel, stamp, discoverUrl, viewMonths, measure, pending, isDone, rank, reliability, sources, blankOutline, parseOutline, checkOutline, prompt, askLocalAi, setOutline, isApproved, approve, bookPlan, writingBrief, trimWeeks, tooClose};
  root.DampyResearch = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
