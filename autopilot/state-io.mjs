// Profile state only. Preserve corrupt data; a BOM is encoding, not corruption.
import {closeSync,existsSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ERROR_CODES,StudioError} from './diagnostics.mjs';
export function parseState(text,label='JSON state'){
 try{return JSON.parse(String(text).replace(/^\uFEFF/,''))}
 catch{throw new StudioError(ERROR_CODES.STATE_CORRUPT,`${label} contains invalid JSON. Preserve the original and inspect before repairing.`)}
}
export function readState(file,otherwise=null){
 if(!existsSync(file))return otherwise;
 const stat=lstatSync(file);
 if(!stat.isFile()||stat.isSymbolicLink())throw new StudioError(ERROR_CODES.STATE_CORRUPT,`${basename(file)} is not a regular state file.`);
 return parseState(readFileSync(file,'utf8'),basename(file));
}
export function durableWrite(file,text){
 const parent=dirname(file);mkdirSync(parent,{recursive:true,mode:0o700});
 const temp=file+'.'+randomUUID()+'.tmp';let fd;
 try{
  fd=openSync(temp,'wx',0o600);writeFileSync(fd,text,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;
  renameSync(temp,file);
  // Directory fsync is not portable on Windows; do not pretend it is.
  if(process.platform!=='win32'){let d;try{d=openSync(parent,'r');fsyncSync(d)}finally{if(d!==undefined)closeSync(d)}}
 }finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}}
}
export function writeState(file,value){durableWrite(file,JSON.stringify(value,null,2)+'\n')}
export function ownerAlive(pid){
 if(!Number.isSafeInteger(pid)||pid<1)return null;
 try{process.kill(pid,0);return true}catch(e){return e.code==='ESRCH'?false:null}
}
