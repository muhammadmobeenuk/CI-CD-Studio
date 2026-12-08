import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { defaultHistoryPath } from './history.mjs';
export const PRIMARY='muhammadmobeenuk/RepX-AI';
export const validRepository=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(v);
export function validateWorkspaces(value){
 if(!Array.isArray(value)||value.length<1||value.length>4)throw Error('Configure 1–4 repositories.');
 const seen=new Set();
 return value.map((row,i)=>{
  if(!row||typeof row!=='object'||Object.keys(row).some(k=>k!=='repository')||!validRepository(row.repository))throw Error('Invalid repository profile; use owner/repository only.');
  const key=row.repository.toLowerCase();if(seen.has(key))throw Error('Duplicate repository profile.');seen.add(key);
  if((i===0)!==(key===PRIMARY.toLowerCase()))throw Error('RepX-AI must be first and appear only once.');
  return {repository:i===0?PRIMARY:row.repository,port:8787+i};
 });
}
export function loadWorkspaces(filename=new URL('./workspaces.json',import.meta.url)){
 return validateWorkspaces(JSON.parse(readFileSync(filename,'utf8').replace(/^\uFEFF/,'')));
}
export function workspaceHistoryPath(repo,base=defaultHistoryPath()){
 if(!validRepository(repo))throw Error('Invalid repository scope');
 if(repo.toLowerCase()===PRIMARY.toLowerCase())return base;
 const key=createHash('sha256').update(repo.toLowerCase()).digest('hex');
 return path.join(path.dirname(base),'repositories',key,'history.sqlite');
}
