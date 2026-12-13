import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,createReadStream,mkdtempSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024}).trimEnd();
const remote=git('remote','get-url','origin');
if(!/^(https:\/\/github\.com\/|git@github\.com:)muhammadmobeenuk\/RepX-AI(\.git)?$/i.test(remote))
 throw Error('Choose a checkout of muhammadmobeenuk/RepX-AI with the expected origin.');
const fail=m=>{throw Error(m)};
const sha=git('rev-parse','HEAD');
if(git('status','--porcelain','--untracked-files=normal'))fail('Local changes or untracked files present. Use a clean checkout.');
if(JSON.parse(git('show','HEAD:package.json')).name!=='repx-ai')fail('Expected RepX AI');
 if(git('ls-tree','-rz',sha).split('\0').some(row=>/^(120000|160000) /.test(row)))fail('This notebook cannot reproduce symlinks or submodules.');
 const paths=git('ls-tree','-rz','--name-only',sha).split('\0').filter(Boolean);
 const blocked=paths.filter(p=>/(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json|client_secret[^/]*\.json|application_default_credentials\.json|repx\.db|\.ssh|secrets)(\/|$)|\.(pem|pfx|key|jks|keystore|p12|sqlite3?|db|dump|bak)$/i.test(p)&&!/(^|\/)\.env\.(example|sample|template)$/i.test(p));
 if(blocked.length)fail('Review locally. Possible sensitive files: '+blocked.join(', '));
 if(!paths.includes('package-lock.json'))fail('Missing npm lockfile');
const base=resolve(homedir(),'Studio-Colab');
mkdirSync(base,{recursive:true,mode:0o700});
// Retain immutable exports and recheck bytes before offering a previous copy.
const {readdirSync,readFileSync,lstatSync}=await import('node:fs');
if(!process.argv.includes('--fresh')){
 for(const name of readdirSync(base).filter(n=>n.startsWith(sha.slice(0,10)+'-')).sort().reverse()){
  try{
   const folder=resolve(base,name), archive=resolve(folder,'source.zip'), receipt=resolve(folder,'receipt.json');
   if(!lstatSync(folder).isDirectory()||!lstatSync(archive).isFile()||!lstatSync(receipt).isFile()||lstatSync(receipt).size>32768)continue;
   const r=JSON.parse(readFileSync(receipt,'utf8'));
   if(r.commit!==sha||r.schema!==1||r.repository!=='muhammadmobeenuk/RepX-AI')continue;
   const h=createHash('sha256');
   for await(const part of createReadStream(archive))h.update(part);
   if(h.digest('hex')!==r.digest)continue;
   console.log('Reusing previous local export. Review before sharing.',folder);
   console.log('Commit',sha,'\nSHA256',r.digest);
   process.exit(0);
  }catch{continue}
 }
}
const dir=mkdtempSync(resolve(base,sha.slice(0,10)+'-'));
const zip=resolve(dir,'source.zip');
git('archive','--format=zip','-o',zip,sha);
const hash=createHash('sha256');
for await(const chunk of createReadStream(zip))hash.update(chunk);
const digest=hash.digest('hex');
writeFileSync(resolve(dir,'receipt.json'),JSON.stringify({schema:1,repository:'muhammadmobeenuk/RepX-AI',commit:sha,digest},null,2),{flag:'wx'});
console.log('Review all contents before upload. Untracked files excluded.',dir);
console.log('Commit',sha,'\nSHA256',digest);
