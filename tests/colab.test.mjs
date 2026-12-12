import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createMonitor} from '../server.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const js=read('frontend/24-colab.js');
const compare=vm.runInNewContext(js+'\ncompareColabReceipt');
const receipt={schema:1,commit:'a'.repeat(40),digest:'b'.repeat(64),repository:'muhammadmobeenuk/RepX-AI'};
const steps=['install','type-check','test','build'].map(name=>({name,code:0,seconds:5}));
const report={...receipt,steps};
test('receipt and report require matching revision, digest and repository scope',()=>{
 for(const k of ['commit','digest'])assert.throws(()=>compare(receipt,{...report,[k]:'c'.repeat(receipt[k].length)}));
 assert.throws(()=>compare({...receipt,repository:'other/repo'},report));
 assert.equal(compare(receipt,report).total,20);
});
test('incomplete and failed checks never claim full success',()=>{
 assert.match(compare(receipt,{...report,steps:steps.slice(0,2)}).status,/Partial/);
 assert.match(compare(receipt,{...report,steps:[{...steps[0],code:124}]}).status,/Stopped/);
 for(const bad of [[],steps.slice(1),[{...steps[0],seconds:-1}],[{...steps[0],code:1},steps[1]]])
   assert.throws(()=>compare(receipt,{...report,steps:bad}));
});
test('monitor serves only the bundled notebook to the primary workspace',async()=>{
 for(const [repository,status] of [[receipt.repository,200],['other/repo',404]]){
  const s=createMonitor({repository,port:0,request:async()=>[]});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  try{
   const url='http://127.0.0.1:'+s.address().port+'/RepX-Colab.ipynb';
   const res=await fetch(url); assert.equal(res.status,status);
   if(status===200)assert.equal(await res.text(),read('colab/RepX-Colab.ipynb'));
   assert.equal((await fetch(url,{headers:{origin:'https://example.org'}})).status,403);
  }finally{s.closeAllConnections();s.close()}
 }
});
test('panel estimates, compares, clears and rejects stale file reads',async()=>{
 const nodes={},html=read('index.html');
 const stub=()=>({files:[],value:'',validity:{valid:true},children:[],append(...a){this.children.push(...a)},replaceChildren(){this.children=[]},setAttribute(){},addEventListener(k,f){this[k]=f}});
 const getElementById=id=>{assert.ok(html.includes('id="'+id+'"'));return nodes[id]??=stub()};
 vm.runInNewContext(js,{primaryScope:true,document:{getElementById,createElement:stub}});
 for(const [id,n] of [['cpUnits',1],['cpRate',2],['cpBudget',30]])Object.assign(nodes[id],{valueAsNumber:n,value:String(n)});
 nodes.cpUnits.oninput();assert.match(nodes.cpEstimate.textContent,/Defer/);
 assert.equal(nodes.cpPlan.value,'');
 nodes.cpUnits.valueAsNumber=10;nodes.cpUnits.oninput();assert.match(nodes.cpEstimate.textContent,/Within/);
 assert.deepEqual(JSON.parse(nodes.cpPlan.value),{minutes:30,units:10,rate:2});
 const put=(id,o)=>{nodes[id].files=[{size:500,text:async()=>JSON.stringify(o)}];return nodes[id].change()};
 await put('cpReceipt',receipt);await put('cpReport',report);
 assert.equal(nodes.cpBars.children.length,4);
 await put('cpReport',{...report,schema:2,run:'a'.repeat(32),active:null,state:'finished',target:'build',
   downloads:{mode:'available',previousRun:'b'.repeat(32),previousSeconds:7}});
 assert.match(nodes.cpInstall.textContent,/2.00 s shorter/);
 const slow=put('cpReport',report);await put('cpReport',{...report,commit:'stale'});await slow;
 assert.equal(nodes.cpInstall.textContent,'');
 assert.equal(nodes.cpBars.children.length,0);assert.match(nodes.cpStatus.textContent,/mismatch/);
});
test('one-paste plan forwards only reviewed fields and drops stale receipt data',async()=>{
 const nodes={};
 const getElementById=id=>nodes[id]??={files:[],value:'',validity:{valid:true},replaceChildren(){},addEventListener(k,fn){this[k]=fn}};
 vm.runInNewContext(js,{primaryScope:true,document:{getElementById}});
 for(const [key,n] of [['cpUnits',5],['cpRate',2],['cpBudget',30]])Object.assign(nodes[key],{valueAsNumber:n,value:String(n)});
 const apply=async data=>{
  nodes.cpReceipt.files=[{size:300,text:async()=>JSON.stringify(data)}];
  await nodes.cpReceipt.change();
 };
 await apply({...receipt,extra:'never copy'});
 assert.deepEqual(JSON.parse(nodes.cpPlan.value),{units:5,rate:2,minutes:30,commit:receipt.commit,digest:receipt.digest});
 await apply({...receipt,commit:'bad'});
 assert.equal(nodes.cpPlan.value,'');assert.equal(nodes.cpCopyPlan.disabled,true);
 let release;
 nodes.cpReceipt.files=[{size:300,text:()=>new Promise(ok=>{release=ok})}];
 const stale=nodes.cpReceipt.change();
 nodes.cpReceipt.files=[];nodes.cpReset.onclick();
 release(JSON.stringify(receipt));await stale;
 assert.deepEqual(JSON.parse(nodes.cpPlan.value),{units:5,rate:2,minutes:30});
});
