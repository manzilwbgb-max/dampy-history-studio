// Optional AI for public research topics. SWITCHED OFF, and not connected to anything.
//
// No page loads this file, it names no company, and it holds no address and no key. It is the one door
// that a future adapter would have to go through. Every condition below is checked here, for each question,
// and anything missing, unclear or unverified means "no". See docs/weekly-assistant/ai-interface.md.
(function(root){
  'use strict';
  const RULES = 1, DAY = 86400000;
  const LIMITS = Object.freeze({MAX_PER_DAY:20, SETUP_DAYS:30, MAX_ANSWER:8000, WAIT_MS:60000});
  // The only questions that can be asked. There is no free prompt, so there is no place to put a book's text.
  const KINDS = Object.freeze({
    questions:topic => 'List ten questions that a general reader might ask about this public history subject: ' + topic + '. Give questions only, no answers.',
    angles:topic => 'Suggest five ways to approach this public history subject in a general book: ' + topic + '. One sentence each. State no dates, figures or quotations.',
    search:topic => 'List ten search phrases for finding library and museum sources on this public history subject: ' + topic + '.'
  });
  // Ways to prove that a setup is on a free tier with billing switched off. There is none yet, so the answer is
  // always no. A key can't prove it by itself. Adding one here is a change that the tests and the owner have to see.
  const VERIFIERS = Object.freeze({});
  const REASONS = Object.freeze({
    adapter:'No usable AI service is connected.', off:'AI research is switched off.', 'opt-in':'You haven’t agreed to use this AI service and model.',
    setup:'It isn’t proven that this AI service is free with billing switched off, so nothing is sent.', quota:'The limit for AI questions is used up. Nothing more is sent, and no other service is tried.',
    kind:'Only the listed research questions can be asked. Your own words are never sent.', topic:'Only a public topic from the research list can be sent.', private:'That could be your own title, text or notes, so it isn’t sent.',
    storage:'The question could not be counted on this device, so it isn’t sent.', billing:'The AI service didn’t confirm that this was free, so AI research is now switched off.', model:'Another AI model answered than the one you agreed to, so AI research is now switched off.',
    failed:'The AI service didn’t answer. The question counts toward the limit and isn’t sent again.'
  });
  const isObj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x), only = (o, names) => isObj(o) && Object.keys(o).every(k => names.includes(k));
  const plain = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // One service, one model. A list of models, a second service or a key has no place in it.
  const usable = a => only(a, ['id', 'model', 'send']) && /^[a-z0-9-]{2,40}$/.test(a.id) && typeof a.model === 'string' && a.model.trim() !== '' && typeof a.send === 'function';
  const wikiTitle = url => { const m = /^https:\/\/en\.wikipedia\.org\/wiki\/([^?#]+)$/.exec(String(url)); try{ return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : ''; }catch(e){ return ''; } };

  // store: {read() → record or null, write(record) → true once it is saved}. context() → {topics:[{title, url}], titles:[…], text:'…', notes:'…'}.
  function open({adapter, store, context, now = Date.now}){
    const it = usable(adapter) ? Object.freeze({...adapter}) : null; let shut = '';
    const read = () => { try{ const r = store.read(); return isObj(r) && r.v === 1 ? r : null; }catch(e){ return null; } }, write = r => { try{ return store.write(r) === true; }catch(e){ return false; } };
    const today = () => Math.floor(now() / DAY);
    const used = r => isObj(r.used) && Number.isInteger(r.used.day) && Number.isInteger(r.used.count) && r.used.count >= 0 ? r.used : null;
    // A clock set back doesn't give new questions: a count for a later day still stands.
    const spent = r => { const u = used(r); return !u ? r.used === undefined ? 0 : Infinity : u.day >= today() ? u.count : 0; };
    async function verified(r){
      const s = r.setup, at = Date.parse(s?.checkedAt), age = now() - at;
      if(!isObj(s) || s.provider !== it.id || s.model !== it.model || !(age >= 0 && age <= LIMITS.SETUP_DAYS * DAY) || !Object.hasOwn(VERIFIERS, s.method)) return false;
      try{ const x = await VERIFIERS[s.method](Object.freeze({...s})); return isObj(x) && x.freeTier === true && x.billing === 'disabled' && x.provider === it.id && x.model === it.model; }catch(e){ return false; }
    }
    function allowed(r){
      if(!it) return 'adapter'; if(shut) return shut; if(!r || r.on !== true) return 'off';
      const o = r.optIn; if(!isObj(o) || o.rules !== RULES || o.provider !== it.id || o.model !== it.model || !Number.isFinite(Date.parse(o.at))) return 'opt-in';
      return '';
    }
    const room = r => Number.isInteger(r.perDay) && r.perDay >= 1 && r.perDay <= LIMITS.MAX_PER_DAY && spent(r) < r.perDay;
    async function status(){ const r = read(), no = allowed(r) || (await verified(r) ? '' : 'setup') || (room(r) ? '' : 'quota'); return {ready:!no, reason:no, message:REASONS[no] || ''}; }
    // The words that are sent come from the public list, never from what was typed.
    function question(q){
      if(!only(q, ['kind', 'topic']) || !Object.hasOwn(KINDS, q.kind)) return {no:'kind'};
      let c; try{ c = context(); }catch(e){ return {no:'private'}; }
      const check = root.DampyResearch?.subjectProblem;
      if(typeof check !== 'function' || !isObj(c) || !Array.isArray(c.titles) || typeof c.text !== 'string' || typeof c.notes !== 'string') return {no:'private'};
      if(typeof q.topic !== 'string' || !plain(q.topic)) return {no:'topic'};
      if(check(q.topic, {titles:c.titles, text:c.text + '\n' + c.notes})) return {no:'private'};
      const areas = root.DampyResearch.AREAS || [], articles = (Array.isArray(c.topics) ? c.topics : []).filter(t => t?.title && wikiTitle(t.url) === t.title).map(t => t.title);
      const topic = [...areas, ...articles].find(t => plain(t) === plain(q.topic));
      return topic ? {prompt:KINDS[q.kind](topic), topic} : {no:'topic'};
    }
    // Switches everything off and forgets the agreement, also when that can't be saved.
    function close(why){ shut = why; const r = read(); if(r) write({...r, on:false, optIn:null, setup:null, stopped:why}); return why; }
    async function ask(q){
      const no = (reason, sent = false) => ({ok:false, reason, message:REASONS[reason], sent});
      let r = read(); const first = allowed(r) || (await verified(r) ? '' : 'setup'); if(first) return no(first);
      const x = question(q); if(x.no) return no(x.no);
      // Read again, since another window may have used the last question. It is counted and saved before it is sent.
      r = read(); const again = allowed(r); if(again) return no(again); if(!room(r)) return no('quota');
      const count = spent(r) + 1; if(!write({...r, used:{day:Math.max(today(), used(r)?.day ?? 0), count}})) return no('storage');
      let a, timer; const stop = new AbortController();
      try{ a = await Promise.race([Promise.resolve(it.send(Object.freeze({model:it.model, prompt:x.prompt, maxAnswer:LIMITS.MAX_ANSWER, signal:stop.signal}))), new Promise((_, bad) => { timer = setTimeout(() => { stop.abort(); bad(Error('time')); }, LIMITS.WAIT_MS); })]); }
      catch(e){ a = {error:true, status:e?.status}; }finally{ clearTimeout(timer); }
      if(a?.status === 402) return no(close('billing'), true);
      if(a?.status === 429){ const s = read(); shut = 'quota'; if(s) write({...s, used:{day:Math.max(today(), used(s)?.day ?? 0), count:LIMITS.MAX_PER_DAY}}); return no('quota', true); }
      if(!isObj(a) || a.error) return no('failed', true);
      if(a.billed !== false) return no(close('billing'), true);
      if(a.model !== it.model) return no(close('model'), true);
      if(typeof a.text !== 'string' || !a.text.trim()) return no('failed', true);
      return {ok:true, sent:true, text:a.text.slice(0, LIMITS.MAX_ANSWER), topic:x.topic, checked:false, origin:{kind:'ai', tool:it.id, model:it.model, at:new Date(now()).toISOString()}};
    }
    return Object.freeze({status, ask, turnOff:() => { close('off'); }});
  }
  const api = Object.freeze({RULES, LIMITS, KINDS:Object.freeze(Object.keys(KINDS)), REASONS, open});
  if(typeof module !== 'undefined' && module.exports) module.exports = api; else root.DampyAi = api;
})(typeof window !== 'undefined' ? window : globalThis);
