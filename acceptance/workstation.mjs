import {identity} from '../local/server.mjs';
import {html} from './report.mjs';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readdirSync,writeFileSync,mkdtempSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {RELEASE_VERSION} from '../release-info.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
export function totals(output){
 const result={};
 for(const name of ['tests','pass','fail','skipped','cancelled','todo']){
  const values=[...output.matchAll(new RegExp('^# '+name+' (\\d+)\\s*$','gm'))];
  if(values.length!==1)return null;
  result[name]=Number(values[0][1]);
 }
 if(!result.tests||result.tests!==result.pass+result.fail+result.cancelled+result.skipped+result.todo)return null;
 return result;
}
export function classify(stage,code,counts){
 if(code!==0)return 'failed';
 if(stage!=='tests')return 'passed';
 if(!counts||counts.fail||counts.cancelled)return 'failed';
 return counts.skipped||counts.todo?'incomplete':'passed';
}
export function verify({destination=join(homedir(),'Studio-Colab','verification')}={}){
 mkdirSync(destination,{recursive:true,mode:0o700});
 const folder=mkdtempSync(join(destination,'V'+RELEASE_VERSION+'-'));
 const report={schema:1,manifest:identity().digest,expectedTests:identity().expectedTests,version:RELEASE_VERSION,platform:process.platform,arch:process.arch,node:process.version,
  started:new Date().toISOString(),status:'incomplete',stages:[]};
 const files=readdirSync(join(root,'tests')).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>'tests/'+n);
 const plan=[['inventory',['tools/verify-release.mjs']],['frontend',['tools/build-frontend.mjs','--check']],
  ['tests',['--test','--test-concurrency=1','--test-reporter=tap',...files]],['browser',['acceptance/browser.mjs']]];
 const target=join(folder,'summary.json');
 const save=()=>writeFileSync(target,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 save();
 console.log('Report',target);
 let stop=false;
 for(const [name,args] of plan){
  if(stop){report.stages.push({name,status:'blocked'});continue}
  if(name==='browser'&&process.platform!=='win32'){
   report.stages.push({name,status:'incomplete',reason:'Windows workstation required'});continue;
  }
  console.log('Checking',name);
  const before=Date.now();
  const r=spawnSync(process.execPath,args,{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:16*1024*1024,timeout:name==='tests'?600000:180000});
  const counts=name==='tests'?totals(r.stdout||''):undefined;
  const status=name==='tests'&&counts&&counts.tests!==report.expectedTests?'failed':r.error?'failed':classify(name,r.status,counts);
  const stage={name,status,exit:r.status,durationMs:Date.now()-before,counts};
  if(name==='tests' && status==='failed'){
   const markers=[...new Set((r.stdout||'').match(/STUDIO_LIFECYCLE [a-zA-Z. -]{1,100} \(exit [a-zA-Z0-9-]+\)/g)||[])];
   if(markers.length){stage.lifecycle=markers;for(const marker of markers)console.log(marker)}
  }
  if(r.error)stage.reason=r.error.code||'process error';
  if(status!=='passed'){
   writeFileSync(join(folder,name+'.local.log'),[r.stdout,r.stderr,r.error?.message].filter(Boolean).join('\n'),{mode:0o600});
  }
  report.stages.push(stage);save();
  console.log(name,status,counts||'');
  stop=status==='failed'&&['inventory','frontend'].includes(name);
 }
 report.finished=new Date().toISOString();
 report.status=report.stages.some(s=>s.status==='failed')?'failed':report.stages.every(s=>s.status==='passed')?'passed':'incomplete';
 save();
 const page=join(folder,'report.html');
 writeFileSync(page,html(report),{mode:0o600});
 console.log('Readable report',page);
 console.log('Workstation verification',report.status);
 return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=verify();process.exitCode=r.status==='passed'?0:r.status==='incomplete'?2:1;
}
