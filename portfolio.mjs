import {spawn,execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadWorkspaces} from './workspaces.mjs';
const profiles=loadWorkspaces();
// Refuse existing listeners before starting any instance; never stop other processes.
import net from 'node:net';
async function checkPort(port){const s=net.createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(port,'127.0.0.1',resolve);});await new Promise(r=>s.close(r));}
for(const p of profiles)await checkPort(p.port);
const children=[];let stopping=false;
function stop(){if(stopping)return;stopping=true;for(const child of children)if(child.exitCode===null)child.kill();}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
for(const p of profiles){const child=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url)),`--workspace-port=${p.port}`],{stdio:'inherit',windowsHide:true});children.push(child);child.on('error',()=>{process.exitCode=1;stop();});child.on('exit',(code)=>{if(!stopping){console.error(`Workspace ${p.repository} stopped (${code}); stopping portfolio.`);process.exitCode=1;stop();}});}
// Verify every configured session before opening the primary browser.
async function ready(p){for(let i=0;i<50;i++){
 if(stopping)throw Error('Portfolio stopped');
 try{const r=await fetch(`http://127.0.0.1:${p.port}/api/session`,{headers:{'X-RepX-Monitor':'1'},signal:AbortSignal.timeout(500)});const v=await r.json();if(r.ok&&v.repository===p.repository&&v.controls===false&&v.reviewedReruns===false)return;}catch{}
 await new Promise(r=>setTimeout(r,200));
 }throw Error(`Workspace ${p.repository} did not become ready`);}
try{await Promise.all(profiles.map(ready));console.log('All configured repository sessions are ready. Press Ctrl+C to stop the portfolio.');if(process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler','http://127.0.0.1:8787'],{windowsHide:true},()=>{});}catch(e){console.error(e.message);process.exitCode=1;stop();}
