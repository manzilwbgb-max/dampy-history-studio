// KDP Select tracker, exclusivity guard and other-store packages. No page access here.
//
// The guard never opens because a date passed. It opens only after the user confirms, for this
// title, that the eBook was never enrolled or that its enrollment has ended, and it closes again
// when anything that confirmation rested on changes.
(function(root){
  'use strict';
  // The renewal rules, verified by Dot on Amazon's help pages. What those pages leave open is listed
  // as open, never filled in.
  const RULES = Object.freeze({
    termDays:90, remindDays:14, verifiedBy:'Dot', verifiedOn:'2026-12-27',
    text:'Each enrollment lasts 90 days and renews by itself for another 90, unless you switch renewal off in KDP before the next renewal.',
    open:'Amazon’s help pages give no time of day for the last day, so don’t leave the change to that day.',
    sources:Object.freeze([{title:'Amazon KDP help page on KDP Select (1)', url:'https://kdp.amazon.com/en_US/help/topic/GD9PMU58BV24QFZ7'}, {title:'Amazon KDP help page on KDP Select (2)', url:'https://kdp.amazon.com/en_US/help/topic/G202173620'}])
  });
  const TERM_DAYS = RULES.termDays;
  const DAY = 86400000;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  // Calendar days as whole numbers, so time zones and daylight saving can't shift a deadline.
  function dayNo(iso){
    if(typeof iso !== 'string' || !DATE_RE.test(iso)) return null;
    const t = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? Math.round(t / DAY) : null;
  }
  const isoDay = n => new Date(n * DAY).toISOString().slice(0, 10);
  const today = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (iso, n) => { const d = dayNo(iso); return d === null ? '' : isoDay(d + n); };
  const titleKey = title => String(title || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 200);

  function blankRecord(title){
    return {title:String(title || '').trim(), status:'unset', start:'', end:'', autoRenew:'unsure', remindDays:RULES.remindDays, endFrom:'', released:null, wide:{}};
  }
  // What a confirmation covers. If any of it changes later, the confirmation no longer applies.
  const basis = r => [titleKey(r.title), r.status, r.status === 'enrolled' ? r.start + '|' + r.end + '|' + r.autoRenew : ''].join('#');

  // With renewal marked as on, a passed end date rolls into the next term by itself. These later
  // terms are worked out, not read from KDP, so they are marked as expected and never open the lock.
  function phase(r, now){
    const t = dayNo(now), first = dayNo(r.start), entered = dayNo(r.end), days = TERM_DAYS;
    if(r.status === 'never') return {id:'never'};
    if(r.status !== 'enrolled') return {id:'unknown'};
    if(first === null || entered === null || entered <= first) return {id:'dates'};
    const renewals = r.autoRenew === 'on' && t > entered ? Math.ceil((t - entered) / days) : 0;
    const start = renewals ? entered + (renewals - 1) * days : first, end = entered + renewals * days;
    const left = end - t;
    const info = {day:t - start, left, start:isoDay(start), end:isoDay(end), renewals, expected:renewals > 0, remindOn:isoDay(end - r.remindDays)};
    if(t < start) return {id:'scheduled', ...info};
    if(t > end) return {id:r.autoRenew === 'off' ? 'over' : 'renewed', ...info};
    return {id:left <= r.remindDays ? 'due' : 'active', ...info};
  }
  const isActive = (r, now) => ['active', 'due', 'renewed'].includes(phase(r, now).id);
  // What is known about being enrolled now. 'confirmed' takes an end date that the user copied from KDP, or
  // confirmed there, and that hasn't passed. A date worked out as day 90, or a renewal that is only expected,
  // is 'estimated'. Doubt goes the other way for the lock: guard() stays shut for both.
  function enrollment(r, now){
    const p = phase(r, now);
    return !isActive(r, now) ? 'none' : ['active', 'due'].includes(p.id) && !p.expected && r.endFrom === 'kdp' ? 'confirmed' : 'estimated';
  }
  const isConfirmed = (r, now) => enrollment(r, now) === 'confirmed';
  const GUESS = 'This date is worked out, not copied from KDP.';

  // Returns the reasons why other-store eBook files must not be made. Empty means allowed.
  // plan: {title, selectInPlan, selectIntent}: the Book plan's and Production's own Select choices.
  function guard(r, now, plan){
    const why = [];
    if(!titleKey(plan.title)) why.push('Give the book a title first.');
    else if(titleKey(r.title) !== titleKey(plan.title)) why.push('No KDP Select answer is saved for this title.');
    const p = phase(r, now);
    if(p.id === 'unknown') why.push('Say whether this eBook has ever been in KDP Select.');
    if(p.id === 'dates') why.push('Enter a valid enrollment start and end date.');
    if(p.id === 'scheduled') why.push('KDP Select starts on ' + r.start + '.');
    if(p.id === 'active' || p.id === 'due') why.push(p.expected ? 'You marked renewal as on, so this eBook is expected to be in KDP Select until ' + p.end + '. If you left, set renewal to Off and enter the real end date.' : 'This eBook is in KDP Select until ' + p.end + '.' + (r.endFrom === 'kdp' ? '' : ' ' + GUESS));
    if(plan.selectInPlan) why.push('Your Book plan still says KDP Select. Untick it there first.');
    if(plan.selectIntent) why.push('Production still includes Select preparation. Untick it there first.');
    if(!why.length && !(r.released && r.released.basis === basis(r))){
      why.push(p.id === 'never' ? 'Confirm that this eBook was never enrolled.' : 'Confirm in your KDP Bookshelf that the enrollment has ended.');
    } else if(!why.length && r.status === 'enrolled' && (dayNo(r.released.on) === null || dayNo(r.released.on) < dayNo(r.end))){
      why.push('Re-confirm in KDP Dashboard on or after ' + r.end + ' that the term ended without auto-renewal.');
    }
    return why;
  }
  // The only way to open the guard. confirmed: the user ticked the statement shown for this title.
  function release(r, now, confirmed){
    const p = phase(r, now);
    if(!confirmed) throw Error('Tick the confirmation first.');
    if(p.id !== 'never' && p.id !== 'over' && p.id !== 'renewed') throw Error('The enrollment has not ended yet, so this can’t be confirmed.');
    return {...r, released:{basis:basis(r), on:now, kind:p.id === 'never' ? 'never' : 'ended'}};
  }

  function reminder(r, now){
    const p = phase(r, now), name = '“' + r.title + '”';
    if(p.id === 'due') return {level:'due', text:name + ': KDP Select ' + (p.expected ? 'is expected to renew on ' : 'ends on ') + p.end + (p.left === 0 ? ' (today).' : ' (' + p.left + ' day' + (p.left === 1 ? '' : 's') + ' left).') +
      (r.autoRenew === 'off' ? ' You marked auto-renewal as off.' : r.autoRenew === 'on' ? ' You marked auto-renewal as on, so another ' + TERM_DAYS + ' days start then unless you switch it off in KDP first.' : ' Check in KDP whether it renews by itself.') + (p.expected || r.endFrom === 'kdp' ? '' : ' ' + GUESS)};
    if(p.id === 'renewed') return {level:'check', text:name + ': the KDP Select end date, ' + r.end + ', has passed and it may have renewed. Check your KDP Bookshelf, then update the dates.'};
    if(p.id === 'over' && !(r.released && r.released.basis === basis(r))) return {level:'check', text:name + ': the KDP Select end date, ' + r.end + ', has passed. Confirm in your KDP Bookshelf before selling the eBook elsewhere.'};
    return null;
  }

  // ---- Calendar file: the reminder that works while DAMPY is closed ----
  const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function icsFold(line){
    // Lines are limited to 75 bytes, counted in UTF-8 and never split inside a character.
    const enc = new TextEncoder(); let out = '', size = 0;
    for(const ch of line){
      const n = enc.encode(ch).length;
      if(size + n > 74){ out += '\r\n '; size = 1; }
      out += ch; size += n;
    }
    return out;
  }
  function calendar(r, now = new Date()){
    const start = dayNo(r.start), end = dayNo(r.end);
    if(r.status !== 'enrolled' || start === null || end === null || end <= start) throw Error('Enter the enrollment dates first.');
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), d = n => isoDay(n).replace(/-/g, '');
    let h = 7; for(const ch of titleKey(r.title)) h = (Math.imul(h, 31) + ch.codePointAt(0)) | 0;
    const uid = (h >>> 0).toString(36);
    // With renewal on, the alerts repeat for the next terms too, about a year ahead.
    const repeat = r.autoRenew === 'on' ? ['RRULE:FREQ=DAILY;INTERVAL=' + TERM_DAYS + ';COUNT=4'] : [];
    const event = (id, day, summary, text) => ['BEGIN:VEVENT', 'UID:dampy-select-' + uid + '-' + r.start + '-' + id + '@dampy.local', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + d(day), 'DTEND;VALUE=DATE:' + d(day + 1), ...repeat, 'SUMMARY:' + icsText(summary), 'DESCRIPTION:' + icsText(text), 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(summary), 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT'];
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DAMPY History Studio//KDP Select reminder//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      ...event('remind', Math.max(start, end - r.remindDays), 'KDP Select: decide on renewal for ' + r.title, (repeat.length ? 'The term ends in ' + r.remindDays + ' days' : 'The enrollment ends on ' + r.end) + '. Open KDP, choose whether it renews, and update DAMPY.' + (r.endFrom === 'kdp' ? '' : ' ' + GUESS)),
      ...event('end', end, 'KDP Select ends: ' + r.title, 'Check in your KDP Bookshelf whether it ended or renewed before selling the eBook in other stores.'),
      'END:VCALENDAR'];
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  // ---- Other stores. Each rule names the store page it was read on. ----
  const STORES = Object.freeze({
    google:{name:'Google Play Books', short:'Google_Play', sources:[
      {title:'Google Play Books: Book file guidelines', url:'https://support.google.com/books/partner/answer/3424254?hl=en', copyDate:'2026-12-06'},
      {title:'Google Play Books: EPUB files', url:'https://support.google.com/books/partner/answer/3316879?hl=en', copyDate:'2026-12-11'},
      {title:'Google Play Books: Add a single book', url:'https://support.google.com/books/partner/answer/3289675?hl=en', copyDate:'2026-10-11'}]},
    kobo:{name:'Kobo', short:'Kobo', sources:[
      {title:'Kobo Writing Life: Details needed for your new eBook', url:'https://kobowritinglife.zendesk.com/hc/en-us/articles/360058975732', copyDate:'2026-12-25'},
      {title:'Kobo EPUB specification', url:'https://github.com/kobolabs/epub-spec', copyDate:'2026-12-16'}]},
    apple:{name:'Apple Books', short:'Apple_Books', sources:[
      {title:'Apple Books: Prepare your book', url:'https://itunespartner.apple.com/books/support/9-prepare-book', copyDate:'2026-12-26'},
      {title:'Apple Books: Metadata', url:'https://itunespartner.apple.com/books/support/12-metadata', copyDate:'2026-12-26'},
      {title:'Apple Books Asset Guide 5.3.1', url:'https://help.apple.com/itc/booksassetguide/en.lproj/static.html', copyDate:'2026-12-26'},
      {title:'Apple Books Formatting and Content Guidelines', url:'https://help.apple.com/itc/applebooksstoreformatting/en.lproj/static.html', copyDate:'2026-12-26'}]}
  });

  function isbn13(v){
    const s = String(v || '').replace(/[\s-]/g, '');
    if(!s) return '';
    if(!/^97[89]\d{10}$/.test(s)) return null;
    const sum = [...s].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? s : null;
  }
  const SELLER_RE = /\b(?:amazon|amzn|kindle\s+unlimited|kindle\s+store|kdp\s+select|kobo|barnes\s*(?:&|and)\s*noble|google\s+play|apple\s+books)\b|\ba\.co\/|\bamzn\.to\b/gi;
  function sellerMentions(text){ return [...new Set((String(text || '').match(SELLER_RE) || []).map(x => x.toLowerCase().replace(/\s+/g, ' ')))]; }

  // m: metadata, book: {text, cover:{width,height,bytes}, images:[{width,height}]}
  function check(store, m, book){
    const errors = [], warnings = [], isbn = isbn13(m.isbn);
    const need = (v, msg) => { if(!String(v || '').trim()) errors.push(msg); };
    need(m.title, 'Add the book title.'); need(m.author, 'Add the author name.'); need(m.language, 'Add the language.');
    need(m.description, 'Add the book description in Production.');
    if(isbn === null) errors.push('The eBook ISBN is not a valid 13-digit ISBN. Correct it or leave it blank.');
    if(isbn && isbn === isbn13(m.printIsbn)) errors.push('The eBook needs its own ISBN, not the print one.');
    if(!book.text.trim()) errors.push('Add the manuscript in Production.');
    const cover = book.cover, shortSide = Math.min(cover.width, cover.height), longSide = Math.max(cover.width, cover.height);
    const sellers = sellerMentions([m.title, m.subtitle, m.description, book.text].join('\n'));
    if(store === 'google'){
      if(shortSide < 640) errors.push('Google needs a cover of at least 640 pixels.');
      if(longSide > 7200) errors.push('Google accepts covers up to 7,200 pixels.');
      if(!isbn) warnings.push('Without an ISBN, choose a Google book ID (GGKEY) when you add the book.');
    }
    if(store === 'kobo'){
      need(m.date, 'Kobo requires a release date.');
      if(cover.bytes > 5 * 1024 * 1024) errors.push('Kobo accepts cover files up to 5 MB.');
      if(/kobo/i.test(m.publisher || '')) errors.push('Kobo doesn’t allow its own name in the publisher name.');
      if(!isbn) warnings.push('Without an ISBN, Kobo assigns its own number.');
      if((m.categories || []).length < 3) warnings.push('Kobo recommends three subject categories.');
    }
    if(store === 'apple'){
      need(m.publisher, 'Apple requires a publisher name. Your own name is fine if you self-publish.');
      need(m.date, 'Apple requires the original publication date.');
      if(shortSide < 1400) errors.push('Apple needs a cover at least 1,400 pixels on its shorter side.');
      if(String(m.description || '').trim().length < 50) errors.push('Apple needs a description of at least 50 characters.');
      if((m.categories || []).length < 2) errors.push('Apple requires a main and a secondary subject category.');
      const biggest = Math.max(0, ...book.images.map(i => i.width * i.height));
      if(biggest > 5.6e6) errors.push('Apple’s limit for a picture inside the book is 5.6 million pixels.');
      else if(biggest > 4e6) warnings.push('One Apple page limits inside pictures to 4 million pixels, another to 5.6 million. Yours is between them.');
      if(sellers.length) errors.push('Apple doesn’t allow a book or its details to promote other sellers. Check: ' + sellers.join(', ') + '.');
      if(m.aiGenerated) warnings.push('Apple asks for AI-generated content to be labelled with the “AI Generated by” role.');
    } else if(sellers.length) warnings.push('The text names a store or seller (' + sellers.join(', ') + '). Check that it belongs in this edition.');
    return {errors, warnings, isbn};
  }

  function fileNames(store, m, isbn){
    // Google reads 10 or 13 digits as an ID and underscores as file roles, so neither is used by chance.
    const slug = String(m.title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/\d{10,}/g, '').replace(/^-+|-+$/g, '').slice(0, 40) || 'dampy-book';
    const base = isbn || slug;
    return {epub:base + '.epub', cover:store === 'google' ? base + '_frontcover.jpg' : store === 'kobo' && isbn ? isbn + '.jpg' : base + '-cover.jpg'};
  }

  // ---- EPUB edits. Reads the uncompressed ZIP that DAMPY itself builds. ----
  function readStoredZip(bytes){
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder(), out = [];
    let p = 0;
    while(p + 30 <= bytes.length && v.getUint32(p, true) === 0x04034b50){
      if(v.getUint16(p + 8, true) !== 0) throw Error('Unexpected compressed file in the EPUB.');
      const size = v.getUint32(p + 18, true), n = v.getUint16(p + 26, true), x = v.getUint16(p + 28, true), at = p + 30 + n + x;
      out.push({name:dec.decode(bytes.subarray(p + 30, p + 30 + n)), data:bytes.slice(at, at + size)});
      p = at + size;
    }
    if(!out.length || out[0].name !== 'mimetype') throw Error('The EPUB could not be read.');
    return out;
  }
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function swap(text, find, put){
    const parts = text.split(find);
    if(parts.length !== 2) throw Error('The EPUB layout changed, so the store edition could not be made.');
    return parts[0] + put + parts[1];
  }
  // Turns the Kindle EPUB into the store edition: a lasting identifier, publisher, date and language,
  // and the cover as the first page (Google needs it in the file, Apple inside the book, Kobo on its own page).
  function adaptEpub(entries, m, isbn){
    const dec = new TextDecoder(), lang = esc(m.language);
    const id = isbn ? 'urn:isbn:' + isbn : m.bookId;
    if(!id) throw Error('The book has no identifier.');
    const files = entries.map(f => {
      if(/\.xhtml$/.test(f.name)) return {...f, data:dec.decode(f.data).replace('xml:lang="en" lang="en"', 'xml:lang="' + lang + '" lang="' + lang + '"')};
      if(f.name !== 'OEBPS/content.opf') return f;
      let opf = dec.decode(f.data);
      const old = opf.match(/<dc:identifier id="bookid">[^<]*<\/dc:identifier>/);
      if(!old) throw Error('The EPUB layout changed, so the store edition could not be made.');
      opf = swap(opf, old[0], '<dc:identifier id="bookid">' + esc(id) + '</dc:identifier>');
      opf = swap(opf, '<dc:language>en</dc:language>', '<dc:language>' + lang + '</dc:language>' +
        (m.publisher ? '<dc:publisher>' + esc(m.publisher) + '</dc:publisher>' : '') + (dayNo(m.date) !== null ? '<dc:date>' + esc(m.date) + '</dc:date>' : ''));
      opf = swap(opf, '<manifest>', '<manifest><item id="coverpage" href="cover.xhtml" media-type="application/xhtml+xml"/>');
      opf = opf.replace(/<spine([^>]*)>/, '<spine$1><itemref idref="coverpage"/>');
      return {...f, data:opf.replace('unique-identifier="bookid" xml:lang="en"', 'unique-identifier="bookid" xml:lang="' + lang + '"')};
    });
    const page = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="' + lang + '" lang="' + lang + '"><head><title>Cover</title><meta charset="utf-8"/></head><body><div style="text-align:center"><img src="cover.jpg" alt="Cover of ' + esc(m.title) + '" style="max-width:100%"/></div></body></html>';
    return [...files, {name:'OEBPS/cover.xhtml', data:page}];
  }

  function metadataText(store, m, checked, names, released){
    const s = STORES[store], line = (k, v) => k + ': ' + (String(v ?? '').trim() || '(blank)');
    return ['DETAILS FOR ' + s.name.toUpperCase(), 'Copy these into the store’s own form. DAMPY has not uploaded anything.', '',
      line('Title', m.title), line('Subtitle', m.subtitle), line('Author', m.author),
      line('Series', [m.series, m.seriesNo].filter(Boolean).join(', number ')), line('Publisher', m.publisher),
      line(store === 'kobo' ? 'Release date' : 'Publication date', m.date), line('Language', m.language),
      line(store === 'google' ? 'Book ID' : 'eBook ISBN', checked.isbn || (store === 'google' ? 'choose a Google book ID (GGKEY)' : store === 'kobo' ? 'leave blank, Kobo assigns one' : 'none')),
      ...(store === 'apple' ? [line('Vendor ID (keep it for the life of the book)', checked.isbn || m.bookId.replace('urn:uuid:', ''))] : []),
      line('Categories', (m.categories || []).join(' | ')), line('Price', m.price), line('Territories you hold rights for', m.territories),
      line('Copy protection (DRM)', m.drm), line('AI-generated content to declare', m.aiGenerated ? m.aiRecorded ? 'yes, DAMPY recorded AI-generated text in this book, and editing doesn’t change that' : 'yes, as you recorded it' : 'none recorded, check before upload'), '',
      'Description:', String(m.description || '').trim(), '',
      'Files: ' + names.epub + ' and ' + names.cover, '',
      ...(checked.warnings.length ? ['Check before upload:', ...checked.warnings.map(w => '- ' + w), ''] : []),
      'KDP Select: you confirmed on ' + released.on + ' that this eBook ' + (released.kind === 'never' ? 'was never enrolled.' : 'is no longer enrolled.'),
      'Run EPUBCheck on the EPUB and read it once in the store’s previewer.', '',
      'Store rules read from:', ...s.sources.map(x => '- ' + x.title + ', copy dated ' + x.copyDate + ': ' + x.url)].join('\r\n');
  }

  const api = {RULES, TERM_DAYS, STORES, dayNo, isoDay, addDays, today, titleKey, blankRecord, basis, phase, enrollment, isConfirmed, isActive, guard, release, reminder, calendar, isbn13, sellerMentions, check, fileNames, readStoredZip, adaptEpub, metadataText};
  root.DampySelect = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
