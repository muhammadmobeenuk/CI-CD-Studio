import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';import {verifyRelease} from '../tools/verify-release.mjs';import {RELEASE_VERSION} from '../release-info.mjs';
async function fixture(fn){const root=await mkdtemp(path.join(tmpdir(),'repx-manifest-'));try{const names=['app.js','index.html','server.mjs','Start-CI-Monitor.cmd','tools/build-frontend.mjs','tools/stage-release.mjs','acceptance/check.mjs','V15-START-HERE.md','release-info.mjs','redact.mjs','orchestration-store.mjs','state-machine.mjs','antigravity-adapter.mjs','validation-engine.mjs','antigravity/hook-relay.mjs','START-HERE.md','START.cmd','Verify-V17.cmd','Verify-V18.cmd','INSTALL.cmd','Studio.cmd','autopilot/engine.mjs','autopilot/cli.mjs','autopilot/account.mjs','autopilot/source.mjs','autopilot/install.mjs','autopilot/shell.ps1','colab/cloud.mjs','colab/discover.mjs','colab/report.mjs','local/server.mjs','local/main.js','local/shell.html','local/shell.css','local/readiness.mjs','scheduler/engine.mjs','studio.mjs','colab/RepX-Colab.ipynb','acceptance/workstation.mjs'];const files=[];for(const name of names){const b=Buffer.from(name);await mkdir(path.dirname(path.join(root,name)),{recursive:true});await writeFile(path.join(root,name),b);files.push({path:name,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')});}const save=async(entries=files)=>writeFile(path.join(root,'RELEASE-MANIFEST.json'),JSON.stringify({version:RELEASE_VERSION,files:entries}));await save();await fn(root,files,save);}finally{await rm(root,{recursive:true,force:true});}}
test('release manifest verifies required files and rejects changed bytes',()=>fixture(async(root)=>{assert.equal((await verifyRelease(root)).files,39);await writeFile(path.join(root,'app.js'),'altered');await assert.rejects(verifyRelease(root),/integrity mismatch/);}));
test('manifest refuses traversal, case-folded duplicates and omitted core files',()=>fixture(async(root,files,save)=>{await save([...files,{...files[0],path:'../escape'}]);await assert.rejects(verifyRelease(root),/Invalid or duplicate/);await save([...files,{...files[0],path:'APP.js'}]);await assert.rejects(verifyRelease(root),/Invalid or duplicate/);await save(files.slice(1));await assert.rejects(verifyRelease(root),/Required release file absent/);}));
test('manifest refuses missing files',()=>fixture(async(root)=>{await rm(path.join(root,'app.js'));await assert.rejects(verifyRelease(root));}));

test('strict release inventory rejects extra files, directories and links',()=>fixture(async(root)=>{const extra=path.join(root,'extra.js');await writeFile(extra,'unexpected');await assert.rejects(verifyRelease(root),/Unexpected release file/);await rm(extra);await mkdir(path.join(root,'extra'));await assert.rejects(verifyRelease(root),/Unexpected release directory/);await rm(path.join(root,'extra'),{recursive:true});if(process.platform!=='win32'){await symlink(path.join(root,'app.js'),extra);await assert.rejects(verifyRelease(root),/Unexpected release link/);}}));

for(const folder of ['dist-staging','local-delivery','logs','.studio-runtime','.playwright-mcp'])test('only checkout root permits a real '+folder+' directory',()=>fixture(async(root,files,save)=>{
 const {readFile}=await import('node:fs/promises');
 const {pathToFileURL}=await import('node:url');
 for(const name of ['tools/verify-release.mjs','release-info.mjs']){
  const bytes=await readFile(new URL('../'+name,import.meta.url));
  await writeFile(path.join(root,name),bytes);
  const entry={path:name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  const index=files.findIndex(f=>f.path===name);
  if(index<0)files.push(entry);else files[index]=entry;
 }
 await save();
 const {verifyRelease:check}=await import(pathToFileURL(path.join(root,'tools/verify-release.mjs')).href);
 const staging=path.join(root,folder);
 await mkdir(staging);
 await writeFile(path.join(staging,'previous.zip'),'preserve');
 await assert.rejects(check(),{message:'Unexpected release directory: '+folder});
 await mkdir(path.join(root,'.git'));
 await check();
 assert.equal(await readFile(path.join(staging,'previous.zip'),'utf8'),'preserve');
 await assert.rejects(verifyRelease(root),/Unexpected release directory/);
 await mkdir(path.join(root,'local',folder));
 await assert.rejects(check(),{message:'Unexpected release directory: local/'+folder});
 await rm(path.join(root,'local',folder),{recursive:true});
 await rm(staging,{recursive:true});
 await writeFile(staging,'unexpected');
 await assert.rejects(check(),{message:'Unexpected release file: '+folder});
 if(process.platform!=='win32'){
  await rm(staging);
  await symlink(path.join(root,'local'),staging);
  await assert.rejects(check(),{message:'Unexpected release link: '+folder});
 }
}));
