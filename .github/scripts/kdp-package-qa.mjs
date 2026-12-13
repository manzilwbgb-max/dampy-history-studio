import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const out = path.resolve('qa-output');
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ acceptDownloads: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

try {
  await page.goto('http://127.0.0.1:8080/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.locator('#pkgTitle').fill('QA Sample — Lost Cities');
  await page.locator('#pkgSubtitle').fill('A Documentary Exploration');
  await page.locator('#pkgAuthor').fill('DAMPY QA');
  await page.locator('#pubManuscript').fill('QA SAMPLE MANUSCRIPT\\n\\nChapter One: The Hidden City\\n\\nThis is test-only content used to validate the export pipeline.\\n\\nChapter Two: The Evidence\\n\\nThis chapter checks that paragraph text survives EPUB packaging.');
  await page.locator('#pubAplusCopy').fill('QA A+ headline: Discover the Lost Cities\\nSupporting copy: Test-only A+ content copy.');
  await page.locator('#pubHcWidth').fill('13.250');
  await page.locator('#pubHcHeight').fill('10.500');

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

  await page.locator('#publishing-production-studio').scrollIntoViewIfNeeded();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.locator('#pubGenerateZip').click()
  ]);
  const filePath = path.join(out, 'sample-kdp-package.zip');
  await download.saveAs(filePath);
  await page.waitForFunction(() => document.querySelector('#pubStatus')?.textContent?.includes('ZIP generated'), { timeout: 15000 });
  if (errors.length) throw new Error('Browser errors: ' + errors.join(' | '));

  await fs.writeFile(path.join(out, 'browser-qa.json'), JSON.stringify({
    result: 'PASS',
    defaults,
    download: path.basename(filePath),
    browserErrors: errors,
    sampleOnly: true,
    noKDPSubmission: true,
    note: 'Hardcover dimensions are test placeholders, not production template dimensions.'
  }, null, 2));
  console.log('PASS: browser generated a sample ZIP; publishing defaults match 6x9 / 128 pages / Premium Color / 60 plates.');
} finally {
  await browser.close();
}
