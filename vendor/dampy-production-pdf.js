(function(root){
  'use strict';
  const SIZE=[432,648], TOP=579, BOTTOM=43, BODY=10.75, LEADING=15.75, CAP=8.4, MAX_PAGES=550;
  function words(text){return String(text).normalize('NFC')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,(_,label,url)=>label===url?url:label+' ('+url+')')
    .replace(/(^|\s)\*\*([^*\n]+)\*\*(?=$|\s|[.,;:])/g,'$1$2').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/^\s*#{1,6}\s+/,'').replace(/\s+/g,' ').trim();}
  function lineWrap(text,font,size,width){
    const out=[];
    let line='';
    for(const word of text.split(' ')){
      if(!word)continue;
      const candidate=line?line+' '+word:word;
      if(font.widthOfTextAtSize(candidate,size)<=width){line=candidate;continue;}
      if(line)out.push(line);
      if(font.widthOfTextAtSize(word,size)<=width){line=word;continue;}
      line='';
      // A long bibliography URL must not force a page-width overflow or lose characters.
      for(const ch of Array.from(word)){
        if(font.widthOfTextAtSize(ch,size)>width)throw Error('The selected font cannot typeset this character.');
        if(line&&font.widthOfTextAtSize(line+ch,size)>width){out.push(line);line=ch;}
        else line+=ch;
      }
    }
    if(line)out.push(line);
    return out;
  }
  function fontBytes(data){return Uint8Array.from(atob(data),c=>c.charCodeAt(0));}
  function layout(chapters,plates){
    const items=[];
    let start=0,storyIndex=0;
    const storyCount=chapters.filter(ch=>!ch.appendix).length;
    if(!storyCount)throw Error('A bibliography cannot replace the book’s chapters.');
    for(const chapter of chapters){
      const heading=words(chapter.title), body=String(chapter.body||'').split(/\n\s*\n/).map(words).filter(Boolean);
      const finish=chapter.appendix?start:Math.floor(++storyIndex*plates.length/storyCount), before=finish-start;
      if(!body.length)throw Error('Each chapter must contain text.');
      items.push({type:'heading',text:heading});
      for(let p=0;p<body.length;p++){
        items.push({type:'body',text:body[p]});
        const take=start+Math.floor((p+1)*before/body.length);
        const from=start+Math.floor(p*before/body.length);
        for(let j=from;j<take;j++)items.push({type:'image',file:plates[j],index:j+1});
      }
      start=finish;
    }
    return items;
  }
  async function build(config){
    const {PDFLib:pdf,fontkit,DampyPrintFont}=root;
    if(!pdf||!fontkit||!DampyPrintFont)throw Error('Embedded print dependencies are missing.');
    const {title,author,chapters,plates,prepareImage}=config;
    if(!Array.isArray(chapters)||!chapters.length||!words(title)||!words(author))throw Error('Add the book title, contributor and finished manuscript.');
    if(!Array.isArray(plates)||!plates.length)throw Error('Add the intended print illustrations.');
    const doc=await pdf.PDFDocument.create({updateMetadata:false});
    doc.registerFontkit(fontkit);
    const font=await doc.embedFont(fontBytes(DampyPrintFont),{subset:true});
    const supported=new Set(font.getCharacterSet());
    function checked(s){
      for(const ch of s){
        if(!supported.has(ch.codePointAt(0))){
          throw Error('The English print font does not support '+JSON.stringify(ch)+'. Check the source text before exporting.');
        }
      }
      return s;
    }
    const gutter=54,outer=31,bodyWidth=SIZE[0]-gutter-outer,ink=pdf.rgb(.10,.14,.15);
    let page,y,pageNum=0,placed=0;
    const addPage=()=>{
      if(pageNum>=MAX_PAGES)throw Error('The formatted book exceeds the hardcover profile’s 550-page limit.');
      page=doc.addPage(SIZE);pageNum++;y=TOP;
      if(pageNum>1){
        const n=String(pageNum), w=font.widthOfTextAtSize(n,8);
        page.drawText(n,{x:(SIZE[0]-w)/2,y:25,size:8,font,color:ink});
      }
    };
    const left=()=>pageNum%2===0?outer:gutter;
    const draw=(text,size,x,base)=>page.drawText(checked(text),{x,y:base,font,size,color:ink});
    const centered=(text,size,base)=>{
      const tx=checked(text);draw(tx,size,left()+(bodyWidth-font.widthOfTextAtSize(tx,size))/2,base);
    };
    const ensure=height=>{if(y-height<BOTTOM)addPage();};
    const titleText=checked(words(title)),authorText=checked(words(author));
    addPage();
    const titleLines=lineWrap(titleText,font,26,bodyWidth);
    if(titleLines.length>7)throw Error('Shorten the print title to fit the title page.');
    titleLines.forEach((t,i)=>centered(t,26,440-i*34));
    const authorLines=lineWrap(authorText,font,14,bodyWidth);
    if(authorLines.length>3)throw Error('Shorten the contributor name to fit the title page.');
    authorLines.forEach((t,i)=>centered(t,14,411-titleLines.length*34-i*20));
    addPage();
    for(const item of layout(chapters,plates)){
      if(item.type==='heading'){
        const lines=lineWrap(checked(item.text),font,18,bodyWidth);
        ensure(lines.length*24+LEADING*3);
        for(const line of lines){draw(line,18,left(),y);y-=24;}
        y-=10;
      }else if(item.type==='body'){
        const lines=lineWrap(checked(item.text),font,BODY,bodyWidth);
        for(let i=0;i<lines.length;i++){
          if(i===0&&lines.length>1)ensure(LEADING*2);
          ensure(LEADING);
          draw(lines[i],BODY,left(),y);y-=LEADING;
        }
        y-=6;
      }else{
        const bytes=await prepareImage(item.file);
        const art=await doc.embedJpg(bytes);
        const scale=Math.min(bodyWidth/art.width,190/art.height,72/300);
        const w=art.width*scale,h=art.height*scale;
        const label='Plate '+String(item.index).padStart(2,'0')+' · '+words(item.file.caption||'Illustration');
        const captionLines=lineWrap(checked(label),font,CAP,bodyWidth);
        if(captionLines.length>5)throw Error('Plate '+item.index+' caption is too long for the print block.');
        ensure(h+captionLines.length*12+22);
        page.drawImage(art,{x:left()+(bodyWidth-w)/2,y:y-h,width:w,height:h});
        y-=h+13;
        for(const line of captionLines){draw(line,CAP,left(),y);y-=12;}
        y-=7;
        placed++;
      }
    }
    // Keep the formatted output self-contained and use the actual resulting page count for covers.
    if(placed!==plates.length)throw Error('Not every illustration was placed.');
    doc.setTitle(titleText);doc.setAuthor(authorText);doc.setLanguage('en');
    const bytes=await doc.save({useObjectStreams:false,addDefaultPage:false});
    return {bytes,pageCount:doc.getPageCount(),platesUsed:placed,gutterIn:gutter/72,outsideIn:outer/72};
  }
  root.DampyProductionPDF=Object.freeze({build});
})(globalThis);
