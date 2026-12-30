import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const out = path.resolve('qa-output');
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ acceptDownloads: true });
const errors = [];
const externalWarnings = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') externalWarnings.push(m.text()); });

// Exercise the old text-only format and a failed database read in an isolated profile.
async function checkDraftUpgrade() {
  const context=await browser.newContext();
  const draft=await context.newPage();
  const ready=()=>draft.waitForFunction(()=>!document.getElementById('pubSaveInputs').disabled);
  try {
    await draft.goto('http://127.0.0.1:8080/');
    await ready();
    await draft.evaluate(()=>localStorage.setItem('dampy_pub_inputs',JSON.stringify({
      manuscript:'Previous draft',aplus:'Previous A+ copy',references:'1 | Archive | https://example.org/'
    })));
    await draft.reload();
    await ready();
    await draft.evaluate(()=>{
      const field=id=>document.getElementById(id);
      if(field('pubManuscript').value!=='Previous draft'||field('pubAplusCopy').value!=='Previous A+ copy')
        throw Error('Legacy publishing inputs were lost');
      field('pubManuscript').value='Latest synthetic draft';
      field('pubSaveInputs').click();
    });
    await ready();
    await draft.reload();
    await ready();
    if(await draft.locator('#pubManuscript').inputValue()!=='Latest synthetic draft')
      throw Error('The newer draft was not restored');
    // A transient read failure must never let the older fallback overwrite the saved version.
    await draft.addInitScript(()=>{
      const get=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get=function(key){
        if(this.name==='drafts'&&key==='current')throw Error('Simulated read failure');
        return get.call(this,key);
      };
    });
    await draft.reload();
    await ready();
    await draft.evaluate(async()=>{
      const text=document.getElementById('pubManuscript');
      if(text.value!=='Previous draft')throw Error('Legacy fallback missing');
      text.value='Do not overwrite';
      await pubSaveLocal();
      if(!document.getElementById('toast').textContent.includes('could not be opened'))
        throw Error('Unsafe save allowed after a failed draft read');
    });
    const reopened=await context.newPage();
    await reopened.goto('http://127.0.0.1:8080/');
    await reopened.waitForFunction(()=>!document.getElementById('pubSaveInputs').disabled);
    if(await reopened.locator('#pubManuscript').inputValue()!=='Latest synthetic draft')
      throw Error('A read failure destroyed a previously saved draft');
    console.log('PASS: Legacy publishing draft upgrade and failed-read protection.');
  } finally {
    await context.close();
  }
}

try {
  await checkDraftUpgrade();
  await page.goto('http://127.0.0.1:8080/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.route('https://www.googleapis.com/books/v1/volumes?*', route=>route.fulfill({
    status:200,headers:{'Access-Control-Allow-Origin':'*'},json:{items:[{id:'qa-catalogue',volumeInfo:{title:'QA History Catalogue Result'}}]}
  }));
  const weeks=await page.evaluate(()=>[
    dampyWeekStamp(Date.parse('2026-12-20T18:29:59Z')).date,
    dampyWeekStamp(Date.parse('2026-12-20T18:30:00Z')).date
  ]);
  if(weeks.join(',')!=='2026-12-14,2026-12-21')throw Error('Weekly research should roll over on Monday in IST');
  await page.evaluate(()=>switchTab('trends'));
  await page.locator('#dampyChatInput').fill('search Dholavira reservoirs');
  await page.locator('#dampyChatForm button[type=submit]').click();
  await page.waitForFunction(()=>document.getElementById('dampyChatReply').textContent.includes('Found 1 Google Books'));
  if(!((await page.locator('#dampyChatLinks a').first().getAttribute('href'))||'').includes('Dholavira%20reservoirs'))throw Error('Chat research link lost its subject');
  let outage=false;
  await page.route('https://www.googleapis.com/books/v1/volumes?*', route=>route.fulfill({
    status:429,headers:{'Access-Control-Allow-Origin':'*'},json:{error:'test limit'}
  }));
  await page.route('https://openlibrary.org/search.json?*', route=>route.fulfill({
    status:outage?503:200,headers:{'Access-Control-Allow-Origin':'*'},
    json:{docs:[{title:'QA Open Library Alternative',key:'/works/OL1W'}]}
  }));
  const askCatalogue=async()=>{
    await page.locator('#dampyChatInput').fill('search ancient waterworks');
    await page.locator('#dampyChatForm button[type=submit]').click();
  };
  await askCatalogue();
  await page.waitForFunction(()=>document.getElementById('dampyChatReply').textContent.includes('Found 1 Open Library'));
  await page.getByText('QA Open Library Alternative',{exact:true}).waitFor({state:'visible'});
  outage=true;
  await askCatalogue();
  await page.waitForFunction(()=>document.getElementById('dampyChatReply').textContent.includes('Live search unavailable'));
  outage=false;
  await askCatalogue();
  await page.waitForFunction(()=>document.getElementById('dampyChatReply').textContent.includes('Found 1 Open Library'));
  await page.route('https://www.googleapis.com/books/v1/volumes?*', async route=>{
    const term=new URL(route.request().url()).searchParams.get('q')||'';
    const older=term.startsWith('slow weekly fixture');
    if(older)await new Promise(resolve=>setTimeout(resolve,500));
    await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},
      json:{items:[{volumeInfo:{title:older?'Older weekly result':'Current chat result'}}]}});
  });
  const raced=await page.evaluate(async()=>{
    const slow=searchLiveBooks('slow weekly fixture');
    const fast=searchLiveBooks('current chat fixture');
    const [stale,current]=await Promise.all([slow,fast]);
    return {stale:stale?.superseded,current:current?.ok,shown:document.getElementById('liveBookResults').textContent};
  });
  if(!raced.stale||!raced.current||!raced.shown.includes('Current chat result')||raced.shown.includes('Older weekly result')){
    throw Error('An older catalogue response replaced a newer request');
  }
  const warm=await page.evaluate(async()=>{
    localStorage.removeItem('dampy_weekly_catalogue_v2');
    await dampyStartWeeklyResearch();
    return JSON.parse(localStorage.getItem('dampy_weekly_catalogue_v2')||'null');
  });
  if(!warm?.records?.length)throw Error('Weekly catalogue did not store actual records');
  let unexpected=[];
  await page.route('https://www.googleapis.com/books/v1/volumes?*', route=>{unexpected.push(route.request().url());return route.abort();});
  await page.route('https://openlibrary.org/search.json?*', route=>{
    const u=route.request().url();
    if(u.includes('want_to_read_count')) return route.abort(); // unrelated background DampyResearch run
    unexpected.push(u);return route.abort();
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.getElementById('dampyAutoWeekStatus').textContent.includes('Week of'));
  await page.evaluate(()=>switchTab('weekly'));
  await page.locator('#dampyAutoWeekResults').click();
  await page.waitForFunction(()=>document.getElementById('liveBookSearchStatus').textContent.startsWith('Saved weekly results'));
  const gotArticles=await page.locator('#liveBookResults article').count();
  if(gotArticles!==warm.records.length||unexpected.length){
    throw Error(`Cached weekly results did not restore from storage without a network request (articles=${gotArticles}/${warm.records.length}, unexpected=${JSON.stringify(unexpected)})`);
  }
  await page.locator('[data-chat-task=package]').click();
  await page.getByRole('button',{name:'Open package checks',exact:true}).click();
  await page.locator('#publishing-production-studio').waitFor({state:'visible'});
  await page.evaluate(()=>switchTab('home'));
  // Test browser-enforced CSP using a harmless blocked request and a blocked inline frame.
  const security=await page.evaluate(async()=>{
    const events=[];
    const listener=e=>events.push(e.effectiveDirective);
    document.addEventListener('securitypolicyviolation',listener);
    let requestBlocked=false;
    try{await fetch('https://example.invalid/dampy-security-probe');}catch(e){requestBlocked=true;}
    const frame=document.createElement('iframe');frame.src='data:text/html,probe';document.body.append(frame);
    await new Promise(r=>setTimeout(r,300));frame.remove();
    document.removeEventListener('securitypolicyviolation',listener);
    return {requestBlocked,events,unsafeUrlAccepted:isSafeHttpUrl('javascript:void(0)'),cleartextAccepted:isSafeHttpUrl('http://example.invalid'),credentialUrlAccepted:isSafeHttpUrl('https://user:password@example.invalid'),httpsAccepted:isSafeHttpUrl('https://example.invalid')};
  });
  if(!security.requestBlocked||!security.events.includes('connect-src')||!security.events.includes('frame-src')||security.unsafeUrlAccepted||security.cleartextAccepted||security.credentialUrlAccepted||!security.httpsAccepted)throw Error('Browser security regression: '+JSON.stringify(security));
  await fs.writeFile(path.join(out,'security-baseline.json'),JSON.stringify(security,null,2));
  // Exercise mobile navigation before running the existing package regression.
  await page.setViewportSize({width:390,height:844});
  await page.locator('#view-home').waitFor({state:'visible'});
  await page.screenshot({path:path.join(out,'mobile-home.png'),fullPage:true});
  for(const [tab,section] of [['trends','view-trends'],['builder','view-builder'],['production','publishing-production-studio'],['home','view-home']]){
    await page.locator('[data-tab="'+tab+'"]').click();
    await page.locator('#'+section).waitFor({state:'visible'});
    const overflow=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('main *')].filter(el=>{const b=el.getBoundingClientRect();return b.width>0&&b.right>innerWidth+2&&getComputedStyle(el).position!=='absolute';}).map(el=>({tag:el.tagName,id:el.id,classes:String(el.className).slice(0,160),right:Math.round(el.getBoundingClientRect().right)})).slice(0,15)}));
    if(overflow.scrollWidth>overflow.width+2){await page.screenshot({path:path.join(out,'overflow-'+tab+'.png'),fullPage:true});throw Error('Horizontal overflow in '+tab+': '+JSON.stringify(overflow));}
  }
  await page.locator('#dampyMore').click();
  await page.locator('[data-tab="sources"]').click();
  await page.locator('#view-sources').waitFor({state:'visible'});
  await page.locator('[data-tab="production"]').click();
  await page.locator('#publishing-production-studio').waitFor({state:'visible'});
  await page.screenshot({path:path.join(out,'mobile-production.png'),fullPage:true});
  // Verify keyword validation, marketplace routing, and the saved metadata.
  await page.locator('[data-tab="trends"]').click();
  if(!(await page.locator('#launchRecommendation').textContent()).includes('No recommendation'))throw Error('Advisor inferred demand from empty inputs');
  if(await page.locator('#launchMarket option').count()!==14)throw Error('Global Kindle markets missing');
  for(const [code,host] of [['GB','amazon.co.uk'],['CA','amazon.ca'],['JP','amazon.co.jp'],['BR','amazon.com.br'],['WW','amazon.com']]){
    await page.locator('#launchMarket').selectOption(code);
    if(!(await page.locator('#launch-0-store').getAttribute('href')).includes(host))throw Error('Incorrect Kindle store '+code);
    const hasGeo=(await page.locator('#launch-0-trends').getAttribute('href')).includes('geo=');
    if(hasGeo===(code==='WW'))throw Error('Incorrect worldwide Trends routing');
  }
  const indiaHosts=await page.evaluate(()=>[launchStoreHost('IN',Date.parse('2027-02-26T10:00:00Z')),launchStoreHost('IN',Date.parse('2027-02-27T01:00:00Z'))]);
  if(indiaHosts.join(',')!=='www.amazon.in,www.amazon.com')throw Error('India Kindle migration routing failed');
  await page.locator('#launchMarket').selectOption('IN');
  await page.locator('#launch-0-topic').fill('QA archaeology topic');
  await page.locator('#launch-0-demand').fill('QA synthetic momentum observation');
  await page.locator('#launch-0-comps').fill('QA synthetic comparable title');
  await page.locator('#launch-0-date').fill(new Date().toISOString().slice(0,10));
  await page.locator('#launch-0-momentum').selectOption('3');
  await page.locator('#launch-0-gap').selectOption('2');
  await page.locator('#launch-0-readiness').selectOption('3');
  await page.locator('#launch-0-visual').selectOption('yes');
  if(!(await page.locator('#launchRecommendation').textContent()).includes('QA archaeology topic (90/100)'))throw Error('Advisor did not rank an evidenced candidate');
  if(!(await page.locator('#launchMarketNote').textContent()).includes('February 27, 2027'))throw Error('India launch guidance missing');
  if(!(await page.locator('#launch-0-store').getAttribute('href')).includes(await page.evaluate(()=>launchStoreHost('IN'))))throw Error('Advisor evidence marketplace failed');
  await page.locator('#launchMarket').selectOption('US');
  if(!(await page.locator('#launchRecommendation').textContent()).includes('No recommendation'))throw Error('Advisor mixed two marketplaces');
  await page.locator('#launchMarket').selectOption('IN');
  await page.locator('#launch-0-date').fill('2000-01-01');
  if(!(await page.locator('#launchRecommendation').textContent()).includes('No recommendation'))throw Error('Advisor accepted expired evidence');
  await page.locator('#kwMarket').selectOption('GB');
  await page.locator('#kwSeed').fill('Bronze Age maritime archaeology');
  if(!(await page.locator('#kwAmazon').getAttribute('href')).includes('amazon.co.uk'))throw Error('Keyword marketplace routing failed');
  const phrases=['bronze age archaeology','ancient maritime trade','shipwreck archaeology','forgotten harbors','underwater excavations','ancient seafaring','archaeological discoveries'];
  for(let i=0;i<7;i++)await page.locator('#kwPhrase'+i).fill(phrases[i]);
  await page.locator('#kwEvidence').fill('QA ONLY: synthetic manual evidence record; no real market validation.');
  await page.locator('#kwApply').click();
  if(!(await page.locator('#kwStatus').textContent()).includes('confirm'))throw Error('Keyword approval safeguard failed');
  await page.locator('#kwReview').check();
  await page.locator('#kwApply').click();
  if(!(await page.locator('#kwStatus').textContent()).includes('saved'))throw Error('Keyword save failed');
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('dampy_kdp_studio_v1')));
  if(JSON.stringify(stored.pkg.keywords)!==JSON.stringify(phrases)||stored.pkg.keywordResearch.market!=='GB')throw Error('Keyword persistence failed');
  // Release scope: no unsupported Amazon auto-upload or local approval assistant.
  if(await page.locator('#view-publish,[data-tab="publish"],#spaApprove').count())throw Error('Unsupported publishing assistant still present');
  // Verify cost-adjusted scenarios, including a loss rather than clamping profit to zero.
  await page.locator('#dampyMore').click();
  await page.locator('[data-tab="revenue"]').click();
  await page.locator('#profitAds').fill('1000000');
  const loss=await page.locator('#profitBase').textContent();
  if(!loss.startsWith('-'+String.fromCharCode(36)))throw Error('Negative profit not shown');
  await page.locator('#profitAds').fill('0');
  await page.screenshot({path:path.join(out,'mobile-commercial.png'),fullPage:true});
    await page.setViewportSize({width:1280,height:900});
  await page.locator('[data-tab="builder"]').click();
  await page.locator('#view-builder').waitFor({state:'visible'});
  await page.screenshot({path:path.join(out,'desktop-book-plan.png'),fullPage:true});
    // The publishing workspace is inside a hidden tab until selected. Set the test
  // form values through the DOM so the QA run remains independent of tab labels.
  await page.evaluate(() => {
    const set = (id, value) => {
      const el = document.getElementById(id);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('pkgTitle', 'QA Sample — Lost Cities');
    set('pkgSubtitle', 'A Documentary Exploration');
    set('pkgAuthor', 'DAMPY QA');
    set('pubManuscript', 'QA SAMPLE MANUSCRIPT\n\nChapter One: The Hidden City\n\nThis is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity. This is test-only documentary manuscript content used to validate print pagination, page rasterization, embedded image assets, and package integrity.\n\nChapter Two: The Evidence\n\nThis chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout. This chapter checks that paragraph text survives EPUB packaging and that the print proof includes the complete sample text without overflowing its selected page layout.');
    set('pubAplusCopy', 'QA A+ headline: Discover the Lost Cities\nSupporting copy: Test-only A+ content copy.');
    set('pubHcWidth', '13.250');
    set('pubHcHeight', '10.500');
    set('pubPlateProvenance', 'QA ONLY: synthetic test pixel, not a publication asset.');
  });
  await page.locator('[data-tab="production"]').click();
  const addReferenceFixture=()=>page.evaluate(()=>{
    const p=pubReadInputs();
    document.getElementById('pubReferences').value=pubSplitChapters(p.manuscript).map((c,i)=>(i+1)+' | QA synthetic source for '+c.title.replace(/\|/g,' ')+' | https://example.org/qa-source-'+i).join('\n');
  });
  await addReferenceFixture();
  const epubDownload=page.waitForEvent('download',{timeout:30000});
  await page.locator('#pubExportEpub').click();
  await (await epubDownload).saveAs(path.join(out,'standalone-kindle.epub'));
  const printSettings=await page.evaluate(()=>{
    document.getElementById('pubTrimWidth').value='7';
    const p=pubReadInputs();
    document.getElementById('pubTrimWidth').value='6';
    return {width:p.trimW,height:p.trimH,gutters:[128,301,501].map(pubPrintGutter)};
  });
  if(printSettings.width!==6||printSettings.height!==9||JSON.stringify(printSettings.gutters)!==JSON.stringify([.5,.625,.75]))throw Error('No-bleed profile/gutter regression');
  const testPlates = await page.evaluate(() => {
    const out=[];
    for(let i=0;i<60;i++){
      const c=document.createElement('canvas');c.width=1800;c.height=2700;
      const x=c.getContext('2d');x.fillStyle=(i%2?'#b7b0a2':'#c7c0b3');x.fillRect(0,0,c.width,c.height);
      x.fillStyle='#333';x.font='bold 110px Georgia';x.fillText('QA TEST PLATE '+(i+1),120,240);
      out.push(c.toDataURL('image/jpeg',0.68));
    }
    return out;
  });
  const files=testPlates.map((uri,i)=>({name:'QA_TEST_ONLY_plate_'+String(i+1).padStart(2,'0')+'.jpg',mimeType:'image/jpeg',buffer:Buffer.from(uri.split(',')[1],'base64')}));
  await fs.writeFile(path.join(out,'qa-plate.jpg'),files[0].buffer);
  const tiny=await page.evaluate(() => {
    const c=document.createElement('canvas');c.width=120;c.height=120;return c.toDataURL('image/jpeg');
  });
  await page.locator('#pubPlateUpload').setInputFiles({name:'QA_TEST_ONLY_low_resolution.jpg',mimeType:'image/jpeg',buffer:Buffer.from(tiny.split(',')[1],'base64')});
  await page.waitForFunction(() => document.querySelector('#pubPlateStatus')?.textContent?.includes('1 images imported'));
  await page.locator('#pubPlateUpload').setInputFiles(files);
  await page.waitForFunction(() => document.querySelector('#pubPlateStatus')?.textContent?.includes('61 images imported • 60 meet 300 PPI'), { timeout: 60000 });
  await page.locator('#pubExportPrintInterior').click();
  if(!(await page.locator('#pubStatus').textContent()).includes('caption'))throw Error('Print export must stop for missing captions');
  await page.locator('[data-plate-caption]').evaluateAll(nodes=>nodes.forEach((node,i)=>{node.value='QA synthetic plate '+i;node.dispatchEvent(new Event('input',{bubbles:true}));}));
  await page.locator('#pubExportPrintInterior').click();
  if(!(await page.locator('#pubStatus').textContent()).includes('confirm rights'))throw Error('Print export must stop for missing rights confirmation');
  await page.locator('#pubPrintRights').check();
  await page.locator('#pubExportPrintInterior').click();
  if(!(await page.locator('#pubStatus').textContent()).includes('image origin'))throw Error('Per-plate provenance must block print export');
  await page.locator('[data-plate-origin]').evaluateAll(nodes=>nodes.forEach((node,i)=>{node.value=i===1?'ai':'original';node.dispatchEvent(new Event('input',{bubbles:true}));}));
  await page.locator('[data-plate-credit]').evaluateAll(nodes=>nodes.forEach((node,i)=>{node.value='QA ONLY synthetic test illustration '+i;node.dispatchEvent(new Event('input',{bubbles:true}));}));
  await page.locator('#pubIllustratedEpub').check();
  const printDownload=page.waitForEvent('download',{timeout:120000});
  await page.locator('#pubExportPrintInterior').click();
  await (await printDownload).saveAs(path.join(out,'embedded-font-print-interior.pdf'));
  if(!(await page.locator('#pubStatus').textContent()).includes('60 illustrations, 6 × 9 no bleed'))throw Error('Print export page/plate report missing');
  await page.locator('#pubCheckInputs').click();
  const checklist=await page.locator('#pubInputChecklist').textContent();
  if(!checklist.includes('Added: Manuscript')||!checklist.includes('Missing: Paperback PDF wrap')||!checklist.includes('Missing: Hardcover PDF wrap'))
    throw Error('The per-book checklist must separate added manuscript from missing covers');
  await page.locator('#pubExportReviewBundle').click();
  if(!(await page.locator('#pubStatus').textContent()).includes('Import both finished'))throw Error('Missing print covers must block review ZIP');
  const coverChecks=await page.evaluate(async()=>{
    const doc=await PDFLib.PDFDocument.create();
    doc.addPage([903.6,666]);
    const cover=new File([await doc.save()],'qa-cover.pdf',{type:'application/pdf'});
    const good=(await pubReadCoverWrap(cover,903.6/72,9.25,'Paperback')).length>0;
    let bad=false;try{await pubReadCoverWrap(cover,13.5,9.25,'Paperback');}catch(e){bad=e.message.includes('expected');}
    doc.addPage([903.6,666]);
    let multi=false;try{await pubReadCoverWrap(new File([await doc.save()],'qa-two-pages.pdf'),903.6/72,9.25,'Paperback');}catch(e){multi=e.message.includes('one-page');}
    return good&&bad&&multi;
  });
  if(!coverChecks)throw Error('Paperback cover PDF preflight regression');
  const originalManuscript=await page.locator('#pubManuscript').inputValue();
  await page.locator('#pubManuscript').fill(Array.from({length:8},()=>originalManuscript).join('\n\n'));
  await addReferenceFixture();
  const sizedCovers=await page.evaluate(async()=>{
    const p=pubReadInputs(), interior=await DampyProductionPDF.build(pubCheckedPrintConfig(p)), pages=Math.ceil(interior.pageCount/2)*2;
    const out={pages};
    for(const [key,w,h] of [['paper',12.25+pubSpineWidth({...p,pages}),9.25],['hard',p.hcW,p.hcH]]){
      const doc=await PDFLib.PDFDocument.create();
      doc.addPage([w*72,h*72]);
      out[key]=Array.from(await doc.save());
    }
    return out;
  });
  if(sizedCovers.pages<75||sizedCovers.pages>550)throw Error('Synthetic review fixture outside hardcover range: '+sizedCovers.pages);
  for(const [id,key] of [['pubPaperbackCoverPdf','paper'],['pubHardcoverCoverPdf','hard']]){
    await page.locator('#'+id).setInputFiles({name:'QA_ONLY_'+key+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(sizedCovers[key])});
  }
  const exampleImage={name:'QA_ONLY_art.jpg',mimeType:'image/jpeg',buffer:Buffer.from(testPlates[0].split(',')[1],'base64')};
  const kindleValidation=await page.evaluate(()=>{
    const c=document.createElement('canvas');
    c.width=1600;c.height=2560;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#304458';ctx.fillRect(0,0,c.width,c.height);
    let rejected=0;
    for(const [w,h] of [[480,720],[1599,2560],[1600,2559]]){
      try{pubRequireKindleCoverResolution(w,h);}
      catch(e){if(e.message.includes('1600 × 2560'))rejected++;}
    }
    pubRequireKindleCoverResolution(c.width,c.height);
    return {rejected,data:c.toDataURL('image/jpeg').split(',')[1]};
  });
  if(kindleValidation.rejected!==3)throw Error('Low-resolution Kindle cover did not fail preflight');
  await page.locator('#pubCoverUpload').setInputFiles({name:'QA_ONLY_kindle_cover.jpg',
    mimeType:'image/jpeg',buffer:Buffer.from(kindleValidation.data,'base64')});
  await page.locator('#pubAplusUpload').setInputFiles(exampleImage);
  await page.waitForFunction(()=>Boolean(pubCoverDataUrl)&&pubAplusAssets.length>0);
  await page.locator('[data-aplus="layout"]').selectOption('overlay');
  await page.locator('[data-aplus="alt"]').fill('A synthetic archaeological illustration for format testing');
  const policy=await page.evaluate(async()=>{
    try {await pubPrepareAplus('Buy now');return false;}catch(e){return e.message.includes('promotional');}
  });
  if(!policy)throw Error('A+ copy preflight accepted buying language');
  await page.locator('#pubWrapReviewed').check();
  await page.locator('#pubAplusReviewed').check();
  const descriptionHtmlChecks=await page.evaluate(()=>{
    const html=pubKdpDescriptionHtml('Stone & water\nEvidence\n\nWhat the records show');
    let rejected=false;
    try{pubKdpDescriptionHtml('x'.repeat(4000));}catch(e){rejected=e.message.includes('4,000');}
    return rejected&&html==='<p>Stone &amp; water<br>Evidence</p><p>What the records show</p>';
  });
  if(!descriptionHtmlChecks)throw Error('KDP description HTML escaping, layout or length limit regressed');
  await page.locator('#pubStoryDescription').fill('A synthetic editorial story used to exercise one complete Android and KDP review package.');
  await page.locator('#pubStoryKeywords').fill('history writing\nresearch sources\nancient cities');
  await page.locator('#pubExportReviewBundle').click();
  await page.waitForFunction(()=>document.getElementById('pubStatus').textContent.includes('Confirm explicitly'),undefined,{timeout:15000});
  await page.locator('#pubStoryReady').check();
  const review=page.waitForEvent('download',{timeout:150000});
  await page.locator('#pubExportReviewBundle').click();
  await (await review).saveAs(path.join(out,'assembled-review.zip'));
  const zipDone=await page.locator('#pubStatus').textContent();
  if(!zipDone.includes('Review ZIP assembled')||!zipDone.includes('has not uploaded or published'))
    throw Error('Export status must confirm assembly without implying that it was published');
  if(!(await page.locator('#pubStatus').textContent()).includes('has not uploaded or published'))throw Error('Review package must not imply Amazon submission');
  await page.locator('#pubManuscript').fill(originalManuscript);
  await addReferenceFixture();
  const shortage=await page.evaluate(async()=>{
    try { await pubBuildInteriorProof({...pubReadInputs(),pages:100}); return ''; }
    catch(e) { return e.message; }
  });
  if (!shortage.includes('Too few pages for 60 plates')) throw new Error('Insufficient placement slots must block proof export: '+shortage);

  const defaults = await page.evaluate(() => ({
    trimW: document.querySelector('#pubTrimWidth').value,
    trimH: document.querySelector('#pubTrimHeight').value,
    pages: document.querySelector('#pubPageCount').value,
    interior: document.querySelector('#pubInteriorType').value,
    plates: document.querySelector('#pubPlateTarget').value
  }));
  if (defaults.trimW !== '6' || defaults.trimH !== '9' || defaults.pages !== '128' ||
      defaults.interior !== 'premium' || defaults.plates !== '60') {
    throw new Error('Publishing defaults do not match the requested profile: ' + JSON.stringify(defaults));
  }

  await page.locator('[data-tab="production"]').click();
  await page.locator('#publishing-production-studio').waitFor({state:'visible'});
  const downloadPromise = page.waitForEvent('download', { timeout: 120000 }).catch(() => null);
  await page.evaluate(() => document.getElementById('pubGenerateZip').click());
  await page.waitForFunction(() => {
    const t=document.querySelector('#pubStatus')?.textContent||'';
    return t.includes('ZIP generated') || t.startsWith('Could not generate package:');
  }, { timeout: 120000 });
  const generatorStatus=await page.locator('#pubStatus').textContent();
  if (!generatorStatus?.includes('ZIP generated')) {
    await fs.writeFile(path.join(out,'browser-qa-failure.json'),JSON.stringify({
      result:'FAIL',generatorStatus,browserErrors:errors,externalConsoleWarnings:externalWarnings,
      plateStatus:await page.locator('#pubPlateStatus').textContent(),
      manuscriptWords:await page.locator('#pubManuscript').evaluate(el=>el.value.trim().split(/\\s+/).length)
    },null,2));
    throw new Error('Package generator failed: '+generatorStatus);
  }
  const download=await downloadPromise;
  if(!download) throw new Error('ZIP generation status was successful but browser download did not fire.');
  const filePath = path.join(out, 'sample-kdp-package.zip');
  await download.saveAs(filePath);
  if (errors.length) throw new Error('Browser JavaScript errors: ' + errors.join(' | '));

  await fs.writeFile(path.join(out, 'browser-qa.json'), JSON.stringify({
    result: 'PASS',
    defaults,
    download: path.basename(filePath),
    browserErrors: errors,
    externalConsoleWarnings: externalWarnings,
    mobileNavigation: 'PASS',
    desktopNavigation: 'PASS',
    unsupportedAssistantRemoved: true,
    amazonUploadSupported: false,
    sampleOnly: true,
    noKDPSubmission: true,
    note: 'Hardcover dimensions are test placeholders, not production template dimensions.'
  }, null, 2));
  console.log('PASS: browser generated a sample ZIP; publishing defaults match 6x9 / 128 pages / Premium Color / 60 plates.');
} finally {
  await browser.close();
}
