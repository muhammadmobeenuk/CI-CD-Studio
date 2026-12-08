import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createEvidenceCoordinator,createSingleFlight} from '../frontend/evidence-coordinator.mjs';
import {compileFrontend} from '../tools/build-frontend.mjs';
const run=(id=1,attempt=1,sha='a'.repeat(40))=>({id,run_attempt:attempt,head_sha:sha});
test('shipped frontend bundle is reproducible from declared sources',async()=>{
 assert.equal(await compileFrontend(),await readFile(new URL('../app.js',import.meta.url),'utf8'));
});
test('newer detail request fences delayed earlier responses',()=>{
 const c=createEvidenceCoordinator();c.choose(run());const a=c.begin('detail'),b=c.begin('detail');assert.equal(c.finish(a,'observed'),false);assert.equal(c.snapshot().detail,'loading');assert.equal(c.finish(b,'observed'),true);assert.equal(c.snapshot().detail,'observed');
});
test('attempt, SHA and run changes invalidate both lanes',()=>{
 const c=createEvidenceCoordinator();c.choose(run());for(const next of [run(1,2),run(1,2,'b'.repeat(40)),run(2,2),null]){const detail=c.begin('detail'),log=c.begin('log');assert.equal(c.choose(next),true);assert.equal(c.isCurrent(detail),false);assert.equal(c.isCurrent(log),false);assert.equal(c.snapshot().detail,'idle');}
});
test('same run identity keeps current token; log reset is isolated',()=>{
 const c=createEvidenceCoordinator();c.choose(run());const detail=c.begin('detail'),log=c.begin('log');assert.equal(c.choose({...run(),status:'completed'}),false);c.invalidate('log');assert.equal(c.isCurrent(detail),true);assert.equal(c.isCurrent(log),false);
});
test('disconnection fences both lanes and reconnection cannot revive stale evidence',()=>{
 const c=createEvidenceCoordinator();c.choose(run());const a=c.begin('detail'),b=c.begin('log');c.overview('unavailable');assert.equal(c.snapshot().detail,'stale');assert.equal(c.snapshot().log,'unavailable');c.overview('observed');assert.equal(c.finish(a,'observed'),false);assert.equal(c.finish(b,'observed'),false);assert.equal(c.snapshot().detail,'stale');
});
test('single flight shares pending promise even with backoff and retries after failure',async()=>{
 let calls=0,release;const pending=new Promise(r=>release=r);const f=createSingleFlight(async()=>{calls++;if(calls===1)return pending;if(calls===2)throw Error('test failure');return 3;});assert.equal(await f(false),undefined);assert.equal(calls,0);const a=f(),b=f(false);assert.equal(a,b);release(1);assert.equal(await a,1);assert.equal(calls,1);await assert.rejects(f(),/test failure/);assert.equal(await f(),3);assert.equal(calls,3);
});
