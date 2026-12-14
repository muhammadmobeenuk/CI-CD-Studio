import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register as registerCentreProject } from '../centre/projects.mjs';
import { home as automationHome } from '../autopilot/account.mjs';
import { formatRepairPrompt } from '../antigravity-adapter.mjs';

const DEFAULT_ORCH_PORT = Number(process.env.REPX_ORCHESTRATION_PORT || process.env.STUDIO_ORCHESTRATION_PORT || 8798);
const DEFAULT_DASH_PORT = Number(process.env.REPX_DASHBOARD_PORT || 8795);

function parseFlags(args) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      pos.push(a);
    }
  }
  return { flags, pos };
}

function gitRead(repoPath, args) {
  const safeDir = path.resolve(repoPath).replace(/\\/g, '/');
  return execFileSync('git', ['-c', `safe.directory=${safeDir}`, '-C', repoPath, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 8000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function apiGet(port, pathname) {
  const origin = `http://127.0.0.1:${port}`;
  const res = await fetch(`${origin}${pathname}`, {
    headers: { 'X-RepX-Monitor': '1', Origin: origin },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(Error(data.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

async function apiPost(port, pathname, body, token) {
  const origin = `http://127.0.0.1:${port}`;
  const res = await fetch(`${origin}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-RepX-Monitor': '1',
      'X-RepX-Orchestration-Token': token,
      Origin: origin,
    },
    body: JSON.stringify(body || {}),
    redirect: 'error',
    signal: AbortSignal.timeout(600000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(Error(data.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

export function classifyTaskRevision(task, headSha, latestVal) {
  if (!task) return 'NEW_TASK';
  if (task.state === 'RECOVERY_REQUIRED') return 'RECOVERY_REQUIRED';
  if (task.state === 'VALIDATING') return 'RUNNING_VALIDATION';
  if (task.state === 'EVIDENCE_STALE') return 'STALE_EVIDENCE';
  if (headSha && task.currentSha && headSha !== task.currentSha) return 'CORRECTED_REVISION';
  if (latestVal && latestVal.commitSha === task.currentSha) {
    if (latestVal.status === 'PASS') return 'COMPLETED_VALIDATION';
    if (['FAIL', 'TIMED_OUT', 'BLOCKED'].includes(latestVal.status)) return 'FAILED_VALIDATION';
  }
  if (['FAILED', 'TIMED_OUT', 'BLOCKED'].includes(task.state)) return 'FAILED_VALIDATION';
  if (['AWAITING_APPROVAL', 'APPROVED', 'DELIVERY_AUTHORIZED', 'COMPLETE'].includes(task.state)) return 'COMPLETED_VALIDATION';
  return 'EXISTING_MATCHING_TASK';
}

export async function runAgentCli(argv = process.argv.slice(2)) {
  const { flags, pos } = parseFlags(argv);
  const cmd = pos[0] || 'health';
  const orchPort = Number(flags.port || DEFAULT_ORCH_PORT);
  const dashPort = Number(flags['dashboard-port'] || DEFAULT_DASH_PORT);

  if (cmd === 'health') {
    const probe = async (port, pathname) => {
      try {
        const d = await apiGet(port, pathname);
        return { online: true, port, ...d };
      } catch (e) {
        return { online: false, port, error: e.message };
      }
    };
    const [orch, dash, legacy] = await Promise.all([
      probe(orchPort, '/api/health'),
      probe(dashPort, '/api/package'),
      probe(8787, '/api/health'),
    ]);
    let profiles = [];
    if (orch.online) {
      try { profiles = (await apiGet(orchPort, '/api/validation/profiles')).profiles || []; } catch {}
    }
    return {
      ok: orch.online || dash.online,
      orchestration: orch,
      dashboard: dash,
      legacy8787: legacy,
      profiles: profiles.map(p => ({ id: p.id, repository: p.repository, releaseEligible: p.releaseEligible, gates: p.gates?.length || 0 })),
    };
  }

  if (cmd === 'register') {
    const id = pos[1];
    const repoPath = pos[2];
    const deps = pos.slice(3);
    if (!id || !repoPath) throw Error('Use: register <projectId> <repoPath> [upstreamId...]');
    return registerCentreProject(automationHome, id, repoPath, deps);
  }

  if (cmd === 'route') {
    const repoPath = flags.path ? path.resolve(String(flags.path)) : process.cwd();
    const profileId = String(flags.profile || 'ci-cd-studio');
    const preference = String(flags.prefer || 'auto');
    const qs = new URLSearchParams({ repoPath, profileId, preference });
    if (flags['authorized-remote']) qs.set('authorizedRemote', '1');
    return apiGet(orchPort, `/api/orchestration/routing?${qs.toString()}`);
  }

  // Acquire session token in memory only (never printed)
  const state = await apiGet(orchPort, pos[1] && cmd !== 'bind' ? `/api/orchestration/state?taskId=${encodeURIComponent(pos[1])}` : '/api/orchestration/state');
  const token = state.token;
  if (!token) throw Error('Orchestration session token unavailable');

  if (cmd === 'bind') {
    const repoPath = path.resolve(String(flags.path || process.cwd()));
    if (!existsSync(repoPath)) throw Error(`Repository path does not exist: ${repoPath}`);
    const profileId = String(flags.profile || 'ci-cd-studio');
    const branch = typeof flags.branch === 'string' ? flags.branch : gitRead(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const sha = typeof flags.sha === 'string' ? flags.sha : gitRead(repoPath, ['rev-parse', 'HEAD']);
    const clean = gitRead(repoPath, ['status', '--porcelain']) === '';
    const existing = (state.tasks || []).find(t =>
      path.resolve(t.repoPath).toLowerCase() === repoPath.toLowerCase() &&
      t.gateProfileId === profileId &&
      !['COMPLETE', 'CANCELLED'].includes(t.state)
    );
    if (existing) {
      const taskState = await apiGet(orchPort, `/api/orchestration/state?taskId=${encodeURIComponent(existing.taskId)}`);
      const latestVal = (taskState.validations || [])[0] || null;
      const classification = classifyTaskRevision(existing, sha, latestVal);
      return {
        classification,
        clean,
        headSha: sha,
        branch,
        task: existing,
        latestValidationId: latestVal?.validationId || null,
        latestValidationStatus: latestVal?.status || null,
        recommendedNextAction: taskState.recommendedNextAction,
      };
    }
    const created = await apiPost(orchPort, '/api/orchestration/tasks', {
      title: typeof flags.title === 'string' ? flags.title : `${path.basename(repoPath)} (${profileId})`,
      objective: typeof flags.objective === 'string' ? flags.objective : 'Independent revision-bound verification',
      repoPath,
      branch,
      commitSha: sha,
      gateProfileId: profileId,
      conversationId: typeof flags.conversation === 'string' ? flags.conversation : null,
      startImplementing: true,
    }, token);
    return {
      classification: 'NEW_TASK',
      clean,
      headSha: sha,
      branch,
      task: created.task,
      recommendedNextAction: 'Run handoff when ready for validation.',
    };
  }

  if (cmd === 'handoff') {
    const taskId = pos[1];
    if (!taskId) throw Error('Use: handoff <taskId> [--sha <sha>] [--use-head] [--reason <r>]');
    const res = await apiPost(orchPort, '/api/orchestration/handoff', {
      taskId,
      commitSha: typeof flags.sha === 'string' ? flags.sha : undefined,
      useHead: flags['use-head'] === true || (!flags.sha),
      reason: typeof flags.reason === 'string' ? flags.reason : 'Canonical studio-agent handoff',
    }, token);
    return { task: res.task };
  }

  if (cmd === 'validate') {
    const taskId = pos[1];
    if (!taskId) throw Error('Use: validate <taskId> [--mode auto|isolated_vm|trusted_local] [--trust-local] [--wait] [--force]');
    const mode = String(flags.mode || 'auto');
    if (mode === 'colab') {
      throw Error('Use "node autopilot/cli.mjs check" for explicit Google Colab CPU execution (requires separate account & budget setup).');
    }
    const res = await apiPost(orchPort, '/api/orchestration/validate', {
      taskId,
      executionMode: mode,
      trustedLocalExecution: flags['trust-local'] === true || mode === 'trusted_local',
      wait: false,
      force: flags.force === true,
    }, token);
    const targetVid = res?.validation?.validationId || res?.validationId;
    if (flags.wait === true && targetVid) {
      const deadline = Date.now() + 30 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 500));
        const st = await apiGet(orchPort, `/api/orchestration/state?taskId=${encodeURIComponent(taskId)}`);
        const latestVal = (st.validations || []).find(v => v.validationId === targetVid) || (st.validations || [])[0];
        if (latestVal && latestVal.status !== 'RUNNING') {
          const latestTask = (st.tasks || []).find(t => t.taskId === taskId) || res.task;
          return { ...res, task: latestTask, validation: latestVal };
        }
      }
      throw Error(`Timed out waiting for validation ${targetVid} to complete`);
    }
    return res;
  }

  if (cmd === 'status') {
    const taskId = pos[1] || state.selectedTaskId;
    const taskState = taskId && taskId !== state.selectedTaskId
      ? await apiGet(orchPort, `/api/orchestration/state?taskId=${encodeURIComponent(taskId)}`)
      : state;
    const task = (taskState.tasks || []).find(t => t.taskId === taskId) || null;
    const latestVal = (taskState.validations || [])[0] || null;
    let headSha = null;
    if (task?.repoPath && existsSync(task.repoPath)) {
      try { headSha = gitRead(task.repoPath, ['rev-parse', 'HEAD']); } catch {}
    }
    return {
      selectedTaskId: task?.taskId || null,
      classification: classifyTaskRevision(task, headSha, latestVal),
      task,
      recommendedNextAction: taskState.recommendedNextAction,
      activeValidationDiagnostics: taskState.activeValidationDiagnostics || [],
      latestValidation: latestVal ? {
        validationId: latestVal.validationId,
        status: latestVal.status,
        commitSha: latestVal.commitSha,
        executionMode: latestVal.executionMode,
        gateSummary: latestVal.gateSummary,
        testSummary: latestVal.testSummary,
        cleanupStatus: latestVal.cleanupStatus,
        durationMs: latestVal.durationMs,
      } : null,
    };
  }

  if (cmd === 'result') {
    const taskId = pos[1] || state.selectedTaskId;
    if (!taskId) throw Error('No taskId provided or selected.');
    const taskState = await apiGet(orchPort, `/api/orchestration/state?taskId=${encodeURIComponent(taskId)}`);
    const val = flags.validation
      ? (taskState.validations || []).find(v => v.validationId === flags.validation)
      : (taskState.validations || [])[0];
    if (!val) throw Error(`No validation run found for task ${taskId}`);
    return {
      taskId,
      validationId: val.validationId,
      repository: val.repository,
      commitSha: val.commitSha,
      executionMode: val.executionMode,
      status: val.status,
      releaseEligible: val.releaseEligible,
      evidenceDigest: val.evidenceDigest,
      gateConfigDigest: val.gateConfigDigest,
      durationMs: val.durationMs,
      cleanupStatus: val.cleanupStatus,
      gateSummary: val.gateSummary,
      testSummary: val.testSummary,
      logDir: val.logDir || null,
      gates: (val.gates || []).map(g => ({
        gateId: g.gateId,
        gateName: g.gateName,
        required: g.required,
        status: g.status,
        exitCode: g.exitCode,
        durationMs: g.durationMs,
        failureClass: g.failureClass,
        testSummary: g.testSummary || null,
        logPath: g.logPath || null,
        ...(flags.full ? { outputExcerpt: g.outputExcerpt, failingAssertions: g.failingAssertions, affectedFiles: g.affectedFiles } : {}),
      })),
    };
  }

  if (cmd === 'failures') {
    const taskId = pos[1] || state.selectedTaskId;
    if (!taskId) throw Error('No taskId provided or selected.');
    const taskState = await apiGet(orchPort, `/api/orchestration/state?taskId=${encodeURIComponent(taskId)}`);
    const val = flags.validation
      ? (taskState.validations || []).find(v => v.validationId === flags.validation)
      : (taskState.validations || [])[0];
    if (!val) throw Error(`No validation run found for task ${taskId}`);
    const failedGates = (val.gates || []).filter(g => g.status !== 'PASS' && !(g.required === false && g.status === 'NOT_SUPPORTED'));
    const repairPackages = taskState.repairPackages || [];
    const task = (taskState.tasks || []).find(t => t.taskId === taskId) || null;
    let latestRepairPrompt = null;
    let repairPromptMode = 'none';
    if (repairPackages[0]) {
      latestRepairPrompt = formatRepairPrompt(repairPackages[0]);
      repairPromptMode = 'authorized';
    } else if (failedGates.length > 0) {
      const affectedFiles = [...new Set(failedGates.flatMap(g => g.affectedFiles || []))];
      const relevantErrors = failedGates.flatMap(g => {
        const assertions = (g.failingAssertions || [])
          .map(a => [a.file, a.test, a.message].filter(Boolean).join(' | '))
          .filter(Boolean);
        if (assertions.length) return assertions;
        return String(g.outputExcerpt || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(-3);
      }).slice(0, 6);
      latestRepairPrompt = formatRepairPrompt({
        taskId,
        attemptId: val.attemptId || null,
        revisionSha: val.commitSha,
        taskObjective: task?.objective || '',
        failureClass: failedGates[0].failureClass || 'unknown',
        repeatedFailureCount: 0,
        escalated: false,
        failedGates,
        affectedFiles,
        testIdentifiers: [],
        relevantErrors,
      });
      repairPromptMode = 'preview';
    }
    return {
      taskId,
      validationId: val.validationId,
      commitSha: val.commitSha,
      status: val.status,
      failedGates: failedGates.map(g => ({
        gateId: g.gateId,
        gateName: g.gateName,
        required: g.required,
        status: g.status,
        exitCode: g.exitCode,
        failureClass: g.failureClass,
        affectedFiles: g.affectedFiles || [],
        failingAssertions: g.failingAssertions || [],
        testSummary: g.testSummary || null,
        logPath: g.logPath || null,
        outputExcerpt: g.outputExcerpt,
      })),
      latestRepairPrompt,
      repairPromptMode,
    };
  }

  if (cmd === 'rebind') {
    const taskId = pos[1];
    if (!taskId) throw Error('Use: rebind <taskId> [--sha <sha>] [--use-head] [--profile <id>] [--branch <b>] [--reason <r>]');
    return apiPost(orchPort, '/api/orchestration/rebind', {
      taskId,
      commitSha: typeof flags.sha === 'string' ? flags.sha : undefined,
      useHead: flags['use-head'] === true || (!flags.sha),
      gateProfileId: typeof flags.profile === 'string' ? flags.profile : undefined,
      branch: typeof flags.branch === 'string' ? flags.branch : undefined,
      reason: typeof flags.reason === 'string' ? flags.reason : 'Rebound via studio-agent CLI',
    }, token);
  }

  if (cmd === 'cancel') {
    const taskId = pos[1];
    if (!taskId) throw Error('Use: cancel <taskId> [--reason <r>]');
    return apiPost(orchPort, '/api/orchestration/cancel', {
      taskId,
      reason: typeof flags.reason === 'string' ? flags.reason : 'Cancelled via studio-agent CLI',
    }, token);
  }

  if (cmd === 'recover') {
    const taskId = pos[1];
    const toState = String(flags.to || 'FAILED').toUpperCase();
    if (!taskId) throw Error('Use: recover <taskId> --to <IDLE|HANDOFF|FAILED|CANCELLED> [--reason <r>]');
    return apiPost(orchPort, '/api/orchestration/recover', {
      taskId,
      targetState: toState,
      reason: typeof flags.reason === 'string' ? flags.reason : `Recovered via studio-agent CLI -> ${toState}`,
    }, token);
  }

  throw Error(`Unknown studio-agent command: ${cmd}. Supported: health, register, route, bind, handoff, validate, status, result, failures, rebind, cancel, recover.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runAgentCli()
    .then(res => console.log(JSON.stringify(res, null, 2)))
    .catch(err => {
      console.error(JSON.stringify({ ok: false, error: err.message, status: err.status || null }));
      process.exitCode = 1;
    });
}
