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
 const page=read('index.html').replace('<head>','<head><script src="/watch.js"></script>').replace('</body>','<script src="/probe.js"></script></body>');
 const files={'/':page,'/app.js':read('app.js'),'/probe.js':read('acceptance/probe.js'),'/favicon.svg':read('favicon.svg'),
  '/watch.js':"window.studioErrors=[];window.addEventListener('error',e=>studioErrors.push(e.message));window.addEventListener('unhandledrejection',e=>studioErrors.push(String(e.reason)))"};
 for(const [key,[,text]] of assets()){
  if(key==='/')files['/desk']=text.replace('<head>','<head><script src="/watch.js"></script>').replace('</body>','<script type="module" src="/probe.js"></script></body>');
  else if(['/local.js','/local.css','/readiness.mjs'].includes(key))files[key]=text;
 }
 const data={
  '/api/package':identity(),
  '/api/session':{releaseVersion:RELEASE_VERSION,repository:'muhammadmobeenuk/RepX-AI',controls:false,reviewedReruns:false,deployment:false,nonce:null},
  '/api/overview':{runs:[],runners:[],observedAt:new Date().toISOString()},
  '/api/local-delivery':{available:false},
  '/api/local-queue':{active:0,waiting:1,resource:{cpu:27,used:48,workers:2,reason:'Test fixture',at:Date.now()},jobs:[{id:8,mode:'quick',revision:'a'.repeat(10),state:'waiting',created:Date.now()}]}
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
