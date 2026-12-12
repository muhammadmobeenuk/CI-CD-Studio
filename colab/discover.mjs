import {createServer} from 'node:http';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {relative,isAbsolute,sep} from 'node:path';

const scope='https://www.googleapis.com/auth/colaboratory.readonly';
const random=()=>randomBytes(32).toString('base64url');
const safe=value=>typeof value==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(value);
export function authorize(clientId,redirect,state,verifier){
 if(!safe(clientId)||!clientId.endsWith('.apps.googleusercontent.com'))throw Error('Invalid desktop client');
 const params=new URLSearchParams({client_id:clientId,redirect_uri:redirect,state,
  code_challenge:createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method:'S256',response_type:'code',access_type:'online',
  scope,prompt:'select_account'});
 return 'https://accounts.google.com/o/oauth2/v2/auth?'+params;
}
export function callback(req,host,state){
 if(req.method!=='GET'||req.headers.host!==host||!req.url.startsWith('/?'))return null;
 const q=new URLSearchParams(req.url.slice(2));
 const incoming=Buffer.from(q.get('state')||'');
 if(q.getAll('state').length!==1||incoming.length!==Buffer.byteLength(state)||
    !timingSafeEqual(incoming,Buffer.from(state)))return null;
 if(q.has('error'))return {denied:true};
 return q.getAll('code').length===1&&q.get('code')?{code:q.get('code')}:null;
}
async function request(send,url,options){
 const r=await send(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Google request failed (HTTP '+r.status+')');
 return r.json();
}
export async function discover(client,redirect,verifier,code,send=fetch){
 const result=await request(send,'https://oauth2.googleapis.com/token',{method:'POST',
  body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,
   code,redirect_uri:redirect,code_verifier:verifier,grant_type:'authorization_code'})});
 if(!result.access_token||result.token_type!=='Bearer'||result.scope!==scope)throw Error('Unexpected grant');
 const data=await request(send,'https://colaboratory.googleapis.com/v1beta/runtimes',
  {method:'GET',headers:{Authorization:'Bearer '+result.access_token}});
 if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(data.runtimes??[]))throw Error('Invalid response');
 return (data.runtimes??[]).map(({name,runtimeSpec:s})=>{
  if(!name?.startsWith('runtimes/')||!safe(name.slice(9))||!safe(s?.accelerator)||!safe(s.variant)||!safe(s.shape))throw Error('Invalid runtime');
  return {id:name.slice(9),variant:s.variant,shape:s.shape,accelerator:s.accelerator};
 });
}
export async function inspectColab(file){
 if(!file)throw Error('Provide a Desktop OAuth client JSON outside Studio');
 const path=await realpath(file);
 const rel=relative(await realpath(fileURLToPath(new URL('../',import.meta.url))),path);
 if(!isAbsolute(rel)&&!rel.startsWith('..'+sep))throw Error('Move the OAuth client file outside Studio');
 const client=JSON.parse(await readFile(path,'utf8')).installed;
 if(!client?.client_secret)throw Error('Desktop OAuth client required');
 const state=random(),verifier=random();
 const server=createServer();
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 try{
  const host='127.0.0.1:'+server.address().port,redirect='http://'+host+'/';
  const url=authorize(client.client_id,redirect,state,verifier);
  const grant=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Sign-in expired')),180000);
   server.on('request',(req,res)=>{
    const reply=callback(req,host,state);
    res.writeHead(reply?200:400,{'Content-Type':'text/plain','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    res.end(reply?'Return to Studio terminal. You may close this tab.':'Invalid callback');
    if(reply){clearTimeout(timer);resolve(reply)}
   });
   console.error('Open this private sign-in link on this computer within three minutes:\n'+url);
  });
  if(grant.denied)throw Error('Access declined');
  return await discover(client,redirect,verifier,grant.code);
 }finally{server.close();server.closeAllConnections()}
}
