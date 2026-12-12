import {setTimeout as pause} from 'node:timers/promises';
import {execFileSync,spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {readTotals,classifyTests,describeTests} from './scheduler/vitest.mjs';
import {readFileSync,realpathSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {measure} from './scheduler/load.mjs';
import {recordLoad,openQueue,add,claim,finish,recover,snapshot,sample} from './scheduler/engine.mjs';
const args=process.argv.slice(2),[command,mode,base='']=args;
const out=v=>console.log(JSON.stringify(v));
const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}).trimEnd();
function revision(){
 if(!/^(https:\/\/github\.com\/|git@github\.com:)muhammadmobeenuk\/RepX-AI(\.git)?$/i.test(git('remote','get-url','origin')))throw Error('Expected RepX AI origin');
 if(JSON.parse(readFileSync('package.json','utf8')).name!=='repx-ai')throw Error('Unexpected project');
 if(git('status','--porcelain','--untracked-files=normal'))throw Error('Dirty checkout. Review git status before scheduling.');
 return git('rev-parse','HEAD');
}
function targets(job,workers){
 if(job.mode==='quick')return ['typescript/bin/tsc','--noEmit'];
 const vitest=['vitest/vitest.mjs'];
 if(job.mode==='suite')return [...vitest,'run','--maxWorkers='+workers];
 git('merge-base','--is-ancestor',job.base,job.sha);
 const files=git('diff','--no-renames','--name-only','-z',job.base,job.sha).split('\0').filter(Boolean);
 const safe=!git('diff','--no-renames','--diff-filter=D','--name-only',job.base,job.sha)&&files.length>0&&files.length<=32&&files.every(f=>/^src\/[a-zA-Z0-9_./-]+\.[jt]sx?$/.test(f)&&!/(config|setup|\.d\.ts$)/i.test(f)&&f.length<=200);
 if(!safe)return [...vitest,'run','--maxWorkers='+workers];
 return [...vitest,'related','--run','--maxWorkers='+workers,...files];
}
async function main(){
 if(["colab-plan","colab-run"].includes(command)){
  const {cloudCommand,CloudError}=await import("./colab/cloud.mjs");
  try{return await cloudCommand(args)}
  catch(e){if(e instanceof CloudError)throw e;throw Error("Plan or execution stopped. Check V18.md and the runtime before retrying. No pass recorded.")}
 }
 if(command==="colab-status"){try{const {inspectColab}=await import("./colab/discover.mjs");out({runtimes:await inspectColab(mode)})}catch{throw Error("Colab inspection failed. Check the external Desktop JSON, API access and sign-in. See V18.md.")}return}
 if(command==='status')return out({...snapshot(),resource:await sample()});
 if(!['run','queue','wait','next','cancel','recover'].includes(command))throw Error('Use status, queue|run|wait quick|suite|impact [base SHA], next, cancel ID or recover ID');
 const root=realpathSync(git('rev-parse','--show-toplevel'));process.chdir(root);
 const db=openQueue();
 try{
  if(command==='cancel'||command==='recover'){
   if(!/^[1-9][0-9]*$/.test(mode))throw Error('Job number required');
   const row=command==='cancel'?db.prepare("UPDATE jobs SET state='cancelled',finished=? WHERE root=? AND id=? AND state='waiting' RETURNING id,state").get(Date.now(),root,Number(mode)):recover(db,Number(mode),root);
   if(!row)throw Error('No matching waiting job');
   return out(row);
  }
  const sha=revision();
  const job=command==='next'?db.prepare("SELECT * FROM jobs WHERE root=? AND state='waiting' ORDER BY id LIMIT 1").get(root):add(db,root,sha,mode,base);
  if(!job)return out({state:'empty'});
  if(command==='queue')return out({id:job.id,state:job.state,sha});
  let resource;
  const deadline=performance.now()+600000;
  while(true){
   resource=await sample();
   if((command!=='wait'||performance.now()<deadline)&&claim(db,job.id,(job.mode==='quick'&&resource.workers>0?1:resource.workers)))break;
   const row=db.prepare('SELECT state FROM jobs WHERE id=?').get(job.id);
   const reason=resource.workers?'Already claimed or another job active':resource.reason;
   if(command!=='wait'||row?.state!=='waiting'||performance.now()+30000>=deadline){
    process.exitCode=3;
    return out({id:job.id,state:'deferred',queueState:row?.state,reason});
   }
   console.error('Job '+job.id+' waiting · '+reason);
   await pause(30000);
  }
  let host=null,tests=null,temp=null;
  const complete=(state,note)=>{
   db.exec('BEGIN IMMEDIATE');
   let row;
   try{
    row=finish(db,job.id,state,note);
    if(!row)throw Error('Lost job ownership');
    try{recordLoad(db,job.id,host)}catch{console.error('Host load could not be saved')}
    db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');throw e}
   process.exitCode=state==='passed'?0:1;
   out({id:job.id,state,sha:job.sha,mode:job.mode,note,host,tests,workers:row.workers,ms:row.finished-row.started});
  };
  try{
   if(revision()!==job.sha)return complete('stale','Checkout moved before execution');
   const [tool,...params]=targets(job,resource.workers);
   if(job.mode!=='quick'){
    temp=mkdtempSync(join(tmpdir(),'studio-vitest-'));
    params.push('--reporter=default','--reporter=json','--outputFile.json='+join(temp,'results.json'));
   }
   const child=spawn(process.execPath,[join(root,'node_modules',tool),...params],{shell:false,windowsHide:true,stdio:['ignore',2,2],env:{...process.env,CI:'true'}});
   const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
   const stop=measure();
   let code;
   try{
    if(child.pid){
     try{db.prepare('UPDATE jobs SET child=? WHERE id=?').run(child.pid,job.id)}
     catch{console.error('PID recording failed. Keep this terminal open until the job exits.')}
    }
    code=await done;
   }finally{host=stop()}
   if(revision()!==job.sha)return complete('stale','Checkout moved during execution');
   const scope=job.mode==='quick'?'TypeScript':params[0]==='related'?'Related tests':'Full test suite';
   if(temp)tests=readTotals(join(temp,'results.json'));
   const state=temp?classifyTests(code,tests):code===0?'passed':'failed';
   complete(state,scope+' · exit '+code+(temp?' · '+describeTests(tests):''));
  }catch(e){console.error(e.message);complete('failed','Check dependencies, checkout and base revision')}
  finally{if(temp)try{rmSync(temp,{recursive:true,force:true,maxRetries:3})}catch{console.error('Could not remove temporary test file',temp)}}
 }finally{db.close()}
}
main().catch(e=>{out({state:'error',message:e.message});process.exitCode=2});
