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
    set('pubManuscript', 'QA SAMPLE MANUSCRIPT\n\nChapter One: The Hidden City\n\nThis is test-only content used to validate the export pipeline.\n\nChapter Two: The Evidence\n\nThis chapter checks that paragraph text survives EPUB packaging.');
    set('pubAplusCopy', 'QA A+ headline: Discover the Lost Cities\nSupporting copy: Test-only A+ content copy.');
    set('pubHcWidth', '13.250');
    set('pubHcHeight', '10.500');
    set('pubPlateProvenance', 'QA ONLY: synthetic test pixel, not a publication asset.');
  });
  const testPixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aWQAAAAASUVORK5CYII=', 'base64');
  await page.locator('#pubPlateUpload').setInputFiles({ name: 'QA_TEST_ONLY.png', mimeType: 'image/png', buffer: testPixel });
  await page.waitForFunction(() => document.querySelector('#pubPlateStatus')?.textContent?.includes('1 images imported'), { timeout: 15000 });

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

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.evaluate(() => document.getElementById('pubGenerateZip').click())
  ]);
  const filePath = path.join(out, 'sample-kdp-package.zip');
  await download.saveAs(filePath);
  await page.waitForFunction(() => document.querySelector('#pubStatus')?.textContent?.includes('ZIP generated'), { timeout: 15000 });
  if (errors.length) throw new Error('Browser JavaScript errors: ' + errors.join(' | '));

  await fs.writeFile(path.join(out, 'browser-qa.json'), JSON.stringify({
    result: 'PASS',
    defaults,
    download: path.basename(filePath),
    browserErrors: errors,
    externalConsoleWarnings: externalWarnings,
    sampleOnly: true,
    noKDPSubmission: true,
    note: 'Hardcover dimensions are test placeholders, not production template dimensions.'
  }, null, 2));
  console.log('PASS: browser generated a sample ZIP; publishing defaults match 6x9 / 128 pages / Premium Color / 60 plates.');
} finally {
  await browser.close();
}
