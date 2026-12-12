import {readFileSync,existsSync,writeFileSync,renameSync,copyFileSync,mkdirSync,realpathSync,rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {randomUUID} from 'node:crypto';
import {load,save,connect,home} from './account.mjs';
import {identify,Blocked,requireOk,actionsOff} from './source.mjs';
import {start,status,reply,reserve} from './engine.mjs';
import {verifyRelease} from '../tools/verify-release.mjs';

const mode=process.argv[2]||'status';
const entry=fileURLToPath(import.meta.url);
const hookName='repx-studio-cloud-v18';
const command='"'+process.execPath+'" "'+entry+'" hook';
function hook(enable){
 const dir=join(homedir(),'.gemini','config'),path=join(dir,'hooks.json');
 mkdirSync(dir,{recursive:true});
 const before=existsSync(path)?readFileSync(path,'utf8'):null;
 const hooks=JSON.parse((before??'{}').replace(/^\uFEFF/,''));
 requireOk(hooks&&typeof hooks==='object'&&!Array.isArray(hooks),'Existing hooks.json is not a JSON object.');
 if(hooks[hookName])requireOk(hooks[hookName].Stop?.[0]?.command===command,'Another Studio hook exists. Remove it from its original installation.');
 if(enable)hooks[hookName]={Stop:[{type:'command',command,timeout:1500}]};
 else if(hooks[hookName])delete hooks[hookName];else return;
 if(before!==null)copyFileSync(path,join(home,'hooks-backup-'+randomUUID()+'.json'));
 const tmp=path+'.'+randomUUID();
 writeFileSync(tmp,JSON.stringify(hooks,null,2)+'\n',{flag:'wx',mode:0o600});
 requireOk(before===(existsSync(path)?readFileSync(path,'utf8'):null),'Hooks changed during setup. Try again.');
 renameSync(tmp,path);
}
async function setup(){
 const rl=createInterface({input:process.stdin,output:process.stdout});
 const ask=async(q,d='')=>(await rl.question(q+(d?' ['+d+']':'')+': ')).trim().replace(/^"|"$/g,'')||d;
 try{
  if(mode==='reset'){
   requireOk(await ask('Only after checking no Studio job is running and any stranded runtime has been stopped, type RESET')==='RESET','Cancelled');
   save('pending.json',null);rmSync(join(home,'running'),{recursive:true,force:true});return;
  }
  if(mode==='push'){
   const c=load('config.json');
   requireOk(c?.enabled,'Connect first.');
   const choice=await ask('Type FEATURE to push future clean passes on allowed feature branches, or OFF','OFF');
   if(choice==='FEATURE')requireOk(actionsOff(),'GitHub Actions must be disabled first.');
   c.push=choice==='FEATURE'?'feature':'off';save('config.json',c);
   console.log('Delivery:',c.push);return;
  }
  await verifyRelease();
  console.log('RepX Studio | Connect Google and Antigravity\nOne trusted checkout only. Never paste access tokens.');
  requireOk(!existsSync(join(home,'running')),'Wait for the current job before reconnecting.');
  const repo=realpathSync(await ask('RepX AI repository','D:\\WorkStation\\RepX-AI'));
  const {branch,head}=identify(repo);
  const file=await ask('Path to your downloaded Google Desktop OAuth client JSON (outside both folders)');
  requireOk(file&&!realpathSync(file).toLowerCase().startsWith(repo.toLowerCase()+'\\'),'Keep OAuth files outside your project.');
  const units=Number(await ask('Remaining Colab units to allocate for this setup'));
  const rate=Number(await ask('Estimated units per hour for the chosen CPU'));
  const daily=Number(await ask('Daily reservation limit in units, UTC','0.5'));
  const shape=(await ask('CPU shape HIGH or STANDARD','HIGH')).toUpperCase()==='HIGH'?'SHAPE_HIGHMEM':'SHAPE_STANDARD';
  const c={enabled:true,allocation:randomUUID(),repo,baseline:branch+':'+head,units,rate,daily,shape,runtime:'auto',push:'off'};
  reserve(c,null,new Date().toISOString().slice(0,10));
  console.log('After new commits, Antigravity Stop will send the entire committed RepX archive to Google, execute npm scripts on a new CPU and remove that runtime. Review tracked secrets first. No auto-push. Estimates cannot cap Google billing. Do not proceed if setup requires paid access.');
  requireOk(await ask('Type CONNECT to authorize this workflow')==='CONNECT','Cancelled');
  const specs=await connect(file);
  requireOk(specs.some(x=>x.shape===shape),'CPU unavailable. Choose an eligible shape in setup.');
  hook(true);save('config.json',c);save('latest.json',null);
  console.log('Connected. Restart Antigravity or open a new conversation. Use Check now to verify the current clean commit.');
 }finally{rl.close()}
}
async function main(){
 if(mode==='hook'){
  let payload;
  try{payload=JSON.parse(readFileSync(0,'utf8'))}catch{console.log('{"decision":"stop"}');return}
  console.log(JSON.stringify(reply(await start(payload))));return;
 }
 if(mode==='disconnect'){
  const c=load('config.json');
  if(c)save('config.json',{...c,enabled:false,push:'off'});
  rmSync(join(home,'account.json'),{force:true});
  rmSync(join(home,'connection.json'),{force:true});
  hook(false);console.log('Local automation disabled. Revoke Google access in your Google account if no longer needed.');return;
 }
 if(['setup','push','reset'].includes(mode))return setup();
 let result;
 if(mode==='report'){
  requireOk(/^[a-f0-9-]{36}$/.test(process.argv[3]),'Supply report ID');
  result=load('job-'+process.argv[3]+'.json');
 }else if(mode==='check'){
  result=await start(null,true);
  if(result.state!=='PASS')process.exitCode=1;
 }else if(mode==='status')result=status();
 else throw new Blocked('Unknown command');
 console.log(JSON.stringify(result,null,2));
}
main().catch(e=>{
 const message=e instanceof Blocked?e.message:'Check Studio setup, repository path, Google access and permissions.';
 if(mode==='hook')console.log(JSON.stringify({decision:'continue',reason:'Studio could not verify this task. '+message+' Do not push.'}));
 else {console.error(message);process.exitCode=2}
});
