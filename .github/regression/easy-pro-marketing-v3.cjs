'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ORIGIN = process.env.TEST_ORIGIN || 'http://127.0.0.1:8080';
const ROOT = ORIGIN.replace(/\/$/, '');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const errors = [];
  const cdnRequests = [];
  const offlineUnexpected = [];
  const offlineResearchAttempts = [];
  let isOffline = false;
  const ALLOWED_RESEARCH_HOSTS = ['https://www.googleapis.com/', 'https://openlibrary.org/', 'https://en.wikipedia.org/', 'https://wikimedia.org/'];

  try {
    const context = await browser.newContext({ viewport: { width: 393, height: 851 } });
    const page = await context.newPage();

    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => {
      const u = req.url();
      if (u.startsWith(ROOT) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return;
      const isResearch = ALLOWED_RESEARCH_HOSTS.some(h => u.startsWith(h));
      if (isOffline) {
        if (isResearch) offlineResearchAttempts.push(u);
        else offlineUnexpected.push(u);
      } else if (!isResearch) {
        cdnRequests.push(u);
      }
    });

    await page.goto(ROOT + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.DampyV3 && window.DampyRevenueV3 && window.DampyGuide && window.DampyMarketing));
    await page.evaluate(async () => {
      if (navigator.serviceWorker) {
        await navigator.serviceWorker.register('sw.js');
        await navigator.serviceWorker.ready;
      }
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    isOffline = true;
    await context.setOffline(true);
    await page.goto(ROOT + '/?source=pwa', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.DampyV3 && document.getElementById('dampyEasyPanel')));

    // 1. Offline bundled fonts loaded (0 CDN requests online, 0 unexpected requests offline)
    const loadedFonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/['"]/g, '')))];
    });
    console.log('Loaded offline fonts (initial):', loadedFonts);
    if (offlineResearchAttempts.length) console.log('Note: offline auto-research attempts blocked by browser offline mode:', offlineResearchAttempts.length);
    assert.ok(loadedFonts.includes('Cinzel') && loadedFonts.includes('Plus Jakarta Sans'), 'Missing bundled Latin fonts');
    assert.equal(cdnRequests.length, 0, 'Unexpected CDN/external requests: ' + cdnRequests.join(', '));
    assert.equal(offlineUnexpected.length, 0, 'Unexpected external requests while offline: ' + offlineUnexpected.join(', '));
    console.log('PASS Zero CDN requests & zero non-research external requests offline');

    // 2. Easy mode default on cold launch + Easy -> Pro -> Easy zero data loss
    assert.equal(await page.evaluate(() => window.DampyV3.state.mode), 'easy');
    assert.ok(await page.evaluate(() => document.body.classList.contains('d3-mode-easy')));
    await page.click('#easyTitleInput');
    await page.fill('#easyTitleInput', 'Synthetic Easy Title');
    await page.evaluate(() => window.DampyV3.setMode('pro'));
    assert.equal(await page.evaluate(() => window.DampyV3.state.mode), 'pro');
    await page.evaluate(() => window.DampyV3.setMode('easy'));
    assert.equal(await page.inputValue('#easyTitleInput'), 'Synthetic Easy Title');
    console.log('PASS Easy default & Easy<->Pro state preservation');

    // 3. Editor focus, caret preservation, Bengali IME typing, and unblocked draft save for title "A"
    await page.focus('#easyTitleInput');
    await page.evaluate(() => {
      const el = document.getElementById('easyTitleInput');
      el.value = 'বাংলা ইতিহাস';
      el.dispatchEvent(new CompositionEvent('compositionstart', { data: 'বাংলা' }));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'বাংলা' }));
      el.dispatchEvent(new CompositionEvent('compositionend', { data: 'বাংলা ইতিহাস' }));
      el.setSelectionRange(5, 5);
    });
    const focusInfo = await page.evaluate(async () => {
      const el = document.getElementById('easyTitleInput');
      await document.fonts.ready;
      const fonts = [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/['"]/g, '')))];
      return { activeId: document.activeElement?.id, start: el.selectionStart, val: el.value, fonts };
    });
    console.log('Loaded offline fonts (after Bengali text):', focusInfo.fonts);
    assert.equal(focusInfo.activeId, 'easyTitleInput');
    assert.equal(focusInfo.start, 5);
    assert.equal(focusInfo.val, 'বাংলা ইতিহাস');

    await page.fill('#easyTitleInput', 'A');
    const gateA = await page.evaluate(() => window.DampyGuide.getThreeTierGateState({ title: 'A' }));
    assert.equal(gateA.draftAutosaveAllowed, true);
    assert.equal(gateA.tier2ProductionExport.allowed, false);
    console.log('PASS Editor focus, caret, Bengali IME & unblocked title "A" draft save');

    // 4. Multi-book isolation + Guide native <dialog> + isolated chat clear
    await page.evaluate(async () => {
      await window.DampyV3.createNewProject();
      const sel = document.getElementById('easyTitleInput');
      sel.value = 'Second Book';
      sel.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const countProjects = await page.evaluate(() => Object.keys(window.DampyV3.state.projects).length);
    assert.ok(countProjects >= 2, 'Expected >= 2 isolated projects');
    await page.evaluate(() => window.DampyV3.openGuideDialog());
    assert.equal(await page.evaluate(() => document.getElementById('dampyGuideDialog').open), true);
    assert.equal(await page.evaluate(() => document.getElementById('d3VoiceBtn').disabled), true);
    await page.fill('#d3ChatInput', 'Offline test note');
    await page.click('#d3ChatSend');
    assert.match(await page.textContent('#d3ChatLog'), /Offline test note/);
    await page.click('#d3ClearChatBtn');
    assert.match(await page.textContent('#d3CleanupOut'), /protected untouched/i);
    assert.equal(await page.inputValue('#easyTitleInput'), 'Second Book');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('dampyGuideDialog').open), false);
    console.log('PASS Multi-book isolation, native <dialog>, voice gate disabled & safe chat clear');

    // 5. Revenue V3 panel inside #view-revenue: safe CSV import + dual-axis SVG + print independence
    await page.evaluate(() => { document.querySelector('[data-tab="revenue"], #tab-revenue')?.click(); });
    await page.waitForSelector('#dampyRevenueV3', { state: 'attached' });
    const pid = await page.evaluate(() => window.DampyV3.state.activeProjectId);
    const sampleCsv = [
      'bookId,date,market,format,currency,txType,txId,units,kenp,royalty,note',
      `${pid},2026-12-01,US,pb,USD,sale,T1,15,4200,51.30,Sale`,
      `${pid},2026-12-02,US,pb,USD,refund,T2,-2,0,-6.84,Refund`
    ].join('\n');
    await page.fill('#revCsvInput', sampleCsv);
    await page.click('#revCsvImportBtn');
    assert.match(await page.textContent('#revCsvStatus'), /Imported 2 new rows.*Net Copies: 13.*KENP: 4200/);
    assert.ok(await page.evaluate(() => Boolean(document.getElementById('revGraph2Svg'))));
    assert.match(await page.textContent('#revPrintIndependentPill'), /Independently Unlocked/i);
    await page.click('#revPill-high');
    assert.equal(await page.getAttribute('#revPill-high', 'aria-pressed'), 'true');
    console.log('PASS Revenue V3 dashboard, safe CSV refund preservation & dual-axis SVG');

    // 6. Marketing V3: separate YouTube SEO vs KDP keywords + Canvas render + MediaRecorder honesty
    await page.evaluate(() => { document.querySelector('[data-tab="hype"], #tab-hype')?.click(); });
    await page.waitForSelector('#mktYtTitle', { state: 'attached' });
    await page.fill('#mktYtTitle', 'YouTube Only Title');
    await page.fill('#mktKdpKw0', 'history book keyword');
    const sep = await page.evaluate(() => {
      const m = window.DampyV3.state.projects[window.DampyV3.state.activeProjectId].marketing;
      return { yt: m.youtubeSeo.title, kdp: m.kdpKeywords[0] };
    });
    assert.equal(sep.yt, 'YouTube Only Title');
    assert.equal(sep.kdp, 'history book keyword');
    const encInfo = await page.evaluate(() => window.DampyMarketing.detectVideoSupport());
    console.log('Headless Chromium video encoder support:', encInfo);
    const frameCheck = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const p = window.DampyV3.state.projects[window.DampyV3.state.activeProjectId];
      const f916 = window.DampyMarketing.renderFrameToCanvas(c, p.marketing, p, { aspectRatio: '9:16', width: 1080, height: 1920 });
      const f169 = window.DampyMarketing.renderFrameToCanvas(c, p.marketing, p, { aspectRatio: '16:9', width: 1920, height: 1080 });
      return { f916, f169 };
    });
    assert.equal(frameCheck.f916.width, 1080);
    assert.equal(frameCheck.f916.height, 1920);
    assert.equal(frameCheck.f169.width, 1920);
    assert.equal(frameCheck.f169.height, 1080);
    // IMP07: Live chapter status updates on 15s/30s switch & dampy-mp4-complete persists honest narrationStatus
    await page.click('[data-mkt-dur="15"]');
    const ch15 = await page.textContent('#mktChapterStatus');
    assert.match(ch15 || '', /OMITTED_SHORT_UNDER_30S/);
    await page.click('[data-mkt-dur="30"]');
    const ch30 = await page.textContent('#mktChapterStatus');
    assert.doesNotMatch(ch30 || '', /OMITTED_SHORT_UNDER_30S/);
    const mp4State = await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('dampy-mp4-complete', {
        detail: {
          ok: true, width: 1080, height: 1920, durationMs: 30000, bytes: 12172319,
          hasAudio: true, audioSource: 'ambient-cue-bed', narrationSynthesized: true,
          sha256: '6d78fef119810e38f2e38ac9c3fcf6706cb075bb414e4cfb838745d450f6ad0f', visualShotsUsed: 3
        }
      }));
      const p = window.DampyV3.state.projects[window.DampyV3.state.activeProjectId];
      return {
        status: p.marketing.lastRender?.narrationStatus,
        blob: p.marketing.lastRender?.blob,
        meta: document.getElementById('mktRenderMeta')?.textContent || ''
      };
    });
    assert.equal(mp4State.status, 'ambient-only-no-narration');
    assert.equal(mp4State.blob, null);
    assert.match(mp4State.meta, /NOT spoken narration/);
    console.log('PASS Marketing V3 separation, 9:16/16:9 Canvas rendering, live chapter status & honest MP4 narrationStatus');

    // 7. Responsive overflow check across 320/360/393/412/768/1366
    for (const vw of [320, 360, 393, 412, 768, 1366]) {
      await page.setViewportSize({ width: vw, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(overflow, false, `Horizontal overflow detected at ${vw}px`);
    }
    console.log('PASS Zero horizontal overflow at 320/360/393/412/768/1366px');

    assert.equal(errors.length, 0, 'Uncaught page errors: ' + errors.join(' | '));
    console.log('PASS easy-pro-marketing-v3.cjs complete with 0 errors');
  } finally {
    await browser.close();
  }
})();
