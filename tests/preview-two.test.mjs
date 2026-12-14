import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {assessScripts,testSummary,classifyInstallError,readProgress,installationFile} from '../tools/installation.mjs';
import {stopPlan} from '../tools/checkout-upgrade.mjs';
import {classifyError,ERROR_CODES} from '../autopilot/diagnostics.mjs';
const good={profile:'primary',managed:true,safeToStop:true,server:'MATCH',supervisor:'RUNNING',supervisorAlive:true,heartbeatSeconds:1};
const stopped={profile:'secondary',server:'STOPPED',safeToStop:true,supervisorAlive:false};
test('only verified active profiles need migration',()=>assert.deepEqual(stopPlan([good,stopped]),['primary']));
for(const [key,v] of Object.entries({heartbeatSeconds:11,managed:false,safeToStop:false,supervisorAlive:null,server:'CONFLICT',supervisor:'UNKNOWN'})){
 test('migration refuses '+key+' before stopping a peer',()=>assert.throws(()=>stopPlan([good,{...good,profile:'secondary',[key]:v}])));
}
const normal={count:10,marked:[],parseFailures:[],policy:'RemoteSigned',elevated:false};
test('script readiness requires all preconditions',()=>assert.equal(assessScripts(normal).count,10));
for(const [key,value] of Object.entries({count:0,marked:['x.ps1'],parseFailures:['broken.ps1'],policy:'Restricted',elevated:true})){
 test('script preparation blocks '+key,()=>assert.throws(()=>assessScripts({...normal,[key]:value})));
}
const tap='# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
test('acceptance requires complete passing totals',()=>{
 assert(testSummary(tap,2).ok);
 assert(!testSummary(tap+tap,2).ok);
 assert(!testSummary(tap,3).ok);
 assert(!testSummary(tap.replace('skipped 0','skipped 1'),2).ok);
 assert(!testSummary(tap.replace('fail 0','fail 1'),2).ok);
});
test('installer diagnostics distinguish ownership, policy, and disk errors',()=>{
 for(const [text,code] of [['manifest invalid','BUILD_MISMATCH'],['supervisor uncertain','SUPERVISOR'],['ENOSPC','STORAGE_FULL'],['Download marker','SCRIPT_REVIEW'],['rollback unavailable','RECOVERY'],['EPERM','PERMISSION']])assert.equal(classifyInstallError(Error(text)),code);
});
test('state JSON parsing never reports credentials for a local parse error',()=>{
 const error=classifyError(new SyntaxError('private sample is not valid JSON'));
 assert.equal(error.code,ERROR_CODES.STATE_CORRUPT);assert(!error.message.includes('private sample'));
});
test('public installation report omits raw paths and diagnostic text',t=>{
 const d=mkdtempSync(join(tmpdir(),'preview2-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
 writeFileSync(installationFile(d),JSON.stringify({step:'Blocked',detail:'private',at:new Date().toISOString(),checks:[{name:'regression',ok:false,log:'private'}]}));
 assert(!JSON.stringify(readProgress(d)).includes('private'));
});
