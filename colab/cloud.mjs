import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,lstatSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {sample} from '../scheduler/engine.mjs';
import {compareColabReceipt,validateReceipt} from './report.mjs';
import {withColabExecution} from './discover.mjs';

const api='https://colaboratory.googleapis.com';
export class CloudError extends Error {}
const check=(ok,message)=>{if(!ok)throw new CloudError(message)};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function planJob(receipt,options,workers){
 const {commit,digest}=validateReceipt(receipt);
 const {target,minutes,rate,units}=options;
 check(['type-check','test','build'].includes(target),'Unknown target');
 check(Number.isInteger(minutes)&&minutes>=1&&minutes<=9,'Choose 1–9 minutes per direct run');
 check([rate,units].every(n=>Number.isFinite(n)&&n>0),'Enter positive units and hourly rate');
 const estimate=rate*minutes/60;
 const affordable=estimate>0&&estimate*1.2<=units;
 const route=!affordable?'wait':workers===2&&target==='type-check'?'local':'cloud';
 return {target,settings:{commit,digest,minutes,rate,units},estimate,affordable,route};
}
function file(path,limit){
 const stat=lstatSync(path);
 check(stat.isFile()&&stat.size>0&&stat.size<=limit,'Missing, linked or oversized input');
 return readFileSync(path);
}
export function loadJob(folder,target,minutes,rate,units,workers){
 const receipt=JSON.parse(file(join(folder,'receipt.json'),32768));
 const plan=planJob(receipt,{target,minutes,rate,units},workers);
 const bytes=file(join(folder,'source.zip'),512*1024**2);
 check(hash(bytes)===plan.settings.digest,'Archive changed');
 return {plan,receipt,bytes};
}
export function program(plan,filename){
 check(/^studio-[a-f0-9-]{36}\.zip$/.test(filename),'Invalid upload name');
 const cells=JSON.parse(readFileSync(new URL('./RepX-Colab.ipynb',import.meta.url))).cells;
 const runner=cells[1].source.join('');
 // Execute the same reviewed runner in a child so npm output cannot fill the MCP reply.
 const script=runner+'\n'+`
import io
archive=Path('/content/${filename}')
try:
    with tempfile.TemporaryDirectory() as work:
        summary=run_reviewed(lambda:{'source.zip':archive.read_bytes()},${JSON.stringify(plan.settings)},None,${JSON.stringify(plan.target)},Path(work)/'report.json')
        Path('result.json').write_text(json.dumps(summary))
finally:
    archive.unlink(missing_ok=True)
`;
 return `import subprocess, tempfile, sys, pathlib
with tempfile.TemporaryDirectory() as job:
    import json
    with tempfile.TemporaryFile() as log:
        subprocess.run([sys.executable,'-c',${JSON.stringify(script)}],cwd=job,check=True,stdout=log,stderr=subprocess.STDOUT)
        evidence=json.loads(pathlib.Path(job,'result.json').read_text())
        if evidence.get('state')!='finished' and not evidence.get('diagnostics'):
            log.seek(max(0,log.tell()-1200))
            evidence['diagnostics']=[dict(file='',test=evidence['steps'][-1]['name'],message=log.read().decode(errors='replace')[-480:])]
        print(json.dumps(evidence))`;
}
async function http(send,url,options,ms=30000){
 const r=await send(url,{...options,redirect:'error',signal:AbortSignal.timeout(ms)});
 check(r.ok,'Google request refused or unavailable');
 return r;
}
export async function rpc(send,token,name,args,timeout){
 const id=randomUUID();
 const r=await http(send,api+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,
  'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
  body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})},timeout);
 const raw=await r.text();
 const frames=raw.trim().startsWith('{')?[raw]:raw.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5));
 const msg=frames.map(x=>JSON.parse(x)).find(x=>x.id===id);
 check(msg?.result&&!msg.error&&!msg.result.isError,'MCP request failed');
 if(['delete_session','delete_runtime'].includes(name))return;
 return msg.result.structuredContent??JSON.parse(msg.result.content[0].text);
}
export async function runJob(job,id,token,send=fetch,warn=console.error){
 check(/^[A-Za-z0-9_-]{1,128}$/.test(id),'Invalid runtime');
 const {receipt,bytes}=job;
 const plan=planJob(receipt,{...job.plan.settings,target:job.plan.target},0);
 check(plan.affordable&&hash(bytes)===plan.settings.digest,'Budget or archive check failed');
 const runtime='runtimes/'+id;
 const r=await http(send,api+'/v1beta/'+runtime,{method:'GET',headers:{Authorization:'Bearer '+token}});
 const {name,runtimeSpec:s,connectionInfo:c}=await r.json();
 check(name===runtime&&s?.variant==='VARIANT_CPU'&&s.accelerator==='NONE','Select an existing CPU runtime');
 const url=new URL(c.url);
 check(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&
  /\.(googleusercontent\.com|googleapis\.com|colab\.google\.com|colab\.research\.google\.com)$/.test(url.hostname)&&
  c.token&&Date.parse(c.expireTime)>Date.now()+60000,'Unexpected or expired runtime connection');
 const key=randomUUID(),filename='studio-'+key+'.zip';
 const session=runtime+'/sessions/'+key;
 const path=url.href.replace(/\/$/,'')+'/api/contents/content/'+filename;
 const headers={'X-Colab-Runtime-Proxy-Token':c.token,'Content-Type':'application/json'};
 let started=false;
 const uploadDeadline=Date.now()+240000;
 try{
  const size=8*1024**2;
  for(let pos=0;pos<bytes.length;pos+=size){
   check(Date.now()<uploadDeadline,'Upload time limit reached');
   const chunk=bytes.length<=size?undefined:pos+size>=bytes.length?-1:pos/size+1;
   await http(send,path,{method:'PUT',headers,body:JSON.stringify({type:'file',format:'base64',chunk,
    content:bytes.subarray(pos,pos+size).toString('base64')})},Math.max(1,Math.min(120000,uploadDeadline-Date.now())));
  }
  const code=program(plan,filename);
  started=true;
  const executionId=randomUUID();
  const result=await rpc(send,token,'execute_code',{session,executionId,code},600000);
  check(result.executionId===executionId&&result.session===session&&!result.executionError&&!result.outputTruncated&&
   typeof result.stdout==='string'&&result.stdout.length<=32768,'Incomplete execution response');
  const report=JSON.parse(result.stdout);
  check(report.schema===3&&report.target===plan.target&&report.state!=='checkpoint','Unexpected report');
  const summary=compareColabReceipt(receipt,report);
  return {report,summary};
 }finally{
  if(started)try{await rpc(send,token,'delete_session',{name:session})}catch{warn('Check session cleanup in Colab: '+session)}
  try{
   const res=await send(path,{method:'DELETE',headers,redirect:'error',signal:AbortSignal.timeout(15000)});
   if(!res.ok&&res.status!==404)throw Error();
  }catch{warn('Check for an upload left in /content/'+filename)}
 }
}
export async function cloudCommand([mode,folder,target,m,r,u,id,client,...rest]){
 check(['colab-plan','colab-run'].includes(mode)&&folder&&rest.length===0,'See V18.md for usage');
 const resource=await sample();
 const job=loadJob(resolve(folder),target,Number(m),Number(r),Number(u),resource.workers);
 console.log(JSON.stringify({...job.plan,local:resource},null,2));
 if(mode==='colab-plan')return;
 check(job.plan.affordable&&id&&/^[A-Za-z0-9_-]{1,128}$/.test(id)&&client&&process.stdin.isTTY,'Check budget, runtime, credentials and interactive terminal');
 const {verifyRelease}=await import('../tools/verify-release.mjs');
 await verifyRelease();
 const rl=createInterface({input:process.stdin,output:process.stderr});
 const approval='UPLOAD '+job.plan.settings.digest.slice(0,12);
 try{
  check((await rl.question('Send reviewed source.zip to Google, run npm through '+target+
   ' on '+JSON.stringify(id)+' and use compute units? Type '+approval+': '))===approval,'Cancelled');
 }finally{rl.close()}
 const {report,summary}=await withColabExecution(client,token=>runJob(job,id,token));
 const dest=resolve(folder,'report-'+report.run+'.json');
 writeFileSync(dest,JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({dest,status:summary.status,complete:summary.complete}));
 if(!summary.complete)process.exitCode=summary.state==='finished'?2:1;
}
