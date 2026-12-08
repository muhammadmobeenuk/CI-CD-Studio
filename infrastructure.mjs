import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const exec=promisify(execFile);
const script=fileURLToPath(new URL('./windows/Read-Infrastructure.ps1',import.meta.url));
const number=(v,max=Number.MAX_SAFE_INTEGER)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max?v:null;
const status=(v,allowed)=>allowed.includes(v)?v:'unavailable';
export function sanitizeGuest(raw={}){
 const d=raw?.drive,v=raw?.vm,n=raw?.switchTraffic;
 const total=number(d?.totalBytes),free=number(d?.freeBytes);
 const drive=total>0&&free!==null&&free<=total?{totalBytes:total,freeBytes:free}:null;
 const vm=v&&typeof v.state==='string'?{state:v.state.slice(0,40),cpuPercent:number(v.cpuPercent,100),assignedBytes:number(v.assignedBytes),demandBytes:number(v.demandBytes),processors:number(v.processors,4096),uptimeSeconds:number(v.uptimeSeconds),diskFileBytes:number(v.diskFileBytes)}:null;
 const received=number(n?.receivedBytes),sent=number(n?.sentBytes);
 return {drive,vm,switchTraffic:received!==null&&sent!==null?{receivedBytes:received,sentBytes:sent}:null,driveState:drive?status(raw.driveState,['observed','partial']):'unavailable',vmState:vm?status(raw.vmState,['observed','partial']):'unavailable',networkState:received!==null&&sent!==null?status(raw.networkState,['observed','partial']):'unavailable'};
}
export async function readWindows(){
 if(process.platform!=='win32')return {};
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 const {stdout}=await exec(exe,['-NoLogo','-NoProfile','-NonInteractive','-File',script],{timeout:8000,maxBuffer:65536,windowsHide:true});
 return JSON.parse(stdout.trim().replace(/^\uFEFF/,''));
}
export function createInfrastructure({now=Date.now,host=os,readGuest=readWindows,ttl=10000}={}){
 let previous=null,last=null,pending=null,points=[];
 function hostSample(){
  const cpus=host.cpus();let total=0,idle=0;for(const cpu of cpus){total+=Object.values(cpu.times).reduce((a,b)=>a+b,0);idle+=cpu.times.idle;}
  let cpuPercent=null;if(previous&&previous.count===cpus.length&&total>previous.total&&idle>=previous.idle){const dt=total-previous.total,di=idle-previous.idle;if(di<=dt)cpuPercent=Math.round((1-di/dt)*1000)/10;}
  previous={total,idle,count:cpus.length};const mem=number(host.totalmem()),free=number(host.freemem());return {platform:host.platform(),logicalCpus:cpus.length,cpuPercent,totalBytes:mem,freeBytes:free!==null&&mem!==null&&free<=mem?free:null};
 }
 async function sample(){
  if(last&&now()-Date.parse(last.observedAt)<ttl)return last;
  if(pending)return pending;
  pending=(async()=>{const hostData=hostSample();let guest;try{guest=sanitizeGuest(await readGuest());}catch{guest=sanitizeGuest();}
   const observedAt=new Date(now()).toISOString();const mem=hostData.totalBytes>0&&hostData.freeBytes!==null?Math.round((1-hostData.freeBytes/hostData.totalBytes)*1000)/10:null;
   points=[...points,{at:observedAt,cpu:hostData.cpuPercent,memory:mem,vmCpu:guest.vm?.cpuPercent??null}].slice(-60);
   last={observedAt,host:hostData,...guest,points:[...points],sampleIntervalSeconds:ttl/1000};return last;
  })();try{return await pending;}finally{pending=null;}
 }
 return {sample};
}
