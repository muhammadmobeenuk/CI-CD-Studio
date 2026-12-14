// Read-only recovery review; no provider calls, no execution or release authorization.
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {getBudgetSummary} from '../autopilot/budget.mjs';
import {forecast} from '../autopilot/planner.mjs';
import {routeVerification} from '../autopilot/execution-routing.mjs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {profileBusy} from '../autopilot/admission.mjs';
import {ownerAlive,readState} from '../autopilot/state-io.mjs';
import {readExecutionJournal,recoveryAdvice} from '../autopilot/execution-journal.mjs';
export function executionReview(p){const job=readState(join(p.home,'latest.json'));const owner=readState(join(p.home,'running','owner.json'));const identity=owner?.id===job?.id&&owner?.pid===job?.ownerPid?ownerAlive(owner?.pid):null;const busy=profileBusy(p.home)||existsSync(join(profileLayout('primary').home,'checkout-upgrade.json'));const advice=recoveryAdvice(job,identity,busy);let journal={state:'NO_JOB',events:[]};if(job?.id)try{journal=readExecutionJournal(p.home,job.id)}catch{journal={state:'UNAVAILABLE',events:[]}}const c=readState(join(p.home,'config.json'));const budget=c&&existsSync(join(p.home,'budget.json'))?forecast({...c,profile:c.profile||'full'},getBudgetSummary(c,{homeDir:p.home})):null;const routing=routeVerification({configured:c?.enabled,busy,scope:c?.profile||'full',budget,localReady:null});return {profile:p.name,routing,budgetForecast:budget,job:job?.id??null,verdict:job?.state??null,advice,journal,authorization:false};}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{console.log(JSON.stringify(executionReview(profileLayout(process.argv[2]||'primary')),null,2))}catch(e){console.error('Recovery review unavailable: '+e.message);process.exitCode=1}}
