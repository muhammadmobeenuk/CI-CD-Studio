import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {RELEASE_VERSION} from '../release-info.mjs';
import {ERROR_CODES,StudioError} from './diagnostics.mjs';
import {PROFILE_PORTS as ports} from './profile-layout.mjs';
export async function checkServingBuild({send=fetch,profile=process.env.REPX_STUDIO_PROFILE||'primary'}={}){
 const port=ports[profile];if(!Object.hasOwn(ports,profile))throw new StudioError(ERROR_CODES.VERSION_MISMATCH,'Unknown Studio profile.');
 const digest=createHash('sha256').update(readFileSync(new URL('../RELEASE-MANIFEST.json',import.meta.url))).digest('hex');
 try{
  const response=await send('http://127.0.0.1:'+port+'/api/package',{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(2000)});
  if(!response.ok)throw Error('Local server identity unavailable');
  const data=await response.json();
  if(data.version!==RELEASE_VERSION||data.digest!==digest||data.profile!==profile)throw Error('Local server differs from verified package');
  return {state:'MATCH',port,version:RELEASE_VERSION};
 }catch(e){
  if(e?.cause?.code==='ECONNREFUSED'||e?.code==='ECONNREFUSED')return {state:'NOT_RUNNING',port};
  throw new StudioError(ERROR_CODES.VERSION_MISMATCH,'Local server on port '+port+' cannot be confirmed as this Studio build. Close the old instance normally before retrying.');
 }
}
