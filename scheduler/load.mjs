import os from 'node:os';
function read(){
 let idle=0,total=0;
 for(const {times} of os.cpus()){
  idle+=times.idle;
  total+=Object.values(times).reduce((sum,n)=>sum+n,0);
 }
 return {idle,total,used:100*(1-os.freemem()/os.totalmem())};
}
const valid=n=>Number.isFinite(n)&&n>=0&&n<=100;
const rounded=n=>Math.round(n*10)/10;
// Whole-host counters include other programs. Samples are never treated as process attribution.
export function measure(reading=read,clock=()=>performance.now()){
 const start=clock(),first=reading();
 let previous=first,peak=null,peakRam=valid(first.used)?first.used:null,count=0,closed=false;
 function observe(){
  const current=reading();
  const span=current.total-previous.total;
  const cpu=100*(1-(current.idle-previous.idle)/span);
  if(span>0&&valid(cpu)){count++;peak=Math.max(peak??0,cpu)}
  if(valid(current.used))peakRam=Math.max(peakRam??0,current.used);
  previous=current;
 }
 const timer=setInterval(observe,1000);
 timer.unref();
 return ()=>{
  if(closed)throw Error('Measurement already ended');
  closed=true;clearInterval(timer);observe();
  const elapsed=Math.round(clock()-start);
  const span=previous.total-first.total;
  const mean=100*(1-(previous.idle-first.idle)/span);
  if(elapsed<500||!count||span<=0||!valid(mean)||peakRam===null)return null;
  return {elapsed,mean:rounded(mean),peak:rounded(peak),ram:rounded(peakRam),count};
 };
}
