import {parseState} from './state-io.mjs';
import {inspectReliability,repairLocal} from './reliability.mjs';
import {checkServingBuild} from './build-guard.mjs';
import {brief} from './policy.mjs';
import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { access, connect, home, inspectAccount, load, RUNTIME_VERIFICATION_OUTCOMES, save, terminateRuntime, verifyRuntimeTermination, verifyStoredCredentialsReadable } from './account.mjs';
import { Blocked, identify, requireOk, screenRepository } from './source.mjs';
import { addTrustedWorktree, listRepoWorktrees, removeTrustedWorktree } from './worktrees.mjs';
import { clearFailedCleanup, getBudgetSummary, reconcileRuntimeCleanup, reserve } from './budget.mjs';
import { classifyError, ERROR_CODES, redactSensitive, StudioError, validateCredentialFile, VERDICTS } from './diagnostics.mjs';
import {
  resetAutomationState,
  cancelActiveJob,
  compareJobs,
  getJobReport,
  inspectHooks,
  listJobHistory,
  manageHooks,
  reply,
  start,
  status,
} from './engine.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';

export function parseCheckArgs(args) {
  const opts = {
    worktree: null,
    profile: null,
    continueOnTestFailure: undefined,
    allowDetached: false,
    baseRef: null,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--worktree' && args[i + 1]) opts.worktree = args[++i];
    else if (a.startsWith('--worktree=')) opts.worktree = a.slice(11);
    else if (a === '--profile' && args[i + 1]) opts.profile = args[++i];
    else if (a.startsWith('--profile=')) opts.profile = a.slice(10);
    else if (a === '--continue-on-test-failure') opts.continueOnTestFailure = true;
    else if (a === '--no-continue-on-test-failure') opts.continueOnTestFailure = false;
    else if (a === '--fresh') opts.fresh=true;
    else if (a === '--allow-detached') opts.allowDetached = true;
    else if (a === '--base' && args[i + 1]) opts.baseRef = args[++i];
    else if (a.startsWith('--base=')) opts.baseRef = a.slice(7);
    else throw new Blocked('Unknown check option: ' + a);
  }
  if (opts.profile !== null && !['quick', 'standard', 'full'].includes(opts.profile)) {
    throw new Blocked('Invalid profile. Use quick, standard, or full.');
  }
  return opts;
}

async function setupWizard(mode) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, d = '') => (await rl.question(q + (d ? ' [' + d + ']' : '') + ': ')).trim().replace(/^"|"$/g, '') || d;
  try {
    if (mode === 'reset') {
      requireOk(
        (await ask('Only after checking no Studio job is running and any stranded runtime has been stopped, type RESET')) === 'RESET',
        'Cancelled'
      );
      resetAutomationState({confirm:'RESET'});
      console.log('Reset complete.');
      return;
    }
    if (mode === 'push') {
      const c = load('config.json');
      requireOk(c?.enabled, 'Connect first.');
      c.push='off';
      console.log('V19 verification is report only. Use the separate GitHub draft command for reviewed delivery.');
      save('config.json', c);
      console.log('Delivery:', c.push);
      return;
    }

    await verifyRelease();
    console.log('RepX Studio | Connect Google and Antigravity\nOne trusted checkout only. Never paste access tokens.');
    requireOk(!existsSync(join(home, 'running')), 'Wait for the current job before reconnecting.');

    const repo = realpathSync(await ask('RepX AI repository', 'D:\\WorkStation\\RepX-AI'));
    const { branch, head } = identify(repo, { requireBranch: true });
    const file = await ask('Path to your downloaded Google Desktop OAuth client JSON (outside both folders)');
    validateCredentialFile(file, { forbiddenRoots: [repo] });

    const units = Number(await ask('Remaining Colab units to allocate for this setup'));
    const rate = Number(await ask('Estimated units per hour for the chosen CPU'));
    const daily = Number(await ask('Daily reservation limit in units, UTC', '0.5'));
    const shape = (await ask('CPU shape HIGH or STANDARD', 'HIGH')).toUpperCase() === 'HIGH' ? 'SHAPE_HIGHMEM' : 'SHAPE_STANDARD';
    const allowFallbackInput = (await ask('Allow automatic SHAPE_STANDARD fallback if HIGHMEM is unavailable? yes/no', 'yes')).toLowerCase();
    const allowStandardFallback = allowFallbackInput !== 'no' && allowFallbackInput !== 'n' && allowFallbackInput !== 'false';

    const c = {
      enabled: true,
      allocation: randomUUID(),
      repo,
      trustedWorktrees: [],
      baseline: branch + ':' + head,
      units,
      rate,
      daily,
      shape,
      allowStandardFallback,
      profile: 'full',
      continueOnTestFailure: true,
      maxMinutes: 60,
      runtime: 'auto',
      push: 'off',
    };
    reserve({...c,reserveMinutes:c.maxMinutes}, null, new Date().toISOString().slice(0, 10));

    const hook=inspectHooks();
    requireOk(!hook.parseError && !hook.otherStudioHooks?.length && (!hook.installed||hook.matchesCurrentInstall),
      'Resolve older or duplicate hooks in their original installation before setup.');
    const automatic=process.env.REPX_STUDIO_PROFILE?'MANUAL':(await ask('Type AUTO to journal idle events only at Antigravity Stop, or MANUAL for explicit checks','MANUAL')).toUpperCase();
    requireOk(['AUTO','MANUAL'].includes(automatic),'Choose AUTO or MANUAL.');
    console.log('Checks send the entire committed RepX archive to Google, execute npm scripts on a new runtime and remove it. Review tracked secrets first. No auto-push. Estimates cannot cap Google billing.');
    if(hook.installed && automatic==='MANUAL')console.log('Manual setup removes this installation’s Stop hook.');
    requireOk((await ask('Type CONNECT to authorize this workflow')) === 'CONNECT', 'Cancelled');

    const specs = await connect(file, { forbiddenRoots: [repo] });
    requireOk(
      specs.some(x => x.shape === shape) || (allowStandardFallback && specs.some(x => x.shape === 'SHAPE_STANDARD')),
      'CPU unavailable. Choose an eligible shape in setup.'
    );
    if(automatic==='AUTO'||hook.installed)manageHooks(automatic==='AUTO');
    save('config.json', c);
    save('latest.json', null);
    console.log('Connected. Restart Antigravity or open a new conversation. Use Check now to verify the current clean commit.');
  } finally {
    rl.close();
  }
}

async function runDoctor(args) {
  const live = args.includes('--live');
  const checks = [];
  let healthy = true;

  try {
    const rel = await verifyRelease();
    checks.push({ name: 'release_manifest', ok: true, detail: `Verified ${rel.files} files (V${rel.version})` });
  } catch (err) {
    healthy = false;
    checks.push({ name: 'release_manifest', ok: false, detail: redactSensitive(err?.message, 250) });
  }

  const reliability=inspectReliability();
  checks.push({name:'local_reliability',ok:reliability.ok&&!reliability.localRepair.available,detail:reliability.checks.filter(x=>['BLOCKED','REPAIRABLE'].includes(x.state)).map(x=>x.name+': '+x.detail).join('; ')||'Local state inspection completed'});
  try{const build=await checkServingBuild();checks.push({name:'serving_build',ok:true,detail:build.state})}catch(e){checks.push({name:'serving_build',ok:false,detail:e.message})}
  if(!reliability.ok)return {ok:false,checks,reliability};
  const config = load('config.json');
  checks.push({ name: 'config', ok: Boolean(config?.enabled), detail: config?.enabled ? `Enabled for ${config.repo}` : 'Not connected' });

  if (config?.repo) {
    const repoScreen = screenRepository(config.repo);
    checks.push({
      name: 'repository',
      ok: repoScreen.readyForCheck || repoScreen.originTrusted,
      detail: repoScreen.clean ? `Clean (${repoScreen.branch || 'detached'} @ ${repoScreen.head?.slice(0, 10)})` : repoScreen.issues.map(i => i.message).join('; '),
    });
    const wt = listRepoWorktrees(config);
    checks.push({
      name: 'worktrees',
      ok: !wt.error,
      detail: `${wt.worktrees.length} worktree(s), ${wt.trustedWorktrees.length} trusted linked worktree(s)`,
    });
  }

  try {
    const cred = verifyStoredCredentialsReadable();
    checks.push({ name: 'google_credentials', ok: true, detail: 'Encrypted credentials readable' });
  } catch (err) {
    healthy = false;
    checks.push({ name: 'google_credentials', ok: false, detail: redactSensitive(err?.message, 250) });
  }

  const hooks = inspectHooks();
  checks.push({
    name: 'antigravity_hook',
    ok: !hooks.parseError && !hooks.otherStudioHooks?.length && (!hooks.installed || hooks.matchesCurrentInstall),
    detail: hooks.installed ? (hooks.matchesCurrentInstall ? 'Installed and matches current CLI path' : 'Installed for a different Studio path') : 'Manual mode. No Stop hook installed.',
  });

  const budget = getBudgetSummary(config);
  const pending = load('pending.json');
  const lockActive = existsSync(join(home, 'running'));
  const owner=load('running/owner.json'),latest=load('latest.json');
  const ageMs=Date.now()-Date.parse(owner?.at);
  const tracked=lockActive&&latest?.state==='RUNNING'&&owner?.id===latest.id&&ageMs>=0&&ageMs<35000;
  const {localLease}=await import('./admission.mjs');
  const localBusy=localLease(home);
  const hasCleanupIssue=Boolean(localBusy||budget.failedCleanups.length||(!tracked&&(pending||budget.activeReservation||budget.activeRuntimes.length||lockActive)));
  if (hasCleanupIssue) healthy = false;
  checks.push({
    name: 'runtime_cleanup_and_budget',
    ok: !hasCleanupIssue,
    detail: hasCleanupIssue
      ? `Review runtime and owner: lock=${lockActive}, localLease=${localBusy}, reservation=${Boolean(budget.activeReservation)}, runtimes=${budget.activeRuntimes.length}, pending=${pending?.runtime || 'none'}, failedCleanups=${budget.failedCleanups.length}`
      : `Clean (${budget.estimatedSpentToday}/${budget.dailyLimitUtc} daily UTC units estimated, activeLock=${lockActive})`,
  });

  let liveAccount = null;
  if (live) {
    try {
      const token = await access();
      liveAccount = await inspectAccount(token);
      checks.push({
        name: 'colab_live_account',
        ok: liveAccount.cpuShapes.length > 0,
        detail: `${liveAccount.cpuShapes.map(s => s.shape).join(', ') || 'no CPU'}; runtimes: ${liveAccount.studioRuntimes.length} studio, ${liveAccount.userRuntimes.length} user`,
      });
    } catch (err) {
      healthy = false;
      checks.push({ name: 'colab_live_account', ok: false, detail: redactSensitive(err?.message, 250) });
    }
  }

  return { ok: healthy&&checks.every(c=>c.ok), checks, reliability, ...(liveAccount ? { account: liveAccount } : {}) };
}

async function handleWorktrees(args) {
  const sub = args[0] || 'list';
  if (sub === 'list') return listRepoWorktrees();
  if (sub === 'add') {
    const target = args.slice(1).find(x => !x.startsWith('--'));
    requireOk(Boolean(target), 'Supply worktree path: worktrees add <path> [--allow-detached]');
    const allowDetached = args.includes('--allow-detached');
    return addTrustedWorktree(target, { allowDetached });
  }
  if (sub === 'remove') {
    const target = args.slice(1).find(x => !x.startsWith('--'));
    requireOk(Boolean(target), 'Supply worktree path: worktrees remove <path>');
    return removeTrustedWorktree(target);
  }
  throw new Blocked('Unknown worktrees subcommand. Use list, add <path>, or remove <path>.');
}

export async function main(argv = process.argv.slice(2)) {
  const mode = argv[0] || 'status';
  const rest = argv.slice(1);

  if (mode === 'hook') {
    let payload;
    try {
      payload = parseState(readFileSync(0, 'utf8'),'Hook payload');
    } catch {
      console.log('{"decision":"stop"}');
      return;
    }
    try{
      const {receiveIdle}=await import('../centre/control.mjs');
      const {accepts}=await import('./engine.mjs');
      receiveIdle(home,payload,load('config.json'),accepts);
    }catch{ /* Preserve the IDE stop decision even if the local audit is unavailable. */ }
    // An idle IDE event cannot grant approval for a cloud allocation.
    console.log(JSON.stringify({decision:'stop'}));return;

  }

  if (mode === 'disconnect') {
    const c = load('config.json');
    if (c) save('config.json', { ...c, enabled: false, push: 'off' });
    rmSync(join(home, 'account.json'), { force: true });
    rmSync(join(home, 'connection.json'), { force: true });
    manageHooks(false);
    console.log('Local automation disabled. Revoke Google access in your Google account if no longer needed.');
    return;
  }

  if (['setup', 'push', 'reset'].includes(mode)) {
    return setupWizard(mode);
  }

  let result;
  if(mode==='brief'){
    const record=getJobReport(rest[0]);
    requireOk(record,'Unknown verification ID.');
    console.log(brief(record));
    return;
  }
  if (mode === 'report') {
    const id = rest.find(x => !x.startsWith('--'));
    const asMd = rest.includes('--md');
    result = getJobReport(id, { markdown: asMd });
    requireOk(result !== null, 'Report not found: ' + id);
    if (asMd) {
      console.log(result.markdown);
      return;
    }
  } else if (mode === 'compare') {
    const ids = rest.filter(x => !x.startsWith('--'));
    result = compareJobs(ids[0], ids[1]);
  } else if (mode === 'history') {
    const limIdx = rest.indexOf('--limit');
    const limit = limIdx >= 0 ? Number(rest[limIdx + 1]) : 50;
    result = listJobHistory(limit);
  } else if (mode === 'check') {
    const opts = parseCheckArgs(rest.filter(x=>x!=='--brief'));
    result = await start(null, true, opts);
    if (result?.state !== VERDICTS.PASS) process.exitCode = 1;
    if(rest.includes('--brief')){console.log(brief(result));return}
  } else if (mode === 'cancel') {
    result = cancelActiveJob(rest.join(' ') || 'Cancelled from CLI');
  } else if (mode === 'cleanup') {
    const runtimeId = rest.find(x => !x.startsWith('--'));
    requireOk(Boolean(runtimeId), 'Supply studio-* runtimeId to clean up.');
    const token = await access();
    result = await terminateRuntime(runtimeId, token);
    if (result.verified) {
      const idOnly = result.runtimeId;
      const pending = load('pending.json');
      if (pending?.runtime === idOnly || pending?.runtime === result.name) save('pending.json', null);
      reconcileRuntimeCleanup(idOnly, { outcome: result.outcome || RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED, reconciledBy: 'cli-cleanup', jobId: pending?.jobId || null });
    }
  } else if (mode === 'reconcile') {
    const runtimeId = rest.find(x => !x.startsWith('--'));
    requireOk(Boolean(runtimeId), 'Supply studio-* runtimeId to reconcile.');
    const idOnly = String(runtimeId).replace(/^runtimes\//, '').trim();
    requireOk(idOnly.startsWith('studio-'), 'Refusing to reconcile non-studio runtime: ' + idOnly);
    const token = await access();
    const verification = await verifyRuntimeTermination(idOnly, token);
    if (verification.outcome !== RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED) {
      throw new Blocked(`Cannot reconcile runtime ${idOnly}: ${verification.outcome} (${verification.reason})`);
    }
    const pending = load('pending.json');
    const jobId = pending?.runtime === idOnly || pending?.name === verification.name ? pending?.jobId : null;
    if (pending?.runtime === idOnly || pending?.name === verification.name) {
      save('pending.json', null);
    }
    const reconciled = reconcileRuntimeCleanup(idOnly, {
      outcome: verification.outcome,
      reconciledBy: 'cli-reconcile',
      jobId,
    });
    result = {
      reconciled: true,
      alreadyReconciled: reconciled.alreadyReconciled,
      runtimeId: idOnly,
      name: verification.name,
      outcome: verification.outcome,
      verification,
      settlementDelta: reconciled.settlementDelta ?? 0,
    };
  } else if(mode==='reliability'){
    result=inspectReliability();
  } else if(mode==='repair-local'){
    await verifyRelease();await checkServingBuild();result=repairLocal(home,Date.now(),{confirmLegacy:rest.includes('--confirm-legacy-stopped')});
  } else if (mode === 'doctor') {
    result = await runDoctor(rest);
    if (!result.ok) process.exitCode = 1;
  } else if (mode === 'worktrees') {
    result = await handleWorktrees(rest);
  } else if (mode === 'hook-status') {
    result = inspectHooks();
  } else if (mode === 'hook-install') {
    result = manageHooks(true);
  } else if (mode === 'hook-remove') {
    result = manageHooks(false);
  } else if (mode === 'status') {
    result = status();
  } else {
    throw new Blocked('Unknown command: ' + mode);
  }

  console.log(JSON.stringify(result, null, 2));
}

const isEntry =
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (isEntry) {
  const mode = process.argv[2] || 'status';
  main().catch(e => {
    const classified = e instanceof StudioError ? e : classifyError(e);
    const message = e instanceof Blocked ? redactSensitive(e.message, 500) : classified.remediation || 'Check Studio setup, repository path, Google access and permissions.';
    if (mode === 'hook') {
      console.log(JSON.stringify({ decision: 'continue', reason: 'Studio could not verify this task. ' + message + ' Do not push.' }));
    } else {
      console.error(message);
      process.exitCode = 2;
    }
  });
}
