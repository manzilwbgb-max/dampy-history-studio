'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const W=require('../../vendor/dampy-weekly.js');
const {verify}=require('../../vendor/dampy-result.js');
const pack=require('../../docs/weekly-assistant/sample-book-package.json');
const sum=b=>crypto.createHash('sha256').update(b).digest('hex');
const doc=JSON.stringify({title:pack.book.title,origins:pack.chapters.map(c=>c.origins),disclosure:pack.disclosure});
const file=new File([doc],'evidence.json');
const result={format:W.RESULT,version:2,packageId:pack.id,manuscriptSha256:pack.manuscript.sha256,outcome:'ok',draft:false,problems:[],files:[{role:'details',name:file.name,type:'application/json',bytes:file.size,sha256:sum(doc)}]};
let n=0;
async function test(name, edit=()=>{},valid=false){
  const state={book:structuredClone(pack),out:structuredClone(result),files:[file]};
  edit(state);let reads=0;
  const task=verify(()=>++reads>1&&state.later?state.later:state.book,new Blob([JSON.stringify(state.out)]),state.files);
  if(valid){const ok=await task;assert.equal(ok.aiGeneratedText,'yes');assert.deepEqual(ok.disclosure,pack.disclosure);assert.equal(ok.files[0].sha256,sum(doc));}
  else await assert.rejects(task);
  console.log('PASS',++n,name);
}
(async()=>{
  const hash=sum(W.snapshot(pack));
  assert.equal(hash,'2f0c4faf16a97087d20820f1fa00f609c57fda4b93b63c65f7b9198812f0fcfd');
  console.log('Synthetic V2 manuscript',hash,'actual output',sum(doc));
  await test('edited AI stays disclosed, actual output bytes match',undefined,true);
  await test('v1 rejected',s=>s.book.version=1);
  await test('v1 result rejected',s=>s.out.version=1);
  await test('other project',s=>s.out.packageId+='x');
  await test('stale result',s=>s.out.manuscriptSha256='a'.repeat(64));
  await test('changed text',s=>s.book.chapters[0].text+='x');
  await test('changed origin',s=>s.book.chapters[1].origins[0].parts[0].edited=false);
  await test('disclosure suppressed',s=>s.book.disclosure.aiGeneratedText='none-recorded');
  await test('partial',s=>s.book.chapters[1].status='partial');
  await test('unfinished checklist',s=>s.book.chapters[0].toCheck=1);
  await test('draft',s=>s.book.status='draft');
  await test('not final',s=>s.out.draft=true);
  await test('outcome failure',s=>{s.out.outcome='failed';s.out.problems=['error'];});
  await test('same length, wrong bytes',s=>s.files=[new File(['x'.repeat(file.size)],file.name)]);
  await test('missing output',s=>s.files=[]);
  await test('extra output',s=>s.files.push(file));
  await test('same ID, valid new manuscript while reading',s=>{s.later=structuredClone(pack);s.later.book.title+='x';s.later.manuscript.sha256=sum(W.snapshot(s.later));});
  await test('old ID with changed source status in draft',s=>{s.book.chapters[0].status='source';s.book.status='draft';});
  await test('AI stays recorded despite a writtenBy field',s=>{s.book.writtenBy='author';s.book.chapters[1].writtenBy='author';},true);
  await test('missing disclosure rule',s=>delete s.book.disclosure.rule);
  await test('missing chapter even with an updated manuscript digest',s=>{s.book.chapters.pop();s.book.manuscript.sha256=sum(W.snapshot(s.book));});
  await test('changed disclosure during file read',s=>{s.later=structuredClone(pack);s.later.disclosure.rule.text='changed';});
  await test('changed whitespace with a stale receipt',s=>s.book.chapters[0].text+=' ');
  await test('changed origins with a valid new digest and an old receipt',s=>{
    s.book.chapters[1].origins[0].parts[0].edited=false;
    s.book.manuscript.sha256=sum(W.snapshot(s.book));
  });
  await test('an unconfirmed origin cannot be fixed by writtenBy',s=>{
    s.book.chapters[0].origins[0].kind='unconfirmed';
    s.book.chapters[0].writtenBy='author';
    s.book.manuscript.sha256=s.out.manuscriptSha256=sum(W.snapshot(s.book));
  });
  await test('an AI outline still requires disclosure after all prose is human',s=>{
    s.book.book.outlineOrigins=[{kind:'ai',tool:'other',parts:[]}];
    for(const chapter of s.book.chapters) chapter.origins=[{kind:'author',tool:'',parts:[]}];
    s.book.manuscript.sha256=s.out.manuscriptSha256=sum(W.snapshot(s.book));
    s.book.disclosure.aiGeneratedText='none-recorded';
  });
  console.log('RESULT: OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
