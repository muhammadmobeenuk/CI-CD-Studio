// Intentionally separate from the Stop hook and dashboard. Only explicit
// draft requests may write to GitHub. No workflow dispatch or merge endpoint.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {load} from './account.mjs';
import {remote,requireOk,snapshot,Blocked} from './source.mjs';
import {readEvidence} from './history-index.mjs';
import {reusable} from './policy.mjs';
import {verifyRelease} from '../tools/verify-release.mjs';
import {resolveTargetRepo} from './worktrees.mjs';

function request(path,body){
  const args=['api','--hostname','github.com','repos/'+remote+'/'+path];
  if(body)args.push('--method','POST','--input','-');
  return JSON.parse(execFileSync('gh',args,{encoding:'utf8',timeout:30000,
    input:body?JSON.stringify(body):'',stdio:['pipe','pipe','pipe'],maxBuffer:8*1024*1024}));
}
export function prepare(job,base,{api=request,confirm=null,allowWorkflows=false,checkLocal}={}){
  requireOk(['expert','main'].includes(base),'Choose expert or main.');
  requireOk(job && reusable(job,job.evidenceKey) && !job.subset && !job.detached && /^[0-9a-f]{40}$/.test(job.sha),'Requires a recent full PASS.');
  const {branch,sha}=job;
  const release=base==='main';
  requireOk(/^[a-zA-Z0-9][\w./-]{0,200}$/.test(branch) && !branch.includes('..') &&
    (release?branch==='expert':!['main','expert'].includes(branch)), 'Verify a temporary branch for expert, or verify expert for release.');
  const head=release?'release/studio-'+sha.slice(0,16):branch;
  const getSha=name=>api('branches/'+encodeURIComponent(name)).commit.sha;
  const recheck=()=>{
    requireOk(checkLocal()===job.key && getSha(branch)===sha,'Local or remote source moved. Push the reviewed temporary branch separately if needed.');
  };
  recheck();
  const baseSha=getSha(base);
  const existing=api('pulls?state=open&base='+base+'&head='+encodeURIComponent(remote.split('/')[0]+':'+head));
  const pr=existing.find(p=>p.head.repo?.full_name===remote&&p.head.ref===head);
  if(pr) requireOk(pr.head.sha===sha,'Existing PR has moved.');
  const checks=api('commits/'+sha+'/check-runs?per_page=100');
  const result={sha,base,head,baseSha,pr:pr?.html_url||null,checkCount:checks.total_count,
    checks:checks.check_runs.map(c=>({name:c.name,status:c.status,conclusion:c.conclusion})),
    notice:'Informational checks only. Review required checks and approvals on GitHub.'};
  if(pr || !confirm)return result;
  requireOk(confirm===sha && allowWorkflows,'Confirm the full SHA and possible GitHub workflow cost.');
  const diff=api('compare/'+baseSha+'...'+sha+'?per_page=1');
  requireOk(diff.status==='ahead'&&diff.ahead_by>0,'Reconcile the target branch or check for an existing merge.');
  recheck();
  requireOk(getSha(base)===baseSha,'Target moved.');
  if(release){
    const refs=api('git/matching-refs/heads/'+head);
    const found=refs.find(r=>r.ref==='refs/heads/'+head);
    if(!found)api('git/refs',{ref:'refs/heads/'+head,sha});
    requireOk(getSha(head)===sha,'Release branch has a different commit.');
  }
  recheck();
  requireOk(getSha(base)===baseSha && reusable(job,job.evidenceKey),'Target or evidence changed.');
  const created=api('pulls',{head,base,draft:true,title:(release?'Release RepX AI ':'Integrate RepX AI ')+sha.slice(0,12),
    body:['Studio full verification for `'+sha+'`','Vitest '+job.tests.passed+'/'+job.tests.total,
      'Browser '+job.browser.passed+'/'+job.browser.total+' · responsive accepted',
      'Local report `'+job.id+'`','Review the current head, approvals and all required CI before merging.'].join('\n\n')});
  requireOk(created.head.sha===sha && created.base.sha===baseSha,'Draft opened during a branch change. Inspect it on GitHub.');
  return {...result,pr:created.html_url,created:true};
}
async function main([mode,id,base,confirm,flag,...extra]){
  requireOk(/^[a-f0-9-]{36}$/.test(id)&&((mode==='plan'&&!confirm)||(mode==='draft'&&confirm&&flag==='--allow-workflows'&&!extra.length)),
    'Use plan JOB_ID expert|main or draft JOB_ID expert|main FULL_SHA --allow-workflows');
  await verifyRelease();
  const config=load('config.json');
  const raw=load('job-'+id+'.json');
  const job=readEvidence(load,raw?.evidenceKey);
  const hash=createHash('sha256').update(readFileSync(new URL('../RELEASE-MANIFEST.json',import.meta.url))).digest('hex');
  requireOk(job?.id===id && job.manifest===hash && config?.enabled && !load('pending.json') && !load('budget.json')?.failedCleanups?.length,'Missing, superseded or unverified evidence, disabled setup or pending cleanup.');
  const repo=resolveTargetRepo(config,job.worktree).repo;
  const checkLocal=()=>snapshot(repo).key;
  console.log(JSON.stringify(prepare(job,base,{checkLocal,confirm,allowWorkflows:flag==='--allow-workflows'}),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main(process.argv.slice(2)).catch(e=>{
    console.error(e instanceof Blocked?e.message:'Stopped. Check GitHub CLI access, remote branches, repository and Studio evidence before retrying.');
    process.exitCode=1;
  });
}
