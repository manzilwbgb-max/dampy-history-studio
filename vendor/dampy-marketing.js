(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DampyMarketing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SAFE_ZONE_DEFAULT = Object.freeze({ topPx: 220, bottomPx: 380, rightPx: 140, width: 1080, height: 1920 });
  const SPLIT_ZIP_LIMIT = 4500000; // Strictly < 4.5 MiB per split archive part.
  const MAX_YT_TITLE = 100;
  const MAX_KDP_SLOT = 50;
  const DURATIONS = ['15', '30', '60'];
  const EPISTEMIC_TAGS = ['FACT', 'RECONSTRUCTION', 'FICTION'];

  function escText(s) {
    return String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
  }

  function makeDefaultMarketing(book) {
    const title = String(book?.title || 'Untitled Draft').trim() || 'Untitled Draft';
    const isFiction = String(book?.genre || '').toUpperCase() === 'FICTION';
    const tag = isFiction ? 'FICTION' : 'FACT';
    return {
      schema: 'DAMPY_MARKETING_V1',
      projectId: String(book?.id || 'default'),
      projectVersion: Number(book?.version) || 1,
      published: false,
      purchaseUrl: '',
      aspectRatio: '9:16',
      duration: '30',
      badgeCorner: 'top-left',
      showSafeZone: true,
      safeZone: { ...SAFE_ZONE_DEFAULT },
      epistemicTag: tag,
      aiDisclosure: false,
      voicePref: 'en-offline-none',
      musicEnabled: false,
      externalAiConsent: false,
      externalAiPublicOnly: true,
      hooks: {
        '15': `A short look inside "${title}". Draft preview — check sources before release.`,
        '30': `Every chapter of "${title}" pairs clear storytelling with documented notes. Draft script awaiting owner review.`,
        '60': `Explore the history and research notes behind "${title}". Edit this 60-second script, confirm every factual claim, and attach only rights-cleared visuals.`
      },
      variants: [
        { id: 'v1', label: 'Variant A · Curiosity', title: `${title} — Behind the Story`, hook: 'One preserved clue reframes the entire chapter.', overlay: 'INSIDE THE ARCHIVE' },
        { id: 'v2', label: 'Variant B · Documentary', title: `What Sources Show: ${title}`, hook: 'Primary notes and clear dates — zero speculation.', overlay: 'SOURCE-LED LOOK' },
        { id: 'v3', label: 'Variant C · Atmospheric', title: `Meet the World of ${title}`, hook: 'Step into the setting with captions and safe framing.', overlay: 'CHAPTER PREVIEW' }
      ],
      selectedVariant: 'v1',
      shots: [
        { id: 's1', order: 1, durationSec: 5, motion: 'zoom-in', caption: title, epistemicTag: tag, assetRef: 'cover', sourceLink: '' },
        { id: 's2', order: 2, durationSec: 12, motion: 'pan-right', caption: 'Edit this beat with a verified fact or scene summary.', epistemicTag: tag, assetRef: '', sourceLink: '' },
        { id: 's3', order: 3, durationSec: 13, motion: 'static', caption: 'Follow DAMPY for upcoming release updates (draft — unpublished).', epistemicTag: tag, assetRef: '', sourceLink: '' }
      ],
      shotUndo: [],
      youtubeSeo: {
        title: `${title} | Draft Book Preview`,
        description: 'Draft description — verify all dates, links, and sources before publication.',
        hashtags: ['#HistoryBooks', '#BookPreview', '#DAMPY'],
        channelNote: 'Separate from Amazon KDP backend keywords.'
      },
      kdpKeywords: ['', '', '', '', '', '', ''],
      customAudioName: '',
      customAudioAuthorized: false,
      lastRender: null,
      ytApproval: null,
      metrics: []
    };
  }

  function cloneMarketing(m, book) {
    const base = makeDefaultMarketing(book);
    if (!m || typeof m !== 'object') return base;
    const ytSrc = m.youtubeSeo && typeof m.youtubeSeo === 'object' ? m.youtubeSeo : {};
    const out = {
      ...base,
      ...JSON.parse(JSON.stringify(m)),
      hooks: { ...base.hooks, ...(m.hooks || {}) },
      safeZone: { ...SAFE_ZONE_DEFAULT, ...(m.safeZone || {}) },
      youtubeSeo: {
        title: String(ytSrc.title ?? m.youtubeTitle ?? base.youtubeSeo.title),
        description: String(ytSrc.description ?? m.youtubeDescription ?? base.youtubeSeo.description),
        hashtags: Array.isArray(ytSrc.hashtags ?? m.hashtags) ? [...(ytSrc.hashtags ?? m.hashtags)] : [...base.youtubeSeo.hashtags],
        channelNote: base.youtubeSeo.channelNote
      },
      shots: Array.isArray(m.shots) && m.shots.length ? JSON.parse(JSON.stringify(m.shots)) : base.shots,
      variants: Array.isArray(m.variants) && m.variants.length === 3 ? JSON.parse(JSON.stringify(m.variants)) : base.variants,
      kdpKeywords: Array.from({ length: 7 }, (_, i) => String((m.kdpKeywords || [])[i] ?? '')),
      shotUndo: Array.isArray(m.shotUndo) ? JSON.parse(JSON.stringify(m.shotUndo.slice(-10))) : [],
      metrics: Array.isArray(m.metrics) ? JSON.parse(JSON.stringify(m.metrics)) : []
    };
    delete out.youtubeTitle;
    delete out.youtubeDescription;
    delete out.hashtags;
    if (!DURATIONS.includes(String(out.duration))) out.duration = '30';
    if (!EPISTEMIC_TAGS.includes(out.epistemicTag)) out.epistemicTag = base.epistemicTag;
    return out;
  }

  function syncShotsToDuration(shots, totalSec) {
    const target = Number(totalSec) || 30;
    const list = shots.map((s, i) => ({ ...s, order: i + 1, durationSec: Math.max(1, Number(s.durationSec) || 1) }));
    const sum = list.reduce((n, s) => n + s.durationSec, 0);
    if (sum === target) return list;
    let rem = target;
    return list.map((s, i) => {
      if (i === list.length - 1) return { ...s, durationSec: Math.max(1, rem) };
      const scaled = Math.max(1, Math.round((s.durationSec / sum) * target));
      const clamped = Math.min(scaled, Math.max(1, rem - (list.length - 1 - i)));
      rem -= clamped;
      return { ...s, durationSec: clamped };
    });
  }

  function moveShot(marketing, index, delta) {
    const next = index + delta;
    if (index < 0 || next < 0 || index >= marketing.shots.length || next >= marketing.shots.length) return marketing;
    const prevSnapshot = JSON.parse(JSON.stringify(marketing.shots));
    const shots = marketing.shots.slice();
    const [moved] = shots.splice(index, 1);
    shots.splice(next, 0, moved);
    shots.forEach((s, i) => { s.order = i + 1; });
    const undo = [...(marketing.shotUndo || []).slice(-9), prevSnapshot];
    return { ...marketing, shots, shotUndo: undo };
  }

  function undoShots(marketing) {
    if (!marketing.shotUndo || !marketing.shotUndo.length) return marketing;
    const undo = marketing.shotUndo.slice();
    const prev = undo.pop();
    return { ...marketing, shots: prev, shotUndo: undo };
  }

  // Rights & provenance gate (M04, M24) — blocks NC / HOLD / missing-rights assets without stripping provenance marks.
  function classifyAssetRights(asset) {
    const text = [asset?.origin, asset?.credit, asset?.licence, asset?.rights, asset?.status, asset?.caption, asset?.name]
      .filter(Boolean).join(' ').toLowerCase();
    const reasons = [];
    if (/\b(?:cc[- ]by[- ]nc|non[- ]?commercial|nc-sa|nc-nd|ea498|bm\s+y_ea498)\b/.test(text)) {
      reasons.push('Non-commercial (NC) licence — excluded from public-ready marketing');
    }
    if (/\b(?:hold|fpo|watermark|unverified|pending clean|do not use|restricted|copyrighted)\b/.test(text)) {
      reasons.push('Marked HOLD / restricted — cannot enter public-ready media');
    }
    if (!String(asset?.credit || asset?.origin || asset?.licence || '').trim()) {
      reasons.push('Missing rights / provenance credit');
    }
    const isReconstruction = /\b(?:ai|reconstruction|reconstructed|generated|synthetic|illustration)\b/.test(text);
    return {
      allowed: reasons.length === 0,
      status: reasons.length ? 'HOLD' : 'PASS',
      reasons,
      requiresAiFlag: isReconstruction,
      attribution: String(asset?.credit || asset?.origin || asset?.licence || '').trim()
    };
  }

  function checkAssetList(assets) {
    const passed = [];
    const held = [];
    for (const a of (assets || [])) {
      const check = classifyAssetRights(a);
      const item = { id: a.id || a.name || 'asset', name: a.name || a.id || 'asset', ...check };
      if (check.allowed) passed.push(item);
      else held.push(item);
    }
    return { passed, held, hasHeld: held.length > 0 };
  }

  // Unpublished-book claim guard & clickbait/SEO validator (M02, M11, M12).
  function validateSeoAndClaims(marketing) {
    const errors = [];
    const warnings = [];
    const ytSeo = marketing?.youtubeSeo && typeof marketing.youtubeSeo === 'object' ? marketing.youtubeSeo : {};
    const ytTitle = String(ytSeo.title ?? marketing?.youtubeTitle ?? '').trim();
    const ytDesc = String(ytSeo.description ?? marketing?.youtubeDescription ?? '').trim();
    const tags = Array.isArray(ytSeo.hashtags ?? marketing?.hashtags) ? (ytSeo.hashtags ?? marketing.hashtags) : [];
    const combined = [ytTitle, ytDesc, ...Object.values(marketing?.hooks || {}), ...(marketing?.shots || []).map(s => s.caption)].join('\n');

    if (!ytTitle) warnings.push('Add a YouTube title (max 100 chars).');
    if (ytTitle.length > MAX_YT_TITLE) errors.push(`YouTube title is ${ytTitle.length}/${MAX_YT_TITLE} chars (OVER LIMIT).`);
    if (/\b(?:guaranteed bestseller|#1 bestseller|100% proven|viral guaranteed|get rich|shocking secret)\b/i.test(combined)) {
      errors.push('Remove misleading clickbait or guaranteed-sales claims.');
    }
    if (!marketing?.published) {
      if (/\b(?:available now|out now|buy now|order now|on sale now|in stores now|link in bio to buy)\b/i.test(combined)) {
        errors.push('Unpublished book cannot claim availability or purchase calls to action.');
      }
      if (/https?:\/\/(?:www\.)?amazon\.[a-z.]+\/(?:dp|gp\/product)\//i.test(combined) && !marketing?.purchaseUrl) {
        errors.push('Remove invented Amazon purchase link for an unpublished book.');
      }
    }
    const slotStatus = (marketing?.kdpKeywords || []).slice(0, 7).map((kw, i) => {
      const val = String(kw || '');
      const over = val.length > MAX_KDP_SLOT;
      return { index: i, value: val, length: val.length, limit: MAX_KDP_SLOT, over, ok: !over };
    });
    const overSlots = slotStatus.filter(s => s.over);
    if (overSlots.length) errors.push(`KDP keyword slot(s) over 50 chars: ${overSlots.map(s => s.index + 1).join(', ')}.`);
    const seen = new Set();
    for (const s of slotStatus) {
      const key = s.value.trim().toLowerCase();
      if (!key) continue;
      if (seen.has(key)) warnings.push(`Duplicate KDP keyword phrase in slot ${s.index + 1}.`);
      seen.add(key);
    }
    if (tags.length > 15) warnings.push('Keep hashtags focused (≤15).');
    if (marketing?.epistemicTag === 'RECONSTRUCTION' && !marketing?.aiDisclosure) {
      warnings.push('Realistic reconstruction selected — confirm platform AI-use disclosure when required.');
    }
    return {
      ok: errors.length === 0,
      errors,
      warnings,
      slotStatus,
      ytTitleLength: ytTitle.length,
      ytTitleLimit: MAX_YT_TITLE,
      youtubeAndKdpSeparated: true,
      proposalLabel: 'Draft SEO proposals only — not guaranteed reach, sales, or monetization.'
    };
  }

  function formatSrtTime(sec) {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    const p2 = n => String(n).padStart(2, '0');
    return `${p2(h)}:${p2(m)}:${p2(s)},${String(ms).padStart(3, '0')}`;
  }

  function buildCaptions(marketing, format = 'srt') {
    const sep = format === 'vtt' ? '.' : ',';
    const lines = format === 'vtt' ? ['WEBVTT', ''] : [];
    let t = 0;
    (marketing?.shots || []).forEach((s, idx) => {
      const start = t;
      const end = t + Math.max(1, Number(s.durationSec) || 1);
      t = end;
      const st = formatSrtTime(start).replace(',', sep);
      const en = formatSrtTime(end).replace(',', sep);
      const tag = EPISTEMIC_TAGS.includes(s.epistemicTag) ? `[${s.epistemicTag}] ` : '';
      const text = escText(s.caption || `Beat ${idx + 1}`);
      if (format === 'srt') lines.push(String(idx + 1));
      lines.push(`${st} --> ${en}`);
      lines.push(`${tag}${text}`);
      lines.push('');
    });
    return lines.join('\n');
  }

  function formatChapterTime(sec) {
    const whole = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    const p2 = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p2(m)}:${p2(s)}` : `${p2(m)}:${p2(s)}`;
  }

  function buildShotTimings(marketing) {
    let sec = 0;
    return (marketing?.shots || []).map((s, idx) => {
      const dur = Math.max(1, Number(s.durationSec) || 1);
      const row = {
        id: s.id || `s${idx + 1}`,
        order: idx + 1,
        startSec: sec,
        endSec: sec + dur,
        durationSec: dur,
        timestamp: formatChapterTime(sec),
        label: escText(s.caption || `Shot ${idx + 1}`).slice(0, 60)
      };
      sec += dur;
      return row;
    });
  }

  /**
   * Public YouTube chapters validator & builder.
   * Rules (strict):
   * - Kept strictly separate from shotTimings[].
   * - Videos under 30s (e.g., 15s Shorts) omit public chapters entirely.
   * - Requires >= 3 chapters, starting at 00:00, monotonically increasing,
   *   and EVERY chapter INCLUDING the final segment must be >= 10 seconds.
   */
  function evaluateYouTubeChapters(marketing, customChapters = null) {
    const shotTimings = buildShotTimings(marketing);
    const totalFromShots = shotTimings.length ? shotTimings[shotTimings.length - 1].endSec : 0;
    const declaredDur = Number(marketing?.durationSec || marketing?.duration || 0) || 0;
    const totalSec = totalFromShots > 0 ? totalFromShots : declaredDur;

    if (totalSec < 30) {
      return { valid: false, reason: 'OMITTED_SHORT_UNDER_30S', totalSec, chapters: [], publicChaptersText: '', shotTimings };
    }

    let candidates = [];
    if (Array.isArray(customChapters) && customChapters.length > 0) {
      candidates = customChapters.map((c, idx) => ({
        startSec: Math.max(0, Math.floor(Number(c.startSec) || 0)),
        label: escText(c.label || `Chapter ${idx + 1}`).slice(0, 60)
      }));
    } else if (Array.isArray(marketing?.youtubeChapters) && marketing.youtubeChapters.length > 0) {
      candidates = marketing.youtubeChapters.map((c, idx) => ({
        startSec: Math.max(0, Math.floor(Number(c.startSec) || 0)),
        label: escText(c.label || `Chapter ${idx + 1}`).slice(0, 60)
      }));
    } else {
      // Group consecutive shots into >= 10s buckets; never invent or distort shot timings.
      let bucketStart = 0;
      let bucketDur = 0;
      let bucketLabel = '';
      shotTimings.forEach((st, idx) => {
        if (bucketDur === 0) {
          bucketStart = st.startSec;
          bucketLabel = st.label;
        }
        bucketDur += st.durationSec;
        const remaining = totalSec - st.endSec;
        if (bucketDur >= 10 && remaining >= 10) {
          candidates.push({ startSec: bucketStart, label: bucketLabel });
          bucketDur = 0;
        } else if (idx === shotTimings.length - 1) {
          candidates.push({ startSec: bucketStart, label: bucketLabel });
        }
      });
    }

    if (candidates.length < 3) {
      return { valid: false, reason: 'OMITTED_NEEDS_3_CHAPTERS', totalSec, chapters: [], publicChaptersText: '', shotTimings };
    }
    if (candidates[0].startSec !== 0) {
      return { valid: false, reason: 'OMITTED_FIRST_CHAPTER_NOT_00_00', totalSec, chapters: [], publicChaptersText: '', shotTimings };
    }
    for (let i = 0; i < candidates.length; i++) {
      const start = candidates[i].startSec;
      const nextStart = i < candidates.length - 1 ? candidates[i + 1].startSec : totalSec;
      if (i > 0 && start <= candidates[i - 1].startSec) {
        return { valid: false, reason: 'OMITTED_NON_MONOTONIC_CHAPTERS', totalSec, chapters: [], publicChaptersText: '', shotTimings };
      }
      if (nextStart - start < 10) {
        return { valid: false, reason: 'OMITTED_MIN_10S_CHAPTER_RULE', totalSec, chapters: [], publicChaptersText: '', shotTimings };
      }
    }

    const chapters = candidates.map((c, i) => ({
      startSec: c.startSec,
      endSec: i < candidates.length - 1 ? candidates[i + 1].startSec : totalSec,
      durationSec: (i < candidates.length - 1 ? candidates[i + 1].startSec : totalSec) - c.startSec,
      timestamp: formatChapterTime(c.startSec),
      label: c.label
    }));
    const publicChaptersText = chapters.map(c => `${c.timestamp} ${c.label}`).join('\n');
    return { valid: true, reason: 'OK', totalSec, chapters, publicChaptersText, shotTimings };
  }

  function buildYouTubeChapters(marketing, customChapters = null) {
    return evaluateYouTubeChapters(marketing, customChapters).publicChaptersText;
  }

  function classifyNarrationStatus(audioSource, narrationSynthesized) {
    if (narrationSynthesized === true && (audioSource === 'tts-offline' || audioSource === 'spoken-offline-tts')) {
      return 'spoken-offline-tts';
    }
    if (audioSource === 'user-audio' || audioSource === 'user-provided-audio') {
      return 'user-provided-audio';
    }
    if (audioSource === 'ambient-cue-bed') {
      return 'ambient-only-no-narration';
    }
    return 'none';
  }

  function drawWrappedText(ctx, text, x, y, maxW, lineH, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && cur) {
        lines.push(cur);
        cur = w;
        if (lines.length >= maxLines - 1) break;
      } else {
        cur = test;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * lineH));
    return lines.length * lineH;
  }

  function renderFrameToCanvas(canvas, marketing, book, opts = {}) {
    const isWide = (opts.aspectRatio || marketing.aspectRatio) === '16:9';
    const w = opts.width || (isWide ? 1920 : 1080);
    const h = opts.height || (isWide ? 1080 : 1920);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable on this device.');

    // Deep Emerald editorial gradient (brand-locked palette)
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#04392e');
    grad.addColorStop(0.55, '#012820');
    grad.addColorStop(1, '#00130f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Optional background image (cover / cleared shot image)
    if (opts.bgImage && opts.bgImage.naturalWidth > 0) {
      const iw = opts.bgImage.naturalWidth;
      const ih = opts.bgImage.naturalHeight;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.save();
      ctx.globalAlpha = 0.34;
      ctx.drawImage(opts.bgImage, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();
      const scrim = ctx.createLinearGradient(0, 0, 0, h);
      scrim.addColorStop(0, 'rgba(1,24,19,0.72)');
      scrim.addColorStop(0.5, 'rgba(1,40,32,0.52)');
      scrim.addColorStop(1, 'rgba(0,19,15,0.86)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.save();
      ctx.strokeStyle = 'rgba(229,179,93,0.14)';
      ctx.lineWidth = Math.max(1.5, w * 0.002);
      const r0 = Math.min(w, h) * 0.24;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.52, r0 + i * Math.min(w, h) * 0.11, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Antique gold border frame inside safe bounds
    const padX = isWide ? Math.round(w * 0.06) : Math.round(w * 0.09);
    const topSafe = isWide ? Math.round(h * 0.08) : Math.round((marketing.safeZone?.topPx || 220) * (h / 1920));
    const botSafe = isWide ? Math.round(h * 0.1) : Math.round((marketing.safeZone?.bottomPx || 380) * (h / 1920));
    const rightSafe = isWide ? padX : Math.round((marketing.safeZone?.rightPx || 140) * (w / 1080));
    const safeLeft = padX;
    const safeRight = w - Math.max(padX, rightSafe);
    const safeW = Math.max(200, safeRight - safeLeft);
    const centerX = safeLeft + safeW / 2;

    ctx.strokeStyle = 'rgba(229,179,93,0.52)';
    ctx.lineWidth = Math.max(2, Math.round(w * 0.003));
    ctx.strokeRect(Math.round(w * 0.025), Math.round(h * 0.025), Math.round(w * 0.95), Math.round(h * 0.95));
    ctx.strokeStyle = 'rgba(229,179,93,0.24)';
    ctx.lineWidth = Math.max(1, Math.round(w * 0.0015));
    ctx.strokeRect(Math.round(w * 0.038), Math.round(h * 0.034), Math.round(w * 0.924), Math.round(h * 0.932));

    // Locked DAMPY logo badge (uses unmodified logo image if supplied)
    const badgeW = isWide ? Math.round(w * 0.13) : Math.round(w * 0.24);
    const badgeH = Math.round(badgeW * 0.36);
    const cornerX = marketing.badgeCorner === 'top-right' ? safeRight - badgeW : safeLeft;
    const cornerY = topSafe + Math.round(h * 0.015);
    ctx.fillStyle = 'rgba(1,40,32,0.92)';
    ctx.fillRect(cornerX, cornerY, badgeW, badgeH);
    ctx.strokeStyle = '#E5B35D';
    ctx.lineWidth = Math.max(2, Math.round(w * 0.002));
    ctx.strokeRect(cornerX, cornerY, badgeW, badgeH);
    ctx.fillStyle = '#F4D186';
    ctx.font = `700 ${Math.round(badgeH * 0.5)}px "Cinzel", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DAMPY', cornerX + badgeW / 2, cornerY + badgeH / 2 + 1);
    if (opts.logoImage && opts.logoImage.naturalWidth > 0) {
      const sz = Math.round(badgeH * 0.72);
      ctx.drawImage(opts.logoImage, cornerX + 6, cornerY + (badgeH - sz) / 2, sz, sz);
    }

    // Epistemic badge [FACT] / [RECONSTRUCTION] / [FICTION]
    const tag = String(opts.epistemicTag || marketing.epistemicTag || 'FACT').toUpperCase();
    const tagY = cornerY + badgeH + Math.round(h * 0.045);
    ctx.font = `700 ${Math.round(Math.min(w, h) * 0.03)}px "Plus Jakarta Sans", "Noto Sans Bengali", sans-serif`;
    const tagLabel = tag === 'RECONSTRUCTION' ? '[RECONSTRUCTION · AI/ART]' : `[${tag}]`;
    const tagW = ctx.measureText(tagLabel).width + 36;
    ctx.fillStyle = tag === 'FICTION' ? 'rgba(91,33,182,0.75)' : (tag === 'RECONSTRUCTION' ? 'rgba(154,91,4,0.88)' : 'rgba(11,107,67,0.88)');
    ctx.fillRect(centerX - tagW / 2, tagY - 22, tagW, 44);
    ctx.fillStyle = '#FFF2CB';
    ctx.textAlign = 'center';
    ctx.fillText(tagLabel, centerX, tagY);

    // Book title (safe-area centered, never clipped)
    const title = String(book?.title || 'DAMPY Draft Book').trim();
    const titleFont = Math.round(Math.min(safeW * 0.075, isWide ? 74 : 70));
    ctx.fillStyle = '#FFF2CB';
    ctx.font = `700 ${titleFont}px "Cinzel", "Noto Sans Bengali", Georgia, serif`;
    ctx.textBaseline = 'top';
    const titleY = tagY + Math.round(h * 0.055);
    const titleUsed = drawWrappedText(ctx, title, centerX, titleY, safeW * 0.96, Math.round(titleFont * 1.24), 4);

    // Hook / active caption
    const caption = String(opts.caption || marketing.hooks?.[marketing.duration] || '').trim();
    const capFont = Math.round(Math.min(safeW * 0.044, isWide ? 36 : 40));
    ctx.fillStyle = '#FAF7F0';
    ctx.font = `500 ${capFont}px "Plus Jakarta Sans", "Noto Sans Bengali", system-ui, sans-serif`;
    const capY = Math.min(h - botSafe - capFont * 5, titleY + titleUsed + Math.round(h * 0.04));
    drawWrappedText(ctx, caption, centerX, capY, safeW * 0.94, Math.round(capFont * 1.48), 5);

    // Footer metadata (never invents URLs or sales)
    const footText = `${marketing.duration}s ${isWide ? '16:9 Promo' : '9:16 Shorts'} · ${marketing.published ? 'Published' : 'Unpublished Draft'}${marketing.aiDisclosure ? ' · AI Disclosure' : ''}`;
    ctx.fillStyle = '#A8D5C5';
    ctx.font = `600 ${Math.round(Math.min(w, h) * 0.022)}px ui-monospace, monospace`;
    ctx.fillText(footText, centerX, h - botSafe - Math.round(h * 0.03));

    return { width: w, height: h, aspectRatio: isWide ? '16:9' : '9:16', label: footText };
  }

  function detectVideoSupport() {
    if (typeof HTMLCanvasElement === 'undefined' || typeof MediaRecorder === 'undefined') {
      return { supported: false, mimeType: '', isMp4: false, label: 'MediaRecorder unavailable — frame & SRT draft export available.' };
    }
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) {
          const isMp4 = c.startsWith('video/mp4');
          return {
            supported: true,
            mimeType: c,
            isMp4,
            label: isMp4 ? `TESTED encoder candidate: ${c}` : `SIMULATED/DRAFT encoder: ${c} (MP4 H.264 unavailable in this browser/WebView)`
          };
        }
      } catch (e) { /* skip */ }
    }
    return { supported: false, mimeType: '', isMp4: false, label: 'No video codec supported — frame & SRT draft export available.' };
  }

  // Real local video render using Canvas captureStream + MediaRecorder (M07, M08, M23).
  async function renderLocalVideo(opts) {
    const { marketing, book, assets = [], signal, onProgress, onPhase, safe720p = false, simulatedError = '' } = opts;
    if (simulatedError === 'rights') {
      const e = new Error('Rights/HOLD block: remove or replace held assets before rendering.');
      e.code = 'RIGHTS_HOLD'; e.variant = 'rights'; throw e;
    }
    if (simulatedError === 'codec') {
      const e = new Error('Codec/encoder initialization failed.');
      e.code = 'CODEC_CRASH'; e.variant = 'codec'; throw e;
    }
    if (simulatedError === 'storage') {
      const e = new Error('Low storage: estimated 24 MB needed, free space insufficient.');
      e.code = 'LOW_STORAGE'; e.variant = 'storage'; throw e;
    }
    if (simulatedError === 'audio') {
      const e = new Error('Missing audio or empty storyboard beat.');
      e.code = 'MISSING_BEAT'; e.variant = 'audio'; throw e;
    }
    if (simulatedError === 'interrupted') {
      const e = new Error('Background render was interrupted before finalizing.');
      e.code = 'INTERRUPTED'; e.variant = 'interrupted'; throw e;
    }

    const rights = checkAssetList(assets.filter(a => a && a.selectedForMarketing));
    if (rights.hasHeld) {
      const ids = rights.held.map(h => h.name).join(', ');
      const e = new Error(`Rights/HOLD block: ${ids}`);
      e.code = 'RIGHTS_HOLD'; e.variant = 'rights'; e.blockedAssets = rights.held; throw e;
    }
    if (!marketing.shots || !marketing.shots.length) {
      const e = new Error('Add at least one storyboard beat before rendering.');
      e.code = 'MISSING_BEAT'; e.variant = 'audio'; throw e;
    }
    const enc = detectVideoSupport();
    if (!enc.supported) {
      const e = new Error(enc.label);
      e.code = 'CODEC_CRASH'; e.variant = 'codec'; throw e;
    }
    onPhase?.('PREPARING');
    const isWide = marketing.aspectRatio === '16:9';
    const w = safe720p ? (isWide ? 1280 : 720) : (isWide ? 1920 : 1080);
    const h = safe720p ? (isWide ? 720 : 1280) : (isWide ? 1080 : 1920);
    const canvas = document.createElement('canvas');
    const stream = canvas.captureStream(30);
    const chunks = [];
    let partialBytes = 0;
    const rec = new MediaRecorder(stream, { mimeType: enc.mimeType, videoBitsPerSecond: safe720p ? 1800000 : 3200000 });
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
        partialBytes += ev.data.size;
      }
    };

    const totalSec = Math.max(1, Number(opts.previewDurationSec || marketing.duration) || 15);
    const totalFrames = Math.max(1, Math.round(totalSec * 10)); // 100ms step ticks (real-time pacing for MediaRecorder)
    const startMs = Date.now();
    let aborted = false;

    const stopped = new Promise((resolve, reject) => {
      rec.onstop = () => resolve();
      rec.onerror = (ev) => reject(ev.error || new Error('MediaRecorder error'));
    });

    onPhase?.('RENDERING');
    rec.start(250);
    try {
      for (let i = 0; i < totalFrames; i++) {
        if (signal && signal.aborted) {
          aborted = true;
          const e = new Error('Render cancelled. Temporary output cleaned up.');
          e.name = 'AbortError';
          throw e;
        }
        const sec = (i / totalFrames) * totalSec;
        let acc = 0;
        let beat = marketing.shots[marketing.shots.length - 1];
        for (const s of marketing.shots) {
          acc += Math.max(1, Number(s.durationSec) || 1);
          if (sec < acc) { beat = s; break; }
        }
        renderFrameToCanvas(canvas, marketing, book, {
          width: w, height: h, aspectRatio: marketing.aspectRatio,
          caption: beat.caption, epistemicTag: beat.epistemicTag || marketing.epistemicTag,
          bgImage: opts.bgImage || null, logoImage: opts.logoImage || null
        });
        const pct = Math.min(99, Math.round(((i + 1) / totalFrames) * 100));
        const elapsedSec = (Date.now() - startMs) / 1000;
        const etaSec = i > 0 ? Math.max(0, (elapsedSec / (i + 1)) * (totalFrames - i - 1)) : 0;
        onProgress?.({ pct, frame: i + 1, totalFrames, elapsedSec, etaSec, partialBytes, phase: i < totalFrames * 0.8 ? 'Encoding video' : 'Finalizing container' });
        await new Promise(r => setTimeout(r, 100));
      }
      rec.stop();
      await stopped;
    } catch (err) {
      if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) { /* noop */ } }
      chunks.length = 0;
      stream.getTracks().forEach(t => t.stop());
      throw err;
    }
    stream.getTracks().forEach(t => t.stop());
    if (aborted) throw new Error('Render cancelled.');
    const blob = new Blob(chunks, { type: enc.mimeType });
    if (!blob.size) throw new Error('Encoder produced an empty file.');
    const ext = enc.isMp4 ? 'mp4' : 'webm';
    onProgress?.({ pct: 100, frame: totalFrames, totalFrames, elapsedSec: (Date.now() - startMs) / 1000, etaSec: 0, partialBytes: blob.size, phase: 'Complete' });
    return {
      blob, mimeType: enc.mimeType, ext, isMp4: enc.isMp4,
      width: w, height: h, bytes: blob.size,
      durationSec: totalSec,
      provenance: enc.isMp4 ? 'TESTED_MP4' : 'TESTED_WEBM_DRAFT',
      stale: false,
      renderedAt: new Date().toISOString()
    };
  }

  // Real lossless Split-ZIP helper (< 4.5 MiB per part + SHA-256 manifest + reassembly guide).
  async function buildSplitZips(files, createZipBlobFn, maxPartBytes = SPLIT_ZIP_LIMIT) {
    const enc = new TextEncoder();
    const limit = Math.max(1024, Math.min(SPLIT_ZIP_LIMIT, maxPartBytes));
    const parts = [];
    let bucket = [];
    let bucketSize = 512; // ZIP overhead margin

    const flush = async () => {
      if (!bucket.length) return;
      const manifestEntries = [];
      for (const f of bucket) {
        const bytes = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
        const sha = globalThis.DampyWrapBackup
          ? globalThis.DampyWrapBackup.sha256Bytes(bytes)
          : await sha256Hex(bytes);
        manifestEntries.push({ path: f.name, bytes: bytes.length, sha256: sha });
      }
      const partIdx = parts.length + 1;
      const manifest = JSON.stringify({
        schema: 'DAMPY_SPLIT_ZIP_PART_V1',
        part: partIdx,
        entries: manifestEntries
      }, null, 2);
      const blob = createZipBlobFn([...bucket, { name: `PART_${String(partIdx).padStart(2, '0')}_MANIFEST.json`, data: manifest }]);
      const u8 = new Uint8Array(await blob.arrayBuffer());
      const partSha = globalThis.DampyWrapBackup
        ? globalThis.DampyWrapBackup.sha256Bytes(u8)
        : await sha256Hex(u8);
      parts.push({ part: partIdx, blob, bytes: u8.length, sha256: partSha, files: manifestEntries });
      bucket = [];
      bucketSize = 512;
    };

    for (const f of files) {
      const bytes = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
      const est = bytes.length + 128 + f.name.length * 2;
      if (bucket.length && bucketSize + est > limit) await flush();
      bucket.push({ name: f.name, data: bytes });
      bucketSize += est;
    }
    await flush();

    // Update totalParts note without recompressing existing images.
    const indexReadme = [
      'DAMPY Lossless Split-ZIP Package',
      `Total parts: ${parts.length}`,
      'Reassemble by extracting every part into the same directory and checking each file against PART_XX_MANIFEST.json SHA-256 values.',
      'Original image and PDF bytes were never recompressed.',
      ''
    ].concat(parts.map(p => `Part ${String(p.part).padStart(2, '0')}: ${p.bytes} B · sha256=${p.sha256}`)).join('\n');

    return { parts, readme: indexReadme, allUnderLimit: parts.every(p => p.bytes < limit) };
  }

  async function sha256Hex(bytes) {
    if (globalThis.crypto?.subtle) {
      const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(d), v => v.toString(16).padStart(2, '0')).join('');
    }
    throw new Error('SHA-256 unavailable.');
  }

  // Strictly local mock YouTube test upload state machine (M17–M21). ZERO network calls, ZERO OAuth tokens.
  function createMockYouTubeUpload(req) {
    if (!req?.approvedByOwner) return { ok: false, blocked: true, networkCalled: false, reason: 'Owner approval required before upload simulation.' };
    if (req.privacy !== 'private') return { ok: false, blocked: true, networkCalled: false, reason: 'Explicit privacy="private" is required; omitted or public defaults are rejected.' };
    if (!req.fileName || !req.fileSha256) return { ok: false, blocked: true, networkCalled: false, reason: 'Render and hash a local video before simulated upload.' };
    const scenario = req.mockScenario || 'ok';
    const idempotencyKey = `yt-sim-${req.fileSha256.slice(0, 16)}`;
    // Never store or emit bearer/access/refresh tokens in logs or manifests.
    if (scenario === '401' || scenario === 'expired') {
      return { ok: false, networkCalled: false, simulated: true, status: 401, retryable: false, duplicateCreated: false, idempotencyKey, error: 'Simulated 401 / expired session — re-authenticate outside logs (no tokens logged).' };
    }
    if (scenario === '403') {
      return { ok: false, networkCalled: false, simulated: true, status: 403, retryable: false, duplicateCreated: false, idempotencyKey, error: 'Simulated 403 forbidden — verify channel scope and quota.' };
    }
    if (scenario === '429') {
      return { ok: false, networkCalled: false, simulated: true, status: 429, retryable: true, duplicateCreated: false, idempotencyKey, error: 'Simulated 429 quota limit — resume with same idempotencyKey; no duplicate created.' };
    }
    return {
      ok: true,
      networkCalled: false,
      simulated: true,
      privacy: 'private',
      channel: req.channel || 'Simulated DAMPY Channel (Local Mock)',
      videoId: `SIM_${req.fileSha256.slice(0, 8)}`,
      processingStatus: 'succeeded',
      idempotencyKey,
      thumbnailStatus: req.customThumbnailSupported === false
        ? 'Manual frame selection fallback required (custom Shorts thumbnail unavailable).'
        : 'Simulated custom Shorts thumbnail set after processing.',
      aiDisclosureIncluded: Boolean(req.aiDisclosure),
      note: 'SIMULATED · Prototype / Dry-Run — zero network requests made, zero real YouTube uploads performed.'
    };
  }

  function invalidateYtApproval(marketing) {
    if (!marketing?.ytApproval) return marketing;
    return { ...marketing, ytApproval: null, lastRender: marketing.lastRender ? { ...marketing.lastRender, stale: true } : null };
  }

  function sanitizeLogForExport(text) {
    return String(text || '')
      .replace(/(?:Bearer|ya29\.|access_token|refresh_token)["'\s:=]+[A-Za-z0-9._\-]+/gi, '[REDACTED_TOKEN]');
  }

  function addPostLaunchMetric(marketing, entry) {
    const date = String(entry?.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Enter an observation date (YYYY-MM-DD).');
    const engagedViews = Math.max(0, Math.floor(Number(entry?.engagedViews) || 0));
    const ordinaryViews = Math.max(0, Math.floor(Number(entry?.ordinaryViews) || 0));
    const row = { date, engagedViews, ordinaryViews, source: 'manual-dated-observation', note: escText(entry?.note || '') };
    return { ...marketing, metrics: [...(marketing.metrics || []), row] };
  }

  return {
    SAFE_ZONE_DEFAULT,
    SPLIT_ZIP_LIMIT,
    MAX_YT_TITLE,
    MAX_KDP_SLOT,
    DURATIONS,
    EPISTEMIC_TAGS,
    makeDefaultMarketing,
    cloneMarketing,
    syncShotsToDuration,
    moveShot,
    undoShots,
    classifyAssetRights,
    checkAssetList,
    validateSeoAndClaims,
    formatSrtTime,
    buildCaptions,
    buildShotTimings,
    evaluateYouTubeChapters,
    buildYouTubeChapters,
    classifyNarrationStatus,
    renderFrameToCanvas,
    detectVideoSupport,
    renderLocalVideo,
    buildSplitZips,
    createMockYouTubeUpload,
    invalidateYtApproval,
    sanitizeLogForExport,
    addPostLaunchMetric
  };
});
