// Checks a picture before the browser decodes it.
//
// A small file can hold a huge picture: decoding takes 4 bytes for every pixel, whatever the file weighs.
// So the size in pixels is read from the file's own header first, and a picture that would need too much
// memory is refused before anything is decoded. An SVG is added up over every picture inside it. One that
// fits is drawn once at a bounded size, and only that PNG goes on. The SVG itself is never changed.
(function(root){
  'use strict';
  const MB = 1024 * 1024;
  // MAX_PIXELS: 64 million take 256 MB. That holds a 64-megapixel photo and a 10,000 × 6,250 cover. It counts for one
  // picture, and for all pictures inside one SVG together, because a browser opens those at the same time.
  // MAX_FILE and MAX_EDGE are the limits that the Android app already has for pictures in a review book.
  // MAX_OUT is the long edge that A+ pictures already get. MAX_TOTAL is for everything held for one book.
  const LIMITS = Object.freeze({MAX_FILE:32 * MB, MAX_PIXELS:64e6, MAX_EDGE:16384, MAX_OUT:3000, MAX_TOTAL:256 * MB, MAX_NODES:50000, MAX_DRAWN:200000, MAX_INSIDE:200, DRAW_MS:20000});
  const mp = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' megapixels', mem = n => Math.round(n * 4 / MB) + ' MB', by = p => p.width.toLocaleString('en') + ' × ' + p.height.toLocaleString('en');
  const text = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));

  // {type, width, height} from the header, or null when it isn't a PNG, JPEG, WebP or GIF. Nothing is decoded.
  function measure(b){
    const u16 = i => b[i] << 8 | b[i + 1], le = (i, n) => { let v = 0; for(let k = n - 1; k >= 0; k--) v = v * 256 + b[i + k]; return v; };
    if(b.length >= 24 && b[0] === 0x89 && text(b, 1, 3) === 'PNG' && text(b, 12, 4) === 'IHDR') return {type:'png', width:u16(16) * 65536 + u16(18), height:u16(20) * 65536 + u16(22)};
    if(b.length >= 10 && text(b, 0, 4) === 'GIF8') return {type:'gif', width:le(6, 2), height:le(8, 2)};
    if(b.length >= 30 && text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP'){
      // The canvas and every frame chunk count, so a small canvas can't hide a large frame.
      let width = 0, height = 0;
      for(let i = 12; i + 18 <= b.length;){
        const kind = text(b, i, 4), size = le(i + 4, 4), d = i + 8;
        if(kind === 'VP8X' && d + 10 <= b.length){ width = Math.max(width, le(d + 4, 3) + 1); height = Math.max(height, le(d + 7, 3) + 1); }
        if(kind === 'VP8 '){ width = Math.max(width, le(d + 6, 2) & 16383); height = Math.max(height, le(d + 8, 2) & 16383); }
        if(kind === 'VP8L'){ const v = le(d + 1, 4); width = Math.max(width, v % 16384 + 1); height = Math.max(height, Math.floor(v / 16384) % 16384 + 1); }
        i = d + size + size % 2;
      }
      return width && height ? {type:'webp', width, height} : null;
    }
    if(b[0] === 0xFF && b[1] === 0xD8){
      let width = 0, height = 0;
      for(let i = 2; i + 9 < b.length;){
        if(b[i] !== 0xFF){ i++; continue; }
        const m = b[i + 1]; if(m === 0xFF){ i++; continue; } if(m === 0 || m === 1 || m >= 0xD0 && m <= 0xD8){ i += 2; continue; } if(m === 0xD9) break;
        if(m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)){ height = Math.max(height, u16(i + 5)); width = Math.max(width, u16(i + 7)); }
        i += 2 + Math.max(2, u16(i + 2));
      }
      return width && height ? {type:'jpeg', width, height} : null;
    }
    return null;
  }
  function tooLarge(p, what){
    if(!p.width || !p.height) return what + ' has an invalid size.';
    if(p.width > LIMITS.MAX_EDGE || p.height > LIMITS.MAX_EDGE) return what + ' is ' + by(p) + ' pixels. DAMPY opens up to ' + LIMITS.MAX_EDGE.toLocaleString('en') + ' on one side.';
    return p.width * p.height > LIMITS.MAX_PIXELS ? what + ' is ' + by(p) + ' pixels (' + mp(p.width * p.height) + ') and would need about ' + mem(p.width * p.height) + ' of memory. DAMPY opens up to ' + mp(LIMITS.MAX_PIXELS) + '.' : '';
  }

  // ---------- SVG ----------
  const looksSvg = b => /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg|<(?:[\w-]+:)?svg[\s>])/i.test(new TextDecoder().decode(b.subarray(0, 4096)).replace(/^\uFEFF/, ''));
  function dataBytes(url){
    const m = /^data:([^,]*?)(;base64)?,([\s\S]*)$/i.exec(url); if(!m) return null;
    try{ return Uint8Array.from(m[2] ? atob(m[3].replace(/\s+/g, '').replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))) : unescape(m[3]), c => c.charCodeAt(0)); }catch(e){ return null; }
  }
  // Reads an SVG as plain XML, which loads and runs nothing. {doc, width, height, inside, pixels} or an Error in words.
  function readSvg(source){
    // Strip only the exact inert SVG 1.1 declaration. Never resolve a DTD.
    source = source.replace('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">', '');
    if(/<!ENTITY|<!DOCTYPE/i.test(source)) throw Error('This SVG has a document type or defines its own entities, which can grow without limit. Save it again as a plain SVG or a PNG.');
    const doc = new root.DOMParser().parseFromString(source, 'image/svg+xml'), top = doc.documentElement, all = [...doc.getElementsByTagName('*')];
    if(!top || top.localName !== 'svg' || all.some(e => e.localName === 'parsererror')) throw Error('This SVG can’t be read.');
    if(all.length > LIMITS.MAX_NODES) throw Error('This SVG has more than ' + LIMITS.MAX_NODES.toLocaleString('en') + ' parts. Export it as a PNG first.');
    const inside = [], ids = new Map(all.filter(e => e.id).map(e => [e.id, e]));
    const link = e => e.getAttribute('href') ?? e.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
    const add = url => {
      const u = url.trim(); if(!u || u[0] === '#') return;
      if(!/^data:/i.test(u)) throw Error('This SVG needs a file from somewhere else, so it would come out incomplete. Export it as a PNG first.');
      const b = dataBytes(u), p = b && measure(b); if(!p) throw Error('This SVG holds a picture whose size can’t be read. Export it as a PNG first.');
      if(inside.length >= LIMITS.MAX_INSIDE) throw Error('This SVG holds more than ' + LIMITS.MAX_INSIDE + ' pictures. Export it as a PNG first.');
      inside.push(p);
    };
    for(const e of all){
      if(['script', 'foreignObject', 'iframe', 'audio', 'video'].includes(e.localName) || [...e.attributes].some(a => /^on/i.test(a.name))) throw Error('This SVG holds a script or a web page. Export it as a PNG first.');
      if(['image', 'feImage'].includes(e.localName)) add(link(e));
      if(e.localName === 'use' && link(e) && link(e).trim()[0] !== '#') throw Error('This SVG needs a file from somewhere else, so it would come out incomplete. Export it as a PNG first.');
      const css = e.localName === 'style' ? e.textContent : [...e.attributes].filter(a => a.localName !== 'href').map(a => a.value).join('\n');
      if(/@import/i.test(css)) throw Error('This SVG needs a file from somewhere else, so it would come out incomplete. Export it as a PNG first.');
      for(const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)){ const u = (m[1] ?? m[2] ?? m[3]).trim(); if(!/^data:(?:font|application)\//i.test(u)) add(u); }
    }
    // A part that repeats a part that repeats a part can draw millions of shapes from a few lines.
    const drawn = new Map(), count = e => {
      if(drawn.has(e)){ if(drawn.get(e) < 0) throw Error('This SVG repeats itself in a circle.'); return drawn.get(e); }
      drawn.set(e, -1); let n = 1; for(const c of e.children) n += count(c);
      const to = e.localName === 'use' && ids.get(link(e).trim().slice(1)); if(to) n += count(to);
      drawn.set(e, n); return n;
    };
    if(count(top) > LIMITS.MAX_DRAWN) throw Error('This SVG repeats its parts too many times to draw safely. Export it as a PNG first.');
    const num = v => /^\s*\d*\.?\d+(?:px|pt|pc|mm|cm|in)?\s*$/i.test(v || '') ? parseFloat(v) : 0, box = (top.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const width = box.length === 4 && box[2] > 0 ? box[2] : num(top.getAttribute('width')), height = box.length === 4 && box[3] > 0 ? box[3] : num(top.getAttribute('height'));
    if(!(width > 0 && height > 0 && Number.isFinite(width / height))) throw Error('This SVG doesn’t say how large it is. Export it as a PNG first.');
    const pixels = inside.reduce((n, p) => n + p.width * p.height, 0), advice = ' Import the PNG made from this SVG instead. The SVG stays as it is.';
    for(const [i, p] of inside.entries()){ const bad = tooLarge(p, inside.length === 1 ? 'The picture inside this SVG' : 'Picture ' + (i + 1) + ' of ' + inside.length + ' inside this SVG'); if(bad) throw Error((inside.length > 1 ? 'The ' + inside.length + ' pictures inside this SVG have ' + mp(pixels) + ' together (about ' + mem(pixels) + ' of memory). ' : '') + bad + advice); }
    if(pixels > LIMITS.MAX_PIXELS) throw Error('The ' + inside.length + ' pictures inside this SVG have ' + mp(pixels) + ' together and would need about ' + mem(pixels) + ' of memory. DAMPY opens up to ' + mp(LIMITS.MAX_PIXELS) + '.' + advice);
    return {doc, width, height, inside, pixels};
  }
  // The size of the PNG: the long edge is always MAX_OUT, because an SVG has no pixels of its own to lose.
  function outSize(w, h){ const s = LIMITS.MAX_OUT / Math.max(w, h); return {width:Math.max(1, Math.round(w * s)), height:Math.max(1, Math.round(h * s))}; }
  // A checked SVG as PNG bytes. The size comes from here and not from the file.
  async function drawSvg(svg){
    const size = outSize(svg.width, svg.height), copy = svg.doc.cloneNode(true).documentElement;
    if(!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', '0 0 ' + svg.width + ' ' + svg.height);
    copy.setAttribute('width', size.width); copy.setAttribute('height', size.height);
    const url = URL.createObjectURL(new Blob([new root.XMLSerializer().serializeToString(copy)], {type:'image/svg+xml'})), canvas = root.document.createElement('canvas'), im = new root.Image();
    let timer;
    try{
      await Promise.race([new Promise((yes, no) => { im.onload = yes; im.onerror = () => no(Error('This SVG can’t be drawn. Export it as a PNG first.')); im.src = url; }), new Promise((_, no) => { timer = setTimeout(() => no(Error('This SVG takes too long to draw. Export it as a PNG first.')), LIMITS.DRAW_MS); })]);
      canvas.width = size.width; canvas.height = size.height; const c = canvas.getContext('2d'); if(!c) throw Error('This device can’t draw pictures right now.');
      c.drawImage(im, 0, 0, size.width, size.height);
      const blob = await new Promise(yes => canvas.toBlob(yes, 'image/png')); if(!blob) throw Error('This device has too little memory to draw this SVG.');
      return {blob, ...size};
    }finally{ clearTimeout(timer); im.src = ''; URL.revokeObjectURL(url); canvas.width = canvas.height = 0; }
  }

  // One chosen file: a copy of exactly the checked bytes when it is safe, or the PNG made from an SVG. Throws the reason in words.
  async function prepare(file, draw = drawSvg){
    if(file.size > LIMITS.MAX_FILE) throw Error('The file is ' + Math.ceil(file.size / MB) + ' MB. DAMPY opens pictures up to ' + LIMITS.MAX_FILE / MB + ' MB.');
    const b = new Uint8Array(await file.arrayBuffer()), p = measure(b);
    if(p){
      const bad = tooLarge(p, 'This picture'); if(bad) throw Error(bad + ' Save a smaller copy and import that. The original stays as it is.');
      // The checked bytes go on, not the file. The file on the device could change after the check.
      return {file:new root.File([b], file.name, {type:file.type, lastModified:file.lastModified}), ...p};
    }
    if(!looksSvg(b)) throw Error('This isn’t a JPG, PNG, WebP or SVG picture that DAMPY can check.');
    const svg = readSvg(new TextDecoder('utf-8', {fatal:false}).decode(b)), png = await draw(svg);
    if(!root.crypto?.subtle) throw Error('This device can’t record which SVG the picture came from.');
    const sha256 = [...new Uint8Array(await root.crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
    // The name says which exact SVG this PNG was made from, and it is saved and exported with the picture.
    return {file:new root.File([png.blob], file.name.replace(/\.svg$/i, '') + '.svg-' + sha256.slice(0, 8) + '.png', {type:'image/png'}), type:'png', width:png.width, height:png.height, from:{name:file.name, sha256, inside:svg.inside.length, pixels:svg.pixels}};
  }

  // ---------- Pictures in a saved workspace ----------
  // The first picture that must not be opened, in words, or ''. Reads headers only. {cover, aplusAssets:[{name, data}]}
  function problem(draft){
    const list = [['The cover', draft?.cover], ...(Array.isArray(draft?.aplusAssets) ? draft.aplusAssets : []).map((a, i) => ['A+ picture ' + (i + 1) + (a?.name ? ' (' + String(a.name).slice(0, 60) + ')' : ''), a?.data]), ...(Array.isArray(draft?.plateAssets)?draft.plateAssets:[]).map((a,i)=>['Interior plate '+(i+1),a?.data])];
    let total = 0;
    for(const [what, url] of list){
      if(url == null || url === '') continue;
      const b = dataBytes(String(url)), p = b && measure(b);
      if(!p) return what + ' has a size that can’t be read.';
      if(b.length > LIMITS.MAX_FILE) return what + ' is ' + Math.ceil(b.length / MB) + ' MB. DAMPY opens pictures up to ' + LIMITS.MAX_FILE / MB + ' MB.';
      const bad = tooLarge(p, what); if(bad) return bad;
      if((total += b.length) > LIMITS.MAX_TOTAL) return 'The pictures are more than ' + LIMITS.MAX_TOTAL / MB + ' MB together.';
    }
    return '';
  }
  // A listener ahead of the backup's own reader. A refused file never reaches it, so nothing can be half restored.
  function guardBackup(doc, env){
    const passing = new WeakSet(); let queue = Promise.resolve(), choice = 0;
    const say = t => { const s = doc.getElementById('backupStatus'); if(s) s.textContent = t; };
    doc.addEventListener('change', e => {
      const field = e.target; if(field?.id !== 'backupImport' || passing.has(e)) return;
      const file = field.files?.[0]; if(!file) return;
      // Even a choice refused by the outer size limit supersedes a slow picture check.
      const current = ++choice;
      if(file.size > 80 * MB) return;
      e.stopImmediatePropagation();
      doc.getElementById('backupCancel')?.click();
      say('Checking the pictures in this backup…');
      queue = queue.then(async () => {
        if(current !== choice) return;
        const b = new Uint8Array(await file.arrayBuffer()); let draft = null;
        if(current !== choice) return;
        try{ draft = JSON.parse(new TextDecoder().decode(b))?.draft; }catch(err){ /* its own reader says what is wrong with the file */ }
        const bad = draft && typeof draft === 'object' ? problem(draft) : '';
        if(bad){ field.value = ''; say(bad + ' This backup was not restored. Nothing was changed.'); return; }
        say(''); const again = new root.Event('change', {bubbles:true}); passing.add(again);
        try{ Object.defineProperty(field, 'files', {value:[new root.File([b], file.name, {type:file.type})], configurable:true}); field.dispatchEvent(again); }finally{ delete field.files; }
      }).catch(err => { if(current !== choice) return; field.value = ''; say((err instanceof RangeError ? 'This device has too little memory to check this backup.' : 'The file could not be read. Choose it again.') + ' Nothing was changed.'); });
    }, true);
    // Said when the backup is made, while the picture can still be replaced.
    doc.addEventListener('click', e => {
      if(e.target?.closest?.('#backupExport') && !env.pending()) setTimeout(() => { const bad = problem(env.workspace()), s = doc.getElementById('backupStatus'); if(bad && s) s.textContent += ' ' + bad + ' DAMPY will refuse to restore this backup, so replace that picture and make a new one.'; });
    });
    return {idle:() => queue};
  }

  // ---------- Who made the cover picture ----------
  // Typed in by the person, never read from the file: a file's own record can name someone else.
  const COVER = Object.freeze({authentic:['creator', 'licence', 'source'], original:['creator'], ai:['creator']}), NAMES = {origin:'where the picture comes from', creator:'creator', licence:'licence', source:'source'};
  function coverCredit(c){
    const v = k => { const s = String(c[k] ?? '').replace(/\s+/g, ' ').trim(); return /^(?:unknown|not known|n\/?a|none|tbd|todo|\?+|-+|\.+)$/i.test(s) || s.length < 2 ? '' : s; };
    const origin = Object.hasOwn(COVER, c.origin) ? c.origin : '', creator = v('creator'), licence = v('licence'), source = v('source'), needed = Boolean(c.cover);
    const have = {origin, creator, licence, source}, missing = !needed ? [] : !origin ? ['origin', ...COVER.authentic.filter(k => !have[k])] : COVER[origin].filter(k => !have[k]);
    const cc = /^CC[ -](BY(?:-(?:SA|NC|ND|NC-SA|NC-ND))?)[ -](\d\.\d)$/i.exec(licence), url = cc ? 'https://creativecommons.org/licenses/' + cc[1].toLowerCase() + '/' + cc[2] + '/' : '', hints = [];
    if(cc && /SA/i.test(cc[1])) hints.push('This licence asks that an adapted picture is shared under the same licence. Check that this suits your cover.');
    if(cc && /NC/i.test(cc[1])) hints.push('This licence doesn’t allow commercial use.');
    if(cc && /ND/i.test(cc[1]) && !c.finished) hints.push('This licence doesn’t allow changes, and DAMPY crops the picture and adds your title.');
    const credit = [(origin === 'ai' ? 'AI-generated image, made with ' : origin === 'original' ? 'Artwork by ' : '') + creator, licence + (url ? ' (' + url + ')' : ''), source].filter(Boolean).join(', ');
    const ok = needed && !missing.length, words = missing.map(k => NAMES[k]);
    return {needed, ok, status:!needed ? 'no picture' : ok ? 'recorded' : 'missing', missing:words, origin, creator, licence, licenceUrl:url, source, credit:ok ? credit : '', hints:needed ? hints : [],
      line:ok ? 'Front cover' + (cc && !c.finished ? ' · cropped, with title text added' : '') + ' — ' + credit : ''};
  }

  // ---------- The three picture fields in Production ----------
  // A listener ahead of the page's own ones, so none of them sees a picture that wasn't checked.
  const FIELDS = Object.freeze({pubCoverUpload:true, pubPlateUpload:true, pubAplusUpload:false}); // true: an SVG can be chosen
  function attach(doc, env){
    const passing = new WeakSet(); let queue = Promise.resolve();
    for(const [id, svg] of Object.entries(FIELDS)){ const f = doc.getElementById(id); if(f && svg && !/svg/.test(f.accept)) f.accept += ',image/svg+xml,.svg'; }
    doc.addEventListener('change', e => {
      const field = e.target; if(!(field?.id in FIELDS) || passing.has(e)) return;
      const files = [...field.files || []]; if(!files.length) return;
      e.stopImmediatePropagation(); env.busy(1);
      queue = queue.then(async () => {
        const good = [], bad = [], made = []; let total = env.held();
        for(const file of files){
          try{
            if(field.id==='pubPlateUpload'&&typeof env.plateSlots==='function'&&good.length>=env.plateSlots())throw Error('Maximum 200 interior plates per book.');
            const x = await prepare(file, env.draw);
            if(x.from && !FIELDS[field.id]) throw Error('A+ pictures have to be JPG or PNG files.');
            if((total += x.file.size) > LIMITS.MAX_TOTAL){ total -= x.file.size; throw Error('The pictures for one book can be ' + LIMITS.MAX_TOTAL / MB + ' MB together. Remove some first.'); }
            good.push(x.file); if(x.from) made.push(x);
          }catch(err){ bad.push(file.name + ': ' + (err instanceof RangeError ? 'this device has too little memory to check it.' : err.name === 'NotReadableError' || err.name === 'NotFoundError' ? 'the file could not be read. Choose it again.' : err.message)); }
        }
        // The page's own listeners read field.files at once, so the checked list only stands in for that moment.
        const old = Object.getOwnPropertyDescriptor(field, 'files');
        if(good.length) try{
          Object.defineProperty(field, 'files', {value:good, configurable:true});
          const again = new root.Event('change', {bubbles:true}); passing.add(again); field.dispatchEvent(again);
        }finally{ delete field.files; if(old) Object.defineProperty(field, 'files', old); }
        if(bad.length || made.length) try{ field.value = ''; }catch(err){ /* a file field can only be emptied */ }
        env.say(field, bad, made.map(x => x.from.name + ' was drawn as a PNG of ' + by(x) + ' pixels, and the book uses that PNG. The SVG on your device wasn’t changed. Keep it (SHA-256 ' + x.from.sha256 + '). The PNG doesn’t carry the creator or licence, so type them in with the picture.'));
      }).catch(err => env.say(field, ['The pictures could not be checked: ' + err.message], [])).finally(() => env.busy(-1));
    }, true);
    return {idle:() => queue};
  }

  const api = {LIMITS, measure, readSvg, outSize, drawSvg, prepare, problem, coverCredit, attach, guardBackup};
  root.DampyPictures = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
