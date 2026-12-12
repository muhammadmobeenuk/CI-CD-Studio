import test from 'node:test';
import assert from 'node:assert/strict';
import {authorize,callback,discover} from '../colab/discover.mjs';
import {isShippableRelativePath} from '../tools/stage-release.mjs';
const scope='https://www.googleapis.com/auth/colaboratory.readonly';
const client={client_id:'abc.apps.googleusercontent.com',client_secret:'test'};
const redirect='http://127.0.0.1:5001/';
const token={token_type:'Bearer',scope,access_token:'fixture'};
const response=data=>({ok:true,json:async()=>data});
test('desktop sign-in is read only with PKCE and no client secret in URL',()=>{
 const u=new URL(authorize(client.client_id,redirect,'abc','verifier'));
 assert.equal(u.searchParams.get('scope'),scope);
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.get('code_challenge').length,43);
 assert.equal(u.searchParams.has('client_secret'),false);
 assert.equal(isShippableRelativePath('tmp/client_secret_01.json'),false);
});
test('callback validates state, host and duplicate codes',()=>{
 const read=(url,host='local')=>callback({method:'GET',url,headers:{host}},'local','a');
 assert.deepEqual(read('/?code=x&state=a'),{code:'x'});
 assert.deepEqual(read('/?error=denied&state=a'),{denied:true});
 for(const q of ['code=x','code=x&state=b','code=x&state=a&code=y','state=a&state=a&code=x'])assert.equal(read('/?'+q),null);
 assert.equal(read('/?code=x&state=a','other'),null);
});
test('only runtime metadata exits the client, even with connection tokens',async()=>{
 const calls=[];
 const runtimeSpec={variant:'VARIANT_CPU',shape:'SHAPE_HIGH_RAM',accelerator:'NONE'};
 const result=await discover(client,redirect,'v','c',async(url,o)=>{
  calls.push([url,o.method]);assert.equal(o.redirect,'error');
  if(calls.length===1)return response(token);
  assert.equal(o.headers.Authorization,'Bearer fixture');
  return response({runtimes:[{name:'runtimes/one',runtimeSpec,connectionInfo:{token:'secret'}}]});
 });
 assert.deepEqual(result,[{id:'one',...runtimeSpec}]);
 assert.deepEqual(calls,[['https://oauth2.googleapis.com/token','POST'],['https://colaboratory.googleapis.com/v1beta/runtimes','GET']]);
});
test('denied grants, unexpected scopes and malformed data fail closed',async()=>{
 for(const first of [{ok:false,status:403},response({...token,scope:'other'}),response({})]){
  let n=0;await assert.rejects(discover(client,redirect,'v','c',async()=>{n++;return first}));assert.equal(n,1);
 }
 const run=data=>discover(client,redirect,'v','c',async(_,o)=>response(o.method==='POST'?token:data));
 assert.deepEqual(await run({}),[]);
 await assert.rejects(run({runtimes:[{name:'invalid'}]}));
});
