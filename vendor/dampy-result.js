// Read-only verification. The Research package is the source of truth, never the result.
(function(root){
  'use strict';
  const W = root.DampyWeekly || require('./dampy-weekly.js');
  function check(value, message){ if(!value) throw Error(message); }
  async function sha(bytes){
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  }
  async function current(getPackage){
    const pack = JSON.parse(JSON.stringify(await getPackage()));
    const problems = await W.checkPackage(pack);
    check(!problems.length, problems.join(' '));
    check(pack.status === 'ready' && typeof pack.approval.searchWordsChecked === 'boolean', 'Finish and check every chapter before accepting a result.');
    const rule = pack.disclosure.rule;
    check(rule && typeof rule.text === 'string' && rule.text.trim(), 'The V2 text disclosure rule is missing.');
    return pack;
  }
  // Hybrid also binds author, chapter references and credits outside the V2
  // manuscript snapshot. Only the package creation timestamp may change.
  async function verifyHybrid(result, pack){
    if(!('sourceSHA256' in result) && !('desktopOrigin' in result)) return;
    const {createdAt, ...source} = pack;
    const bytes = new TextEncoder().encode(JSON.stringify(source));
    check(result.sourceSHA256 === await sha(bytes), 'Hybrid source details changed. Export the current book again.');
    check(JSON.stringify(result.disclosure) === JSON.stringify(pack.disclosure), 'Hybrid disclosure does not match this book.');
  }
  async function verify(getPackage, receipt, files){
    const before = await current(getPackage);
    const output = Array.from(files);
    const raw = await receipt.arrayBuffer();
    const result = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    const problems = W.checkResult(result,before);
    check(!problems.length, problems.join(' '));
    check(result.outcome === 'ok' && result.draft === false && !result.problems.length,'A draft or unsuccessful result cannot be accepted.');
    check(result.files.length === output.length,'Select exactly the output files listed in the result.');
    await verifyHybrid(result, before);
    const seen = new Set();
    for(const row of result.files){
      const key = row.name.normalize('NFC').toLowerCase();
      check(!seen.has(key) && !/[\x00-\x1f\x7f]|[. ]$/.test(key),'Ambiguous file name.');
      seen.add(key);
      const matches = output.filter(f => f.name === row.name);
      check(matches.length === 1 && matches[0].size === row.bytes,'Missing or wrong-sized output file.');
      const data = await matches[0].arrayBuffer();
      check(data.byteLength === row.bytes && await sha(data) === row.sha256,'Output checksum mismatch.');
    }
    const after = await current(getPackage);
    check(after.id === before.id && after.manuscript.sha256 === before.manuscript.sha256,'The book changed during verification.');
    check(JSON.stringify(before.disclosure) === JSON.stringify(after.disclosure), 'The disclosure changed during verification.');
    await verifyHybrid(result, after);
    return {disclosure:before.disclosure, id:before.id, manuscriptSha256:before.manuscript.sha256, aiGeneratedText:before.disclosure.aiGeneratedText,
      files:result.files.map(({name,bytes,sha256})=>({name,bytes,sha256}))};
  }
  root.DampyResult = {verify};
  if(typeof module !== 'undefined') module.exports = root.DampyResult;
})(typeof window !== 'undefined' ? window : globalThis);
