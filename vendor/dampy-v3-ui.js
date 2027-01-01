(function () {
  'use strict';

  const I18N = {
    en: {
      easy: 'Easy', pro: 'Pro', guide: 'DAMPY Guide', tokens: 'Tokens',
      easyTitle: 'Guided Book Creation',
      easySub: 'Step-by-step workspace · Switch to Pro anytime with zero data loss',
      switchPro: 'Open in Pro Mode',
      switchEasy: 'Switch to Easy Mode',
      step1: '1. Topic & Book', step2: '2. Fact / Fiction', step3: '3. Chapter Note', step4: '4. Visual Slots', step5: '5. Ready Check',
      saveDraft: 'Save Draft Locally', nextStep: 'Next Step', prevStep: 'Back', goExport: 'Go to Export',
      titleLabel: 'Book Title (synced live with Pro & Production)',
      subtitleLabel: 'Subtitle',
      noteLabel: 'Guided Editorial Note / Guardrail',
      genreLabel: 'Genre / Classification',
      simBadge: 'SIMULATED · Prototype / Dry-Run',
      testBadge: 'TESTED · Verified Runtime',
      kdpLocked: 'KDP-Ready: FALSE',
      tier1Btn: 'Tier 1 · Export Local Review ZIP (FPO)',
      tier2Btn: 'Tier 2 · Approve & Build Production Export',
      tier3Btn: 'Tier 3 · Approve Actual Publication',
      kcbNotice: 'Project Backup Only — Export .kpf in Kindle Create for Upload',
      kpfHonesty: 'Matching SHA-256 proves file integrity only — it does NOT prove genuine Kindle Create format. Official Windows/macOS Kindle Create round-trip required.',
      voiceDisabled: 'On-device voice unavailable in this browser — disabled to prevent cloud audio.',
      ytSeoHead: 'YouTube SEO Metadata (Separate from KDP)',
      kdpKwHead: 'Amazon KDP 7 Backend Keyword Slots (≤ 50 chars, Separate from YouTube)'
    },
    bn: {
      easy: 'সহজ', pro: 'প্রো', guide: 'DAMPY সহায়ক', tokens: 'টোকেন',
      easyTitle: 'সহজ মোড — ধাপে ধাপে বই তৈরি',
      easySub: 'অ্যান্ড্রয়েড-ফার্স্ট গাইডেড স্টুডিও · কোনো ডেটা না হারিয়েই প্রো মোডে যান',
      switchPro: 'প্রো মোডে খুলুন',
      switchEasy: 'সহজ মোডে ফিরুন',
      step1: '১. বিষয় ও বই', step2: '২. তথ্য / কল্পকাহিনি', step3: '৩. অধ্যায় নোট', step4: '৪. ছবি ও স্লট', step5: '৫. রেডি চেক',
      saveDraft: 'ড্রাফট সেভ করুন', nextStep: 'পরের ধাপ', prevStep: 'পেছনে', goExport: 'এক্সপোর্টে যান',
      titleLabel: 'বইয়ের শিরোনাম (প্রো ও প্রোডাকশনের সাথে সিঙ্কড)',
      subtitleLabel: 'উপশিরোনাম',
      noteLabel: 'সম্পাদনা নোট / গার্ডরেইল',
      genreLabel: 'ধরন / শ্রেণি',
      simBadge: 'সিমুলেটেড · ড্রাই-রান',
      testBadge: 'পরীক্ষিত · যাচাইকৃত',
      kdpLocked: 'KDP-Ready: FALSE',
      tier1Btn: 'টিয়ার ১ · লোকাল রিভিউ ZIP (FPO)',
      tier2Btn: 'টিয়ার ২ · প্রোডাকশন এক্সপোর্ট অনুমোদন',
      tier3Btn: 'টিয়ার ৩ · প্রকৃত প্রকাশনা অনুমোদন',
      kcbNotice: 'শুধু প্রোজেক্ট ব্যাকআপ — আপলোডের জন্য Kindle Create থেকে .kpf এক্সপোর্ট করুন',
      kpfHonesty: 'SHA-256 মিললে শুধু ফাইল অখণ্ডতা প্রমাণ হয় — আসল Kindle Create ফরম্যাট নয়। Windows/macOS Kindle Create round-trip প্রয়োজন।',
      voiceDisabled: 'এই ব্রাউজারে অফলাইন ভয়েস যাচাই করা যায়নি — ক্লাউড অডিও ঠেকাতে বন্ধ রাখা হয়েছে।',
      ytSeoHead: 'YouTube SEO মেটাডেটা (KDP থেকে আলাদা)',
      kdpKwHead: 'Amazon KDP ৭টি কিওয়ার্ড স্লট (≤ ৫০ অক্ষর, YouTube থেকে আলাদা)'
    }
  };

  const VAULT_KEY = 'dampy_projects_v1';
  const AUX_KEY = 'dampy_guide_aux_v1'; // isolated namespace for assistant_threads & render_cache
  const ACTUALS_KEY = 'dampy_actuals_ledger_v1'; // strictly separate from royalty estimates

  const v3 = {
    mode: 'easy',       // Default Easy Mode on every cold launch (V3 spec §4)
    lang: 'en',
    easyStep: 1,
    revScenario: 'base',
    activeProjectId: 'proj_default',
    bleedOptIn: false,
    bleedTemplateId: '',
    splitZipEnabled: true,
    kpfImport: { status: 'not_imported', fileName: null, sha256: null, label: 'Not Imported' },
    kcbBackup: { status: 'not_imported', fileName: null, sha256: null },
    tier2Approved: false,
    tier2ApprovedAt: null,
    tier3Confirmed: false,
    lastProposal: null,
    lastUndo: null,
    renderAbort: null,
    activeVideoUrl: null,
    lastSavedTime: null,
    projects: {},
    actuals: {},
    aux: { assistant_threads: {}, render_cache: {} }
  };

  const t = (k) => (I18N[v3.lang] && I18N[v3.lang][k]) || I18N.en[k] || k;
  const B = () => window.DampyStudioBridge;
  const M = () => window.DampyMarketing;
  const G = () => window.DampyGuide;
  const RV = () => window.DampyRevenueV3;
  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('d3Toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function loadAux() {
    try {
      const raw = localStorage.getItem(AUX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        v3.aux = {
          assistant_threads: parsed.assistant_threads && typeof parsed.assistant_threads === 'object' ? parsed.assistant_threads : {},
          render_cache: parsed.render_cache && typeof parsed.render_cache === 'object' ? parsed.render_cache : {}
        };
      }
    } catch (e) { /* keep defaults */ }
    try {
      const actRaw = localStorage.getItem(ACTUALS_KEY);
      if (actRaw) {
        const parsed = JSON.parse(actRaw);
        v3.actuals = parsed && typeof parsed === 'object' ? parsed : {};
      }
    } catch (e) { /* keep defaults */ }
  }

  function saveAux() {
    try { localStorage.setItem(AUX_KEY, JSON.stringify(v3.aux)); } catch (e) { /* non-fatal */ }
  }

  function saveActuals() {
    try { localStorage.setItem(ACTUALS_KEY, JSON.stringify(v3.actuals)); } catch (e) { /* non-fatal */ }
  }

  function ensureActiveProject() {
    const br = B();
    if (!br) return null;
    const pkg = br.getState().pkg || {};
    if (!v3.projects[v3.activeProjectId]) {
      const id = v3.activeProjectId;
      v3.projects[id] = {
        id,
        revision: 1,
        title: pkg.title || '',
        subtitle: pkg.subtitle || '',
        genre: pkg.genre || 'NONFICTION',
        draftNote: '',
        epistemicTag: 'FACT',
        version: 1,
        rightsVerified: false,
        printTemplateReady: false,
        marketing: M().makeDefaultMarketing({ id, title: pkg.title || '', genre: pkg.genre || 'NONFICTION', version: 1 })
      };
    }
    return v3.projects[v3.activeProjectId];
  }

  function persistVaultMeta() {
    try {
      const slim = {};
      for (const [id, p] of Object.entries(v3.projects)) {
        slim[id] = {
          id: p.id, revision: p.revision || 1, title: p.title || '', subtitle: p.subtitle || '',
          genre: p.genre || 'NONFICTION', draftNote: p.draftNote || '', epistemicTag: p.epistemicTag || 'FACT',
          version: p.version || 1, rightsVerified: Boolean(p.rightsVerified), printTemplateReady: Boolean(p.printTemplateReady),
          marketing: p.marketing
        };
      }
      localStorage.setItem(VAULT_KEY, JSON.stringify({ activeProjectId: v3.activeProjectId, projects: slim }));
    } catch (e) { /* storage full handled by draft saver */ }
  }

  function loadVaultMeta() {
    try {
      const raw = localStorage.getItem(VAULT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.projects && typeof parsed.projects === 'object') {
        v3.projects = parsed.projects;
        if (parsed.activeProjectId && v3.projects[parsed.activeProjectId]) {
          v3.activeProjectId = parsed.activeProjectId;
        }
      }
    } catch (e) { /* ignore corrupt metadata */ }
  }

  // Sync live project fields from the REAL shared store (`state.pkg` & Production DOM inputs).
  function syncFromRealStore() {
    const p = ensureActiveProject();
    const br = B();
    if (!p || !br) return p;
    const pkg = br.getState().pkg || {};
    p.title = String(pkg.title ?? p.title ?? '');
    p.subtitle = String(pkg.subtitle ?? p.subtitle ?? '');
    const mkt = M().cloneMarketing(p.marketing, p);
    // Do NOT clobber YouTube SEO when reading KDP keywords!
    p.marketing = mkt;
    return p;
  }

  async function saveRealDraftNow(sourceLabel) {
    const br = B();
    if (!br) return { ok: false, error: 'Bridge unavailable' };
    persistVaultMeta();
    const p = ensureActiveProject();
    const statusEl = $('d3SaveStatus');
    const stripSave = $('d3StripSaveStatus');
    const titleLen = String(p?.title || '').trim().length;
    try {
      if (statusEl) statusEl.textContent = 'Saving locally…';
      await br.saveDraftNow();
      const stamp = new Date().toLocaleTimeString([], { hour12: false });
      v3.lastSavedTime = stamp;
      const warn = titleLen < 3 ? ' · Title incomplete — blocks final readiness only' : '';
      const msg = `Saved locally · ${stamp} [TESTED]${warn}`;
      if (statusEl) statusEl.textContent = msg;
      if (stripSave) {
        stripSave.textContent = navigator.onLine ? `Saved · ${stamp}` : `Offline · Saved ${stamp}`;
        stripSave.className = 'd3-status-chip ' + (navigator.onLine ? 'd3-badge-pass' : 'd3-badge-hold');
      }
      if (sourceLabel) toast(titleLen < 3 ? 'Draft saved locally · Title incomplete (blocks final readiness only)' : 'Draft saved locally · Shared across Easy & Pro');
      return { ok: true, stamp };
    } catch (err) {
      const msg = 'Save Failed · Retry Required';
      if (statusEl) statusEl.textContent = msg + ' (' + (err?.message || 'storage error') + ')';
      if (stripSave) { stripSave.textContent = msg; stripSave.className = 'd3-status-chip d3-badge-err'; }
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function updateReadinessBannerOnly() {
    const p = syncFromRealStore();
    if (!p) return;
    const br = B();
    const titleEl = $('easyTitleInput');
    const titleErrEl = $('easyTitleWarn');
    const isShort = p.title.trim().length < 3;
    if (titleEl) {
      titleEl.setAttribute('aria-invalid', isShort ? 'true' : 'false');
      titleEl.classList.toggle('is-invalid', isShort);
    }
    if (titleErrEl) {
      titleErrEl.hidden = !isShort;
      titleErrEl.textContent = v3.lang === 'bn'
        ? 'ড্রাফট লোকালি সেভ হবে · শিরোনাম কমপক্ষে ৩ অক্ষর না হলে শুধু ফাইনাল রেডিনেস বন্ধ থাকবে।'
        : 'Draft saves locally · Title under 3 characters blocks final readiness only.';
    }
    const counts = br ? br.getCounts() : { plates: 0, aplus: 0, hasCover: false, words: 0 };
    const kpis = {
      easyKpiWords: counts.words.toLocaleString(),
      easyKpiPlates: `${counts.plates} / ${counts.plateTarget || 60}`,
      easyKpiAplus: String(counts.aplus),
      easyKpiHold: String(computeHoldCount(p, counts))
    };
    for (const [id, val] of Object.entries(kpis)) {
      const el = $(id);
      if (el) el.textContent = val;
    }
    updateExportGatesInPlace();
  }

  function computeHoldCount(p, counts) {
    let holds = 0;
    if (!p.title || p.title.trim().length < 3) holds++;
    if (!counts.hasCover) holds++;
    if (!counts.words) holds++;
    if (!p.rightsVerified) holds++;
    if (!p.printTemplateReady) holds++;
    if (Array.isArray(p.marketing?.kdpKeywords) && p.marketing.kdpKeywords.some(k => String(k || '').length > 50)) holds++;
    if (v3.bleedOptIn && !v3.bleedTemplateId.trim()) holds++;
    return holds;
  }

  function refreshProjectSelector() {
    const sel = $('d3ProjectSelect');
    if (!sel) return;
    const entries = Object.values(v3.projects);
    sel.replaceChildren(...entries.map(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.title.trim() || '(Untitled Draft)';
      opt.selected = p.id === v3.activeProjectId;
      return opt;
    }));
  }

  async function switchProject(targetId) {
    if (!targetId || targetId === v3.activeProjectId || !v3.projects[targetId]) return;
    const br = B();
    // Flush current project snapshot to its own IndexedDB key before switching (U11).
    try {
      await br.saveDraftNow();
      const curRec = await br.readCurrentDraft();
      if (curRec) await br.storeProjectSnapshot(v3.activeProjectId, { pkg: JSON.parse(JSON.stringify(br.getState().pkg)), draft: curRec, meta: v3.projects[v3.activeProjectId] });
    } catch (e) { /* continue carefully */ }

    v3.activeProjectId = targetId;
    const target = v3.projects[targetId];
    const snap = await br.loadProjectSnapshot(targetId);
    if (snap?.pkg && snap?.draft) {
      await br.applyProjectSnapshot(snap.pkg, snap.draft);
    } else {
      br.getState().pkg.title = target.title;
      br.getState().pkg.subtitle = target.subtitle;
      br.renderHeaderAndBanner();
    }
    v3.tier2Approved = false;
    v3.tier3Confirmed = false;
    persistVaultMeta();
    syncInputsFromActiveProject();
    refreshProjectSelector();
    renderLibraryCards();
    renderMarketingState();
    updateReadinessBannerOnly();
    toast(`Opened "${target.title || 'Untitled Draft'}" (isolated project ${targetId})`);
  }

  async function createNewProject() {
    const br = B();
    const curRec = await br.readCurrentDraft().catch(() => null);
    if (curRec) {
      await br.storeProjectSnapshot(v3.activeProjectId, {
        pkg: JSON.parse(JSON.stringify(br.getState().pkg)),
        draft: curRec,
        meta: v3.projects[v3.activeProjectId]
      });
    }
    const id = 'proj_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const title = `New Book Draft ${Object.keys(v3.projects).length + 1}`;
    v3.projects[id] = {
      id, revision: 1, title, subtitle: '', genre: 'NONFICTION', draftNote: '', epistemicTag: 'FACT',
      version: 1, rightsVerified: false, printTemplateReady: false,
      marketing: M().makeDefaultMarketing({ id, title, genre: 'NONFICTION', version: 1 })
    };
    const blankDraft = br.makeBlankDraft(title);
    await br.storeProjectSnapshot(id, { pkg: { ...br.getState().pkg, title, subtitle: '' }, draft: blankDraft, meta: v3.projects[id] });
    v3.activeProjectId = id;
    await br.applyProjectSnapshot({ ...br.getState().pkg, title, subtitle: '' }, blankDraft);
    v3.tier2Approved = false;
    v3.tier3Confirmed = false;
    persistVaultMeta();
    syncInputsFromActiveProject();
    refreshProjectSelector();
    renderLibraryCards();
    renderMarketingState();
    updateReadinessBannerOnly();
    toast(`Created isolated project: ${title}`);
  }

  function applyModeUI(announce = false) {
    const isEasy = v3.mode === 'easy';
    document.body.classList.toggle('d3-mode-easy', isEasy);
    document.body.classList.toggle('d3-mode-pro', !isEasy);
    const bEasy = $('d3ModeEasy');
    const bPro = $('d3ModePro');
    if (bEasy) bEasy.setAttribute('aria-pressed', String(isEasy));
    if (bPro) bPro.setAttribute('aria-pressed', String(!isEasy));
    const easyPanel = $('dampyEasyPanel');
    if (easyPanel) easyPanel.hidden = !isEasy;
    if (announce) {
      toast(v3.lang === 'bn'
        ? `${isEasy ? 'সহজ' : 'প্রো'} মোড চালু · সব ডেটা অক্ষুণ্ণ আছে`
        : `Shared state synced · Switched to ${isEasy ? 'Easy' : 'Pro'} Mode · 0 data lost`);
    }
  }

  function applyLangUI() {
    document.documentElement.lang = v3.lang;
    const bEn = $('d3LangEn');
    const bBn = $('d3LangBn');
    if (bEn) bEn.setAttribute('aria-pressed', String(v3.lang === 'en'));
    if (bBn) bBn.setAttribute('aria-pressed', String(v3.lang === 'bn'));
    document.querySelectorAll('[data-d3-i18n]').forEach(el => {
      el.textContent = t(el.getAttribute('data-d3-i18n'));
    });
    const bEasy = $('d3ModeEasy');
    const bPro = $('d3ModePro');
    if (bEasy) bEasy.textContent = t('easy');
    if (bPro) bPro.textContent = t('pro');
    updateReadinessBannerOnly();
    updateVoiceButtonState();
    updateExportGatesInPlace();
  }

  function setEasyStep(step) {
    v3.easyStep = Math.max(1, Math.min(5, Number(step) || 1));
    document.querySelectorAll('[data-d3-step]').forEach(btn => {
      const n = Number(btn.getAttribute('data-d3-step'));
      btn.setAttribute('aria-current', n === v3.easyStep ? 'step' : 'false');
      btn.classList.toggle('is-done', n < v3.easyStep);
    });
    document.querySelectorAll('[data-d3-step-pane]').forEach(pane => {
      pane.hidden = Number(pane.getAttribute('data-d3-step-pane')) !== v3.easyStep;
    });
    const prev = $('d3EasyPrev');
    const next = $('d3EasyNext');
    if (prev) prev.disabled = v3.easyStep === 1;
    if (next) next.textContent = v3.easyStep === 5 ? `${t('goExport')} →` : `${t('nextStep')} →`;
    const badge = $('d3EasyStepCounter');
    if (badge) badge.textContent = `Step ${v3.easyStep} / 5`;
  }

  function syncInputsFromActiveProject() {
    const p = syncFromRealStore();
    if (!p) return;
    const setVal = (id, val) => { const el = $(id); if (el && document.activeElement !== el) el.value = val; };
    setVal('easyTitleInput', p.title || '');
    setVal('easySubtitleInput', p.subtitle || '');
    setVal('easyNoteInput', p.draftNote || '');
    setVal('easyGenreSelect', p.genre || 'NONFICTION');
    setVal('easyEpistemicSelect', p.epistemicTag || 'FACT');
    // Marketing fields (separate YouTube SEO vs KDP 7 keywords!)
    const mkt = p.marketing;
    setVal('mktHookEditor', mkt.hooks?.[mkt.duration] || '');
    setVal('mktYtTitle', mkt.youtubeSeo?.title || '');
    setVal('mktYtDesc', mkt.youtubeSeo?.description || '');
    setVal('mktYtTags', (mkt.youtubeSeo?.hashtags || []).join(' '));
    for (let i = 0; i < 7; i++) setVal(`mktKdpKw${i}`, mkt.kdpKeywords?.[i] || '');
    const chkSafe = $('mktSafeZoneChk');
    if (chkSafe) chkSafe.checked = mkt.showSafeZone !== false;
    const chkAi = $('mktAiDisclosureChk');
    if (chkAi) chkAi.checked = Boolean(mkt.aiDisclosure);
    const chkPub = $('mktPublishedChk');
    if (chkPub) chkPub.checked = Boolean(mkt.published);
    drawMarketingCanvas();
    updateSeoValidationInPlace();
    renderShotList();
    renderVariants();
    renderRightsGateTable();
    renderMetricsList();
  }

  // ==================== BUILD TOP STRIP & EASY MODE (MOUNTED ONCE — NO INPUT FOCUS LOSS) ====================
  function buildControlStrip() {
    const main = $('mainContent') || document.querySelector('main.dampy-main');
    if (!main || $('d3ControlStrip')) return;
    const strip = document.createElement('div');
    strip.id = 'd3ControlStrip';
    strip.className = 'd3-strip';
    strip.innerHTML = `
      <div class="d3-strip-group">
        <div class="d3-seg" role="group" aria-label="Studio Mode">
          <button type="button" id="d3ModeEasy" aria-pressed="true">Easy</button>
          <button type="button" id="d3ModePro" aria-pressed="false">Pro</button>
        </div>
        <div class="d3-seg d3-seg-emerald" role="group" aria-label="Language">
          <button type="button" id="d3LangEn" aria-pressed="true">EN</button>
          <button type="button" id="d3LangBn" aria-pressed="false">বাংলা</button>
        </div>
        <label class="dampy-sr-only" for="d3ProjectSelect">Active book project</label>
        <select id="d3ProjectSelect" class="d3-project-select" aria-label="Active book project"></select>
        <button type="button" id="d3NewProjectBtn" class="d3-pill-btn" aria-label="Create new book project">+ Book</button>
      </div>
      <div class="d3-strip-group">
        <span id="d3StripSaveStatus" class="d3-status-chip d3-badge-pass" role="status" aria-live="polite">Saved locally</span>
        <span id="d3StripOfflineBadge" class="d3-status-chip d3-badge-info" role="status">Online</span>
        <button type="button" id="d3OpenGuideBtn" class="d3-pill-btn" data-d3-i18n="guide">DAMPY Guide</button>
        <button type="button" id="d3OpenTokensBtn" class="d3-pill-btn" data-d3-i18n="tokens">Tokens</button>
      </div>
    `;
    main.insertBefore(strip, main.firstChild);

    $('d3ModeEasy').addEventListener('click', () => {
      v3.mode = 'easy';
      applyModeUI(true);
      B().switchTab('home');
    });
    $('d3ModePro').addEventListener('click', () => {
      v3.mode = 'pro';
      applyModeUI(true);
    });
    $('d3LangEn').addEventListener('click', () => { v3.lang = 'en'; applyLangUI(); });
    $('d3LangBn').addEventListener('click', () => { v3.lang = 'bn'; applyLangUI(); });
    $('d3ProjectSelect').addEventListener('change', (e) => switchProject(e.target.value));
    $('d3NewProjectBtn').addEventListener('click', () => createNewProject());
    $('d3OpenGuideBtn').addEventListener('click', () => openGuideDialog());
    $('d3OpenTokensBtn').addEventListener('click', () => $('dampyTokensDialog')?.showModal());
  }

  function buildEasyPanel() {
    const home = $('view-home');
    if (!home || $('dampyEasyPanel')) return;
    // Mark legacy home hero/tiles as pro-only visual layout while keeping #goHybrid, #dampyBackup, #dampyBinBackup visible always!
    Array.from(home.children).forEach(ch => {
      if (ch.classList.contains('dampy-steps') || ch.classList.contains('dampy-readiness')) {
        ch.classList.add('d3-pro-only-home');
      }
    });

    const panel = document.createElement('div');
    panel.id = 'dampyEasyPanel';
    panel.className = 'd3-root';
    panel.innerHTML = `
      <div class="d3-shell">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <div>
            <h2 class="d3-h1" data-d3-i18n="easyTitle">Guided Book Creation</h2>
            <p class="d3-muted" data-d3-i18n="easySub">Step-by-step workspace · Switch to Pro anytime with zero data loss</p>
          </div>
          <div class="d3-row-wrap">
            <span class="d3-status-chip d3-badge-pass" id="d3EasyProvBadge">TESTED · Local Draft Store</span>
            <button type="button" id="d3EasyToProBtn" class="d3-btn-outline" data-d3-i18n="switchPro">Open in Pro Mode</button>
          </div>
        </div>

        <div class="d3-step-bar" role="group" aria-label="Easy creation steps">
          <button type="button" class="d3-chip-btn" data-d3-step="1" aria-current="step" data-d3-i18n="step1">1. Topic &amp; Book</button>
          <button type="button" class="d3-chip-btn" data-d3-step="2" data-d3-i18n="step2">2. Fact / Fiction</button>
          <button type="button" class="d3-chip-btn" data-d3-step="3" data-d3-i18n="step3">3. Chapter Note</button>
          <button type="button" class="d3-chip-btn" data-d3-step="4" data-d3-i18n="step4">4. Visual Slots</button>
          <button type="button" class="d3-chip-btn" data-d3-step="5" data-d3-i18n="step5">5. Ready Check</button>
        </div>

        <div class="d3-card">
          <div class="d3-row-wrap" style="justify-content:space-between;">
            <span class="d3-status-chip d3-badge-info" id="d3EasyStepCounter">Step 1 / 5</span>
            <span class="d3-muted" id="d3SaveStatus" role="status" aria-live="polite">Saved locally</span>
          </div>

          <div data-d3-step-pane="1" style="display:flex;flex-direction:column;gap:12px;">
            <div>
              <label class="d3-label" for="easyTitleInput" data-d3-i18n="titleLabel">Book Title (synced live with Pro &amp; Production)</label>
              <input id="easyTitleInput" type="text" class="d3-input" aria-describedby="easyTitleWarn" autocomplete="off" />
              <p id="easyTitleWarn" class="d3-banner-warn" style="margin-top:8px;" hidden></p>
            </div>
            <div class="d3-grid-2">
              <div>
                <label class="d3-label" for="easySubtitleInput" data-d3-i18n="subtitleLabel">Subtitle</label>
                <input id="easySubtitleInput" type="text" class="d3-input" autocomplete="off" />
              </div>
              <div>
                <label class="d3-label" for="easyGenreSelect" data-d3-i18n="genreLabel">Genre / Classification</label>
                <select id="easyGenreSelect" class="d3-select">
                  <option value="NONFICTION">NONFICTION (Documentary / History)</option>
                  <option value="FICTION">FICTION (Historical Novel)</option>
                </select>
              </div>
            </div>
            <div class="d3-card-muted">
              <div style="font-weight:700;font-size:14px;">Default Book Profile: 6 × 9 in · No Bleed · Premium Color · 60 Illustrations</div>
              <p class="d3-muted">Bleed is OFF by default and requires explicit opt-in with an official KDP template.</p>
            </div>
            <div class="d3-row-wrap">
              <button type="button" id="d3LoadTopicsBtn" class="d3-btn-outline">Browse Cached Public Topic Leads</button>
              <span class="d3-status-chip d3-badge-hold">SIMULATED · Prototype / Dry-Run</span>
            </div>
            <div id="d3TopicsList" class="d3-grid-2" hidden></div>
          </div>

          <div data-d3-step-pane="2" hidden style="display:flex;flex-direction:column;gap:12px;">
            <label class="d3-label" for="easyEpistemicSelect">Content Classification (Epistemic Tag)</label>
            <select id="easyEpistemicSelect" class="d3-select">
              <option value="FACT">[FACT] Documented primary-source nonfiction</option>
              <option value="RECONSTRUCTION">[RECONSTRUCTION] Clearly labeled visual/narrative reconstruction</option>
              <option value="FICTION">[FICTION] Historical fiction / creative work</option>
            </select>
            <p class="d3-muted">Never present AI reconstructions as real archival footage. Labels persist into Marketing Studio &amp; Export manifests.</p>
          </div>

          <div data-d3-step-pane="3" hidden style="display:flex;flex-direction:column;gap:12px;">
            <label class="d3-label" for="easyNoteInput" data-d3-i18n="noteLabel">Guided Editorial Note / Guardrail</label>
            <textarea id="easyNoteInput" class="d3-textarea" rows="4" placeholder="Record source checks, historical caveats, or chapter notes..."></textarea>
            <button type="button" id="d3JumpProductionBtn" class="d3-btn-outline">Open Full Manuscript &amp; Sources Editor (Pro)</button>
          </div>

          <div data-d3-step-pane="4" hidden style="display:flex;flex-direction:column;gap:12px;">
            <p class="d3-body">Visual slots read directly from the real Production asset store (original bytes preserved, 200-plate cap).</p>
            <div class="d3-row-wrap">
              <button type="button" id="d3JumpArtBtn" class="d3-btn-outline">Open Cover, Plates &amp; A+ Manager</button>
              <button type="button" id="d3JumpMktBtn" class="d3-btn-outline">Open Marketing &amp; Shorts Studio</button>
            </div>
          </div>

          <div data-d3-step-pane="5" hidden style="display:flex;flex-direction:column;gap:12px;">
            <div class="d3-banner-warn"><strong>KDP-Ready: FALSE</strong> — Review rights, official cover templates, and Amazon Previewers before any publication. Draft saving is never blocked.</div>
            <button type="button" id="d3JumpExportBtn" class="d3-btn-outline">Open Hybrid Export &amp; 3-Tier Gates</button>
          </div>

          <div class="d3-grid-4">
            <div class="d3-card-muted"><div class="d3-muted">Words</div><div id="easyKpiWords" style="font-size:20px;font-weight:700;">0</div></div>
            <div class="d3-card-muted"><div class="d3-muted">Plates</div><div id="easyKpiPlates" style="font-size:20px;font-weight:700;">0 / 60</div></div>
            <div class="d3-card-muted"><div class="d3-muted">A+ Images</div><div id="easyKpiAplus" style="font-size:20px;font-weight:700;">0</div></div>
            <div class="d3-card-muted"><div class="d3-muted">HOLD Gates</div><div id="easyKpiHold" style="font-size:20px;font-weight:700;color:#9A5B04;">0</div></div>
          </div>

          <div class="d3-row-wrap" style="justify-content:space-between;padding-top:8px;border-top:1px solid #EFE8DA;">
            <button type="button" id="d3EasyPrev" class="d3-btn-outline" disabled data-d3-i18n="prevStep">Back</button>
            <div class="d3-row-wrap">
              <button type="button" id="d3EasySaveBtn" class="d3-btn-lg d3-mobile-full" data-d3-i18n="saveDraft">Save Draft Locally</button>
              <button type="button" id="d3EasyNext" class="d3-btn-md d3-mobile-full" data-d3-i18n="nextStep">Next Step →</button>
            </div>
          </div>
        </div>
      </div>

      <div class="d3-shell">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <div>
            <h2 class="d3-h2">Offline Library &amp; On-Device Storage</h2>
            <p class="d3-muted" id="d3StorageReadout">Checking storage estimate…</p>
          </div>
          <span class="d3-status-chip d3-badge-hold" id="d3StorageProv">SIMULATED · Checking</span>
        </div>
        <div id="d3LibraryCards" class="d3-grid-3"></div>
      </div>
    `;

    home.prepend(panel);

    // Bind step chips
    panel.querySelectorAll('[data-d3-step]').forEach(btn => {
      btn.addEventListener('click', () => setEasyStep(btn.getAttribute('data-d3-step')));
    });
    $('d3EasyPrev').addEventListener('click', () => setEasyStep(v3.easyStep - 1));
    $('d3EasyNext').addEventListener('click', () => {
      if (v3.easyStep < 5) setEasyStep(v3.easyStep + 1);
      else B().switchTab('production');
    });
    $('d3EasyToProBtn').addEventListener('click', () => { v3.mode = 'pro'; applyModeUI(true); });
    $('d3EasySaveBtn').addEventListener('click', () => saveRealDraftNow('easy-save'));
    $('d3JumpProductionBtn').addEventListener('click', () => { v3.mode = 'pro'; applyModeUI(false); B().switchTab('production'); });
    $('d3JumpArtBtn').addEventListener('click', () => { v3.mode = 'pro'; applyModeUI(false); B().switchTab('production'); });
    $('d3JumpMktBtn').addEventListener('click', () => B().switchTab('hype'));
    $('d3JumpExportBtn').addEventListener('click', () => { v3.mode = 'pro'; applyModeUI(false); B().switchTab('production'); $('dampyHybridV3Gates')?.scrollIntoView({ behavior: 'auto', block: 'start' }); });

    // FOCUS-SAFE INPUT BINDINGS (ZERO innerHTML re-render on input; IME composition safe for Bengali!)
    const onTitleChange = () => {
      const p = ensureActiveProject();
      const val = $('easyTitleInput').value;
      p.title = val;
      p.revision = (p.revision || 1) + 1;
      B().getState().pkg.title = val;
      const banner = $('bannerBookTitle');
      if (banner) banner.textContent = val || '(Untitled Draft)';
      const selOpt = $('d3ProjectSelect')?.querySelector(`option[value="${p.id}"]`);
      if (selOpt) selOpt.textContent = val.trim() || '(Untitled Draft)';
      persistVaultMeta();
      updateReadinessBannerOnly();
      B().scheduleSave();
    };
    let composingTitle = false;
    $('easyTitleInput').addEventListener('compositionstart', () => { composingTitle = true; });
    $('easyTitleInput').addEventListener('compositionend', () => { composingTitle = false; onTitleChange(); });
    $('easyTitleInput').addEventListener('input', () => { if (!composingTitle) onTitleChange(); });

    $('easySubtitleInput').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.subtitle = e.target.value;
      p.revision = (p.revision || 1) + 1;
      B().getState().pkg.subtitle = e.target.value;
      persistVaultMeta();
      B().scheduleSave();
    });
    $('easyNoteInput').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.draftNote = e.target.value;
      p.revision = (p.revision || 1) + 1;
      persistVaultMeta();
      B().scheduleSave();
    });
    $('easyGenreSelect').addEventListener('change', (e) => {
      const p = ensureActiveProject();
      p.genre = e.target.value;
      persistVaultMeta();
      renderLibraryCards();
    });
    $('easyEpistemicSelect').addEventListener('change', (e) => {
      const p = ensureActiveProject();
      p.epistemicTag = e.target.value;
      p.marketing.epistemicTag = e.target.value;
      persistVaultMeta();
      drawMarketingCanvas();
    });

    $('d3LoadTopicsBtn').addEventListener('click', () => {
      const list = $('d3TopicsList');
      list.hidden = !list.hidden;
      if (list.hidden) return;
      const items = G().getWeeklyTopicSuggestions();
      list.innerHTML = items.map(it => `
        <div class="d3-card-muted">
          <div style="font-weight:700;">${esc(it.titleEn)}</div>
          <div class="d3-muted" lang="bn">${esc(it.titleBn)}</div>
          <div class="d3-muted">${esc(it.audienceHook)} · [${esc(it.epistemic)}] · ${esc(it.rightsFlag)}</div>
          <button type="button" class="d3-btn-outline" style="margin-top:8px;" data-d3-use-topic="${esc(it.id)}">Use Topic (6×9 No-Bleed · 60 plates)</button>
        </div>
      `).join('');
      list.querySelectorAll('[data-d3-use-topic]').forEach(btn => {
        btn.addEventListener('click', () => {
          const hit = items.find(x => x.id === btn.getAttribute('data-d3-use-topic'));
          if (!hit) return;
          const inp = $('easyTitleInput');
          inp.value = hit.titleEn;
          onTitleChange();
          toast('Topic loaded into Easy draft (cached lead, verify sources before citing).');
        });
      });
    });
  }

  function renderLibraryCards() {
    const box = $('d3LibraryCards');
    if (!box) return;
    const list = Object.values(v3.projects);
    box.innerHTML = list.map(bk => `
      <div class="d3-card" style="${bk.id === v3.activeProjectId ? 'border:2px solid #E5B35D;' : ''}">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <span class="d3-status-chip d3-badge-info">${esc(bk.genre || 'NONFICTION')}</span>
          <span class="d3-mono" style="font-size:12px;">v${bk.version || 1} · r${bk.revision || 1}</span>
        </div>
        <div style="font-weight:700;font-size:16px;">${esc(bk.title || '(Untitled Draft)')}</div>
        <div class="d3-muted d3-mono" style="font-size:12px;">${esc(bk.id)}</div>
        <button type="button" class="d3-btn-outline" data-d3-open-proj="${esc(bk.id)}">${bk.id === v3.activeProjectId ? 'Active Book' : 'Open Book'}</button>
      </div>
    `).join('');
    box.querySelectorAll('[data-d3-open-proj]').forEach(btn => {
      btn.addEventListener('click', () => switchProject(btn.getAttribute('data-d3-open-proj')));
    });
    updateStorageEstimate();
  }

  async function updateStorageEstimate() {
    const el = $('d3StorageReadout');
    const badge = $('d3StorageProv');
    if (!el || !badge) return;
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        const usedMb = ((est.usage || 0) / 1048576).toFixed(2);
        const quotaMb = ((est.quota || 0) / 1048576).toFixed(0);
        el.textContent = `On-device browser/WebView storage: ${usedMb} MB used of ~${quotaMb} MB quota`;
        badge.textContent = 'TESTED · Verified Runtime';
        badge.className = 'd3-status-chip d3-badge-pass';
        return;
      } catch (e) { /* fall through */ }
    }
    el.textContent = 'Storage quota API unavailable on this runtime.';
    badge.textContent = t('simBadge');
    badge.className = 'd3-status-chip d3-badge-hold';
  }

  // ==================== MARKETING STUDIO V3 (#view-hype) ====================
  function buildMarketingV3() {
    const hype = $('view-hype');
    if (!hype || $('dampyMarketingV3')) return;
    const mount = document.createElement('div');
    mount.id = 'dampyMarketingV3';
    mount.className = 'd3-root';
    mount.innerHTML = `
      <div class="d3-shell">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <div>
            <h2 class="d3-h1">Marketing &amp; Shorts Studio (V3 Local MVP)</h2>
            <p class="d3-muted">100% local · 0 paid credits · Separate from master manuscript &amp; KDP book ZIP</p>
          </div>
          <span id="mktEngineBadge" class="d3-status-chip d3-badge-hold">SIMULATED · Checking codec</span>
        </div>

        <div class="d3-mkt-split">
          <div class="d3-emerald">
            <div class="d3-row-wrap" style="justify-content:space-between;">
              <div class="d3-seg d3-seg-emerald" role="group" aria-label="Video aspect ratio">
                <button type="button" id="mktRatio916" aria-pressed="true">9:16 Shorts</button>
                <button type="button" id="mktRatio169" aria-pressed="false">16:9 Promo</button>
              </div>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;min-height:44px;cursor:pointer;">
                <input id="mktSafeZoneChk" type="checkbox" checked style="width:18px;height:18px;accent-color:#E5B35D;" />
                <span>UI Safe Zone (configurable)</span>
              </label>
            </div>

            <div id="mktStageWrap" class="d3-stage-wrap">
              <canvas id="mktPreviewCanvas" width="1080" height="1920" aria-label="Marketing preview canvas"></canvas>
              <video id="mktPreviewVideo" controls playsinline loop hidden aria-label="Rendered marketing preview video"></video>
              <div id="mktSafeOverlay" class="d3-safe-zone" aria-hidden="true">
                <div class="d3-safe-top">TOP 220px GUIDE</div>
                <div class="d3-safe-bottom">BOTTOM 380px CAPTIONS</div>
                <div class="d3-safe-right"></div>
              </div>
            </div>

            <div class="d3-row-wrap" style="justify-content:space-between;">
              <span class="d3-muted" style="font-size:12px;">Safe-zone guide is configurable, not universal YouTube UI geometry.</span>
              <div class="d3-row-wrap">
                <button type="button" id="mktCornerLeft" class="d3-chip-btn" aria-pressed="true">Badge Top-Left</button>
                <button type="button" id="mktCornerRight" class="d3-chip-btn" aria-pressed="false">Badge Top-Right</button>
              </div>
            </div>

            <div id="mktRenderStateBox" class="d3-card-muted" style="color:#10201C;">
              <div style="font-weight:700;" id="mktRenderStateLabel">State: IDLE</div>
              <progress id="mktRenderProgress" class="d3-progress" max="100" value="0" hidden aria-label="Video render progress"></progress>
              <div id="mktRenderMeta" class="d3-mono" style="font-size:12px;">0% · Frame 0 / 0</div>
            </div>
            <div id="mktRenderErrorBox" class="d3-banner-err" role="alert" hidden></div>

            <div class="d3-row-wrap">
              <button type="button" id="mktRenderBtn" class="d3-btn-lg d3-mobile-full">Render Local Video</button>
              <button type="button" id="mktNativeMp4Btn" class="d3-btn-md d3-mobile-full" hidden>Export 1080×1920 H.264 MP4 (Audio)</button>
              <button type="button" id="mktCancelRenderBtn" class="d3-btn-danger" hidden>Cancel Render</button>
              <button type="button" id="mktRetry720Btn" class="d3-btn-outline" hidden>Retry 720p Safe</button>
            </div>
            <div class="d3-row-wrap" style="align-items:center;">
              <label for="mktAudioModeSel" class="d3-muted" style="font-size:12px;">MP4 Audio Track:</label>
              <select id="mktAudioModeSel" class="d3-select" style="width:auto;min-height:44px;font-size:13px;" aria-label="MP4 audio track mode">
                <option value="auto">Auto (Offline TTS if installed, else cue bed)</option>
                <option value="cue-bed">Documentary Ambient Cue Bed (AAC)</option>
                <option value="silent">Silent (Video Only)</option>
              </select>
            </div>
            <p id="mktNativeMp4Status" class="d3-muted" role="status" aria-live="polite" style="font-size:12px;"></p>
            <div class="d3-row-wrap">
              <button type="button" id="mktExportFrame916" class="d3-btn-outline">Save 1080×1920 PNG</button>
              <button type="button" id="mktExportFrame169" class="d3-btn-outline">Save 1920×1080 PNG</button>
              <button type="button" id="mktExportSrtBtn" class="d3-btn-outline">Save .SRT</button>
              <button type="button" id="mktExportZipBtn" class="d3-btn-md">Export Marketing ZIP</button>
            </div>
            <div class="d3-row-wrap">
              <button type="button" id="mktMockYtBtn" class="d3-btn-outline">Simulate Private YouTube Upload</button>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:14px;">
            <div class="d3-card">
              <div class="d3-row-wrap" style="justify-content:space-between;">
                <h3 class="d3-h2">Storyboard &amp; Captions (15 / 30 / 60s)</h3>
                <div class="d3-seg" role="group" aria-label="Cut duration">
                  <button type="button" data-mkt-dur="15" aria-pressed="false">15s</button>
                  <button type="button" data-mkt-dur="30" aria-pressed="true">30s</button>
                  <button type="button" data-mkt-dur="60" aria-pressed="false">60s</button>
                </div>
              </div>
              <label class="d3-label" for="mktHookEditor">Active Hook / Narration Script</label>
              <textarea id="mktHookEditor" class="d3-textarea" rows="3"></textarea>
              <div class="d3-row-wrap">
                <label style="display:inline-flex;align-items:center;gap:6px;min-height:44px;font-size:14px;">
                  <input id="mktAiDisclosureChk" type="checkbox" style="width:18px;height:18px;" />
                  <span>Realistic reconstruction / AI-use disclosure</span>
                </label>
                <label style="display:inline-flex;align-items:center;gap:6px;min-height:44px;font-size:14px;">
                  <input id="mktPublishedChk" type="checkbox" style="width:18px;height:18px;" />
                  <span>Book actually published (off blocks "buy now")</span>
                </label>
              </div>
              <div id="mktShotsList" style="display:flex;flex-direction:column;gap:8px;"></div>
              <div class="d3-row-wrap">
                <button type="button" id="mktShotUndoBtn" class="d3-btn-outline">Undo Shot Reorder</button>
                <span class="d3-muted">No music by default (use muted or authorized local audio only).</span>
              </div>
            </div>

            <div class="d3-card">
              <h3 class="d3-h2">3 Hook / Title / Thumbnail Variants (Compare)</h3>
              <div id="mktVariantsList" class="d3-grid-3"></div>
            </div>

            <div class="d3-card" id="mktYoutubeSeoCard">
              <div class="d3-row-wrap" style="justify-content:space-between;">
                <h3 class="d3-h2" data-d3-i18n="ytSeoHead">YouTube SEO Metadata (Separate from KDP)</h3>
                <span id="mktYtTitleCount" class="d3-mono" style="font-size:12px;">0 / 100</span>
              </div>
              <label class="d3-label" for="mktYtTitle">YouTube Title (max 100 chars)</label>
              <input id="mktYtTitle" type="text" class="d3-input" autocomplete="off" />
              <label class="d3-label" for="mktYtDesc">YouTube Description</label>
              <textarea id="mktYtDesc" class="d3-textarea" rows="2"></textarea>
              <label class="d3-label" for="mktYtTags">Hashtags (space separated)</label>
              <input id="mktYtTags" type="text" class="d3-input" autocomplete="off" />
              <div id="mktChapterStatus" class="d3-card-muted d3-mono" style="font-size:12px;white-space:pre-line;" role="status" aria-live="polite"></div>
              <div id="mktSeoWarnings" class="d3-muted" role="status" aria-live="polite"></div>
            </div>

            <div class="d3-card" id="mktKdpKeywordsCard">
              <h3 class="d3-h2" data-d3-i18n="kdpKwHead">Amazon KDP 7 Backend Keyword Slots (≤ 50 chars, Separate from YouTube)</h3>
              <div class="d3-grid-2">
                ${[0, 1, 2, 3, 4, 5, 6].map(i => `
                  <div>
                    <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;">
                      <label for="mktKdpKw${i}">KDP Slot ${i + 1}</label>
                      <span id="mktKdpKwCount${i}" class="d3-mono">0/50 OK</span>
                    </div>
                    <input id="mktKdpKw${i}" data-mkt-kw="${i}" type="text" class="d3-input" autocomplete="off" />
                  </div>
                `).join('')}
              </div>
              <p class="d3-muted">Editing YouTube SEO never modifies KDP keyword slots, and vice versa. Over-limit slots warn inline without blocking draft autosave.</p>
            </div>

            <div class="d3-card">
              <h3 class="d3-h2">Marketing Rights &amp; Provenance Checker</h3>
              <div id="mktRightsList" style="display:flex;flex-direction:column;gap:6px;"></div>
            </div>

            <div class="d3-card">
              <h3 class="d3-h2">Post-Launch Dated Metrics (Manual Only)</h3>
              <div class="d3-grid-3">
                <input id="mktMetDate" type="date" class="d3-input" aria-label="Observation date" />
                <input id="mktMetEngaged" type="number" min="0" class="d3-input" placeholder="Engaged views" aria-label="Engaged views" />
                <input id="mktMetOrdinary" type="number" min="0" class="d3-input" placeholder="Ordinary views" aria-label="Ordinary views" />
              </div>
              <button type="button" id="mktMetAddBtn" class="d3-btn-outline">Record Dated Observation</button>
              <div id="mktMetricsList" class="d3-muted">No post-launch observations recorded.</div>
            </div>
          </div>
        </div>
      </div>
    `;
    hype.prepend(mount);

    const enc = M().detectVideoSupport();
    const nativeMp4Ready = Boolean(window.DampyAndroid && typeof window.DampyAndroid.hasNativeMp4Encoder === 'function' && window.DampyAndroid.hasNativeMp4Encoder());
    const badge = $('mktEngineBadge');
    const mp4Btn = $('mktNativeMp4Btn');
    const mp4Status = $('mktNativeMp4Status');
    if (nativeMp4Ready) {
      let caps = { aac: false, offlineTtsAvailable: false };
      try {
        if (typeof window.DampyAndroid.getPromoCapabilitiesJson === 'function') {
          caps = JSON.parse(window.DampyAndroid.getPromoCapabilitiesJson() || '{}');
        }
      } catch (e) { /* keep defaults */ }
      badge.textContent = caps.aac ? 'TESTED · Native 1080×1920 H.264 + AAC' : 'TESTED · Native 1080×1920 H.264';
      badge.className = 'd3-status-chip d3-badge-pass';
      if (mp4Btn) mp4Btn.hidden = false;
      if (mp4Status) {
        const enTxt = caps.offlineTtsAvailable ? 'installed' : 'none';
        const bnTxt = caps.offlineTtsAvailableBn ? 'installed' : 'none';
        mp4Status.textContent = `Native Android MediaCodec ready (1080×1920, ${caps.aac ? 'AAC audio' : 'video only'}, offline TTS EN: ${enTxt} · BN: ${bnTxt}; ambient cue bed is NOT spoken narration). Low-RAM devices auto-fallback to 720×1280.`;
      }
    } else {
      badge.textContent = enc.label;
      badge.className = 'd3-status-chip ' + (enc.isMp4 ? 'd3-badge-pass' : 'd3-badge-hold');
      if (mp4Btn) mp4Btn.hidden = true;
      if (mp4Status) mp4Status.textContent = 'Native 1080×1920 H.264+AAC encoder is Android APK-only; browser uses MediaRecorder draft (codec depends on browser).';
    }

    const markStale = () => {
      const p = ensureActiveProject();
      p.marketing = M().invalidateYtApproval(p.marketing);
      persistVaultMeta();
    };

    $('mktRatio916').addEventListener('click', () => {
      const p = ensureActiveProject();
      p.marketing.aspectRatio = '9:16';
      $('mktRatio916').setAttribute('aria-pressed', 'true');
      $('mktRatio169').setAttribute('aria-pressed', 'false');
      $('mktStageWrap').classList.remove('is-wide');
      $('mktSafeOverlay').hidden = !p.marketing.showSafeZone;
      markStale();
      drawMarketingCanvas();
    });
    $('mktRatio169').addEventListener('click', () => {
      const p = ensureActiveProject();
      p.marketing.aspectRatio = '16:9';
      $('mktRatio916').setAttribute('aria-pressed', 'false');
      $('mktRatio169').setAttribute('aria-pressed', 'true');
      $('mktStageWrap').classList.add('is-wide');
      $('mktSafeOverlay').hidden = true;
      markStale();
      drawMarketingCanvas();
    });
    $('mktSafeZoneChk').addEventListener('change', (e) => {
      const p = ensureActiveProject();
      p.marketing.showSafeZone = e.target.checked;
      $('mktSafeOverlay').hidden = !e.target.checked || p.marketing.aspectRatio === '16:9';
      persistVaultMeta();
    });
    $('mktCornerLeft').addEventListener('click', () => {
      ensureActiveProject().marketing.badgeCorner = 'top-left';
      $('mktCornerLeft').setAttribute('aria-pressed', 'true');
      $('mktCornerRight').setAttribute('aria-pressed', 'false');
      drawMarketingCanvas();
    });
    $('mktCornerRight').addEventListener('click', () => {
      ensureActiveProject().marketing.badgeCorner = 'top-right';
      $('mktCornerLeft').setAttribute('aria-pressed', 'false');
      $('mktCornerRight').setAttribute('aria-pressed', 'true');
      drawMarketingCanvas();
    });
    mount.querySelectorAll('[data-mkt-dur]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = ensureActiveProject();
        const dur = btn.getAttribute('data-mkt-dur');
        p.marketing.duration = dur;
        p.marketing.shots = M().syncShotsToDuration(p.marketing.shots, Number(dur));
        mount.querySelectorAll('[data-mkt-dur]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        $('mktHookEditor').value = p.marketing.hooks[dur] || '';
        markStale();
        renderShotList();
        updateSeoValidationInPlace();
        drawMarketingCanvas();
      });
    });

    // FOCUS-SAFE INPUT BINDINGS (Zero DOM rebuild on input!)
    $('mktHookEditor').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.marketing.hooks[p.marketing.duration] = e.target.value;
      markStale();
      updateSeoValidationInPlace();
      drawMarketingCanvas();
    });
    $('mktYtTitle').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.marketing.youtubeSeo.title = e.target.value;
      markStale();
      updateSeoValidationInPlace();
    });
    $('mktYtDesc').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.marketing.youtubeSeo.description = e.target.value;
      markStale();
      updateSeoValidationInPlace();
    });
    $('mktYtTags').addEventListener('input', (e) => {
      const p = ensureActiveProject();
      p.marketing.youtubeSeo.hashtags = e.target.value.split(/\s+/).filter(Boolean);
      markStale();
      updateSeoValidationInPlace();
    });
    for (let i = 0; i < 7; i++) {
      $(`mktKdpKw${i}`).addEventListener('input', (e) => {
        const p = ensureActiveProject();
        p.marketing.kdpKeywords[i] = e.target.value;
        persistVaultMeta();
        updateSeoValidationInPlace();
        updateReadinessBannerOnly();
      });
    }
    $('mktAiDisclosureChk').addEventListener('change', (e) => {
      ensureActiveProject().marketing.aiDisclosure = e.target.checked;
      markStale();
      drawMarketingCanvas();
      updateSeoValidationInPlace();
    });
    $('mktPublishedChk').addEventListener('change', (e) => {
      ensureActiveProject().marketing.published = e.target.checked;
      persistVaultMeta();
      updateSeoValidationInPlace();
      drawMarketingCanvas();
    });
    $('mktShotUndoBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      p.marketing = M().undoShots(p.marketing);
      persistVaultMeta();
      renderShotList();
      drawMarketingCanvas();
    });

    $('mktRenderBtn').addEventListener('click', () => startLocalRender(false));
    if (mp4Btn) mp4Btn.addEventListener('click', () => startNativeMp4Render());
    $('mktRetry720Btn').addEventListener('click', () => startLocalRender(true));
    $('mktCancelRenderBtn').addEventListener('click', () => {
      if (v3.renderAbort) v3.renderAbort.abort();
      if (v3.nativeMp4Active && window.DampyAndroid && typeof window.DampyAndroid.cancelPromoMp4 === 'function') {
        window.DampyAndroid.cancelPromoMp4();
      }
    });
    window.addEventListener('dampy-mp4-progress', (ev) => {
      const d = ev?.detail || {};
      const prog = $('mktRenderProgress');
      const lbl = $('mktRenderStateLabel');
      const meta = $('mktRenderMeta');
      if (prog) { prog.hidden = false; prog.value = Number(d.pct) || 0; }
      if (lbl) lbl.textContent = `State: ${d.phase || 'Encoding H.264'}`;
      if (meta) meta.textContent = `${d.pct || 0}% · Frame ${d.frame || 0} / ${d.totalFrames || 0} · Native MP4`;
    });
    window.addEventListener('dampy-mp4-complete', (ev) => {
      const d = ev?.detail || {};
      v3.nativeMp4Active = false;
      const cancelBtn = $('mktCancelRenderBtn');
      const lbl = $('mktRenderStateLabel');
      const meta = $('mktRenderMeta');
      const errBox = $('mktRenderErrorBox');
      const prog = $('mktRenderProgress');
      if (cancelBtn) cancelBtn.hidden = true;
      if (d.ok) {
        if (prog) { prog.hidden = false; prog.value = 100; }
        if (errBox) errBox.hidden = true;
        const p = ensureActiveProject();
        const audioSource = d.hasAudio ? (d.audioSource || 'none') : 'none';
        const narrationSynthesized = Boolean(d.narrationSynthesized);
        const narrationStatus = M().classifyNarrationStatus
          ? M().classifyNarrationStatus(audioSource, narrationSynthesized)
          : (d.narrationStatus || 'none');
        if (p && p.marketing) {
          p.marketing.lastRender = {
            blob: null,
            ext: 'mp4',
            mimeType: 'video/mp4',
            isMp4: true,
            nativeExport: true,
            width: d.width,
            height: d.height,
            durationMs: d.durationMs,
            bytes: d.bytes,
            sha256: d.sha256 || '',
            audioSource,
            narrationSynthesized,
            narrationStatus,
            lowRamFallback: Boolean(d.lowRamFallback),
            fallbackReason: d.fallbackReason || null,
            visualShotsUsed: d.visualShotsUsed || 0
          };
        }
        const audioLabel = d.hasAudio
          ? `narrationStatus=${narrationStatus}${narrationStatus === 'ambient-only-no-narration' ? ' (NOT spoken narration)' : ''}`
          : 'silent (narrationStatus=none)';
        const fallbackNote = d.lowRamFallback ? ` · 720p low-RAM fallback (${d.fallbackReason || 'auto'})` : '';
        if (lbl) lbl.textContent = `State: READY (TESTED · Native ${d.width}×${d.height} H.264${d.hasAudio ? ' + AAC' : ''})`;
        if (meta) meta.textContent = `${d.width}×${d.height} · ${Math.round((d.durationMs || 0) / 1000)}s · ${d.bytes} B · ${audioLabel} · visuals=${d.visualShotsUsed || 0}${fallbackNote} · sha256=${String(d.sha256 || '').slice(0, 12)}…`;
        toast(`Native MP4 ready (${d.width}×${d.height}, ${d.bytes} B, ${narrationStatus}) — choose save location.`);
      } else {
        if (lbl) lbl.textContent = d.cancelled ? 'State: IDLE (Cancelled)' : 'State: ERROR (NATIVE_MP4)';
        if (errBox) { errBox.textContent = d.error || 'Native MP4 encode failed.'; errBox.hidden = false; }
      }
    });
    $('mktExportFrame916').addEventListener('click', () => exportMarketingFrame('9:16', 1080, 1920));
    $('mktExportFrame169').addEventListener('click', () => exportMarketingFrame('16:9', 1920, 1080));
    $('mktExportSrtBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      const srt = M().buildCaptions(p.marketing, 'srt');
      B().saveBlob(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `dampy-captions-${p.id}.srt`);
      toast('Saved editable .SRT captions.');
    });
    $('mktExportZipBtn').addEventListener('click', () => exportMarketingZip());
    $('mktMockYtBtn').addEventListener('click', () => openYtMockDialog());
    $('mktMetAddBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      try {
        p.marketing = M().addPostLaunchMetric(p.marketing, {
          date: $('mktMetDate').value,
          engagedViews: $('mktMetEngaged').value,
          ordinaryViews: $('mktMetOrdinary').value
        });
        persistVaultMeta();
        renderMetricsList();
        toast('Recorded manual dated metric.');
      } catch (err) { toast(err.message); }
    });
  }

  function drawMarketingCanvas() {
    const canvas = $('mktPreviewCanvas');
    if (!canvas) return;
    const p = syncFromRealStore();
    if (!p) return;
    M().renderFrameToCanvas(canvas, p.marketing, p, { aspectRatio: p.marketing.aspectRatio });
  }

  function updateSeoValidationInPlace() {
    const p = ensureActiveProject();
    if (!p || !$('mktYtTitle')) return;
    const res = M().validateSeoAndClaims(p.marketing);
    const ytLen = $('mktYtTitleCount');
    if (ytLen) {
      ytLen.textContent = `${res.ytTitleLength} / ${res.ytTitleLimit}${res.ytTitleLength > res.ytTitleLimit ? ' OVER LIMIT' : ' OK'}`;
      ytLen.style.color = res.ytTitleLength > res.ytTitleLimit ? '#B42318' : '#0B6B43';
    }
    $('mktYtTitle').setAttribute('aria-invalid', res.ytTitleLength > res.ytTitleLimit ? 'true' : 'false');
    res.slotStatus.forEach(s => {
      const cnt = $(`mktKdpKwCount${s.index}`);
      const inp = $(`mktKdpKw${s.index}`);
      if (cnt) {
        cnt.textContent = `${s.length}/${s.limit} ${s.over ? 'OVER LIMIT' : 'OK'}`;
        cnt.style.color = s.over ? '#B42318' : '#0B6B43';
      }
      if (inp) {
        inp.setAttribute('aria-invalid', s.over ? 'true' : 'false');
        inp.classList.toggle('is-invalid', s.over);
      }
    });
    const warn = $('mktSeoWarnings');
    if (warn) {
      warn.textContent = [...res.errors, ...res.warnings, res.proposalLabel].filter(Boolean).join(' · ');
      warn.style.color = res.errors.length ? '#B42318' : '#465B55';
    }
    const chBox = $('mktChapterStatus');
    if (chBox && M().evaluateYouTubeChapters) {
      const ch = M().evaluateYouTubeChapters(p.marketing);
      if (ch.valid) {
        chBox.textContent = `Public YouTube Chapters (${ch.chapters.length} valid, >=10s each incl. final; separate from ${ch.shotTimings.length} shot timings):\n${ch.publicChaptersText}`;
        chBox.style.color = '#0B6B43';
      } else {
        chBox.textContent = `Public YouTube Chapters: omitted — ${ch.reason} (${ch.shotTimings.length} internal shot timings kept separate; never emitted as public chapters).`;
        chBox.style.color = '#465B55';
      }
    }
  }

  function renderShotList() {
    const box = $('mktShotsList');
    if (!box) return;
    const p = ensureActiveProject();
    box.replaceChildren(...p.marketing.shots.map((s, idx) => {
      const row = document.createElement('div');
      row.className = 'd3-card-muted';
      row.style.display = 'flex';
      row.style.flexWrap = 'wrap';
      row.style.alignItems = 'center';
      row.style.gap = '8px';
      const label = document.createElement('span');
      label.className = 'd3-mono';
      label.style.fontSize = '12px';
      label.textContent = `#${idx + 1} · ${s.durationSec}s · [${s.epistemicTag}]`;
      const cap = document.createElement('input');
      cap.type = 'text';
      cap.className = 'd3-input';
      cap.style.flex = '1 1 180px';
      cap.value = s.caption;
      cap.setAttribute('aria-label', `Caption for shot ${idx + 1}`);
      cap.addEventListener('input', (e) => { s.caption = e.target.value; persistVaultMeta(); drawMarketingCanvas(); });
      const up = document.createElement('button');
      up.type = 'button'; up.className = 'd3-chip-btn'; up.textContent = 'Up'; up.disabled = idx === 0;
      up.setAttribute('aria-label', `Move shot ${idx + 1} up`);
      up.addEventListener('click', () => { p.marketing = M().moveShot(p.marketing, idx, -1); persistVaultMeta(); renderShotList(); drawMarketingCanvas(); });
      const dn = document.createElement('button');
      dn.type = 'button'; dn.className = 'd3-chip-btn'; dn.textContent = 'Down'; dn.disabled = idx === p.marketing.shots.length - 1;
      dn.setAttribute('aria-label', `Move shot ${idx + 1} down`);
      dn.addEventListener('click', () => { p.marketing = M().moveShot(p.marketing, idx, 1); persistVaultMeta(); renderShotList(); drawMarketingCanvas(); });
      row.append(label, cap, up, dn);
      return row;
    }));
  }

  function renderVariants() {
    const box = $('mktVariantsList');
    if (!box) return;
    const p = ensureActiveProject();
    box.innerHTML = p.marketing.variants.map(v => `
      <button type="button" class="d3-card-muted" data-mkt-var="${esc(v.id)}" style="text-align:left;cursor:pointer;${p.marketing.selectedVariant === v.id ? 'border:2px solid #084D3E;' : ''}">
        <div style="font-weight:700;font-size:13px;">${esc(v.label)}</div>
        <div class="d3-muted" style="font-size:12px;">${esc(v.hook)}</div>
      </button>
    `).join('');
    box.querySelectorAll('[data-mkt-var]').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = p.marketing.variants.find(x => x.id === btn.getAttribute('data-mkt-var'));
        if (!v) return;
        p.marketing.selectedVariant = v.id;
        p.marketing.hooks[p.marketing.duration] = v.hook;
        p.marketing.youtubeSeo.title = v.title.slice(0, 100);
        syncInputsFromActiveProject();
        persistVaultMeta();
      });
    });
  }

  function renderRightsGateTable() {
    const box = $('mktRightsList');
    if (!box) return;
    const assets = B().getPlateSummaries();
    if (!assets.length) {
      box.textContent = 'No book plates loaded yet. Import plates in Production to inspect marketing rights.';
      return;
    }
    const res = M().checkAssetList(assets);
    box.innerHTML = [...res.passed, ...res.held].slice(0, 20).map(item => `
      <div class="d3-row-wrap" style="justify-content:space-between;font-size:13px;">
        <span>${esc(item.name)}</span>
        <span class="d3-status-chip ${item.status === 'PASS' ? 'd3-badge-pass' : 'd3-badge-hold'}">${esc(item.status)}${item.reasons.length ? ' · ' + esc(item.reasons[0]) : ''}</span>
      </div>
    `).join('');
  }

  function renderMetricsList() {
    const box = $('mktMetricsList');
    if (!box) return;
    const list = ensureActiveProject().marketing.metrics || [];
    if (!list.length) { box.textContent = 'No post-launch observations recorded.'; return; }
    box.innerHTML = list.map(m => `<div class="d3-mono" style="font-size:12px;">${esc(m.date)} · Engaged: ${m.engagedViews} · Ordinary: ${m.ordinaryViews} (${esc(m.source)})</div>`).join('');
  }

  function stageDataUrlToNative(bridge, assetId, dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return false;
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return false;
    const meta = dataUrl.slice(5, comma);
    const mime = meta.split(';')[0] || 'image/jpeg';
    const b64 = dataUrl.slice(comma + 1);
    if (!b64 || !meta.includes('base64')) return false;
    if (typeof bridge.beginPromoAsset !== 'function' || !bridge.beginPromoAsset(assetId, mime)) return false;
    const CHUNK = 256 * 1024;
    for (let off = 0; off < b64.length; off += CHUNK) {
      if (!bridge.appendPromoAsset(assetId, b64.slice(off, off + CHUNK))) return false;
    }
    return bridge.finishPromoAsset(assetId);
  }

  function loadCoverImageForCanvas() {
    return new Promise((resolve) => {
      const srcs = B()?.getPromoMediaSources?.();
      if (!srcs?.cover?.dataUrl) { resolve(null); return; }
      const check = M().classifyAssetRights(srcs.cover);
      if (!check.allowed) { resolve(null); return; }
      const im = new Image();
      im.onload = () => resolve({ img: im, credit: check.attribution, isAi: srcs.cover.isAi });
      im.onerror = () => resolve(null);
      im.src = srcs.cover.dataUrl;
    });
  }

  function startNativeMp4Render() {
    const bridge = window.DampyAndroid;
    if (!bridge || typeof bridge.exportPromoMp4 !== 'function') {
      toast('Native 1080×1920 H.264+AAC MP4 encoder is available in the Android APK only.');
      return;
    }
    const p = ensureActiveProject();
    const assets = B().getPlateSummaries().filter(a => a && a.selectedForMarketing);
    const rights = M().checkAssetList(assets);
    const errBox = $('mktRenderErrorBox');
    const lbl = $('mktRenderStateLabel');
    const cancelBtn = $('mktCancelRenderBtn');
    const prog = $('mktRenderProgress');
    if (rights.hasHeld) {
      errBox.textContent = 'Rights/HOLD block: ' + rights.held.map(h => h.name).join(', ');
      errBox.hidden = false;
      lbl.textContent = 'State: ERROR (RIGHTS_HOLD)';
      return;
    }
    if (!p.marketing.shots || !p.marketing.shots.length) {
      errBox.textContent = 'Add at least one storyboard beat before rendering.';
      errBox.hidden = false;
      return;
    }
    if (typeof bridge.clearPromoAssets === 'function') bridge.clearPromoAssets();

    // Stage ONLY rights-cleared cover & plates (zero held/NC/uncredited media).
    const srcs = B()?.getPromoMediaSources?.() || { cover: null, plates: [] };
    let coverAssetId = '';
    const stagedPlates = [];
    if (srcs.cover?.dataUrl) {
      const cc = M().classifyAssetRights(srcs.cover);
      if (cc.allowed && stageDataUrlToNative(bridge, 'cover', srcs.cover.dataUrl)) {
        coverAssetId = 'cover';
      }
    }
    for (const pl of (srcs.plates || [])) {
      const pc = M().classifyAssetRights(pl);
      if (!pc.allowed || !pl.dataUrl) continue;
      if (stageDataUrlToNative(bridge, pl.id, pl.dataUrl)) {
        stagedPlates.push({ id: pl.id, creditLine: pc.attribution, isAi: Boolean(pl.isAi || pc.requiresAiFlag) });
      }
    }

    const audioMode = $('mktAudioModeSel')?.value || 'auto';
    const includeAudio = audioMode !== 'silent';
    const isWide = p.marketing.aspectRatio === '16:9';
    const dur = Number(p.marketing.duration);
    const validDur = [15, 30, 60].includes(dur) ? dur : 30;
    const payload = JSON.stringify({
      width: isWide ? 1920 : 1080,
      height: isWide ? 1080 : 1920,
      fps: 24,
      durationSec: validDur,
      title: p.title || 'DAMPY Draft Book',
      subtitle: p.marketing.hooks?.[String(validDur)] || p.marketing.hooks?.[p.marketing.duration] || '',
      epistemicTag: p.marketing.epistemicTag || 'FACT',
      aiDisclosure: Boolean(p.marketing.aiDisclosure),
      published: Boolean(p.marketing.published),
      badgeCorner: p.marketing.badgeCorner || 'top-left',
      includeAudio,
      ambientBed: true,
      narrationMode: audioMode === 'cue-bed' ? 'cue-bed' : 'auto',
      narrationLang: v3.lang === 'bn' ? 'bn' : 'en',
      coverAssetId,
      shots: p.marketing.shots.map((s, idx) => {
        const assigned = stagedPlates.length ? stagedPlates[idx % stagedPlates.length] : null;
        return {
          caption: s.caption || '',
          narration: idx === 0 ? (p.marketing.hooks?.[String(validDur)] || s.caption || '') : (s.caption || ''),
          epistemicTag: s.epistemicTag || p.marketing.epistemicTag || 'FACT',
          durationSec: Math.max(1, Number(s.durationSec) || 5),
          motion: s.motion || (idx % 2 === 0 ? 'zoom-in' : 'pan-right'),
          assetId: assigned ? assigned.id : coverAssetId,
          creditLine: assigned ? assigned.creditLine : (coverAssetId && srcs.cover ? srcs.cover.credit || '' : ''),
          isAi: assigned ? assigned.isAi : Boolean(coverAssetId && srcs.cover?.isAi)
        };
      })
    });
    errBox.hidden = true;
    prog.hidden = false;
    prog.value = 0;
    cancelBtn.hidden = false;
    lbl.textContent = `State: PREPARING (1080×1920 H.264${includeAudio ? ' + AAC' : ''})`;
    v3.nativeMp4Active = true;
    const started = bridge.exportPromoMp4(payload);
    if (!started) {
      v3.nativeMp4Active = false;
      cancelBtn.hidden = true;
      if (typeof bridge.clearPromoAssets === 'function') bridge.clearPromoAssets();
    }
  }

  async function startLocalRender(safe720p) {
    const p = ensureActiveProject();
    const prog = $('mktRenderProgress');
    const lbl = $('mktRenderStateLabel');
    const meta = $('mktRenderMeta');
    const errBox = $('mktRenderErrorBox');
    const cancelBtn = $('mktCancelRenderBtn');
    const retryBtn = $('mktRetry720Btn');
    const vid = $('mktPreviewVideo');
    const cv = $('mktPreviewCanvas');

    errBox.hidden = true;
    retryBtn.hidden = true;
    cancelBtn.hidden = false;
    prog.hidden = false;
    prog.value = 0;
    lbl.textContent = 'State: QUEUED / PREPARING';
    v3.renderAbort = new AbortController();

    try {
      const out = await M().renderLocalVideo({
        marketing: p.marketing,
        book: p,
        assets: B().getPlateSummaries(),
        signal: v3.renderAbort.signal,
        safe720p,
        previewDurationSec: 2, // Fast responsive local encode preview; full duration selectable.
        onPhase: (ph) => { lbl.textContent = `State: ${ph}`; },
        onProgress: (info) => {
          prog.value = info.pct;
          meta.textContent = `${info.pct}% · Frame ${info.frame} / ${info.totalFrames} · ${info.phase} · ${(info.partialBytes / 1024).toFixed(1)} KiB`;
        }
      });
      if (v3.activeVideoUrl) URL.revokeObjectURL(v3.activeVideoUrl);
      v3.activeVideoUrl = URL.createObjectURL(out.blob);
      p.marketing.lastRender = { ...out, blob: out.blob };
      vid.src = v3.activeVideoUrl;
      vid.hidden = false;
      cv.hidden = true;
      lbl.textContent = `State: READY (${out.isMp4 ? 'TESTED · Verified MP4' : 'TESTED · WebM Draft — MP4 unsupported'})`;
      meta.textContent = `${out.width}×${out.height} · ${out.bytes} B · ${out.mimeType}`;
      toast(`Local render ready (${out.ext.toUpperCase()}, ${out.bytes} B).`);
    } catch (err) {
      lbl.textContent = err.name === 'AbortError' ? 'State: IDLE (Cancelled)' : `State: ERROR (${err.code || 'RENDER_ERROR'})`;
      errBox.textContent = err.message;
      errBox.hidden = false;
      if (err.variant === 'codec') retryBtn.hidden = false;
    } finally {
      cancelBtn.hidden = true;
      v3.renderAbort = null;
    }
  }

  async function exportMarketingFrame(ratio, w, h) {
    const p = ensureActiveProject();
    const cover = await loadCoverImageForCanvas();
    const cv = document.createElement('canvas');
    M().renderFrameToCanvas(cv, p.marketing, p, {
      aspectRatio: ratio, width: w, height: h,
      bgImage: cover?.img || null
    });
    const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
    if (!blob) { toast('PNG export unavailable.'); return; }
    B().saveBlob(blob, `dampy-${p.id}-${ratio.replace(':', 'x')}-${w}x${h}.png`);
    toast(`Saved ${w}×${h} PNG frame.`);
  }

  async function exportMarketingZip() {
    const p = ensureActiveProject();
    const cover = await loadCoverImageForCanvas();
    const c916 = document.createElement('canvas');
    M().renderFrameToCanvas(c916, p.marketing, p, { aspectRatio: '9:16', width: 1080, height: 1920, bgImage: cover?.img || null });
    const c169 = document.createElement('canvas');
    M().renderFrameToCanvas(c169, p.marketing, p, { aspectRatio: '16:9', width: 1920, height: 1080, bgImage: cover?.img || null });
    const b916 = new Uint8Array(await (await new Promise(r => c916.toBlob(r, 'image/png'))).arrayBuffer());
    const b169 = new Uint8Array(await (await new Promise(r => c169.toBlob(r, 'image/png'))).arrayBuffer());
    const srt = M().buildCaptions(p.marketing, 'srt');
    const vtt = M().buildCaptions(p.marketing, 'vtt');
    const chEval = M().evaluateYouTubeChapters
      ? M().evaluateYouTubeChapters(p.marketing)
      : { valid: false, reason: 'UNAVAILABLE', totalSec: 0, chapters: [], publicChaptersText: '', shotTimings: [] };
    const chaptersBlock = chEval.valid
      ? `Chapters:\n${chEval.publicChaptersText}`
      : `Chapters: (omitted — ${chEval.reason})`;
    const shotTimingsBlock = (chEval.shotTimings || []).map(st => `${st.timestamp} [Shot ${st.order}, ${st.durationSec}s] ${st.label}`).join('\n');
    const narrationStatus = M().classifyNarrationStatus
      ? M().classifyNarrationStatus(p.marketing.lastRender?.audioSource || 'none', Boolean(p.marketing.lastRender?.narrationSynthesized))
      : 'none';
    const seoCheck = M().validateSeoAndClaims(p.marketing);
    const rights = M().checkAssetList(B().getPlateSummaries());
    const files = [
      { name: 'thumb_9x16_1080x1920.png', data: b916 },
      { name: 'thumb_16x9_1920x1080.png', data: b169 },
      { name: 'captions.srt', data: srt },
      { name: 'captions.vtt', data: vtt },
      { name: 'SEO_Copy.txt', data: `YouTube Title: ${p.marketing.youtubeSeo.title}\nDescription: ${p.marketing.youtubeSeo.description}\n\n${chaptersBlock}\n\nHashtags: ${p.marketing.youtubeSeo.hashtags.join(' ')}\n\nInternal Shot Timings (NOT public YouTube chapters):\n${shotTimingsBlock}\n\n(SEPARATE) Amazon KDP Backend Keywords:\n${p.marketing.kdpKeywords.map((k, i) => `${i + 1}. ${k}`).join('\n')}\n\nAudio Narration Status: ${narrationStatus}\n${seoCheck.proposalLabel}\n` },
      { name: 'seo.json', data: JSON.stringify({ youtubeSeo: p.marketing.youtubeSeo, youtubeChapters: { valid: chEval.valid, reason: chEval.reason, chapters: chEval.chapters, text: chEval.publicChaptersText }, shotTimings: chEval.shotTimings, kdpKeywords: p.marketing.kdpKeywords, narrationStatus, validation: seoCheck }, null, 2) },
      { name: 'Rights_And_Credits.json', data: JSON.stringify({ passed: rights.passed, heldExcluded: rights.held, aiDisclosure: p.marketing.aiDisclosure, epistemicTag: p.marketing.epistemicTag, narrationStatus, ambientAudioIsSpokenNarration: false }, null, 2) }
    ];
    if (p.marketing.lastRender?.blob) {
      const vidBytes = new Uint8Array(await p.marketing.lastRender.blob.arrayBuffer());
      files.push({ name: `preview.${p.marketing.lastRender.ext}`, data: vidBytes });
    }
    const manifest = [];
    const enc = new TextEncoder();
    for (const f of files) {
      const u = f.data instanceof Uint8Array ? f.data : enc.encode(f.data);
      const sha = window.DampyWrapBackup.sha256Bytes(u);
      manifest.push({ path: f.name, bytes: u.length, sha256: sha });
    }
    files.push({ name: '00_MANIFEST.json', data: JSON.stringify({ schema: 'DAMPY_MARKETING_ZIP_V1', separateFromBookPackage: true, entries: manifest }, null, 2) });
    const zipBlob = B().createZipBlob(files);
    B().saveBlob(zipBlob, `dampy-marketing-${p.id}.zip`);
    toast(`Exported separate marketing ZIP (${files.length} files, SHA-256 manifest).`);
  }

  function renderMarketingState() {
    if (!$('dampyMarketingV3')) return;
    drawMarketingCanvas();
    updateSeoValidationInPlace();
    renderShotList();
    renderVariants();
    renderRightsGateTable();
    renderMetricsList();
  }

  // ==================== HYBRID EXPORT V3 5-FORMAT + 3-TIER GATES (#production) ====================
  function buildHybridV3Gates() {
    const prod = $('publishing-production-studio');
    if (!prod || $('dampyHybridV3Gates')) return;
    const card = document.createElement('section');
    card.id = 'dampyHybridV3Gates';
    card.className = 'd3-root';
    card.style.marginTop = '16px';
    card.innerHTML = `
      <div class="d3-shell">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <div>
            <h2 class="d3-h1">Hybrid Export — 5 Format Cards &amp; 3-Tier Gates (V3)</h2>
            <p class="d3-muted">Default Paperback: <strong>6 × 9 in No-Bleed</strong> · Optional KPF/KCB Import Only (never generated on Android)</p>
          </div>
          <span id="d3GateLockBadge" class="d3-status-chip d3-badge-hold">KDP-Ready: FALSE</span>
        </div>

        <div class="d3-grid-3">
          <div class="d3-card-muted"><strong>1. EPUB 3</strong><div class="d3-muted">Reflowable Kindle &amp; wide eBook · Native export</div></div>
          <div class="d3-card-muted"><strong>2. DOCX</strong><div class="d3-muted">Editable Word manuscript · Native export</div></div>
          <div class="d3-card-muted"><strong>3. Paperback PDF (No-Bleed Default)</strong><div class="d3-muted">6 × 9 in no-bleed safe margins · Separate official PB cover wrap · 60-image default</div></div>
          <div class="d3-card-muted"><strong>4. Hardcover PDF (No-Bleed Default)</strong><div class="d3-muted">Separate official HC casewrap template required for cover wrap</div></div>
          <div class="d3-card-muted" style="border-style:dashed;">
            <strong>5. Optional Genuine KPF / KCB (Import Only)</strong>
            <div class="d3-muted" data-d3-i18n="kpfHonesty">Matching SHA-256 proves file integrity only — it does NOT prove genuine Kindle Create format. Official Windows/macOS Kindle Create round-trip required.</div>
            <label class="d3-label" for="d3KpfImportInput" style="margin-top:8px;">Import Genuine .kpf (Upload Package) or .kcb (Project Backup)</label>
            <input id="d3KpfImportInput" type="file" accept=".kpf,.kcb,.zip" />
            <div id="d3KpfStatus" class="d3-mono" style="font-size:12px;margin-top:6px;">Not Imported</div>
          </div>
          <div class="d3-card-muted"><strong>6. Complete Private Package Checklist</strong><div class="d3-muted">Includes separate PB/HC official wraps, up to 12 A+ assets, launch kit, end-of-book citations, image credits &amp; SHA-256 manifest.</div></div>
        </div>

        <div class="d3-card-muted">
          <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
            <input id="d3BleedOptIn" type="checkbox" style="width:20px;height:20px;margin-top:2px;" />
            <span><strong>Optional Bleed (OFF by default):</strong> Only enable with an official KDP/print template ID below.</span>
          </label>
          <input id="d3BleedTemplateId" type="text" class="d3-input" placeholder="Official KDP Template ID (required when bleed ON)" style="margin-top:8px;" hidden />
          <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;margin-top:10px;">
            <input id="d3SplitZipChk" type="checkbox" checked style="width:20px;height:20px;margin-top:2px;" />
            <span><strong>Lossless Split ZIP (&lt; 4.5 MiB parts + SHA-256 manifest)</strong> — never recompresses original pixels/PDFs.</span>
          </label>
        </div>

        <div class="d3-grid-3">
          <div class="d3-card">
            <span class="d3-status-chip d3-badge-pass">Tier 1 · Always Allowed</span>
            <p class="d3-muted">Safe local review/proofreading package stamped <strong>REVIEW / FPO ONLY</strong>.</p>
            <button type="button" id="d3Tier1Btn" class="d3-btn-outline" data-d3-i18n="tier1Btn">Tier 1 · Export Local Review ZIP (FPO)</button>
          </div>
          <div class="d3-card">
            <span class="d3-status-chip d3-badge-hold">Tier 2 · Production Approval</span>
            <p id="d3Tier2Blockers" class="d3-muted">Blocked until HOLD = 0, rights verified, and template ready.</p>
            <button type="button" id="d3Tier2Btn" class="d3-btn-lg" disabled data-d3-i18n="tier2Btn">Tier 2 · Approve &amp; Build Production Export</button>
          </div>
          <div class="d3-card">
            <span class="d3-status-chip d3-badge-err">Tier 3 · Publication Gate</span>
            <p id="d3Tier3Note" class="d3-muted">Locked until Tier 2 is verified &amp; tested.</p>
            <button type="button" id="d3Tier3Btn" class="d3-btn-md" disabled data-d3-i18n="tier3Btn">Tier 3 · Approve Actual Publication</button>
          </div>
        </div>
        <p id="d3ExportGateStatus" class="d3-muted" role="status" aria-live="polite"></p>
      </div>
    `;
    prod.appendChild(card);

    $('d3BleedOptIn').addEventListener('change', (e) => {
      v3.bleedOptIn = e.target.checked;
      $('d3BleedTemplateId').hidden = !e.target.checked;
      updateExportGatesInPlace();
    });
    $('d3BleedTemplateId').addEventListener('input', (e) => {
      v3.bleedTemplateId = e.target.value;
      updateExportGatesInPlace();
    });
    $('d3SplitZipChk').addEventListener('change', (e) => { v3.splitZipEnabled = e.target.checked; });

    $('d3KpfImportInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      const res = G().classifyKpfOrKcb(f.name, bytes, { slot: 'kpf_upload' });
      const el = $('d3KpfStatus');
      if (res.code === 'KCB_NOT_UPLOAD_FORMAT') {
        v3.kcbBackup = { status: 'backup_only', fileName: f.name, sha256: res.sha256 };
        el.textContent = `BLOCKED from KDP upload slot → Routed to backup: ${res.label} (sha256=${(res.sha256 || '').slice(0, 12)}…)`;
        el.style.color = '#9A5B04';
        toast('.kcb stored as Project Backup Only — export .kpf in Kindle Create for upload.');
      } else if (res.ok) {
        v3.kpfImport = { status: 'integrity_checked', fileName: f.name, sha256: res.sha256, label: res.label };
        el.textContent = `${res.label} · ${f.name} · sha256=${res.sha256.slice(0, 16)}… (Official Kindle Create round-trip PENDING)`;
        el.style.color = '#0B6B43';
      } else {
        el.textContent = res.label;
        el.style.color = '#B42318';
      }
      e.target.value = '';
    });

    $('d3Tier1Btn').addEventListener('click', async () => {
      const p = syncFromRealStore();
      const files = [
        { name: 'REVIEW_FPO_NOTICE.txt', data: 'REVIEW / FPO ONLY — Not approved for KDP upload.\nKDP-Ready: FALSE\n' },
        { name: 'Book_Metadata.json', data: JSON.stringify({ id: p.id, title: p.title, subtitle: p.subtitle, revision: p.revision, bleed: v3.bleedOptIn ? v3.bleedTemplateId : 'NO_BLEED_6x9', kpfImport: v3.kpfImport, kcbBackup: v3.kcbBackup }, null, 2) },
        { name: 'Manuscript_Draft.txt', data: $('pubManuscript')?.value || '' },
        { name: 'Editorial_Note.txt', data: p.draftNote || '' }
      ];
      if (v3.splitZipEnabled) {
        const split = await M().buildSplitZips(files, B().createZipBlob);
        split.parts.forEach((pt, idx) => B().saveBlob(pt.blob, `dampy-review-fpo-${p.id}-part${String(idx + 1).padStart(2, '0')}.zip`));
        $('d3ExportGateStatus').textContent = `Tier 1 Local Review exported as ${split.parts.length} lossless split ZIP(s) (< 4.5 MiB each, SHA-256 verified).`;
      } else {
        B().saveBlob(B().createZipBlob(files), `dampy-review-fpo-${p.id}.zip`);
        $('d3ExportGateStatus').textContent = 'Tier 1 Local Review ZIP exported (FPO ONLY).';
      }
    });

    $('d3Tier2Btn').addEventListener('click', () => {
      const p = ensureActiveProject();
      v3.tier2Approved = true;
      v3.tier2ApprovedAt = new Date().toISOString();
      updateExportGatesInPlace();
      $('d3ExportGateStatus').textContent = `Tier 2 Production Export approved at ${v3.tier2ApprovedAt}. Does NOT upload or publish. Proceed to Tier 3 confirmation if releasing.`;
      toast('Tier 2 approved (local only — nothing uploaded).');
    });

    $('d3Tier3Btn').addEventListener('click', () => {
      $('dampyPublishConfirmDialog')?.showModal();
    });
  }

  function updateExportGatesInPlace() {
    if (!$('dampyHybridV3Gates')) return;
    const p = ensureActiveProject();
    const counts = B() ? B().getCounts() : { plates: 0, aplus: 0, hasCover: false, words: 0 };
    const gate = G().getThreeTierGateState({
      title: p.title,
      holdCount: computeHoldCount(p, counts),
      kdpKeywords: p.marketing?.kdpKeywords || [],
      rightsVerified: p.rightsVerified,
      printTemplateReady: p.printTemplateReady && (!v3.bleedOptIn || Boolean(v3.bleedTemplateId.trim())),
      tier2Approved: v3.tier2Approved
    });
    const badge = $('d3GateLockBadge');
    const b2 = $('d3Tier2Btn');
    const b3 = $('d3Tier3Btn');
    const t2Note = $('d3Tier2Blockers');
    const t3Note = $('d3Tier3Note');
    if (badge) {
      badge.textContent = gate.kdpReady ? 'KDP-Ready: TRUE (Local Only)' : t('kdpLocked');
      badge.className = 'd3-status-chip ' + (gate.kdpReady ? 'd3-badge-pass' : 'd3-badge-hold');
    }
    if (b2) b2.disabled = !gate.tier2ProductionExport.allowed;
    if (t2Note) t2Note.textContent = gate.tier2ProductionExport.blockers.length
      ? 'Blockers: ' + gate.tier2ProductionExport.blockers.join(' · ')
      : 'All gates passed. Click to record Tier 2 approval.';
    if (b3) b3.disabled = !gate.tier3ActualPublication.allowed;
    if (t3Note) t3Note.textContent = gate.tier3ActualPublication.lockedReason || 'Tier 2 verified — separate confirmation modal required.';
  }

  // ==================== REVENUE V3 DASHBOARD (Read-Only Adapter over DampyRoyalty) ====================
  function renderDualAxisSvg(series) {
    if (!series || series.empty) {
      return '<div class="d3-muted" id="revGraph2Empty">No actual KDP report imported yet (0 synthetic points).</div>';
    }
    const W = 640, H = 220, padL = 52, padR = 56, padT = 20, padB = 34;
    const iw = W - padL - padR, ih = H - padT - padB;
    const lMin = series.leftAxis.min, lMax = Math.max(lMin + 1, series.leftAxis.max);
    const rMin = 0, rMax = Math.max(1, series.rightAxis.max);
    const xAt = (i) => series.points.length === 1 ? padL + iw / 2 : padL + (i / (series.points.length - 1)) * iw;
    const yL = (v) => padT + ih - ((v - lMin) / (lMax - lMin)) * ih;
    const yR = (v) => padT + ih - ((v - rMin) / (rMax - rMin)) * ih;
    const zeroY = yL(0);
    const copyPath = series.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yL(p.copies).toFixed(1)}`).join(' ');
    const kenpPath = series.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yR(p.kenp).toFixed(1)}`).join(' ');
    const bars = series.points.map((p, i) => {
      const cx = xAt(i), y = yL(p.copies);
      const top = Math.min(y, zeroY), h = Math.max(2, Math.abs(zeroY - y));
      const fill = p.copies < 0 ? '#B42318' : '#084D3E';
      return `<rect x="${(cx - 8).toFixed(1)}" y="${top.toFixed(1)}" width="16" height="${h.toFixed(1)}" fill="${fill}" opacity="0.82"><title>${esc(p.date)}: ${p.copies} copies</title></rect>`;
    }).join('');
    return `
      <svg id="revGraph2Svg" viewBox="0 0 ${W} ${H}" width="100%" height="220" role="img" aria-label="Dual-axis actual sales and KENP chart" style="display:block;max-width:100%;background:#FAF7F0;border:1px solid #DFD6C5;border-radius:12px;">
        <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="#465B55" stroke-dasharray="4 3" stroke-width="1"/>
        <text x="6" y="${padT + 8}" font-size="11" fill="#084D3E" font-weight="700">Copies ${lMax}</text>
        <text x="6" y="${H - padB}" font-size="11" fill="${lMin < 0 ? '#B42318' : '#465B55'}" font-weight="700">${lMin}</text>
        <text x="${W - 4}" y="${padT + 8}" font-size="11" fill="#9A5B04" font-weight="700" text-anchor="end">KENP ${rMax}</text>
        <text x="${W - 4}" y="${H - padB}" font-size="11" fill="#465B55" text-anchor="end">0</text>
        ${bars}
        <path d="${copyPath}" fill="none" stroke="#084D3E" stroke-width="2" opacity="0.55"/>
        <path d="${kenpPath}" fill="none" stroke="#C8913D" stroke-width="2.5"/>
        ${series.points.map((p, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yR(p.kenp).toFixed(1)}" r="4" fill="#C8913D"><title>${esc(p.date)}: ${p.kenp} KENP</title></circle>`).join('')}
        <text x="${padL}" y="${H - 10}" font-size="11" fill="#465B55">${esc(series.points[0].date)}</text>
        <text x="${W - padR}" y="${H - 10}" font-size="11" fill="#465B55" text-anchor="end">${esc(series.points[series.points.length - 1].date)}</text>
      </svg>
    `;
  }

  function readRoyaltyInputs() {
    let rState = window.DampyRoyalty ? window.DampyRoyalty.blankState() : null;
    try {
      const saved = localStorage.getItem('dampy_royalty_v1');
      if (saved && rState) rState = { ...rState, ...JSON.parse(saved) };
    } catch (e) { /* keep blankState */ }
    const selBook = (() => {
      try {
        const sAll = JSON.parse(localStorage.getItem('dampy_kdp_select_v1') || '{}');
        const p = ensureActiveProject();
        const key = window.DampySelect ? window.DampySelect.titleKey(p?.title || '') : '';
        return (key && sAll?.books?.[key]) || null;
      } catch (e) { return null; }
    })();
    const costs = {
      ads: $('profitAds')?.value || 0,
      other: $('profitCosts')?.value || 0,
      startup: $('profitStartup')?.value || 0
    };
    const br = B();
    const pkg = br ? br.getState().pkg : {};
    const S = window.DampySelect;
    const today = S ? S.today() : new Date().toISOString().slice(0, 10);
    const book = {
      pages: pkg.pages || null,
      trim: pkg.trim || 'regular',
      selectActive: Boolean(selBook && S && S.isActive(selBook, today)),
      selectConfirmed: Boolean(selBook && S && S.isConfirmed(selBook, today)),
      selectEstimated: Boolean(selBook && S && S.enrollment(selBook, today) === 'estimated')
    };
    return { rState, book, costs, selBook, today };
  }

  function renderRevenueV3() {
    if (!$('dampyRevenueV3') || !RV() || !window.DampyRoyalty) return;
    const { rState, book, costs, selBook, today } = readRoyaltyInputs();
    const adapted = RV().adaptRoyaltyEstimate(rState, book, costs);
    const scKey = v3.revScenario || 'base';
    const sc = adapted.scenarios[scKey] || adapted.scenarios.base;
    const cur = adapted.planning || 'USD';

    ['low', 'base', 'high'].forEach(k => {
      const btn = $(`revPill-${k}`);
      if (btn) btn.setAttribute('aria-pressed', k === scKey ? 'true' : 'false');
    });

    const pBadge = $('revPartialBadge');
    if (pBadge) {
      pBadge.hidden = !adapted.totals.isPartial;
      pBadge.textContent = adapted.totals.partialBadge || '';
    }
    const taxWarn = $('revTaxWarn');
    if (taxWarn) {
      taxWarn.hidden = !adapted.hasTaxUnknown;
      taxWarn.textContent = adapted.taxUnknownWarning || '';
    }
    const indCall = $('revIndiaCallout');
    if (indCall) {
      indCall.textContent = `India digital (${adapted.planningMonth}): ${adapted.india.status.toUpperCase()} — ${adapted.india.reason}`;
      indCall.className = 'd3-status-chip ' + (adapted.india.status === 'open' ? 'd3-badge-pass' : 'd3-badge-hold');
    }
    const metrics = $('revScenarioMetrics');
    if (metrics) {
      const fmt = (val) => (val === null || val === undefined) ? '—' : `${cur} ${Number(val).toFixed(2)}`;
      metrics.innerHTML = `
        <div class="d3-card-muted"><strong>Gross Royalty (${scKey.toUpperCase()})</strong><div style="font-size:20px;font-weight:800;">${esc(fmt(sc.royalties))}</div></div>
        <div class="d3-card-muted"><strong>${esc(adapted.totals.netLabel)}</strong><div style="font-size:20px;font-weight:800;">${esc(fmt(sc.after))}</div></div>
        <div class="d3-card-muted"><strong>Monthly / Startup Costs</strong><div>${esc(fmt(adapted.monthlyCosts))} / ${esc(fmt(adapted.startupCost))}</div><div class="d3-muted">Payback: ${sc.payback ? sc.payback.toFixed(1) + ' mo' : '—'}</div></div>
      `;
    }
    const be = $('revBreakEvenList');
    if (be) {
      const entries = Object.entries(adapted.breakEven || {});
      be.textContent = entries.length
        ? 'Break-even units: ' + entries.map(([f, v]) => `${f} (${v.perMonth ?? '—'}/mo · ${v.startup ?? '—'} startup)`).join(' · ')
        : 'Break-even units: enter active store prices/costs to compute.';
    }
    const miss = $('revMissingList');
    if (miss) {
      miss.innerHTML = adapted.missing.length
        ? adapted.missing.map(m => `<li>${esc(m)}</li>`).join('')
        : '<li>No missing items reported for active entries.</li>';
    }
    const storesEl = $('revStoresList');
    if (storesEl) {
      storesEl.innerHTML = adapted.stores.map(s => {
        const fxTxt = s.fxSameCurrency ? 'FX 1.0 (same currency)' : (s.fx === null ? 'FX MISSING' : `FX ${s.fx}`);
        const cells = ['ebook', 'kenp', 'pb', 'hc'].map(f => {
          const it = s.items[f];
          if (!it.available) return `<span class="d3-status-chip d3-badge-hold">${f}: Unavailable in Engine</span>`;
          if (it.perUnitRoyalty === null) return `<span class="d3-status-chip d3-badge-info">${f}: —</span>`;
          return `<span class="d3-status-chip d3-badge-pass">${f}: ${esc(s.currency)} ${esc(it.perUnitRoyalty)}</span>`;
        }).join(' ');
        return `<div class="d3-card-muted"><strong>${esc(s.name)} (${esc(s.code)})</strong> · ${esc(fxTxt)}<div class="d3-row-wrap" style="margin-top:6px;">${cells}</div></div>`;
      }).join('');
    }

    // Actuals Ledger (strictly separated from estimates)
    const ledger = v3.actuals[v3.activeProjectId] || [];
    const series = RV().buildDualAxisSeries(ledger);
    const g2 = $('revGraph2Wrap');
    if (g2) g2.innerHTML = renderDualAxisSvg(series);

    // KDP Select Fresh Post-Term / Never-Enrolled Gate + Print Independence
    const p = ensureActiveProject();
    const selEval = RV().evaluateKdpSelectClearance(
      selBook || { status: 'unset', title: p?.title || '' },
      today,
      { title: p?.title || '', selectInPlan: false, selectIntent: false }
    );
    const selEl = $('revSelectStatus');
    if (selEl) {
      selEl.textContent = `Wide eBook: ${selEval.wideEbookUnlocked ? 'UNLOCKED' : 'LOCKED'} — ${selEval.prompt}`;
      selEl.className = 'd3-status-chip ' + (selEval.wideEbookUnlocked ? 'd3-badge-pass' : 'd3-badge-hold');
    }
    const prEl = $('revPrintIndependentPill');
    if (prEl) {
      prEl.textContent = selEval.print.pb.label + ' · ' + selEval.print.hc.label;
    }
  }

  function buildRevenueV3() {
    const view = $('view-revenue');
    if (!view || $('dampyRevenueV3') || !RV()) return;
    const panel = document.createElement('section');
    panel.id = 'dampyRevenueV3';
    panel.className = 'd3-root';
    panel.innerHTML = `
      <div class="d3-shell">
        <div class="d3-row-wrap" style="justify-content:space-between;">
          <div>
            <h2 class="d3-h1">Revenue &amp; Intelligence Dashboard (V3 Adapter)</h2>
            <p class="d3-muted">${esc(RV().DISCLAIMER)}</p>
          </div>
          <div class="d3-row-wrap">
            <span id="revPartialBadge" class="d3-status-chip d3-badge-hold" hidden></span>
            <span class="d3-status-chip d3-badge-info">Old Light Graph Hidden</span>
          </div>
        </div>
        <div class="d3-row-wrap">
          <div class="d3-seg" role="group" aria-label="Scenario toggle">
            <button type="button" id="revPill-low" aria-pressed="false">Low</button>
            <button type="button" id="revPill-base" aria-pressed="true">Base</button>
            <button type="button" id="revPill-high" aria-pressed="false">High</button>
          </div>
          <span id="revIndiaCallout" class="d3-status-chip d3-badge-info">India digital</span>
          <button type="button" id="revRefreshBtn" class="d3-pill-btn">Refresh from Engine</button>
        </div>
        <div id="revTaxWarn" class="d3-banner-warn" role="alert" hidden></div>
        <div id="revScenarioMetrics" class="d3-grid-3"></div>
        <p id="revBreakEvenList" class="d3-muted"></p>
        <div class="d3-card-muted">
          <strong>Missing / Excluded Items (from actual DampyRoyalty.estimate().missing)</strong>
          <ul id="revMissingList" class="d3-muted" style="margin:6px 0 0 18px;padding:0;"></ul>
        </div>
        <div id="revStoresList" class="d3-grid-2"></div>

        <div class="d3-card">
          <h3 class="d3-h2">Graph 1 · Topic Interest Trend (Separate from Estimates)</h3>
          <p class="d3-muted">CACHED_PUBLIC_FEED / USER_IMPORTED_CSV only — empty state when absent (0 synthetic points).</p>
        </div>

        <div class="d3-card">
          <h3 class="d3-h2">Graph 2 · Actual Own-Book Sales, Refunds &amp; KENP (Strictly Separate)</h3>
          <div id="revGraph2Wrap"></div>
          <label class="d3-label" for="revCsvInput" style="margin-top:10px;">Safe KDP Actuals CSV Import (YYYY-MM-DD, ISO market GB not UK, ISO currency, negative refunds preserved)</label>
          <textarea id="revCsvInput" rows="3" class="d3-textarea d3-mono" placeholder="bookId,date,market,format,currency,txType,txId,units,kenp,royalty,note"></textarea>
          <div class="d3-row-wrap" style="margin-top:8px;">
            <input id="revCsvFile" type="file" accept=".csv,text/csv" aria-label="Import actuals CSV file" />
            <button type="button" id="revCsvImportBtn" class="d3-btn-md">Safe CSV Import</button>
          </div>
          <p id="revCsvStatus" class="d3-muted" role="status" aria-live="polite"></p>
        </div>

        <div class="d3-card">
          <h3 class="d3-h2">KDP Select (eBook Only) &amp; Separate Print Tracker</h3>
          <div class="d3-row-wrap">
            <span id="revSelectStatus" class="d3-status-chip d3-badge-hold">Wide eBook: LOCKED</span>
            <span id="revPrintIndependentPill" class="d3-status-chip d3-badge-pass">Print (PB/HC): Independently Unlocked</span>
          </div>
        </div>
      </div>
    `;
    view.insertBefore(panel, view.firstChild);

    ['low', 'base', 'high'].forEach(k => {
      $(`revPill-${k}`).addEventListener('click', () => { v3.revScenario = k; renderRevenueV3(); });
    });
    $('revRefreshBtn').addEventListener('click', renderRevenueV3);
    $('revCsvFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      $('revCsvInput').value = await f.text();
      e.target.value = '';
    });
    $('revCsvImportBtn').addEventListener('click', () => {
      const txt = $('revCsvInput').value;
      const parsed = RV().importActualsCsv(txt, { knownBookIds: [v3.activeProjectId, ensureActiveProject()?.id].filter(Boolean) });
      if (!parsed.ok) {
        $('revCsvStatus').textContent = parsed.error;
        return;
      }
      const existing = v3.actuals[v3.activeProjectId] || [];
      const rec = RV().reconcileActualsLedger(existing, parsed);
      v3.actuals[v3.activeProjectId] = rec.ledger;
      saveActuals();
      $('revCsvStatus').textContent = `${rec.summary.message} · Invalid: ${rec.summary.invalid} · Unmapped: ${rec.summary.unmapped} · Net Copies: ${rec.summary.netCopies} · KENP: ${rec.summary.totalKenp}`;
      renderRevenueV3();
    });
    renderRevenueV3();
  }

  function renderGuideChat() {
    const log = $('d3ChatLog');
    if (!log) return;
    const msgs = v3.aux.assistant_threads[v3.activeProjectId] || [];
    log.innerHTML = msgs.length
      ? msgs.map(m => `<div class="d3-card-muted"><strong>${esc(m.role)}:</strong> ${esc(m.text)}</div>`).join('')
      : '<div class="d3-muted">Per-book offline thread is empty. Clearing chat preserves manuscripts, metadata, sources, and backups.</div>';
  }

  // ==================== NATIVE <dialog> MODALS (Modern Web Guidance) ====================
  function buildDialogs() {
    if ($('dampyTokensDialog')) return;
    const host = document.createElement('div');
    host.innerHTML = `
      <div id="d3Toast" class="d3-toast" role="status" aria-live="polite" hidden></div>

      <dialog id="dampyTokensDialog" class="d3-dialog" aria-labelledby="d3TokensTitle">
        <div class="d3-dialog-head">
          <h1 id="d3TokensTitle">DAMPY V3 Design Tokens &amp; Provenance</h1>
          <form method="dialog"><button class="d3-pill-btn" value="close" autofocus>Close</button></form>
        </div>
        <div class="d3-dialog-body">
          <p class="d3-body">Offline bundled fonts: <strong>Cinzel</strong> + <strong>Plus Jakarta Sans</strong> + <strong>Noto Sans Bengali</strong> (SIL OFL 1.1, zero CDN requests).</p>
          <div class="d3-grid-4">
            <div style="background:#012820;color:#FFF2CB;padding:12px;border-radius:10px;"><strong>Emerald 900</strong><br>#012820</div>
            <div style="background:#03362B;color:#FAF7F0;padding:12px;border-radius:10px;"><strong>Emerald 800</strong><br>#03362B</div>
            <div style="background:#E5B35D;color:#012820;padding:12px;border-radius:10px;"><strong>Gold 400</strong><br>#E5B35D</div>
            <div style="background:#FAF7F0;color:#10201C;padding:12px;border-radius:10px;border:1px solid #DFD6C5;"><strong>Ivory 50</strong><br>#FAF7F0</div>
          </div>
          <div class="d3-row-wrap">
            <span class="d3-status-chip d3-badge-pass">TESTED · Verified Runtime</span>
            <span class="d3-status-chip d3-badge-hold">SIMULATED · Prototype / Dry-Run</span>
            <span class="d3-status-chip d3-badge-err">ERROR / Blocked</span>
          </div>
        </div>
      </dialog>

      <dialog id="dampyPublishConfirmDialog" class="d3-dialog" aria-labelledby="d3PubConfTitle">
        <div class="d3-dialog-head">
          <h1 id="d3PubConfTitle">Tier 3 · Publication Confirmation (Manual Store Upload Only)</h1>
          <form method="dialog"><button class="d3-pill-btn" value="cancel" autofocus>Cancel</button></form>
        </div>
        <div class="d3-dialog-body">
          <p class="d3-body">DAMPY Studio never uploads or submits automatically to Amazon KDP. Confirming here only logs a local human authorization marker.</p>
          <form method="dialog" class="d3-row-wrap" style="justify-content:flex-end;">
            <button value="cancel" class="d3-btn-outline" autofocus>Keep Locked</button>
            <button value="confirm" class="d3-btn-lg">Record Local Authorization</button>
          </form>
        </div>
      </dialog>

      <dialog id="dampyYtApprovalDialog" class="d3-dialog" aria-labelledby="d3YtTitle">
        <div class="d3-dialog-head">
          <h1 id="d3YtTitle">Simulated Private YouTube Test Upload (Local Mock)</h1>
          <form method="dialog"><button class="d3-pill-btn" value="cancel" autofocus>Cancel</button></form>
        </div>
        <div class="d3-dialog-body">
          <div class="d3-banner-warn"><strong>SIMULATED · Prototype / Dry-Run</strong> — Zero real network requests, zero OAuth prompts, zero tokens logged.</div>
          <div id="d3YtDetails" class="d3-card-muted d3-mono" style="font-size:12px;"></div>
          <label class="d3-label" for="d3YtScenario">Mock API Scenario</label>
          <select id="d3YtScenario" class="d3-select">
            <option value="ok">200 OK · Processed (private)</option>
            <option value="401">401 Expired Session</option>
            <option value="403">403 Forbidden / Scope</option>
            <option value="429">429 Quota Limit (resumable retry)</option>
          </select>
          <div id="d3YtResult" class="d3-muted" role="status" aria-live="polite"></div>
          <div class="d3-row-wrap" style="justify-content:flex-end;">
            <button type="button" id="d3YtRunMockBtn" class="d3-btn-lg">Run Mock Upload (privacy: private)</button>
          </div>
        </div>
      </dialog>

      <dialog id="dampyGuideDialog" class="d3-dialog" aria-labelledby="d3GuideTitle">
        <div class="d3-dialog-head">
          <h1 id="d3GuideTitle">DAMPY Guide (DAMPY সহায়ক) · Tier A Offline</h1>
          <form method="dialog"><button class="d3-pill-btn" value="close" autofocus>Close</button></form>
        </div>
        <div class="d3-dialog-body">
          <div class="d3-card-muted">
            <div class="d3-row-wrap" style="justify-content:space-between;">
              <strong>On-Device Voice Gate</strong>
              <button type="button" id="d3VoiceBtn" class="d3-btn-outline" disabled>Voice Input</button>
            </div>
            <p id="d3VoiceStatus" class="d3-muted" style="margin-top:6px;"></p>
          </div>

          <div class="d3-card-muted" id="d3SecurityCard">
            <div class="d3-row-wrap" style="justify-content:space-between;">
              <strong>Security Lock (PIN / Biometric)</strong>
              <span id="d3SecurityBadge" class="d3-status-chip d3-badge-info">Checking…</span>
            </div>
            <p id="d3SecurityStatus" class="d3-muted" style="margin-top:6px;">Checking native AndroidKeyStore status…</p>
            <div class="d3-row-wrap" style="margin-top:8px;">
              <button type="button" id="d3SecSetupBtn" class="d3-btn-outline" disabled>Manage Security Lock</button>
              <button type="button" id="d3SecLockBtn" class="d3-btn-outline" disabled>Lock Now</button>
            </div>
          </div>

          <div class="d3-card-muted">
            <div class="d3-row-wrap" style="justify-content:space-between;">
              <strong>Tier C Free Online AI</strong>
              <span class="d3-status-chip d3-badge-err">OFF · ENTITLEMENT_UNVERIFIED</span>
            </div>
            <p class="d3-muted">Remains hard-disabled until billing-free $0 entitlement is explicitly verified. Private manuscripts never leave this device.</p>
          </div>

          <div class="d3-card">
            <h2 class="d3-h2">Per-Book Assistant Thread (Offline)</h2>
            <div id="d3ChatLog" class="d3-stack" style="display:flex;flex-direction:column;gap:8px;max-height:180px;overflow:auto;"></div>
            <div class="d3-row-wrap" style="margin-top:8px;">
              <input id="d3ChatInput" type="text" class="d3-input" style="flex:1 1 200px;" placeholder="Ask Guide offline about this book..." aria-label="Guide prompt" />
              <button type="button" id="d3ChatSend" class="d3-btn-md">Send</button>
            </div>
          </div>

          <div class="d3-card">
            <h2 class="d3-h2">Atomic Proposal Diff &amp; Conflict-Safe Undo</h2>
            <div class="d3-row-wrap">
              <input id="d3PropVal" type="text" class="d3-input" style="flex:1 1 200px;" placeholder="Proposed new subtitle..." aria-label="Proposed subtitle" />
              <button type="button" id="d3PropCreateBtn" class="d3-btn-outline">Stage Proposal</button>
              <button type="button" id="d3PropApplyBtn" class="d3-btn-md">Apply Atomic</button>
              <button type="button" id="d3PropUndoBtn" class="d3-btn-outline">Safe Undo</button>
            </div>
            <pre id="d3PropOut" class="d3-mono d3-card-muted" style="font-size:12px;white-space:pre-wrap;margin:6px 0 0;"></pre>
          </div>

          <div class="d3-card">
            <h2 class="d3-h2">Royalty Engine Adapter (17-Market Passthrough)</h2>
            <div class="d3-grid-3">
              <select id="d3RoyMarket" class="d3-select" aria-label="Store market">
                <option value="US">US (USD)</option><option value="GB" selected>GB (GBP)</option><option value="IN">IN (INR)</option>
                <option value="DE">DE (EUR)</option><option value="FR">FR (EUR)</option><option value="CA">CA (CAD)</option><option value="AU">AU (AUD)</option>
              </select>
              <select id="d3RoyFormat" class="d3-select" aria-label="Book format">
                <option value="pb">pb (Paperback)</option><option value="hc">hc (Hardcover)</option><option value="ebook">ebook (Kindle)</option><option value="kenp">kenp (KU Pages)</option>
              </select>
              <input id="d3RoyPrice" type="number" step="0.01" class="d3-input" placeholder="List price (leave blank = null)" aria-label="List price" />
            </div>
            <div class="d3-grid-3">
              <input id="d3RoyPages" type="number" class="d3-input" value="240" aria-label="Page count" placeholder="Page count" />
              <select id="d3RoyInk" class="d3-select" aria-label="Ink type">
                <option value="premium">premium</option><option value="standard">standard</option><option value="black">black</option><option value="groundwood">groundwood</option>
              </select>
              <button type="button" id="d3RoyRunBtn" class="d3-btn-md">Query Engine</button>
            </div>
            <pre id="d3RoyOut" class="d3-mono d3-card-muted" style="font-size:12px;white-space:pre-wrap;margin:0;"></pre>
          </div>

          <div class="d3-card">
            <h2 class="d3-h2">Local Source Search (Untrusted-Data Isolated)</h2>
            <div class="d3-row-wrap">
              <input id="d3SrcQuery" type="search" class="d3-input" style="flex:1 1 200px;" placeholder="Search current-book references..." aria-label="Search sources" />
              <button type="button" id="d3SrcSearchBtn" class="d3-btn-outline">Search</button>
            </div>
            <div id="d3SrcOut" class="d3-muted"></div>
          </div>

          <div class="d3-card">
            <h2 class="d3-h2">Safe Cache &amp; Chat Cleanup (Manuscripts Preserved)</h2>
            <div class="d3-row-wrap">
              <button type="button" id="d3ClearChatBtn" class="d3-btn-danger">Clear Book Chat</button>
              <button type="button" id="d3ClearCacheBtn" class="d3-btn-danger">Clear Render Cache</button>
            </div>
            <div id="d3CleanupOut" class="d3-muted" role="status"></div>
          </div>
        </div>
      </dialog>
    `;
    document.body.appendChild(host);

    // Reset returnValue on close (Modern Web Guidance!)
    $('dampyPublishConfirmDialog').addEventListener('close', (e) => {
      const val = e.target.returnValue;
      e.target.returnValue = '';
      if (val === 'confirm') {
        v3.tier3Confirmed = true;
        toast('Tier 3 local authorization logged (still zero automatic upload).');
      }
    });
    $('dampyTokensDialog').addEventListener('close', (e) => { e.target.returnValue = ''; });
    $('dampyGuideDialog').addEventListener('close', (e) => { e.target.returnValue = ''; });
    $('dampyYtApprovalDialog').addEventListener('close', (e) => { e.target.returnValue = ''; });

    $('d3ChatSend').addEventListener('click', () => {
      const q = $('d3ChatInput').value.trim();
      if (!q) return;
      const pid = v3.activeProjectId;
      if (!Array.isArray(v3.aux.assistant_threads[pid])) v3.aux.assistant_threads[pid] = [];
      v3.aux.assistant_threads[pid].push({ role: 'Owner', text: q, at: new Date().toISOString() });
      const ans = G().getThreeTierGateState({ title: ensureActiveProject()?.title || '' });
      v3.aux.assistant_threads[pid].push({
        role: 'Guide (Tier A Offline)',
        text: `Book rev ${ensureActiveProject()?.revision || 1}. Draft autosave is always unblocked. KDP-Ready: ${ans.kdpReady ? 'TRUE' : 'FALSE'}.`,
        at: new Date().toISOString()
      });
      $('d3ChatInput').value = '';
      saveAux();
      renderGuideChat();
    });

    $('d3PropCreateBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      v3.lastProposal = G().createProposal({
        book: p,
        targetFieldPath: 'subtitle',
        afterValue: $('d3PropVal').value,
        reason: 'Owner-staged subtitle revision'
      });
      $('d3PropOut').textContent = JSON.stringify(v3.lastProposal, null, 2);
    });
    $('d3PropApplyBtn').addEventListener('click', () => {
      if (!v3.lastProposal) { $('d3PropOut').textContent = 'Stage a proposal first.'; return; }
      const p = ensureActiveProject();
      const res = G().applyProposalAtomic(p, v3.lastProposal, (cand) => {
        p.subtitle = cand.subtitle;
        p.revision = cand.revision;
        persistVaultMeta();
        syncInputsFromActiveProject();
      });
      if (res.ok) v3.lastUndo = res.undoEntry;
      $('d3PropOut').textContent = JSON.stringify(res, null, 2);
    });
    $('d3PropUndoBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      const res = G().undoProposalConflictSafe(p, v3.lastUndo, (cand) => {
        p.subtitle = cand.subtitle;
        p.revision = cand.revision;
        persistVaultMeta();
        syncInputsFromActiveProject();
      });
      if (res.ok) v3.lastUndo = null;
      $('d3PropOut').textContent = JSON.stringify(res, null, 2);
    });

    $('d3YtRunMockBtn').addEventListener('click', () => {
      const p = ensureActiveProject();
      const sha = p.marketing.lastRender ? window.DampyWrapBackup.sha256Utf8(String(p.marketing.lastRender.bytes)) : window.DampyWrapBackup.sha256Utf8('dry-run');
      const res = M().createMockYouTubeUpload({
        approvedByOwner: true,
        privacy: 'private',
        fileName: p.marketing.lastRender ? `preview.${p.marketing.lastRender.ext}` : 'dry-run-preview.mp4',
        fileSha256: sha,
        mockScenario: $('d3YtScenario').value,
        aiDisclosure: p.marketing.aiDisclosure
      });
      $('d3YtResult').textContent = JSON.stringify(res, null, 2);
    });

    $('d3RoyRunBtn').addEventListener('click', () => {
      const pVal = $('d3RoyPrice').value.trim();
      const resp = G().queryRoyaltyAdapter({
        market: $('d3RoyMarket').value,
        format: $('d3RoyFormat').value,
        planningMonth: '2026-12',
        listPrice: pVal === '' ? null : Number(pVal),
        pageCount: $('d3RoyPages').value.trim() === '' ? null : Number($('d3RoyPages').value),
        ink: $('d3RoyInk').value,
        kdpSelect: true
      });
      const { rawEngine, ...clean } = resp;
      $('d3RoyOut').textContent = JSON.stringify(clean, null, 2);
    });

    $('d3SrcSearchBtn').addEventListener('click', () => {
      const refs = ($('pubReferences')?.value || '').split(/\r?\n/).filter(Boolean).map((line, i) => ({ id: `src-${i + 1}`, title: `Ref ${i + 1}`, text: line }));
      const res = G().searchLocalSources(refs, $('d3SrcQuery').value);
      $('d3SrcOut').textContent = `${res.matches.length} match(es) · ${res.note}`;
    });

    $('d3ClearChatBtn').addEventListener('click', () => {
      const res = G().clearBookChat(v3.aux, v3.activeProjectId, true);
      saveAux();
      renderGuideChat();
      $('d3CleanupOut').textContent = `Cleared ${res.clearedNamespace}. Protected untouched: ${res.protectedUntouched.join(', ')}.`;
    });
    $('d3ClearCacheBtn').addEventListener('click', () => {
      const res = G().clearRenderCache(v3.aux, v3.activeProjectId, true);
      saveAux();
      $('d3CleanupOut').textContent = `Cleared ${res.clearedNamespace}. Protected untouched: ${res.protectedUntouched.join(', ')}.`;
    });
    $('d3SecSetupBtn').addEventListener('click', () => {
      if (window.DampyAndroid && typeof window.DampyAndroid.openSecuritySetup === 'function') {
        window.DampyAndroid.openSecuritySetup();
      }
    });
    $('d3SecLockBtn').addEventListener('click', () => {
      if (window.DampyAndroid && typeof window.DampyAndroid.lockNow === 'function') {
        window.DampyAndroid.lockNow();
      }
    });
    window.addEventListener('dampy-security-changed', updateSecurityCardState);
  }

  function updateVoiceButtonState() {
    const btn = $('d3VoiceBtn');
    const st = $('d3VoiceStatus');
    if (!btn || !st) return;
    const res = G().detectOfflineVoice(window);
    btn.disabled = !res.enabled;
    st.textContent = res.enabled ? res.label : t('voiceDisabled');
  }

  function updateSecurityCardState() {
    const badge = $('d3SecurityBadge');
    const st = $('d3SecurityStatus');
    const setupBtn = $('d3SecSetupBtn');
    const lockBtn = $('d3SecLockBtn');
    if (!badge || !st || !setupBtn || !lockBtn) return;
    const bridge = window.DampyAndroid;
    if (!bridge || typeof bridge.getSecurityStatus !== 'function') {
      badge.textContent = 'PWA · Native Only';
      badge.className = 'd3-status-chip d3-badge-hold';
      st.textContent = 'Native AndroidKeyStore / BiometricPrompt unavailable in browser — use the Android APK for PIN/biometric lock.';
      setupBtn.disabled = true;
      lockBtn.disabled = true;
      return;
    }
    try {
      const info = JSON.parse(bridge.getSecurityStatus() || '{}');
      setupBtn.disabled = !info.keystoreReady;
      lockBtn.disabled = !info.pinConfigured;
      badge.textContent = info.pinConfigured ? 'TESTED · PIN Configured' : 'OFF · Opt-In Ready';
      badge.className = 'd3-status-chip ' + (info.pinConfigured ? 'd3-badge-pass' : 'd3-badge-info');
      st.textContent = info.pinConfigured
        ? `Keystore AES-256-GCM + PBKDF2 active · Screen block (FLAG_SECURE): ${info.secureScreen ? 'ON' : 'OFF'} · Device lock: ${info.deviceSecure ? 'present' : 'not set'} (biometric sensor QA pending physical phone).`
        : `AndroidKeyStore ready (${info.cipher || 'AES/GCM/NoPadding'} + ${info.kdf || 'PBKDF2WithHmacSHA256'}). Disabled by default until you set a PIN.`;
    } catch (e) {
      badge.textContent = 'ERROR';
      badge.className = 'd3-status-chip d3-badge-err';
      st.textContent = 'Could not read native security status.';
      setupBtn.disabled = true;
      lockBtn.disabled = true;
    }
  }

  function openGuideDialog() {
    updateVoiceButtonState();
    updateSecurityCardState();
    renderGuideChat();
    $('dampyGuideDialog')?.showModal();
  }

  function openYtMockDialog() {
    const p = ensureActiveProject();
    $('d3YtDetails').textContent = `Channel: Local Mock · Title: ${p.marketing.youtubeSeo.title}\nPrivacy: private (enforced) · AI Disclosure: ${p.marketing.aiDisclosure}`;
    $('d3YtResult').textContent = '';
    $('dampyYtApprovalDialog')?.showModal();
  }

  function bindConnectivityEvents() {
    const update = () => {
      const b = $('d3StripOfflineBadge');
      if (!b) return;
      if (navigator.onLine) {
        b.textContent = 'Online';
        b.className = 'd3-status-chip d3-badge-pass';
      } else {
        b.textContent = 'Offline · Research unavailable';
        b.className = 'd3-status-chip d3-badge-hold';
      }
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    update();
  }

  function init() {
    if (!window.DampyStudioBridge || !window.DampyMarketing || !window.DampyGuide) return;
    loadAux();
    loadVaultMeta();
    buildDialogs();
    buildControlStrip();
    buildEasyPanel();
    buildMarketingV3();
    buildRevenueV3();
    buildHybridV3Gates();
    syncFromRealStore();
    refreshProjectSelector();
    syncInputsFromActiveProject();
    renderLibraryCards();
    applyModeUI(false); // Always defaults to Easy Mode on cold launch (V3 §4)
    applyLangUI();
    bindConnectivityEvents();
    setEasyStep(1);
    updateExportGatesInPlace();

    // Observe Production changes so KPIs/gates stay live without re-rendering editors.
    const msEl = $('pubManuscript');
    if (msEl) msEl.addEventListener('input', () => updateReadinessBannerOnly());
    const ptEl = $('pubPlateTarget');
    if (ptEl) ptEl.addEventListener('input', () => updateReadinessBannerOnly());

    window.DampyV3 = {
      state: v3,
      setMode: (m) => { v3.mode = m === 'pro' ? 'pro' : 'easy'; applyModeUI(true); },
      setLang: (l) => { v3.lang = l === 'bn' ? 'bn' : 'en'; applyLangUI(); },
      switchProject,
      createNewProject,
      saveRealDraftNow,
      syncInputsFromActiveProject,
      updateReadinessBannerOnly,
      refreshRevenueV3: renderRevenueV3,
      openGuideDialog,
      openYtMockDialog
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
