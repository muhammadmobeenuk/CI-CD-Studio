import test from 'node:test';
import assert from 'node:assert/strict';
import {openQueue,add,recordLoad} from '../scheduler/engine.mjs';
import {comparator} from '../scheduler/compare.mjs';
import {totals,classify} from '../acceptance/workstation.mjs';

const summary='# tests 8\n# pass 8\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
test('workstation accepts only complete passing TAP totals',()=>{
 assert.equal(classify('tests',0,totals(summary.replaceAll('\n','\r\n'))),'passed');
 assert.equal(classify('tests',0,totals(summary.replace('pass 8','pass 7').replace('skipped 0','skipped 1'))),'incomplete');
 assert.equal(classify('tests',0,totals(summary.replace('pass 8','pass 1'))),'failed');
 assert.equal(classify('tests',0,totals(summary+summary)),'failed');
 assert.equal(classify('tests',0,null),'failed');
 assert.equal(classify('tests',1,totals(summary)),'failed');
 assert.equal(classify('browser',null),'failed');
});
function fixture(t){
 const db=openQueue(':memory:');t.after(()=>db.close());
 let clock=0;
 function insert(ms,opts={}){
  const job=add(db,opts.root||'repo',opts.sha||'a'.repeat(40),opts.mode||'quick',opts.base||'');
  clock+=50000;
  db.prepare('UPDATE jobs SET state=?,started=?,finished=?,workers=? WHERE id=?').run(opts.state||'passed',clock,clock+ms,opts.workers||1,job.id);
  const host={elapsed:ms,mean:opts.cpu??40,peak:90,ram:opts.ram??52,count:1};
  recordLoad(db,job.id,host);return comparator(db)(job.id,host);
 }
 return insert;
}
test('only matching measured passes enter the baseline',t=>{
 const insert=fixture(t);
 insert(900,{root:'other'});insert(900,{workers:2});insert(900,{state:'failed'});
 insert(900,{sha:'c'.repeat(40)});insert(900,{mode:'suite'});
 insert(900,{mode:'impact',base:'f'.repeat(40)});
 assert.equal(insert(1200).samples,0);assert.equal(insert(1100).samples,1);
 assert.equal(insert(1200,{mode:'impact',base:'b'.repeat(40)}).samples,0);
});
test('comparison uses three most recent medians and distinguishes percent from points',t=>{
 const insert=fixture(t);
 insert(600);insert(30000,{cpu:92,ram:88});insert(1200);insert(1500);
 assert.deepEqual(insert(1200,{cpu:42,ram:48}),{samples:3,medianMs:1500,timePct:-20,cpuPoints:2,ramPoints:-4});
});
import {html} from '../acceptance/report.mjs';
test('offline summary distinguishes incomplete stages and excludes raw diagnostics',()=>{
 const text=html({platform:'linux',status:'incomplete',node:'<test>',stages:[{name:'browser',status:'incomplete',details:'private-log'}]});
 assert.match(text,/Desktop and mobile layout/);
 assert.match(text,/&lt;test&gt;/);
 assert.doesNotMatch(text,/private-log|<script|<test>/);
});
