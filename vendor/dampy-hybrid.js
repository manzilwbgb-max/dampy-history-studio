// Shared offline Kindle Create handoff. The editor and the desktop receipt page never
// generate Amazon formats. The receipt binds bytes to an owner-reviewed handoff.
(function(root){
  'use strict';
  const W = root.DampyWeekly || require('./dampy-weekly.js');
  const B = root.DampyBookRun || require('./dampy-bookrun.js');
  const docName = 'Manuscript.docx', folder = '07_KINDLE_CREATE/';
  const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const ensure = (ok,why) => { if(!ok) throw Error(why); };
  const json = value => JSON.stringify(value, null, 2);
  const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  const enc = s => new TextEncoder().encode(s);
  function xml(s){
    ensure(!/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/u.test(s),'Remove invalid XML control characters before making a DOCX.');
    return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  // Keep headings editable. No macros, linked resources, fabricated cover, or page numbers.
  function parts(p){
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const para = (style,s) => '<w:p><w:pPr><w:pStyle w:val="'+style+'"/></w:pPr><w:r><w:t xml:space="preserve">'+xml(s).replace(/\t/g,'</w:t><w:tab/><w:t xml:space="preserve">')+'</w:t></w:r></w:p>';
    const styles = [['Normal','Normal',23],['Title','Title',44],['Subtitle','Subtitle',28],['Heading1','heading 1',34]].map(([id,name,size])=>
      '<w:style w:type="paragraph" w:styleId="'+id+'"'+(id==='Normal'?' w:default="1"':'')+'><w:name w:val="'+name+'"/>'+
      (id==='Normal'?'':'<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>')+'<w:qFormat/><w:pPr>'+
      (id==='Heading1'?'<w:keepNext/><w:pageBreakBefore/>':'')+'<w:spacing w:after="160"/>'+(id==='Heading1'?'<w:outlineLvl w:val="0"/>':'')+
      '</w:pPr><w:rPr>'+(id==='Heading1'||id==='Title'?'<w:b/>':'')+'<w:sz w:val="'+size+'"/></w:rPr></w:style>').join('');
    const body=[para('Title',p.book.title)];
    for(const s of [p.book.subtitle,p.book.author]) if(s) body.push(para('Subtitle',s));
    const sources=new Map(p.sources.map(s=>[s.id,s]));
    for(const c of p.chapters){
      body.push(para('Heading1',c.title));
      for(const line of c.text.split(/\r\n?|\n/))body.push(para('Normal',line));
      if(c.sources.length)body.push(para('Normal','Chapter references'));
      for(const key of c.sources){
        const s=sources.get(key); body.push(para('Normal',s.title+' — '+s.url));
      }
    }
    const rel=(type,target)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+relationship+'/'+type+'" Target="'+target+'"/></Relationships>';
    const entries={
      '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
      '_rels/.rels':rel('officeDocument','word/document.xml'),
      'word/_rels/document.xml.rels':rel('styles','styles.xml'),
      'word/styles.xml':'<w:styles xmlns:w="'+ns+'">'+styles+'</w:styles>',
      'word/document.xml':'<w:document xmlns:w="'+ns+'"><w:body>'+body.join('')+'</w:body></w:document>'
    };
    return Object.entries(entries).map(([name,data])=>({name,data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+data}));
  }
  // Shared by the desktop return page and the importer. Read directory metadata only.
  // A container check cannot authenticate its creator or establish editorial equivalence.
  async function desktopFiles(files){
    const extras = Array.from(files);
    if(!extras.length || extras.length>2 || extras.reduce((n,f)=>n+f.size,0)>80*1024*1024)
      throw Error('Choose a Kindle Create export, a project file or both, up to 80 MiB together.');
    function entries(data){
      const v=new DataView(data.buffer,data.byteOffset,data.byteLength);
      const u=i=>v.getUint32(i,true),s=i=>v.getUint16(i,true);
      const bad=()=>{throw Error('Unrecognized or incomplete Kindle Create archive. Keep the original and review it on desktop.');};
      if(data.length<22||u(0)!==0x04034b50)bad();
      let end=data.length-22;
      while(end>=Math.max(0,data.length-65557)&&u(end)!==0x06054b50)end--;
      if(end<0||u(end)!==0x06054b50||end+22+s(end+20)!==data.length||u(end+4)||s(end+8)!==s(end+10))bad();
      let at=u(end+16);const names=[],seen=new Set();
      if(at+u(end+12)!==end||s(end+10)>10000)bad();
      for(let i=0;i<s(end+10);i++){
        if(at+46>end||u(at)!==0x02014b50||s(at+8)&1)bad();
        const start=u(at+42),len=s(at+28);
        if(start+30>u(end+16)||u(start)!==0x04034b50||s(start+26)!==len||start+30+len+s(start+28)+u(at+20)>u(end+16))bad();
        const raw=data.subarray(at+46,at+46+len);
        if(!raw.every((b,j)=>data[start+30+j]===b))bad();
        const path=new TextDecoder('utf-8',{fatal:true}).decode(raw).normalize('NFC').toLowerCase();
        if(!path||/[\x00-\x1f\\:]|^\/|(^|\/)\.\.?($|\/)/.test(path)||seen.has(path))bad();
        seen.add(path);
        if(u(at+24)>0&&u(at+20)>0)names.push(path);
        at+=46+len+s(at+30)+s(at+32);
      }
      if(at!==end)bad();
      return names;
    }
    const kinds=new Set(),out=[];
    for(const f of extras){
      const ext=f.name.split('.').pop().toLowerCase();
      const kind=ext==='kpf'?'export':'project';
      if(!['kpf','kcb','zip'].includes(ext)||kinds.has(kind)||!f.size||f.size<32||f.name.length>150||!/\./.test(f.name)||
        /[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|^[. ]|^(con|prn|aux|nul|com\d|lpt\d)\./i.test(f.name))
        throw Error('Choose one original KPF and/or one KCB or zipped project folder with safe filenames.');
      kinds.add(kind);
      const data=new Uint8Array(await f.arrayBuffer());
      if(data.length!==f.size)throw Error('A selected file changed.');
      if(ext==='kpf'&&!entries(data).some(n=>n.endsWith('.kdf')))throw Error('Expected a Kindle Create KPF containing a KDF.');
      if(ext==='zip'&&!entries(data).some(n=>n.endsWith('.kcb')))throw Error('The project folder must contain its KCB.');
      if(ext==='kcb'&&(data[0]===80&&data[1]===75||!data.some(Boolean)||/^(?:%PDF-|MZ|<!doctype html|<html)/i.test(new TextDecoder().decode(data.slice(0,16)))))
        throw Error('Select the original .kcb project file or a ZIP of its folder.');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
      out.push({data,row:{role:'other',name:f.name,type:'application/octet-stream',bytes:data.length,sha256:digest}});
    }
    return out;
  }
  function desktopPage(binding){
    // Only opaque hashes are embedded. This page travels with the original DOCX.
    async function run(){
      const el=id=>document.getElementById(id),status=el('status');
      try {
        if(!el('owner').checked) throw Error('Confirm the exact manuscript and desktop origin first.');
        const doc=el('doc').files[0];
        if(!doc||doc.size!==binding.docBytes||await sha(await doc.arrayBuffer())!==binding.docSHA256)throw Error('Select the unedited DOCX delivered with this page.');
        const files=await desktopFiles(el('files').files);
        const receipt={...binding,desktopOriginConfirmed:true,files:files.map(x=>x.row)};
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}));
        a.download='desktop-return.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
        status.textContent='Bring desktop-return.json and those same output files back to Hybrid Export.';
      }catch(e){status.textContent=e.message;}
    }
    return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>DAMPY · Kindle Create return</title>'+
      '<style>body{max-width:36em;margin:6vh auto;padding:1em;font:17px/1.55 system-ui;color:#12343b}label{display:block;margin:1.3em 0}button{background:#095c56;color:white;padding:1em;border:0;border-radius:8px}input{max-width:100%}</style>'+
      '<h1>Return from Kindle Create</h1><p>Open the original DOCX in Kindle Create on Windows or macOS. Check headings, references, pictures and reading order. Keep the .kcb file and its project folder as your editable backup, and export the .kpf separately. If you change the text, return to Studio and start a new handoff.</p>'+
      '<label>Original Manuscript.docx<br><input type="file" id="doc" accept=".docx"></label><label>Desktop KPF and/or KCB backup or zipped project folder<br><input id="files" type="file" multiple></label>'+
      '<label><input id="owner" type="checkbox"> I reviewed these original Kindle Create files against this exact manuscript. A KCB is a project backup only and may need its companion files.</label>'+
      '<button id="go">Save return receipt</button><p id="status" role="status"></p><p><strong>Important:</strong> Matching SHA-256 hashes prove file integrity only — they do NOT prove genuine Kindle Create format. An official Windows/macOS Kindle Create round-trip test and Amazon Previewer review remain required.</p>'+
      '<script>const binding='+JSON.stringify(binding)+',sha='+sha.toString()+';'+desktopFiles.toString()+';document.getElementById("go").onclick='+run.toString()+';</script></html>';
  }
  async function current(get){
    const p=JSON.parse(JSON.stringify(await get()));
    const bad=await W.checkPackage(p);
    ensure(!bad.length,bad[0]);
    ensure(p.status==='ready' && p.disclosure.rule?.text?.trim() && typeof p.approval.searchWordsChecked==='boolean','Finish the approved V2 manuscript and confirm its origins before Hybrid Export.');
    return p;
  }
  // Keep V2's manuscript snapshot unchanged. Add a separate fingerprint for metadata
  // and credits that are deliberately outside the manuscript hash.
  function stable(p){const {createdAt,...content}=p;return JSON.stringify(content);}
  function matchProduction(p,s){
    const m=B.manuscript({chapters:p.chapters.map(c=>({name:c.title,text:c.text,parts:[]}))});
    ensure(m.trim()===s.manuscript && p.book.title===s.title && p.book.subtitle===s.subtitle && p.book.author===s.author,
      'Production and the approved V2 book differ. Reconcile title, subtitle, author and manuscript before Hybrid Export.');
    ensure(s.chapters.length===p.chapters.length&&s.chapters.every((c,i)=>c.body===p.chapters[i].text.replace(/^#+\s*/gm,'').trim()),
      'Production split the book differently. Check chapter headings before Hybrid Export.');
  }
  async function build(get,zip,selected=[],production=null){
    const p=await current(get), selection=Array.from(selected);
    if(production)matchProduction(p,production());
    const data=new Uint8Array(await zip(parts(p)).arrayBuffer());
    const row={role:'other',name:docName,type:mime,bytes:data.length,sha256:await sha(data)};
    const binding={version:2,manuscriptSha256:p.manuscript.sha256,sourceSHA256:await sha(enc(stable(p))),docSHA256:row.sha256,docBytes:row.bytes};
    let optional=[];
    if(selection.length){
      const receipts=selection.filter(f=>f.name==='desktop-return.json');
      ensure(receipts.length===1&&receipts[0].size<=16384,'Select desktop-return.json and the same Kindle Create files together.');
      const proof=JSON.parse(await receipts[0].text());
      ensure(proof?.desktopOriginConfirmed===true&&Object.keys(binding).every(k=>proof[k]===binding[k]),'Stale desktop receipt or unconfirmed desktop export. Start again with this version.');
      optional=await desktopFiles(selection.filter(f=>f!==receipts[0]));
      ensure(Array.isArray(proof.files)&&proof.files.length===optional.length&&optional.every(({row})=>proof.files.some(f=>Object.keys(row).every(k=>f[k]===row[k]))),'Desktop output size, name or checksum mismatch.');
    }
    const result={format:W.RESULT,version:2,packageId:p.id,manuscriptSha256:p.manuscript.sha256,outcome:'ok',draft:false,problems:[],
      files:[row,...optional.map(x=>x.row)],disclosure:p.disclosure,sourceSHA256:binding.sourceSHA256,
      desktopOrigin:optional.length?'Owner-attested, checksums verified. Content review pending.':'No desktop files',kdpReady:false};
    const issues=W.checkResult(result,p);ensure(!issues.length,issues[0]);
    const files=[{name:docName,data},...optional.map(o=>({name:o.row.name,data:o.data})),{name:'result.json',data:json(result)},
      {name:'Desktop-return.html',data:desktopPage(binding)},{name:'Read-me.txt',data:'Editable chapter text and references only. Review imported styles and restore any illustrations in Kindle Create. Keep the illustrated EPUB and all print files. Open Desktop-return.html offline to bind genuine optional files. Do not upload the project backup. Verify the exact files in Amazon Previewers. Text origins are preserved in result.json. Image and translation disclosure require separate review.'}];
    const recheck=async()=>{
      const now=await current(get);
      ensure(stable(now)===stable(p),'The V2 book changed during export. Start again.');
      if(production)matchProduction(now,production());
    };
    await recheck();
    return {files:files.map(f=>({...f,name:folder+f.name})),result,recheck};
  }
  root.DampyHybrid={build,desktopFiles,matchProduction};
  if(typeof module!=='undefined')module.exports=root.DampyHybrid;
})(typeof window!=='undefined'?window:globalThis);
