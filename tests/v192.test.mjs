import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {assets} from '../local/server.mjs';
import {quickChanges,git} from '../autopilot/source.mjs';
import {profileSpec} from '../autopilot/profiles.mjs';
import {buildStageScript} from '../colab/cloud.mjs';
const ctx={hasBrowserDom:false};
vm.runInNewContext(readFileSync(new URL('../local/premium.js',import.meta.url),'utf8'),ctx);
const sha='a'.repeat(40);
test('activity uses UTC calendar days including empty days',()=>{
 const now=Date.parse('2026-12-14T00:05Z');
 const bins=ctx.pSeries([{started:'2026-12-13T23:30Z',state:'FAIL'},{started:'2026-12-14T00:02Z',state:'PASS'},{started:'2026-12-14T00:01Z',state:'BLOCKED'},{started:'invalid'},{started:'2026-12-15T00:01Z'}],7,now);
 assert.equal(bins.length,7);assert.equal(bins[5].fail,1);assert.equal(bins[6].other,1);assert.equal(bins[6].pass,1);assert.equal(bins[0].date,'2026-12-08');
});
test('release matches full SHA, branch and Full run only',()=>{
 const repo={ok:true,sha,branch:'expert'},row={...repo,profile:'full'};
 assert.equal(ctx.pCandidate(repo,[{...row,profile:'quick'},{...row,branch:'main'},{...row,sha:sha.slice(0,9)}]),null);
 assert.equal(ctx.pCandidate(repo,[row]),row);
});
test('latest failure remains visible over older success',()=>{
 const row={ok:true,sha,branch:'main',profile:'full'};
 assert.equal(ctx.pCandidate(row,[{...row,state:'FAIL'},{...row,state:'PASS'}]).state,'FAIL');
});
test('all navigation destinations include native SVG icons',()=>{
 const html=assets().get('/')[1],links=[...html.matchAll(/<a data-tab="([^"]+)" href="#([^"]+)"><svg/g)];
 assert.equal(links.length,12);
 assert.ok(links.some(l=>l[1]==="accounts"));for(const [,key,hash] of links)assert.equal(key,hash);
 assert.ok(!html.includes('PROFILE192'));assert.ok(html.includes('id="pPlan" disabled'));
});
test('extra account homes, ports and processes are separate',()=>{
 const a=profileSpec('secondary','start'),b=profileSpec('third','start');
 assert.notEqual(a.home,b.home);assert.ok(a.cmd.includes('--port=8796'));assert.ok(b.cmd.includes('--port=8797'));
 assert.equal(profileSpec('third','setup').home,b.home);
});
test('manual account launcher rejects unsupported profiles, writes and extra arguments',()=>{
 assert.throws(()=>profileSpec('..','start'));assert.throws(()=>profileSpec('secondary','hook-install'));assert.throws(()=>profileSpec('third','start',['--open']));assert.throws(()=>profileSpec('secondary','plan',['id','main']));
});
test('Quick derives committed changed paths from branch point with parent fallback',t=>{
 const path=mkdtempSync(join(tmpdir(),'studio-quick-'));
 t.after(()=>rmSync(path,{recursive:true,force:true}));
 const g=(...args)=>git(path,args);
 g('init','-q');g('config','user.name','Example');g('config','user.email','example@example.invalid');
 function save(file){writeFileSync(join(path,file),'test');g('add',file);g('-c','commit.gpgsign=false','commit','-qm','fixture');return g('rev-parse','HEAD')}
 const root=save('first.ts');assert.throws(()=>quickChanges(path,root));
 const second=save('test space.ts');assert.deepEqual(quickChanges(path,second).paths,['test space.ts']);
 g('update-ref','refs/remotes/origin/expert',root);
 const head=save('new.ts');assert.deepEqual(quickChanges(path,head).paths,['new.ts','test space.ts']);
});
test('Quick without selected tests cannot claim Full coverage',()=>{
 const s=buildStageScript('05-changed-files',{profile:'quick',changedFiles:[],workers:1});
 assert.match(s,/if PROFILE == 'quick' and stage\['status'\]=='not_applicable'/);
 assert.match(s,/status='failed',exitCode=1,summary='Quick could not select tests'/);
});
