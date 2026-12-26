(function(root){
  'use strict';
  const SIZE=[432,648], TOP=579, BOTTOM=43, BODY=10.75, LEADING=15.75, CAP=8.4, MAX_PAGES=550;
  const GUTTER=54, OUTER=31, BODY_WIDTH=SIZE[0]-GUTTER-OUTER, MAX_PLATE_H=190, COLLECTOR_PLATE_H=420;
  const METRICS=Object.freeze({
    pageWidthPt:SIZE[0], pageHeightPt:SIZE[1], topPt:TOP, bottomPt:BOTTOM,
    gutterPt:GUTTER, outerPt:OUTER, bodyWidthPt:BODY_WIDTH,
    maxPlateHeightPt:MAX_PLATE_H, collectorPlateHeightPt:COLLECTOR_PLATE_H,
    minPaperbackPages:24, minHardcoverPages:75, maxPages:MAX_PAGES
  });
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
  function normalizePlacementMap(placementMap,plates,storyCount){
    if(!Array.isArray(placementMap)||!placementMap.length)return null;
    const bySlot=new Map();
    const seen=new Set();
    for(const entry of placementMap){
      const plateIndex=Number(entry?.plateIndex);
      const chapterIndex=Number(entry?.chapterIndex);
      const afterParagraph=entry?.afterParagraph===undefined?null:Number(entry.afterParagraph);
      if(!Number.isInteger(plateIndex)||plateIndex<0||plateIndex>=plates.length)
        throw Error('Placement map plateIndex out of range: '+entry?.plateIndex);
      if(!Number.isInteger(chapterIndex)||chapterIndex<0||chapterIndex>=storyCount)
        throw Error('Placement map chapterIndex out of range: '+entry?.chapterIndex);
      if(afterParagraph!==null&&(!Number.isInteger(afterParagraph)||afterParagraph<0))
        throw Error('Placement map afterParagraph must be a non-negative integer.');
      if(seen.has(plateIndex))throw Error('Duplicate plateIndex in placement map: '+plateIndex);
      seen.add(plateIndex);
      if(!bySlot.has(chapterIndex))bySlot.set(chapterIndex,[]);
      bySlot.get(chapterIndex).push({plateIndex,afterParagraph});
    }
    if(seen.size!==plates.length)
      throw Error('Placement map must assign every plate once ('+seen.size+'/'+plates.length+').');
    return bySlot;
  }
  function layout(chapters,plates,placementMap){
    const items=[];
    let start=0,storyIndex=0;
    const storyCount=chapters.filter(ch=>!ch.appendix).length;
    if(!storyCount)throw Error('A bibliography cannot replace the book’s chapters.');
    const mapped=normalizePlacementMap(placementMap,plates,storyCount);
    for(const chapter of chapters){
      const heading=words(chapter.title), body=String(chapter.body||'').split(/\n\s*\n/).map(words).filter(Boolean);
      if(!body.length)throw Error('Each chapter must contain text.');
      const curStory=chapter.appendix?-1:storyIndex;
      const finish=chapter.appendix?start:Math.floor(++storyIndex*plates.length/storyCount), before=finish-start;
      items.push({type:'heading',text:heading,appendix:Boolean(chapter.appendix),storyIndex:curStory});
      const chapterPins=mapped&&!chapter.appendix?(mapped.get(curStory)||[]):[];
      const endPins=[];
      for(let p=0;p<body.length;p++){
        items.push({type:'body',text:body[p],appendix:Boolean(chapter.appendix)});
        if(mapped){
          for(const pin of chapterPins){
            if(pin.afterParagraph===p){
              items.push({type:'image',file:plates[pin.plateIndex],index:pin.plateIndex+1});
            }
          }
        }else{
          const take=start+Math.floor((p+1)*before/body.length);
          const from=start+Math.floor(p*before/body.length);
          for(let j=from;j<take;j++)items.push({type:'image',file:plates[j],index:j+1});
        }
      }
      if(mapped&&!chapter.appendix){
        for(const pin of chapterPins){
          if(pin.afterParagraph===null||pin.afterParagraph>=body.length)endPins.push(pin);
        }
        for(const pin of endPins)items.push({type:'image',file:plates[pin.plateIndex],index:pin.plateIndex+1});
      }
      start=finish;
    }
    return items;
  }
  async function build(config){
    const {PDFLib:pdf,fontkit,DampyPrintFont}=root;
    if(!pdf||!fontkit||!DampyPrintFont)throw Error('Embedded print dependencies are missing.');
    const {title,author,subtitle,chapters,plates,prepareImage,placementMap,editionLayout='standard',colophon}=config;
    if(!Array.isArray(chapters)||!chapters.length||!words(title)||!words(author))throw Error('Add the book title, contributor and finished manuscript.');
    if(!Array.isArray(plates)||!plates.length)throw Error('Add the intended print illustrations.');
    if(editionLayout!=='standard'&&editionLayout!=='collector_hc')
      throw Error('Unsupported editionLayout: '+editionLayout);
    const isCollector=editionLayout==='collector_hc';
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
    const gutter=GUTTER,outer=OUTER,bodyWidth=BODY_WIDTH,ink=pdf.rgb(.10,.14,.15),muted=pdf.rgb(.30,.34,.36);
    let page,y,pageNum=0,placed=0;
    const addPage=(showNum=true)=>{
      if(pageNum>=MAX_PAGES)throw Error('The formatted book exceeds the hardcover profile’s 550-page limit.');
      page=doc.addPage(SIZE);pageNum++;y=TOP;
      if(showNum&&pageNum>1){
        const n=String(pageNum), w=font.widthOfTextAtSize(n,8);
        page.drawText(n,{x:(SIZE[0]-w)/2,y:25,size:8,font,color:ink});
      }
    };
    const left=()=>pageNum%2===0?outer:gutter;
    const draw=(text,size,x,base,color=ink)=>page.drawText(checked(text),{x,y:base,font,size,color});
    const centered=(text,size,base,color=ink)=>{
      const tx=checked(text);draw(tx,size,left()+(bodyWidth-font.widthOfTextAtSize(tx,size))/2,base,color);
    };
    const ensure=height=>{if(y-height<BOTTOM)addPage();};
    const titleText=checked(words(title)),authorText=checked(words(author));
    const subtitleText=subtitle?checked(words(subtitle)):'';
    const items=layout(chapters,plates,placementMap);

    if(isCollector){
      // Half-title page (recto p.1)
      addPage(false);
      const halfLines=lineWrap(titleText,font,20,bodyWidth);
      halfLines.slice(0,5).forEach((t,i)=>centered(t,20,410-i*28));
      // Blank / collector note verso (p.2)
      addPage(false);
      centered('Collector Illustrated Edition',10,BOTTOM+48,muted);
      // Full title page (recto p.3)
      addPage(false);
      const titleLines=lineWrap(titleText,font,26,bodyWidth);
      if(titleLines.length>7)throw Error('Shorten the print title to fit the title page.');
      titleLines.forEach((t,i)=>centered(t,26,455-i*34));
      let ty=430-titleLines.length*34;
      if(subtitleText){
        const subLines=lineWrap(subtitleText,font,12,bodyWidth);
        subLines.slice(0,4).forEach((t,i)=>centered(t,12,ty-i*18,muted));
        ty-=subLines.slice(0,4).length*18+16;
      }
      const authorLines=lineWrap(authorText,font,14,bodyWidth);
      if(authorLines.length>3)throw Error('Shorten the contributor name to fit the title page.');
      authorLines.forEach((t,i)=>centered(t,14,ty-i*20));
      // Copyright & colophon verso (p.4)
      addPage(false);
      const colLines=[
        titleText,
        'By '+authorText,
        'Illustrated Hardcover Collector Edition (6 x 9 in, no bleed)',
        colophon?words(colophon):'All rights reserved. Sources and archival image credits appear in the end-of-book register.',
        'Set in Noto Serif. Verify print proofs and rights disclosures prior to publication.'
      ];
      let cy=TOP-260;
      for(const entry of colLines){
        for(const ln of lineWrap(checked(entry),font,8.6,bodyWidth)){
          draw(ln,8.6,left(),cy,muted);cy-=13;
        }
        cy-=8;
      }
      // Contents overview (recto p.5)
      addPage(true);
      draw('Contents',18,left(),y);y-=30;
      for(const ch of chapters){
        const label=words(ch.title);
        for(const ln of lineWrap(checked(label),font,10,bodyWidth)){
          ensure(16);draw(ln,10,left(),y);y-=16;
        }
      }
      // List of Plates page (p.6)
      addPage(true);
      draw('List of Plates',18,left(),y);y-=28;
      for(let i=0;i<plates.length;i++){
        const pLabel='Plate '+String(i+1).padStart(2,'0')+' - '+words(plates[i].caption||'Illustration');
        for(const ln of lineWrap(checked(pLabel),font,8.8,bodyWidth)){
          ensure(13);draw(ln,8.8,left(),y,ink);y-=13;
        }
        y-=5;
      }
    }else{
      addPage();
      const titleLines=lineWrap(titleText,font,26,bodyWidth);
      if(titleLines.length>7)throw Error('Shorten the print title to fit the title page.');
      titleLines.forEach((t,i)=>centered(t,26,440-i*34));
      const authorLines=lineWrap(authorText,font,14,bodyWidth);
      if(authorLines.length>3)throw Error('Shorten the contributor name to fit the title page.');
      authorLines.forEach((t,i)=>centered(t,14,411-titleLines.length*34-i*20));
      addPage();
    }

    let firstHeading=true,onFreshPage=false;
    for(const item of items){
      if(item.type==='heading'){
        if(isCollector){
          // Classic hardcover monograph typography: open chapters and Sources on a recto (odd) page.
          if(firstHeading){
            addPage(pageNum%2===0);
            if(pageNum%2===0)addPage(true);
          }else if(onFreshPage){
            if(pageNum%2===0){
              // Keep the trailing verso blank (unnumbered) and move to the recto page.
              doc.removePage(doc.getPageCount()-1);
              pageNum--;
              addPage(false);
              addPage(true);
            }
          }else{
            if(pageNum%2===1)addPage(false);
            addPage(true);
          }
        }
        firstHeading=false;
        onFreshPage=false;
        if(isCollector){
          if(!item.appendix&&item.storyIndex>=0){
            draw('SECTION '+String(item.storyIndex+1).padStart(2,'0'),8.4,left(),TOP-84,muted);
            y=TOP-110;
          }else{
            y=TOP-56;
          }
          const lines=lineWrap(checked(item.text),font,20,bodyWidth);
          for(const line of lines){draw(line,20,left(),y);y-=27;}
          page.drawLine({start:{x:left(),y:y+10},end:{x:left()+64,y:y+10},thickness:0.8,color:muted});
          y-=24;
        }else{
          const lines=lineWrap(checked(item.text),font,18,bodyWidth);
          ensure(lines.length*24+LEADING*3);
          for(const line of lines){draw(line,18,left(),y);y-=24;}
          y-=10;
        }
      }else if(item.type==='body'){
        onFreshPage=false;
        const bodyLead=isCollector?17.5:LEADING;
        const lines=lineWrap(checked(item.text),font,BODY,bodyWidth);
        for(let i=0;i<lines.length;i++){
          if(i===0&&lines.length>1)ensure(bodyLead*2);
          ensure(bodyLead);
          draw(lines[i],BODY,left(),y);y-=bodyLead;
        }
        y-=isCollector?10:6;
      }else{
        onFreshPage=false;
        const bytes=await prepareImage(item.file);
        const art=await doc.embedJpg(bytes);
        if(isCollector){
          // Full-page archival plate leaf with generous margins, caption and provenance credit.
          addPage(true);
          const scale=Math.min(bodyWidth/art.width,COLLECTOR_PLATE_H/art.height,72/300);
          const w=art.width*scale,h=art.height*scale;
          const plateTop=TOP-16;
          page.drawImage(art,{x:left()+(bodyWidth-w)/2,y:plateTop-h,width:w,height:h});
          y=plateTop-h-20;
          const cap='Plate '+String(item.index).padStart(2,'0')+' - '+words(item.file.caption||'Illustration');
          for(const line of lineWrap(checked(cap),font,9.2,bodyWidth)){
            ensure(13);draw(line,9.2,left(),y,ink);y-=13;
          }
          if(item.file.credit){
            y-=4;
            const cr='Credit: '+words(item.file.credit);
            for(const line of lineWrap(checked(cr),font,8,bodyWidth)){
              ensure(11);draw(line,8,left(),y,muted);y-=11;
            }
          }
          addPage(true);
          onFreshPage=true;
        }else{
          const scale=Math.min(bodyWidth/art.width,MAX_PLATE_H/art.height,72/300);
          const w=art.width*scale,h=art.height*scale;
          const label='Plate '+String(item.index).padStart(2,'0')+' · '+words(item.file.caption||'Illustration');
          const captionLines=lineWrap(checked(label),font,CAP,bodyWidth);
          if(captionLines.length>5)throw Error('Plate '+item.index+' caption is too long for the print block.');
          ensure(h+captionLines.length*12+22);
          page.drawImage(art,{x:left()+(bodyWidth-w)/2,y:y-h,width:w,height:h});
          y-=h+13;
          for(const line of captionLines){draw(line,CAP,left(),y);y-=12;}
          y-=7;
        }
        placed++;
      }
    }
    if(isCollector&&onFreshPage&&doc.getPageCount()>1){
      doc.removePage(doc.getPageCount()-1);
    }
    // Keep the formatted output self-contained and use the actual resulting page count for covers.
    if(placed!==plates.length)throw Error('Not every illustration was placed.');
    doc.setTitle(titleText);doc.setAuthor(authorText);doc.setLanguage('en');
    const bytes=await doc.save({useObjectStreams:false,addDefaultPage:false});
    return {
      bytes,pageCount:doc.getPageCount(),platesUsed:placed,
      gutterIn:gutter/72,outsideIn:outer/72,editionLayout,
      metrics:METRICS
    };
  }
  root.DampyProductionPDF=Object.freeze({build,METRICS});
})(globalThis);
