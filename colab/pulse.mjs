// Informational counters only. Authoritative counts still come from the final JSON.
export function reporterSource(run,commit) {
  return `import {writeFileSync,renameSync} from 'node:fs';
const dest=new URL('./progress.json',import.meta.url);
const tmp=new URL('./progress.tmp',import.meta.url);
const data={run:${JSON.stringify(run)},commit:${JSON.stringify(commit)},sequence:0,files:0,passed:0,failed:0,other:0};
function flush(){
  try{data.sequence++;writeFileSync(tmp,JSON.stringify(data));renameSync(tmp,dest)}catch{}
}
export default class StudioProgress {
  onTestRunStart(){flush();this.timer=setInterval(flush,5000);this.timer.unref()}
  onTestCaseResult(t){
    try{const state=t.result()?.state;data[state==='passed'?'passed':state==='failed'?'failed':'other']++}catch{}
  }
  onTestModuleEnd(){data.files++}
  onTestRunEnd(){clearInterval(this.timer);flush()}
}`;
}
export function parsePulse(text,ctx,previous=null) {
 const p=JSON.parse(text);
 if(!p||p.run!==ctx.runHex||p.commit!==ctx.commit)return null;
 const out={};
 for(const k of ['sequence','files','passed','failed','other']){
  if(!Number.isSafeInteger(p[k])||p[k]<0||p[k]>10000000||p[k]<(previous?.[k]||0))return null;
  out[k]=p[k];
 }
 return out.sequence>(previous?.sequence||0)?out:null;
}
export async function boundedStage(run,ms,signal){
 const controller=new AbortController();
 const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
 let timer,abort;
 try{
  const stop=new Promise((_,reject)=>{
   abort=()=>reject(Object.assign(new Error('Stage cancelled'),{mcpCode:'CANCELLED'}));
   if(signal?.aborted)return abort();
   signal?.addEventListener('abort',abort,{once:true});
   timer=setTimeout(()=>{reject(Object.assign(new Error('Stage deadline exceeded'),{mcpCode:'DEADLINE_EXCEEDED'}));controller.abort()},ms);
  });
  return await Promise.race([stop,Promise.resolve().then(()=>{combined.throwIfAborted();return run(combined)})]);
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort()}
}
