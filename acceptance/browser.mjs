import {createServer} from 'node:http';
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {RELEASE_VERSION} from '../release-info.mjs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

import {assets,identity} from '../local/server.mjs';
const run=promisify(execFile);
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
export function browserFixture(){
 const studioPath=resolve(fileURLToPath(new URL('..',import.meta.url))).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
 const page=read('index.html').replace('value="STUDIO_INSTALL_PATH"',()=>'value="'+studioPath+'"').replace('<head>','<head><script src="/watch.js"></script>').replace('</body>','<script src="/probe.js"></script></body>');
 const files={'/':page,'/app.js':read('app.js'),'/probe.js':read('acceptance/probe.js'),'/favicon.svg':read('favicon.svg'),
  '/watch.js':"window.studioErrors=[];window.addEventListener('error',e=>studioErrors.push(e.message));window.addEventListener('unhandledrejection',e=>studioErrors.push(String(e.reason)))"};
 for(const [key,[,text]] of assets()){
  if(key==='/')files['/desk']=text.replace('<head>','<head><script src="/watch.js"></script>').replace('</body>','<script type="module" src="/probe.js"></script></body>');
  else if(['/local.js','/local.css','/readiness.mjs'].includes(key))files[key]=text;
 }
 const nowIso=new Date().toISOString();
 const fixtureRun={id:'11111111-1111-4111-8111-111111111111',state:'PASS',status:'Four commands and reported tests passed',started:nowIso,finished:nowIso,durationSeconds:12.4,branch:'main',sha:'a'.repeat(40),profile:'full',shape:'SHAPE_HIGHMEM',workers:2,estimatedUnits:0.01,tests:{total:6,passed:6,failed:0,skipped:0,todo:0,success:true},failedStages:[],failuresCount:0,skippedCount:0};
 const data={
  '/api/package':identity(),
  '/api/session':{releaseVersion:RELEASE_VERSION,repository:'muhammadmobeenuk/RepX-AI',controls:false,reviewedReruns:false,deployment:false,nonce:null,csrfToken:'fixture-csrf',readOnlyRemote:true,autoPushPolicy:'off'},
  '/api/overview':{runs:[],runners:[],observedAt:nowIso},
  '/api/local-delivery':{available:false},
  '/api/local-queue':{active:0,waiting:1,resource:{cpu:27,used:48,workers:2,reason:'Test fixture',at:Date.now()},jobs:[{id:8,mode:'quick',revision:'a'.repeat(10),state:'waiting',created:Date.now()}]},
  '/api/automation':{enabled:true,push:'off',daily:0.5,connection:{checked:nowIso,shapes:['SHAPE_HIGHMEM']},active:false,pending:null,latest:fixtureRun,reserved:0.01},
  '/api/autopilot/overview':{ok:true,timestamp:nowIso,automation:{enabled:true,active:false,pending:null,push:'off',profile:'full',repo:'D:\\WorkStation\\RepX-AI',shape:'SHAPE_HIGHMEM'},auth:{status:'connected',checkedAt:nowIso,tier:'Colab Pro',shapes:['SHAPE_HIGHMEM','SHAPE_STANDARD'],message:'Fixture connected'},hook:{status:'installed',installed:true,path:'hooks.json',detail:'Stop hook configured'},repo:{ok:true,path:'D:\\WorkStation\\RepX-AI',branch:'main',sha:'a'.repeat(40),clean:true,changedCount:0,untrackedCount:0,error:null},worktrees:[],budget:{configuredUnits:10,allocatedUnits:0.01,remainingAllocation:9.99,dailyLimit:0.5,dailyReserved:0.01,dailyRemaining:0.49,dailyCount:1,dailyMaxCount:10,activeReservation:null,activeRuntimes:[],lastConfirmedShutdown:null,failedCleanups:[],usageBasis:'estimated_from_duration'},latest:fixtureRun,activeJob:null,localQueue:{available:true,active:0,waiting:1,resource:{cpu:27,used:48,workers:2,reason:'Test fixture',at:Date.now()},jobs:[{id:8,mode:'quick',revision:'a'.repeat(10),state:'waiting',created:Date.now()}]}},
  '/api/studio/profiles':{accounts:['primary','secondary','third'].map((name,i)=>({name,port:8795+i,current:i===0,configured:i===0,limit:1,used:0.1,health:{label:'Ready'}}))},
  '/api/autopilot/live':{ok:true,active:true,cancellable:true,pending:null,job:{...fixtureRun,state:'RUNNING',tests:null,finished:null,stages:[],phase:'07 Full Test Suite'},health:{level:'good',label:'Reporter online',remote:3,local:2,stage:102,cap:1500},telemetry:{stage:7,pulse:{done:32,passed:31,failed:1,files:4},samples:[{at:new Date(Date.now()-15000).toISOString(),done:21,failed:0},{at:nowIso,done:32,failed:1}]}},

  '/api/autopilot/history':{ok:true,runs:[fixtureRun],analytics:{totalRuns:1,verdictCounts:{PASS:1},stageFailureCounts:{},avgDurationSeconds:12.4,peakDurationSeconds:12.4,totalEstimatedUnits:0.01,shapesUsed:{SHAPE_HIGHMEM:1},localSummary:{available:true,active:0,waiting:1,recentCount:1,passed:0,failed:0,avgMs:null}}},
  '/api/autopilot/repo':{ok:true,primary:{ok:true,path:'D:\\WorkStation\\RepX-AI',remote:'muhammadmobeenuk/RepX-AI',branch:'main',sha:'a'.repeat(40),clean:true,changedFiles:[],untrackedFiles:[],archiveEstimateBytes:1024,archiveLimitBytes:536870912,secretScreening:{passed:true,findings:[],summary:'Clean fixture'}},worktrees:[]},
  '/api/autopilot/colab':{ok:true,live:false,connection:{status:'connected',checkedAt:nowIso,tier:'Colab Pro',shapes:['SHAPE_HIGHMEM','SHAPE_STANDARD'],error:null},budget:{configuredUnits:10,allocatedUnits:0.01,remainingAllocation:9.99,dailyLimit:0.5,dailyReserved:0.01,dailyRemaining:0.49,dailyCount:1,dailyMaxCount:10,activeReservation:null,activeRuntimes:[],lastConfirmedShutdown:null,failedCleanups:[],usageBasis:'estimated_from_duration'},runtimes:[],liveError:null,pending:null},
  '/api/autopilot/settings':{ok:true,forecast:{reserve:0.312,remaining:0.5,coveredRuns:1,samples:0,shortfall:0},config:{enabled:true,repo:'D:\\WorkStation\\RepX-AI',profile:'full',units:10,rate:0.26,daily:0.5,timeoutMinutes:60,shape:'SHAPE_HIGHMEM',continueOnTestFailure:true,allowStandardFallback:true,push:'off',pushLocked:true},hooks:{status:'installed',installed:true,path:'hooks.json',command:'node autopilot/cli.mjs hook',detail:'Installed'},manifest:{verified:true,version:RELEASE_VERSION,files:39,digest:identity().digest,error:null}}
 };
 return createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
  if(req.method!=='GET'||req.headers.host!=='127.0.0.1:'+res.socket.localPort){res.writeHead(403);return res.end()}
  if(p==='/frame'){
   const view=url.searchParams.get('desk')==='1'?'/desk':'/';
   const w=url.searchParams.get('width')==='390'?390:1440;
   res.setHeader('Content-Type','text/html; charset=utf-8');
   res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'");
   return res.end(`<!doctype html><html><body><iframe width="${w}" height="900" src="${view}?width=${w}#orchestration"></iframe></body></html>`);
  }
  if(Object.hasOwn(files,p)){
   res.setHeader('Content-Type',(p==='/'||p==='/desk')?'text/html; charset=utf-8':p==='/local.css'?'text/css':p.endsWith('.svg')?'image/svg+xml':'text/javascript; charset=utf-8');
   res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; object-src 'none'");
   return res.end(files[p]);
  }
  res.setHeader('Content-Type','application/json');
  if(!Object.hasOwn(data,p))res.statusCode=404;
  res.end(JSON.stringify(data[p]??{error:'Outside fixture scope'}));
 });
}
async function main(){
 const candidates=process.platform==='win32'?[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean).flatMap(base=>[join(base,'Microsoft/Edge/Application/msedge.exe'),join(base,'Google/Chrome/Application/chrome.exe')]):['/usr/lib/chromium/chromium','/usr/bin/google-chrome'];
 const browser=candidates.find(existsSync);
 if(!browser)throw Error('Browser check unavailable. Install Edge or Chrome on the test workstation.');
 const server=browserFixture();
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
 try{
  for(const desk of [1,0])for(const width of [1440,390]){
   const dir=mkdtempSync(join(tmpdir(),'studio-screen-'));
   try{
    const {stdout}=await run(browser,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--user-data-dir='+dir,'--window-size=1540,1024','--virtual-time-budget=6500','--dump-dom','http://127.0.0.1:'+server.address().port+'/frame?width='+width+'&desk='+desk],{windowsHide:true,timeout:35000,maxBuffer:4*1024*1024});
    const result=stdout.match(/<html[^>]*data-studio-result="([^"]+)"/)?.[1];
    if(result!=='pass')throw Error((desk?'Local ':'Full ')+width+'px dashboard check failed: '+(result||'No browser result'));
    console.log('PASS dashboard fixture '+width+'px');
   }finally{rmSync(dir,{force:true,recursive:true,maxRetries:8,retryDelay:150})}
  }
 }finally{server.closeAllConnections();server.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message.slice(0,320));process.exitCode=1});
