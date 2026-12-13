import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planJob,runJob} from '../colab/cloud.mjs';
const bytes=Buffer.from('reviewed');
const receipt={schema:1,repository:'muhammadmobeenuk/RepX-AI',commit:'a'.repeat(40),digest:createHash('sha256').update(bytes).digest('hex')};
const settings={target:'build',minutes:5,units:1,rate:3};
const job={bytes,receipt,plan:planJob(receipt,settings,0)};
const report={...receipt,schema:3,target:'build',state:'finished',active:null,run:'b'.repeat(32),
 tests:{success:true,total:2,passed:2,skipped:0,todo:0,failed:0},
 steps:['install','type-check','test','build'].map(name=>({name,code:0,seconds:1}))};
function mock({host='demo.googleusercontent.com',variant='VARIANT_CPU',alter=x=>x,fail=false,sse=false}={}){
 const log=[];
 const send=async(url,o)=>{
  assert.equal(o.redirect,'error');
  if(url.startsWith('https://colaboratory.googleapis.com/')){
   assert.equal(o.headers.Authorization,'Bearer private');
   if(o.method==='GET'){
    log.push('get');
    return Response.json({name:'runtimes/cpu',runtimeSpec:{variant,accelerator:'NONE'},
     connectionInfo:{url:'https://'+host,token:'proxy',expireTime:new Date(Date.now()+3600000).toISOString()}});
   }
   const {id,params:{name,arguments:a}}=JSON.parse(o.body);
   log.push(name);
   if(name==='delete_session')return Response.json({id,result:{}});
   if(fail)throw Error('connection lost');
   const data=alter({executionId:a.executionId,session:a.session,stdout:JSON.stringify(report)});
   const envelope=JSON.stringify({id,result:sse?{content:[{type:'text',text:JSON.stringify(data)}]}:{structuredContent:data}});
   return new Response(sse?'data: '+envelope+'\n\n':envelope);
  }
  assert.equal(o.headers.Authorization,undefined);
  assert.equal(o.headers['X-Colab-Runtime-Proxy-Token'],'proxy');
  log.push(o.method);
  if(o.method==='PUT')assert.equal(JSON.parse(o.body).content,bytes.toString('base64'));
  return Response.json({});
 };
 return {send,log};
}
test('recommends light local checks, queues underfunded work and rejects invalid plans',()=>{
 assert.equal(planJob(receipt,{...settings,target:'type-check'},2).route,'local');
 assert.equal(job.plan.route,'cloud');
 assert.equal(planJob(receipt,{...settings,units:0.29},0).route,'wait');
 for(const minutes of [0,10,1.1,NaN])assert.throws(()=>planJob(receipt,{...settings,minutes},0));
});
test('no network for changed ZIP or insufficient reserve',async()=>{
 const {send,log}=mock();
 await assert.rejects(runJob({...job,bytes:Buffer.from('changed')},'cpu','private',send));
 await assert.rejects(runJob({...job,plan:planJob(receipt,{...settings,units:.1},0)},'cpu','private',send));
 assert.deepEqual(log,[]);
});
test('refuses unrecognized proxy and GPU before sending source',async()=>{
 for(const opts of [{host:'example.org'},{variant:'VARIANT_GPU'}]){
  const {send,log}=mock(opts);await assert.rejects(runJob(job,'cpu','private',send));assert.deepEqual(log,['get']);
 }
});
test('structured and event-stream reports validate with separate credentials and cleanup',async()=>{
 for(const sse of [false,true]){
  const {send,log}=mock({sse});
  assert.equal((await runJob(job,'cpu','private',send)).summary.complete,true);
  assert.deepEqual(log,['get','PUT','execute_code','delete_session','DELETE']);
 }
});
test('stale, truncated, mismatched and disconnected jobs never pass or replay',async()=>{
 for(const change of [{executionId:'other'},{session:'other'},{outputTruncated:true},{stdout:JSON.stringify({...report,digest:'0'.repeat(64)})},null]){
  const {send,log}=mock({alter:x=>({...x,...change}),fail:!change});
  await assert.rejects(runJob(job,'cpu','private',send));
  assert.deepEqual(log,['get','PUT','execute_code','delete_session','DELETE']);
 }
});
