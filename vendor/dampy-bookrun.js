// Chapter-by-chapter writing from an approved outline, with a checkpoint after every part.
// No page access and no network here: the on-device AI, saving and the approval check are passed in.
//
// A part is written once, saved at once and never written again on resume. Nothing is written
// without the approved outline, a credible source and the author's notes for that chapter. Names,
// numbers and quotes that aren't in those notes are listed, and the book can't be put together
// until the author has dealt with them. That check can't tell whether a sentence is true.
(function(root){
  'use strict';
  const PARTS = Object.freeze(['opening', 'middle', 'closing']);
  const MIN_PART = 200, MAX_PART = 9000, MAX_NOTES = 12000, MAX_TEXT = 60000;
  const clean = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);
  const keyOf = c => JSON.stringify([c.name, c.about, c.sources.map(s => s.url)]);

  // plan: {outline, sources, stamp, topic, week, extra} from the approved outline. extra: cited notes per chapter. old: an earlier run.
  function start(plan, at, old){
    const chapters = plan.outline.chapters.map((c, n) => {
      const sources = plan.sources.filter(s => c.sources.includes(s.id)).map(s => ({id:s.id, title:s.title, url:s.url, level:s.level, confirmed:s.check?.status === 'confirmed'}));
      const next = {name:c.name, about:c.about, sources, notes:[plan.extra?.[n], ...plan.sources.filter(s => c.sources.includes(s.id) && s.check?.abstract).map(s => s.id + ': ' + s.check.abstract)].filter(Boolean).join('\n\n').slice(0, MAX_NOTES), parts:[], text:'', origin:'', cleared:[], at:''};
      // Work on a chapter whose plan hasn't changed is carried over, whatever its number is now.
      const same = old?.chapters.find(x => keyOf(x) === keyOf(next));
      return same ? {...next, notes:same.notes || next.notes, parts:same.parts, text:same.text, origin:same.origin, cleared:same.cleared, at:same.at} : next;
    });
    return {v:1, title:plan.outline.title, subtitle:plan.outline.subtitle, angle:plan.outline.angle, topic:plan.topic, week:plan.week, stamp:plan.stamp, startedAt:old?.startedAt || at, updatedAt:at, problem:'', chapters};
  }
  // Drafts that a changed outline would drop, so the screen can ask first.
  function dropped(plan, old){
    if(!old) return [];
    const kept = new Set(start(plan, '', old).chapters.map(keyOf));
    return old.chapters.filter(c => draft(c) && !kept.has(keyOf(c))).map(c => c.name);
  }

  const draft = c => c.text || c.parts.map(p => p.text).filter(Boolean).join('\n\n');
  const sound = c => c.sources.some(s => s.level === 'strong' || s.level === 'book');
  function status(c){
    if(c.text.trim() || c.parts.length >= PARTS.length) return 'done';
    if(!sound(c)) return 'source';
    if(!c.notes.trim()) return 'notes';
    return c.parts.length ? 'partial' : 'todo';
  }
  function next(run){
    const i = run.chapters.findIndex(c => ['todo', 'partial'].includes(status(c)));
    return i < 0 ? null : {chapter:i, part:run.chapters[i].parts.length};
  }

  function brief(run, i){
    const c = run.chapters[i];
    return ['Book: ' + run.title + (run.subtitle ? ' (' + run.subtitle + ')' : ''), 'Angle: ' + run.angle, 'Chapter ' + (i + 1) + ' of ' + run.chapters.length + ': ' + c.name, 'It covers: ' + c.about, '',
      'NOTES. These are the only facts you may use:', c.notes.trim() || '(none yet)', '',
      'Rules: use no fact, name, date, number or quotation that is not in the notes. If something is needed and missing, write [needs a source]. Write original prose in your own words, with no headings and no lists.'].join('\n');
  }
  function partPrompt(run, i, p){
    const before = draft(run.chapters[i]).trim();
    return [brief(run, i), '', 'Write only the ' + PARTS[p] + ' of this chapter, 250 to 450 words.',
      before ? 'It continues straight on from this text. Do not repeat any of it:\n…' + before.slice(-900) : 'Start with a concrete scene from the notes.'].join('\n');
  }
  const chapterPrompt = (run, i) => brief(run, i) + '\n\nWrite the whole chapter, 800 to 1,400 words.';

  const plain = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const sentences = s => String(s).split(/(?<=[.!?।])\s+/).map(plain).filter(x => x.length > 30);
  // Share of a new part's sentences that the book already has.
  function repeated(text, run){
    const old = new Set(run.chapters.flatMap(c => sentences(draft(c)))), now = sentences(text);
    return now.length ? (now.filter(s => old.has(s)).length + (now.length - new Set(now).size)) / now.length : 0;
  }
  // Whole sentences taken over word for word from the notes, which quote other people's text.
  function copied(run, i){
    const c = run.chapters[i], old = new Set(sentences(c.notes.replace(/^S\d+: /gm, '').replace(/ \(Wikipedia’s wording[^)]*\)/g, '')));
    return draft(c).split(/(?<=[.!?।])\s+/).filter(s => plain(s).split(' ').length >= 8 && old.has(plain(s))).map(s => 'Same words as your notes: ' + (s.length > 90 ? s.slice(0, 88) + '…' : s));
  }
  // Names, numbers and quotes in a draft that the notes and the outline don't contain.
  function unsupported(run, i){
    const c = run.chapters[i], text = draft(c), known = [run.title, run.subtitle, run.angle, run.topic, c.name, c.about, c.notes, ...c.sources.map(s => s.title)].join('\n');
    const digits = s => s.replace(/[,\s]/g, ''), numbers = new Set((known.match(/\d[\d,.]*\d|\d/g) || []).map(digits)), low = ' ' + plain(known) + ' ', out = [];
    if(/\[[^\]]*\]/.test(text)) out.push(...text.match(/\[[^\]]*\]/g));
    for(const n of text.match(/\d[\d,.]*\d|\d/g) || []) if(!numbers.has(digits(n))) out.push(n);
    for(const q of text.match(/[“"][^”"\n]{12,}[”"]/g) || []) if(!low.includes(' ' + plain(q) + ' ')) out.push(q.length > 90 ? q.slice(0, 88) + '…”' : q);
    // A capital letter inside a sentence is taken as a name.
    for(const m of text.matchAll(/(?<=[\p{Ll}\p{N},;:]\s)\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)*/gu)) if(!/^I['’]/.test(m[0]) && !low.includes(' ' + plain(m[0]) + ' ')) out.push(m[0]);
    out.push(...copied(run, i));
    return [...new Set(out)].filter(x => !c.cleared.includes(x)).slice(0, 30);
  }

  // Runs or resumes. env: {approved(run) -> bool, ask(text), save(run) -> false when it wasn't saved, now()}
  async function write(run, env){
    const stop = text => { run.problem = text; run.updatedAt = env.now(); env.save(run); return run; };
    run.problem = '';
    for(let at = next(run); at; at = next(run)){
      if(!env.approved(run)) return stop('The outline isn’t approved any more, so writing stopped. Every finished part is kept.');
      const c = run.chapters[at.chapter], where = 'chapter ' + (at.chapter + 1) + ', ' + PARTS[at.part];
      let text = '';
      try{ text = clean(await env.ask(partPrompt(run, at.chapter, at.part)), MAX_PART); }
      catch(e){ return stop('Writing stopped at ' + where + ': ' + (/quota/i.test(e.name + e.message) ? 'the free AI’s limit is used up for now' : e.message) + '. Nothing was filled in, and resuming carries on from there.'); }
      if(!env.approved(run)) return stop('The outline changed while ' + where + ' was being written, so that part was not used.');
      if(text.length < MIN_PART) return stop('Writing stopped at ' + where + ': the AI gave no usable text. Nothing was filled in.');
      if(repeated(text, run) > 0.2) return stop('Writing stopped at ' + where + ': the AI repeated text the book already has, so that part was not used.');
      c.parts.push({text, at:env.now()}); c.origin = 'built-in AI'; c.at = env.now(); run.updatedAt = env.now();
      if(env.save(run) === false){
        // Without a saved copy there is no checkpoint, so don't go on as if there were one.
        c.parts.pop(); run.problem = 'Writing stopped at ' + where + ' because it could not be saved on this device. Earlier parts are safe.'; return run;
      }
      if(env.stopped && env.stopped() && next(run)) return stop('You stopped after ' + where + '. Resuming carries on with the next part.');
    }
    run.updatedAt = env.now(); env.save(run);
    return run;
  }

  function setText(run, i, text, at){
    const c = run.chapters[i], value = clean(text, MAX_TEXT); c.at = at;
    // Editing a half-written chapter keeps its place, so the parts still to come are written.
    if(value && !c.text && c.parts.length && c.parts.length < PARTS.length){ c.parts = c.parts.map((p, k) => ({...p, text:k ? '' : value})); return run; }
    c.text = value; if(!value) c.parts = []; c.origin = value ? 'you' : '';
    return run;
  }
  function setNotes(run, i, notes){ run.chapters[i].notes = String(notes).slice(0, MAX_NOTES); return run; }
  function clearFlags(run, i){ run.chapters[i].cleared = [...new Set([...run.chapters[i].cleared, ...unsupported(run, i).filter(x => !x.startsWith('['))])].slice(-200); return run; }

  function problems(run){
    return run.chapters.flatMap((c, i) => {
      const n = 'Chapter ' + (i + 1) + ' ', s = status(c), left = s === 'done' ? unsupported(run, i) : [];
      return s === 'source' ? [n + 'has no credible source.'] : s === 'notes' ? [n + 'has no notes to write from.'] : s !== 'done' ? [n + 'isn’t finished.'] : left.length ? [n + 'has ' + left.length + ' item' + (left.length === 1 ? '' : 's') + ' to check against your sources.'] : [];
    });
  }
  // The manuscript and its source lines in the form Production reads.
  function assemble(run){
    const bad = problems(run); if(bad.length) throw Error(bad[0]);
    const line = s => s.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
    return {manuscript:run.chapters.map((c, i) => 'Chapter ' + (i + 1) + ': ' + line(c.name).slice(0, 90) + '\n\n' + draft(c).replace(/^#+\s*/gm, '')).join('\n\n'),
      references:run.chapters.flatMap((c, i) => c.sources.filter(s => /^https:\/\//.test(s.url) && line(s.title).length >= 6).map(s => (i + 1) + ' | ' + line(s.title) + ' | ' + s.url)).join('\n')};
  }

  function restore(x){
    if(!x || typeof x !== 'object' || !Array.isArray(x.chapters) || typeof x.title !== 'string') throw Error('Unreadable saved data.');
    const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
    return {v:1, title:str(x.title, 300), subtitle:str(x.subtitle, 300), angle:str(x.angle, 300), topic:str(x.topic, 200), week:str(x.week, 10), stamp:str(x.stamp, 40), startedAt:str(x.startedAt, 40), updatedAt:str(x.updatedAt, 40), problem:str(x.problem, 400),
      chapters:x.chapters.slice(0, 60).filter(c => c && typeof c === 'object').map(c => ({name:str(c.name, 160), about:str(c.about, 600), notes:str(c.notes, MAX_NOTES), text:str(c.text, MAX_TEXT), origin:str(c.origin, 20), at:str(c.at, 40),
        sources:(Array.isArray(c.sources) ? c.sources : []).filter(s => s && typeof s.url === 'string').map(s => ({id:str(s.id, 6), title:str(s.title, 500), url:s.url.slice(0, 500), level:str(s.level, 10), confirmed:s.confirmed === true})),
        cleared:(Array.isArray(c.cleared) ? c.cleared : []).filter(v => typeof v === 'string').slice(-200),
        parts:(Array.isArray(c.parts) ? c.parts : []).filter(p => p && typeof p.text === 'string').slice(0, PARTS.length).map(p => ({text:p.text.slice(0, MAX_TEXT), at:str(p.at, 40)}))}))};
  }

  const api = {PARTS, start, dropped, draft, status, next, partPrompt, chapterPrompt, repeated, unsupported, write, setText, setNotes, clearFlags, problems, assemble, restore};
  root.DampyBookRun = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
