import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {verifyRelease} from '../tools/verify-release.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
import {hash} from '../centre/intelligence.mjs';
import {selectIdle,agentReview,verifyIdle} from '../centre/agent-verification.mjs';
import {receiveIdle,handoff} from '../centre/control.mjs';
import {register,run} from '../centre/projects.mjs';
import {store,record} from '../centre/store.mjs';
import {validateMigration,PREVIEW4_DIGEST} from '../tools/supervisor-migration.mjs';
function temp(t){const p=mkdtempSync(join(tmpdir(),'studio-rc-'));t.after(()=>rmSync(p,{recursive:true,force:true}));return p;}
function git(root,...args){return execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
function pack(t){const root=temp(t);const text=JSON.stringify({version:RELEASE_VERSION,files:[{path:'a.txt',bytes:3,sha256:hash('abc')}]});writeFileSync(join(root,'RELEASE-MANIFEST.json'),text);writeFileSync(join(root,'a.txt'),'abc');return {root,digest:hash(text)};}
test('explicit pinned installed checkout verifies from outside while default remains strict',async t=>{const {root,digest}=pack(t);git(root,'init','-q');mkdirSync(join(root,'logs'));writeFileSync(join(root,'logs','keep.log'),'keep');await assert.rejects(verifyRelease(root,{requiredFiles:[]}));assert.equal((await verifyRelease(root,{requiredFiles:[],installedDigest:digest})).files,1);assert.equal(readFileSync(join(root,'logs','keep.log'),'utf8'),'keep');});
test('external checkout rejects wrong manifest identity',async t=>{const {root}=pack(t);git(root,'init','-q');await assert.rejects(verifyRelease(root,{requiredFiles:[],installedDigest:'a'.repeat(64)}),/identity mismatch/);});
test('explicit pin does not permit arbitrary additional content',async t=>{const {root,digest}=pack(t);git(root,'init','-q');writeFileSync(join(root,'unexpected.txt'),'unknown');await assert.rejects(verifyRelease(root,{requiredFiles:[],installedDigest:digest}),/Unexpected release file/);});
test('fake external Git metadata cannot enable checkout exception',async t=>{const {root,digest}=pack(t);mkdirSync(join(root,'.git'));await assert.rejects(verifyRelease(root,{requiredFiles:[],installedDigest:digest}));});
const sha='a'.repeat(40),workspace='b'.repeat(16),conversation='c'.repeat(16),digest='d'.repeat(64),now=Date.now();
const row={at:now,digest,body:{sha,workspace,conversation}};
test('idle selection requires current exact revision, workspace and freshness',()=>{assert(selectIdle([row],{sha,workspace,now}).ok);assert.equal(selectIdle([row],{sha:'f'.repeat(40),workspace,now}).reason,'REVISION_CHANGED');assert.equal(selectIdle([row],{sha,workspace:'f'.repeat(16),now}).reason,'NO_IDLE_RECEIPT');assert.equal(selectIdle([row],{sha,workspace,now:now+3600001}).reason,'STALE_IDLE_RECEIPT');assert(!selectIdle([row],{sha,workspace,now:now-1}).ok);});
test('newer same workspace receipt fences old revision',()=>{assert.equal(selectIdle([{...row,body:{...row.body,sha:'f'.repeat(40)}},row],{sha,workspace,now}).reason,'REVISION_CHANGED')});
function repo(t){const home=temp(t),root=temp(t);git(root,'init','-q');git(root,'config','user.name','Test');git(root,'config','user.email','test@example.invalid');mkdirSync(join(root,'tests'));writeFileSync(join(root,'tests','sample.test.mjs'),"import 'node:test'");git(root,'add','.');git(root,'commit','-qm','fixture');register(home,'demo',root);return {home,root,sha:git(root,'rev-parse','HEAD')};}
test('observed IDE receipt can be reviewed and consumed once for actual local gates',async t=>{const {home,root,sha}=repo(t);assert(receiveIdle(home,{cwd:root,conversationId:'fixture'},{},()=>true));const review=agentReview(home,'demo',sha);assert(review.ok);const result=await verifyIdle(home,'demo',sha,review.receipt);assert.equal(result.state,'VERIFIED_LOCAL');assert(!result.cloudAllocation&&!result.delivery&&!result.repairDispatch);assert.equal(agentReview(home,'demo',sha).reason,'ALREADY_CLAIMED');await assert.rejects(verifyIdle(home,'demo',sha,review.receipt));receiveIdle(home,{cwd:root,conversationId:'new-conversation'},{},()=>true);assert.equal(agentReview(home,'demo',sha).reason,'ALREADY_CLAIMED');});
test('mismatched receipt and pre-cancellation do not consume observation',async t=>{const {home,root,sha}=repo(t);receiveIdle(home,{cwd:root,conversationId:'fixture'},{},()=>true);const p=agentReview(home,'demo',sha);await assert.rejects(verifyIdle(home,'demo',sha,'0'.repeat(64)));await assert.rejects(verifyIdle(home,'demo',sha,p.receipt,{signal:AbortSignal.abort()}));assert(agentReview(home,'demo',sha).ok);});
test('legacy pass cannot become verified agent handoff',t=>{const {home,sha}=repo(t);store(home,db=>record(db,'RUN',{id:'old',project:'demo',sha,scope:'local',route:'LOCAL',state:'PASS',stages:[]}));assert.equal(handoff(home,'demo','old').state,'HUMAN_REVIEW');});
test('focused failure cannot authorize repair brief',t=>{const {home,sha}=repo(t);store(home,db=>record(db,'RUN',{id:'old',project:'demo',sha,scope:'focused',route:'LOCAL',state:'FAIL',stages:[{id:'focused',state:'FAIL',failure:'CODE',code:1}]}));const result=handoff(home,'demo','old');assert.equal(result.state,'HUMAN_REVIEW');assert.equal(result.brief,null);});
test('previous accepted Preview 4 identity allows migration only for exact known build',()=>{const instance='11111111-1111-1111-1111-111111111111',v={record:{root:'root',state:'RUNNING',stop:0,beat:now,instance,pid:42,digest:PREVIEW4_DIGEST},identity:{profile:'primary',instance,version:'21.0.0-preview.4',digest:PREVIEW4_DIGEST},profile:'primary',root:'root',alive:true,busy:false,now,currentDigest:'new'};assert.equal(validateMigration(v).version,'21.0.0-preview.4');assert.throws(()=>validateMigration({...v,busy:true}));});
