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

try {
  await page.goto('http://127.0.0.1:8080/', { waitUntil: 'networkidle', timeout: 60000 });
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
  // Verify cost-adjusted scenarios, including a loss rather than clamping profit to zero.
  await page.locator('#dampyMore').click();
  await page.locator('[data-tab="revenue"]').click();
  await page.locator('#profitAds').fill('1000000');
  const loss=await page.locator('#profitBase').textContent();
  if(!loss.startsWith('-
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
  await page.locator('#pubPlateUpload').setInputFiles(files);
  await page.waitForFunction(() => document.querySelector('#pubPlateStatus')?.textContent?.includes('60 images imported'), { timeout: 60000 });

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
    keywordReviewAndPersistence: 'PASS',
    costAdjustedScenarios: 'PASS',
    sampleOnly: true,
    noKDPSubmission: true,
    note: 'Hardcover dimensions are test placeholders, not production template dimensions.'
  }, null, 2));
  console.log('PASS: browser generated a sample ZIP; publishing defaults match 6x9 / 128 pages / Premium Color / 60 plates.');
} finally {
  await browser.close();
}
))throw Error('Negative profit not shown');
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
  await page.locator('#pubPlateUpload').setInputFiles(files);
  await page.waitForFunction(() => document.querySelector('#pubPlateStatus')?.textContent?.includes('60 images imported'), { timeout: 60000 });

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
    sampleOnly: true,
    noKDPSubmission: true,
    note: 'Hardcover dimensions are test placeholders, not production template dimensions.'
  }, null, 2));
  console.log('PASS: browser generated a sample ZIP; publishing defaults match 6x9 / 128 pages / Premium Color / 60 plates.');
} finally {
  await browser.close();
}
