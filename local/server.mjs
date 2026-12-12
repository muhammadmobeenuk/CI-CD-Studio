import {status as automationStatus} from '../autopilot/engine.mjs';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {sample,snapshot} from '../scheduler/engine.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
import {verifyRelease} from '../tools/verify-release.mjs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
export function identity(){
 return {version:RELEASE_VERSION,expectedTests:265,digest:createHash('sha256').update(readFileSync(new URL('../RELEASE-MANIFEST.json',import.meta.url))).digest('hex')};
}
export function assets(){
 const location=resolve(fileURLToPath(new URL('..',import.meta.url))).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
 const html=read('index.html').replace('value="STUDIO_INSTALL_PATH"',()=>'value="'+location+'"');
 const panels=['<section class="card sched" id="sched">','<section class="card" id="cloudPilot">'].map(marker=>{
  const a=html.indexOf(marker),b=html.indexOf('</section>',a);
  if(a<0||b<a)throw Error('Missing orchestration panel');
  return html.slice(a,b+10);
 }).join('\n').replace('<span data-icon="refresh"></span>','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>');
 const start=html.indexOf('#cloudPilot{'),end=html.indexOf('</style>',start);
 if(start<0||end<start)throw Error('Missing workspace styles');
 return new Map([
  ['/', ['text/html; charset=utf-8',read('local/shell.html').replace('<!--panels-->',panels)]],
  ['/local.css',['text/css; charset=utf-8',read('local/shell.css')+'\n'+html.slice(start,end)]],
  ['/local.js',['text/javascript; charset=utf-8',[read('local/main.js'),read('frontend/24-colab.js'),read('frontend/25-scheduler.js'),'navigate();'].join('\n;\n')]],
  ['/readiness.mjs',['text/javascript; charset=utf-8',read('local/readiness.mjs')]],
  ['/favicon.svg',['image/svg+xml',read('favicon.svg')]],
  ['/RepX-Colab.ipynb',['application/octet-stream',read('colab/RepX-Colab.ipynb')]]
 ]);
}
export function localServer({queue=snapshot,load=sample}={}){
 const files=assets(),pkg=identity();
 const server=createServer(async(req,res)=>{
  const origin='http://127.0.0.1:'+server.address().port;
  const send=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(value))};
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if('http://'+req.headers.host!==origin||req.headers.origin&&req.headers.origin!==origin||['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return send(403,{error:'Local only'});
  if(req.method!=='GET')return send(405,{error:'Read only'});
  const asset=files.get(req.url);
  if(asset){
   if(req.url==='/RepX-Colab.ipynb')res.setHeader('Content-Disposition','attachment; filename="RepX-Colab.ipynb"');
   res.writeHead(200,{'Content-Type':asset[0]});return res.end(asset[1]);
  }
  if(req.headers['x-repx-monitor']!=='1')return send(403,{error:'Monitor header required'});
  if(req.url==='/api/automation'){
   try{return send(200,automationStatus())}catch{return send(503,{error:'Automation state unavailable'})}
  }
  if(req.url==='/api/package')return send(200,pkg);
  if(req.url==='/api/local-queue'){
   try{const resource=await load();return send(200,{...queue(),resource})}
   catch{return send(503,{error:'Local readings unavailable'})}
  }
  return send(404,{error:'Unknown resource'});
 });
 server.maxConnections=24;server.setTimeout(15000,s=>s.destroy());
 return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{await verifyRelease()}catch(error){
  console.error('Studio startup stopped:',error.code?'Missing or unreadable release file.':error.message);
  console.error('Keep your files intact. Extract a fresh release into an empty folder or update your clean checkout.');
  process.exit(1);
 }
 const server=localServer();
 server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Port 8795 is occupied. Close the earlier preview before starting V18.':'Could not start the local dashboard.');process.exitCode=1});
 server.listen(8795,'127.0.0.1',()=>{
  const url='http://127.0.0.1:8795/';
  console.log('RepX Studio',RELEASE_VERSION,url,'· Ctrl+C to stop');
  if(process.platform==='win32'&&process.argv.includes('--open'))execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},e=>{if(e)console.log('Open',url)});
 });
}
