// Checks every inline <script> in index.html for syntax errors, so a typo is caught
// before the APK is built rather than when the app opens on a phone.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const html = readFileSync('index.html', 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
const dir = mkdtempSync(join(tmpdir(), 'dampy-check-'));
let failed = false;
scripts.forEach((match, i) => {
  const startLine = html.slice(0, match.index).split('\n').length;
  const file = join(dir, `inline-${i}.js`);
  // Pad with blank lines so reported line numbers match index.html.
  writeFileSync(file, '\n'.repeat(startLine - 1) + match[1]);
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    failed = true;
    console.error(`Syntax error in the script that starts at index.html line ${startLine}:`);
    console.error(String(error.stderr).replace(new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), 'index.html'));
  }
});
for (const src of [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(vendor\/[^"]+)"/g)].map(m => m[1])) {
  try { readFileSync(src); } catch { failed = true; console.error(`Missing bundled file: ${src}`); }
}
console.log(`Checked ${scripts.length} inline script(s) in index.html.`);
process.exit(failed ? 1 : 0);
