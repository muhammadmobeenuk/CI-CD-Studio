import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {readFileSync} from 'node:fs';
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
const RUNNER_DIR=process.env.REPX_RUNNER_DIR||'D:\\WorkStation\\RepX-CI-Runner';
const MODERN_SSH_KEX='curve25519-sha256,curve25519-sha256@libssh.org,ecdh-sha2-nistp256,ecdh-sha2-nistp384,ecdh-sha2-nistp521,diffie-hellman-group16-sha512,diffie-hellman-group18-sha512,diffie-hellman-group14-sha256';
export function resolveVmHostKeyAlias(knownHostsText,targetHost){
 if(!knownHostsText||!targetHost)return null;
 const lines=String(knownHostsText).split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'));
 const pinned=new Set();
 for(const line of lines){
  const hostField=line.split(/\s+/)[0]||'';
  if(!hostField||hostField.startsWith('|'))continue;
  const tokens=hostField.split(',').map(t=>t.trim()).filter(Boolean);
  if(tokens.includes(targetHost))return null;
  for(const t of tokens){
   if(t.includes('*')||t.includes('?'))return null;
   pinned.add(t);
  }
 }
 return pinned.size===1?[...pinned][0]:null;
}
export function resolveVmTarget(){
 let target=process.env.REPX_VM_SSH_HOST||'';
 if(!target){
  try{
   const ip=readFileSync(path.join(RUNNER_DIR,'vm-ip.txt'),'utf8').trim();
   if(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip))target=`ciadmin@${ip}`;
  }catch{}
 }
 if(!target)target='ciadmin@172.23.163.46';
 const keyPath=path.join(RUNNER_DIR,'.keys','ciadmin_ed25519');
 const knownHostsPath=path.join(RUNNER_DIR,'.keys','known_hosts');
 const targetHost=target.includes('@')?target.split('@').slice(1).join('@'):target;
 let hostKeyAlias=null;
 try{
  hostKeyAlias=resolveVmHostKeyAlias(readFileSync(knownHostsPath,'utf8'),targetHost);
 }catch{}
 return {target,keyPath,knownHostsPath,hostKeyAlias,kexAlgorithms:MODERN_SSH_KEX};
}
async function readLinuxVmSsh(){
 const {target,keyPath,knownHostsPath,hostKeyAlias,kexAlgorithms}=resolveVmTarget();
 try{
  const cmd='cat /proc/meminfo; echo ==LOAD==; cat /proc/loadavg; echo ==CPU==; nproc; echo ==DISK==; df -B1 --output=size,avail /; echo ==SVC==; systemctl is-active actions.runner.muhammadmobeenuk-RepX-AI.repx-ci-vm.service || true; echo ==VMSTAT==; grep ^oom_kill /proc/vmstat || true; echo ==CGROUP==; cat /sys/fs/cgroup/system.slice/actions.runner.muhammadmobeenuk-RepX-AI.repx-ci-vm.service/memory.events 2>/dev/null || true; echo ==PEAK==; cat /sys/fs/cgroup/system.slice/actions.runner.muhammadmobeenuk-RepX-AI.repx-ci-vm.service/memory.peak 2>/dev/null || true; echo ==SWAPPEAK==; cat /sys/fs/cgroup/system.slice/actions.runner.muhammadmobeenuk-RepX-AI.repx-ci-vm.service/memory.swap.peak 2>/dev/null || true';
  const sshArgs=['-i',keyPath,'-o',`KexAlgorithms=${kexAlgorithms||MODERN_SSH_KEX}`,...(hostKeyAlias?['-o',`HostKeyAlias=${hostKeyAlias}`]:[]),'-o',`UserKnownHostsFile=${knownHostsPath}`,'-o','StrictHostKeyChecking=yes','-o','BatchMode=yes','-o','ConnectTimeout=3',target,cmd];
  const {stdout}=await exec('ssh',sshArgs,{timeout:6000,maxBuffer:262144,windowsHide:true});
  const sec=(a,b)=>{const i=stdout.indexOf(a);if(i<0)return '';const s=stdout.slice(i+a.length);const j=b?s.indexOf(b):-1;return (j<0?s:s.slice(0,j)).trim();};
  const memRaw=stdout.split('==LOAD==')[0]||'';
  const kb=k=>{const m=memRaw.match(new RegExp(`^${k}:\\s+(\\d+)`,'m'));return m?Number(m[1])*1024:null;};
  const memTotal=kb('MemTotal'),memAvail=kb('MemAvailable'),swapTotal=kb('SwapTotal'),swapFree=kb('SwapFree');
  const load1=Number((sec('==LOAD==','==CPU==').split(/\s+/)[0])||'');
  const cpus=Number(sec('==CPU==','==DISK=='))||1;
  const diskLines=sec('==DISK==','==SVC==').split(/\r?\n/).filter(Boolean);
  const [diskTotal,diskFree]=(diskLines.at(-1)||'').trim().split(/\s+/).map(Number);
  const runnerState=sec('==SVC==','==VMSTAT==')||'unknown';
  const vmstatM=sec('==VMSTAT==','==CGROUP==').match(/oom_kill\s+(\d+)/);
  const cgroupM=sec('==CGROUP==','==PEAK==').match(/oom_kill\s+(\d+)/);
  const peakRaw=sec('==PEAK==','==SWAPPEAK==');
  const swapPeakRaw=sec('==SWAPPEAK==','');
  return {state:'available',source:'ssh-local-vm',target,ramTotalBytes:memTotal,ramAvailableBytes:memAvail,ramUsedBytes:memTotal!==null&&memAvail!==null?Math.max(0,memTotal-memAvail):null,swapTotalBytes:swapTotal,swapUsedBytes:swapTotal!==null&&swapFree!==null?Math.max(0,swapTotal-swapFree):null,cpuLoad1:Number.isFinite(load1)?load1:null,cpuCount:cpus,cpuPercent:Number.isFinite(load1)?Math.min(100,Math.round((load1/cpus)*1000)/10):null,diskTotalBytes:Number.isFinite(diskTotal)?diskTotal:null,diskFreeBytes:Number.isFinite(diskFree)?diskFree:null,runnerService:runnerState,oomEvents:cgroupM?Number(cgroupM[1]):0,bootOomEvents:vmstatM?Number(vmstatM[1]):null,cgroupMemoryPeakBytes:peakRaw?Number(peakRaw):null,cgroupSwapPeakBytes:swapPeakRaw?Number(swapPeakRaw):null};
 }catch{return {state:'unavailable',source:'ssh-local-vm',target,error:'SSH telemetry unavailable'};}
}
function sanitizeVmGuest(v){
 if(!v||typeof v!=='object'||v.state!=='available')return {state:'unavailable',source:v?.source||'ssh-local-vm',target:v?.target||'ciadmin@172.23.163.46',error:v?.error||'Unavailable'};
 return {state:'available',source:v.source||'ssh-local-vm',target:v.target||'ciadmin@172.23.163.46',ramTotalBytes:number(v.ramTotalBytes),ramAvailableBytes:number(v.ramAvailableBytes),ramUsedBytes:number(v.ramUsedBytes),swapTotalBytes:number(v.swapTotalBytes),swapUsedBytes:number(v.swapUsedBytes),cpuLoad1:number(v.cpuLoad1),cpuCount:number(v.cpuCount),cpuPercent:number(v.cpuPercent),diskTotalBytes:number(v.diskTotalBytes),diskFreeBytes:number(v.diskFreeBytes),runnerService:typeof v.runnerService==='string'?v.runnerService.slice(0,40):'unknown',oomEvents:number(v.oomEvents)??0,bootOomEvents:number(v.bootOomEvents),cgroupMemoryPeakBytes:number(v.cgroupMemoryPeakBytes),cgroupSwapPeakBytes:number(v.cgroupSwapPeakBytes)};
}
function computeAdmissionState(hostData,vm){
 const hostFreeGiB=hostData.freeBytes!==null?hostData.freeBytes/(1024**3):null;
 const vmAvailGiB=vm.state==='available'&&vm.ramAvailableBytes!==null?vm.ramAvailableBytes/(1024**3):null;
 const vmDiskFreeGiB=vm.state==='available'&&vm.diskFreeBytes!==null?vm.diskFreeBytes/(1024**3):null;
 const reasons=[];
 if(vm.state==='available'){
  if(vm.runnerService!=='active')reasons.push(`Runner service ${vm.runnerService}`);
  if(vmAvailGiB!==null&&vmAvailGiB<0.4)reasons.push(`Low VM RAM (${vmAvailGiB.toFixed(2)} GiB free)`);
  if(vmDiskFreeGiB!==null&&vmDiskFreeGiB<2)reasons.push(`Low VM disk (${vmDiskFreeGiB.toFixed(1)} GiB free)`);
  if(vm.oomEvents>0)reasons.push(`${vm.oomEvents} kernel OOM event(s)`);
 }
 if(hostFreeGiB!==null&&hostFreeGiB<2)reasons.push(`Low host RAM (${hostFreeGiB.toFixed(2)} GiB free)`);
 const status=vm.state!=='available'?'unknown':reasons.length?'constrained':'ready';
 return {status,reasons,hostFreeGiB:hostFreeGiB!==null?Math.round(hostFreeGiB*100)/100:null,vmAvailableGiB:vmAvailGiB!==null?Math.round(vmAvailGiB*100)/100:null};
}
export function createInfrastructure({now=Date.now,host=os,readGuest=readWindows,readVmGuest,ttl=10000}={}){
 let previous=null,last=null,pending=null,points=[];
 const vmReader=readVmGuest||(readGuest===readWindows?readLinuxVmSsh:null);
 function hostSample(){
  const cpus=host.cpus();let total=0,idle=0;for(const cpu of cpus){total+=Object.values(cpu.times).reduce((a,b)=>a+b,0);idle+=cpu.times.idle;}
  let cpuPercent=null;if(previous&&previous.count===cpus.length&&total>previous.total&&idle>=previous.idle){const dt=total-previous.total,di=idle-previous.idle;if(di<=dt)cpuPercent=Math.round((1-di/dt)*1000)/10;}
  previous={total,idle,count:cpus.length};const mem=number(host.totalmem()),free=number(host.freemem());return {platform:host.platform(),logicalCpus:cpus.length,cpuPercent,totalBytes:mem,freeBytes:free!==null&&mem!==null&&free<=mem?free:null};
 }
 async function sample({force=false}={}){
  if(!force&&last&&now()-Date.parse(last.observedAt)<ttl)return last;
  if(pending)return pending;
  pending=(async()=>{const hostData=hostSample();let guest;try{guest=sanitizeGuest(await readGuest());}catch{guest=sanitizeGuest();}
   let vmGuest=null;if(vmReader){try{vmGuest=sanitizeVmGuest(await vmReader());}catch{vmGuest=sanitizeVmGuest();}}
   const observedAt=new Date(now()).toISOString();const mem=hostData.totalBytes>0&&hostData.freeBytes!==null?Math.round((1-hostData.freeBytes/hostData.totalBytes)*1000)/10:null;
   points=[...points,{at:observedAt,cpu:hostData.cpuPercent,memory:mem,vmCpu:vmGuest?.cpuPercent??guest.vm?.cpuPercent??null}].slice(-60);
   const admission=vmGuest?computeAdmissionState(hostData,vmGuest):null;
   last={observedAt,host:hostData,...guest,...(vmGuest?{guestTelemetry:vmGuest,admission}:{}),points:[...points],sampleIntervalSeconds:ttl/1000};return last;
  })();try{return await pending;}finally{pending=null;}
 }
 return {sample};
}
