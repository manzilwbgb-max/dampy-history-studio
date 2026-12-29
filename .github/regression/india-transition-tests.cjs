'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const root = path.resolve(process.argv[2] || '.');
const R = require(path.join(root,'vendor/dampy-royalty.js'));
const book = {pages:90,selectActive:true,selectConfirmed:true};
const ind = R.blankStore();
Object.assign(ind,{ebook:'199',ebookTax:'yes',vat:'0',kenpRate:'0.3',fx:'1',wht:'0',sales:{low:{ebook:10,kenp:1000},base:{ebook:10,kenp:1000},high:{ebook:10,kenp:1000}}});
const us = R.blankStore();
Object.assign(us,{ebook:'4.99',kenpRate:'0.004',wht:'0',fx:'83',sales:{low:{},base:{ebook:10,kenp:1000},high:{}}});
const base = {...R.blankState(),market:'IN',planning:'INR',fileMb:'8',stores:{IN:ind}};
const est=(m,ack=false)=>R.estimate({...base,planningMonth:m,indiaFebThroughCutoff:ack},book);
const tests=[
 ['January keeps valid India royalties',()=>assert.equal(est('2027-01').totals.base.royalties,1301)],
 ['February unconfirmed holds positive entries',()=>{const t=est('2027-02');assert.equal(t.totals.base.royalties,0);assert.equal(t.totals.base.partial,true);assert.match(t.active.items.ebook.problem,/partial month/i)}],
 ['February eligible-period confirmation retains estimates',()=>assert.equal(est('2027-02',true).totals.base.royalties,1301)],
 ['March blocks both India digital formats',()=>{const t=est('2027-03',true);assert.equal(t.active.items.ebook.unit,null);assert.equal(t.active.items.kenp.unit,null);assert.equal(t.totals.base.royalties,0);assert.equal(t.totals.base.partial,true)}],
 ['March warning links registration issue without conversion',()=>assert.match(est('2027-03').active.items.ebook.problem,/Amazon.com.*separately/) ],
 ['Future years remain closed',()=>assert.equal(est('2028-01').india.status,'closed')],
 ['Malformed month is held',()=>assert.equal(est('2027-13').india.status,'hold')],
 ['Non-India estimates unchanged by this cutoff',()=>{const u={...base,market:'US',planning:'USD',stores:{US:us}};assert.equal(R.estimate({...u,planningMonth:'2027-01'},book).totals.base.royalties,R.estimate({...u,planningMonth:'2027-03'},book).totals.base.royalties)}],
 ['Mixed-store INR total keeps US sales but excludes India',()=>{const combined=R.estimate({...base,planningMonth:'2027-03',stores:{IN:ind,US:us}},book);const only=R.estimate({...base,market:'US',planningMonth:'2027-03',stores:{US:us}},book);assert.equal(combined.totals.base.royalties,only.totals.base.royalties);assert.equal(combined.totals.base.partial,true)}],
 ['No automatic movement to another marketplace',()=>{const t=est('2027-03');assert.deepEqual(t.stores.map(x=>x.code),['IN'])}],
 ['Historical figures not deleted',()=>{const old=JSON.stringify(base);est('2027-03');assert.equal(JSON.stringify(base),old)}],
 ['CSV records planning month, closure and official citation',()=>{const t=est('2027-03');let csv=R.csv({...base,planningMonth:'2027-03'},t);assert.match(csv,/Planning month,2027-03/);assert.match(csv,/India digital status,closed/);assert.match(csv,/GK7ZLSRK7P8B9TV7/)}],
 ['Blank old state defaults to current local month',()=>assert.equal(R.estimate(base,book).planningMonth,R.currentPlanningMonth())],
 ['Local date helper handles year boundary',()=>assert.equal(R.currentPlanningMonth(new Date(2027,0,1,12)),'2027-01')],
 ['UI and engine parse',()=>{for(const name of ['dampy-royalty.js','dampy-publishing-ui.js'])new vm.Script(fs.readFileSync(path.join(root,'vendor',name),'utf8'))}],
 ['India UI carries explicit month and February confirmation',()=>{let src=fs.readFileSync(path.join(root,'vendor/dampy-publishing-ui.js'),'utf8');assert.match(src,/roy-planningMonth/);assert.match(src,/roy-india-feb-confirm/);assert.match(src,/r\.indiaFebThroughCutoff = false/)}]
];
let n=0;for(const [label,fn] of tests){try{fn();console.log('PASS '+label);n++}catch(e){console.log('FAIL '+label+': '+e.message)}}
console.log(n+'/'+tests.length+' passed');if(n!==tests.length)process.exitCode=1;
