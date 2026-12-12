import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {offlineGrant} from '../colab/discover.mjs';
import {rpc,runJob} from '../colab/cloud.mjs';

export const home=join(process.env.LOCALAPPDATA||homedir(),'RepX-Studio-Automation');
export const load=(name,otherwise=null)=>existsSync(join(home,name))?JSON.parse(readFileSync(join(home,name),'utf8')):otherwise;
export function save(name,value){
 mkdirSync(home,{recursive:true,mode:0o700});
 const dest=join(home,name),temp=dest+'.'+randomUUID();
 writeFileSync(temp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
 renameSync(temp,dest);
}
function crypt(text,protect){
 if(process.platform!=='win32')throw Error('Windows user protection required');
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const script='Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd();'+(protect?
 '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))':
 '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))');
 const result=execFileSync(ps,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+script],{input:text,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','ignore']}).trim();
 if(!result)throw Error('Credential store unavailable');
 return result;
}
export async function connect(file){
 const grant=await offlineGrant(file);
 const specs=await eligible(grant.access_token,fetch);
 save('account.json',crypt(JSON.stringify(grant.credentials),true));
 save('connection.json',{checked:new Date().toISOString(),shapes:specs.map(x=>x.shape)});
 return specs;
}
export async function access(){
 const credentials=JSON.parse(crypt(load('account.json'),false));
 const res=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
  body:new URLSearchParams({...credentials,grant_type:'refresh_token'})});
 if(!res.ok)throw Error('Reconnect Google');
 const data=await res.json();
 if(!data.access_token||data.token_type!=='Bearer')throw Error('Google token unavailable');
 return data.access_token;
}
export async function eligible(token,send){
 const data=await rpc(send,token,'list_runtime_specs',{},30000);
 const specs=data.runtimeSpecs.filter(s=>s.eligible===true&&s.key?.variant==='VARIANT_CPU'&&s.key.accelerator==='NONE'&&['SHAPE_STANDARD','SHAPE_HIGHMEM'].includes(s.key.shape)).map(s=>s.key);
 if(!specs.length)throw Error('No eligible CPU runtime');
 return specs;
}
export async function execute(job,config,token,progress,send=fetch,run=runJob){
 if(config.runtime!=='auto')throw Error('Dedicated CPU required');
 const specs=await eligible(token,send);
 const spec=specs.find(s=>s.shape===config.shape);
 if(!spec)throw Error('Configured CPU shape unavailable');
 const id='studio-'+randomUUID(),name='runtimes/'+id;
 progress('Provisioning',id);
 const created=await rpc(send,token,'create_runtime',{runtime:{runtimeSpec:spec},runtimeId:id,requestId:randomUUID()},150000);
 if(created.name!==name)throw Error('Runtime identity mismatch');
 try{
  progress('Uploading and checking',id);
  return await run(job,id,token,send,()=>progress('Check session cleanup',id));
 }finally{
  try{progress('Releasing runtime',id)}finally{await rpc(send,token,'delete_runtime',{name},60000)}
  progress('Released');
 }
}
