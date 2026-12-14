import {inspectReliability,repairLocal} from '../autopilot/reliability.mjs';
import {checkServingBuild} from '../autopilot/build-guard.mjs';
import {health} from '../autopilot/health.mjs';
import {forecast,githubFor,workload,recommend} from '../autopilot/planner.mjs';
import {brief,gpuKey} from '../autopilot/policy.mjs';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  access,
  hasStoredCredentials,
  home as automationHome,
  inspectAccount,
  load,
  save,
  terminateRuntime,
  verifyStoredCredentialsReadable,
} from '../autopilot/account.mjs';
import { clearFailedCleanup, getBudgetSummary } from '../autopilot/budget.mjs';
import { Blocked, ERROR_CODES, StudioError, classifyError, redactSensitive } from '../autopilot/diagnostics.mjs';
import {
  cancelActiveJob,
  compareJobs,
  getJobReport,
  inspectHooks,
  listJobHistory,
  manageHooks,
  resetAutomationState,
  start,
  status as engineStatus,
  updateSettings,
} from '../autopilot/engine.mjs';
import { identify, screenRepository } from '../autopilot/source.mjs';
import { addTrustedWorktree, listRepoWorktrees, removeTrustedWorktree, verifyLinkedWorktree } from '../autopilot/worktrees.mjs';
import { RELEASE_VERSION } from '../release-info.mjs';
import { sample as defaultSampleLoad } from '../scheduler/engine.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';
import { STAGED_SEQUENCE } from '../colab/cloud.mjs';
import { evaluateExecutionRoute } from '../centre/execution-router.mjs';

export const MAX_JSON_BODY_BYTES = 64 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STUDIO_RUNTIME_RE = /^studio-[A-Za-z0-9_.-]{1,120}$/;

export const ALLOWED_AUTOPILOT_POST_PATHS = new Set([
  '/api/autopilot/check',
  '/api/autopilot/cancel',
  '/api/autopilot/colab/test',
  '/api/autopilot/colab/terminate',
  '/api/autopilot/worktrees',
  '/api/autopilot/settings',
  '/api/autopilot/hook',
  '/api/autopilot/reset',
  '/api/autopilot/repair-local',
]);

const FORBIDDEN_KEYS = /^(client_secret|refresh_token|access_token|id_token|proxy_token|connectioninfo|credentials|oauth|x-colab-runtime-proxy-token)$/i;

export function sanitizePayload(value, depth = 0) {
  if (depth > 12 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSensitive(value, 24000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(item => sanitizePayload(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.test(k)) continue;
      if (k.toLowerCase() === 'installed' && v && typeof v === 'object') continue;
      if (k === 'token') continue;
      out[k] = sanitizePayload(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

export function tokensMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    let tooLarge = false;
    const fail = err => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', chunk => {
      if (settled || tooLarge) return;
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        tooLarge = true;
        req.pause();
        fail(Object.assign(Error('Request payload exceeds 64 KiB limit'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled || tooLarge) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (ctype && ctype !== 'application/json') {
        reject(Object.assign(Error('Content-Type must be application/json'), { statusCode: 415 }));
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(Error('JSON body must be an object'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(Error('Invalid JSON request body'), { statusCode: 400 }));
      }
    });
    req.on('error', err => fail(err));
  });
}

function readAccountStamp(homeDir) {
  try {
    const st = statSync(join(homeDir, 'account.json'));
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return 'missing';
  }
}

function safeHookSummary(raw) {
  if (!raw || typeof raw !== 'object') {
    return { status: 'error', installed: false, path: null, command: null, detail: 'Hook inspection unavailable' };
  }
  const hasDuplicates = Array.isArray(raw.otherStudioHooks) && raw.otherStudioHooks.length > 0;
  let status = 'not_installed';
  let detail = 'Stop hook is not registered in hooks.json.';
  if (raw.parseError) {
    status = 'error';
    detail = raw.parseError;
  } else if (hasDuplicates) {
    status = 'duplicate';
    detail = 'Other Studio hooks detected: ' + raw.otherStudioHooks.join(', ');
  } else if (raw.installed && raw.matchesCurrentInstall) {
    status = 'installed';
    detail = 'Stop hook records eligible idle events only. Start cloud checks manually.';
  } else if (raw.installed) {
    status = 'mismatched';
    detail = 'Hook points to a different Studio installation.';
  }
  return {
    status,
    installed: Boolean(raw.installed),
    matchesCurrentInstall: Boolean(raw.matchesCurrentInstall),
    path: raw.hooksPath || null,
    command: raw.actualCommand || raw.expectedCommand || null,
    expectedCommand: raw.expectedCommand || null,
    otherStudioHooks: raw.otherStudioHooks || [],
    detail,
  };
}

function summarizeAuth(st, deps) {
  const conn = st?.connection || null;
  const tier = conn?.subscription?.subscriptionTier || conn?.subscription?.tier || null;
  const shapes = Array.isArray(conn?.shapes) ? conn.shapes : [];
  if (!deps.hasStoredCredentials()) {
    return {
      status: 'missing',
      checkedAt: conn?.checked || null,
      tier,
      shapes,
      message: 'Google credentials not connected. Run setup in CLI.',
    };
  }
  try {
    deps.verifyStoredCredentialsReadable();
    return {
      status: 'connected',
      checkedAt: conn?.checked || null,
      tier,
      shapes,
      message: conn?.checked ? 'Stored OAuth grant verified.' : 'Stored OAuth grant present; run Test Colab to inspect runtime shapes.',
    };
  } catch (err) {
    const classified = classifyError(err, { phase: 'auth' });
    return {
      status: classified.code === ERROR_CODES.EXPIRED_AUTH ? 'expired' : 'error',
      checkedAt: conn?.checked || null,
      tier,
      shapes,
      message: classified.message,
      remediation: classified.remediation,
    };
  }
}

function formatBudgetForUi(summary, config) {
  const b = summary || getBudgetSummary(config);
  return {
    schema: b.schema,
    day: b.day,
    configuredUnits: Number(b.configuredAllowance || 0),
    allocatedUnits: Number(b.estimatedAllocatedTotal || 0),
    remainingAllocation: Number(b.estimatedRemainingAllowance || 0),
    dailyLimit: Number(b.dailyLimitUtc || 0),
    dailyReserved: Number(b.estimatedSpentToday || 0),
    dailyRemaining: Number(b.estimatedRemainingDaily || 0),
    dailyCount: Number(b.runsToday || 0),
    dailyMaxCount: Number(b.maxRunsPerDay || 10),
    ratePerHour: Number(b.ratePerHour || 0),
    activeReservation: b.activeReservation || null,
    activeRuntimes: Array.isArray(b.activeRuntimes) ? b.activeRuntimes : [],
    lastConfirmedShutdown: b.lastConfirmedShutdown || null,
    failedCleanups: Array.isArray(b.failedCleanups) ? b.failedCleanups : [],
    usageBasis: b.usageSource || 'estimated_from_duration',
    providerVerified: Boolean(b.providerBillingAvailable),
    providerBillingAvailable: Boolean(b.providerBillingAvailable),
    confirmedProviderConsumption: b.confirmedProviderConsumption || null,
    estimatedConsumption: b.estimatedConsumption || {
      daily: Number(b.estimatedSpentToday || 0),
      allocatedTotal: Number(b.estimatedAllocatedTotal || 0),
      usageSource: b.usageSource || 'estimated_from_duration',
    },
    unconfirmedSettlement: b.unconfirmedSettlement || { totalUnits: 0, count: 0, items: [] },
    availableConfiguredBudget: b.availableConfiguredBudget || {
      dailyRemaining: Number(b.estimatedRemainingDaily || 0),
      allowanceRemaining: Number(b.estimatedRemainingAllowance || 0),
      dailyCap: Number(b.dailyLimitUtc || 0),
      configuredAllowance: Number(b.configuredAllowance || 0),
    },
    providerEntitlement: b.providerEntitlement || null,
    lifecycleState: b.lifecycleState || 'IDLE',
    failedCleanupsHistory: Array.isArray(b.failedCleanupsHistory) ? b.failedCleanupsHistory : [],
    disclaimer: b.disclaimer || 'Usage is estimated locally from duration.',
  };
}

function normalizeStagesForUi(rawStages, rawSteps, state) {
  if (Array.isArray(rawStages) && rawStages.length) {
    const byName = new Map(rawStages.map(s => [s.name, s]));
    return STAGED_SEQUENCE.map((def, idx) => {
      const found = byName.get(def.name) || rawStages[idx];
      if (!found) {
        return {
          index: idx + 1,
          id: def.id,
          name: def.name,
          label: def.label,
          status: state === 'RUNNING' ? 'pending' : 'not_applicable',
          durationSeconds: null,
          exitCode: null,
          reason: null,
        };
      }
      return {
        index: Number.isSafeInteger(found.order) ? found.order : idx + 1,
        id: found.id || def.id,
        name: found.name || def.name,
        label: found.label || def.label,
        status: String(found.status || 'pending').toLowerCase(),
        durationSeconds: Number.isFinite(found.seconds) ? found.seconds : null,
        exitCode: Number.isInteger(found.exitCode) ? found.exitCode : Number.isInteger(found.code) ? found.code : null,
        reason: found.reason || found.summary || null,
      };
    });
  }
  if (Array.isArray(rawSteps) && rawSteps.length) {
    return rawSteps.map((s, idx) => ({
      index: idx + 1,
      id: s.name,
      name: s.name,
      label: s.name,
      status: s.code === 0 ? 'passed' : 'failed',
      durationSeconds: Number.isFinite(s.seconds) ? s.seconds : null,
      exitCode: Number.isInteger(s.code) ? s.code : null,
      reason: null,
    }));
  }
  return STAGED_SEQUENCE.map((def, idx) => ({
    index: idx + 1,
    id: def.id,
    name: def.name,
    label: def.label,
    status: 'pending',
    durationSeconds: null,
    exitCode: null,
    reason: null,
  }));
}

function formatLogsText(logs) {
  if (typeof logs === 'string') return redactSensitive(logs, 120000);
  if (!Array.isArray(logs) || !logs.length) return '';
  return logs
    .map(entry => {
      if (typeof entry === 'string') return redactSensitive(entry, 1000);
      const ts = entry?.at ? new Date(entry.at).toLocaleTimeString() : '';
      const ph = entry?.phase ? `[${entry.phase}] ` : '';
      return redactSensitive(`${ts ? ts + ' ' : ''}${ph}${entry?.message || ''}`.trim(), 1000);
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeJobForUi(raw, config) {
  if (!raw || typeof raw !== 'object') return null;
  const stages = normalizeStagesForUi(raw.stages, raw.steps, raw.state);
  const completedCount = stages.filter(s => ['passed', 'failed', 'blocked', 'timeout', 'cancelled', 'skipped', 'not_applicable'].includes(s.status)).length;
  const elapsedMs = raw.started
    ? Math.max(0, (raw.finished ? Date.parse(raw.finished) : Date.now()) - Date.parse(raw.started))
    : null;
  const durationSeconds = Number.isFinite(raw.seconds)
    ? raw.seconds
    : Number.isFinite(elapsedMs)
      ? Math.round((elapsedMs / 1000) * 100) / 100
      : null;
  const failures = Array.isArray(raw.failures) ? raw.failures : [];
  const skippedTests = Array.isArray(raw.skippedTests) ? raw.skippedTests : [];
  const filesSet = new Set();
  for (const f of failures) if (f?.file) filesSet.add(f.file);
  for (const s of skippedTests) if (s?.file) filesSet.add(s.file);

  const rate = Number(raw.plan?.rate || config?.rate || 0);
  const estimatedUnits = Number.isFinite(raw.estimatedUnits) ? raw.estimatedUnits : Number.isFinite(durationSeconds) && rate > 0
    ? Math.round((rate * durationSeconds / 3600) * 1e6) / 1e6
    : null;

  return {
    brief:brief(raw),plan:raw.plan,github:raw.github,releaseChecks:raw.releaseChecks,reused:raw.reused===true,
    id: raw.id || null,
    state: raw.state || 'UNKNOWN',
    status: raw.status || '',
    phase: raw.phase || '',
    started: raw.started || null,
    updated: raw.updated || null,
    finished: raw.finished || null,
    elapsedMs,
    durationSeconds,
    branch: raw.branch || null,
    sha: raw.sha || null,
    key: raw.key || null,
    repo: raw.worktree || raw.repo || config?.repo || null,
    profile: raw.profile || raw.target || config?.profile || 'full',
    shape: raw.hardware?.shape || raw.actualShape || raw.plan?.shape || config?.shape || 'SHAPE_HIGHMEM',
    runtimeId: raw.runtime || null,
    workers: raw.hardware?.workers ?? raw.hardware?.adaptiveWorkers ?? null,
    continueOnTestFailure: raw.continueOnTestFailure !== false,
    cancelRequested: Boolean(raw.cancelRequested),
    currentStage: Math.min(13, raw.state === 'RUNNING' ? completedCount + 1 : completedCount),
    totalStages: 13,
    stages,
    logs: formatLogsText(raw.logs),
    tests: raw.tests || null,
    backendTests: raw.backendTests || null,
    browser: raw.browser || null,
    responsive: raw.responsive || null,
    hardware: raw.hardware || null,
    failures,
    failedAssertions: failures,
    skippedTests,
    relevantFiles: [...filesSet],
    delivery: raw.delivery || 'report only',
    estimatedUnits,
    errorCode: raw.errorCode || null,
    category: raw.category || null,
    remediation: raw.remediation || null,
  };
}

function summarizeRunForHistory(row, fullReport, config) {
  const failedStages = Array.isArray(fullReport?.stages)
    ? fullReport.stages.filter(s => ['failed', 'blocked', 'timeout', 'cancelled'].includes(String(s.status).toLowerCase())).map(s => s.name)
    : [];
  const failures = Array.isArray(fullReport?.failures) ? fullReport.failures : [];
  const skippedTests = Array.isArray(fullReport?.skippedTests) ? fullReport.skippedTests : [];
  const durationSeconds = Number.isFinite(row.seconds)
    ? row.seconds
    : row.started && row.finished
      ? Math.max(0, Math.round(((Date.parse(row.finished) - Date.parse(row.started)) / 1000) * 100) / 100)
      : null;
  const rate = Number(fullReport?.plan?.rate || config?.rate || 0);
  const estimatedUnits = Number.isFinite(fullReport?.estimatedUnits) ? fullReport.estimatedUnits : Number.isFinite(durationSeconds) && rate > 0
    ? Math.round((rate * durationSeconds / 3600) * 1e6) / 1e6
    : null;
  return {
    id: row.id,
    state: row.state,
    status: row.status,
    started: row.started,
    finished: row.finished,
    durationSeconds,
    branch: row.branch,
    sha: row.sha,
    profile: row.profile || 'full',
    shape: fullReport?.hardware?.shape || config?.shape || 'SHAPE_HIGHMEM',
    workers: fullReport?.hardware?.workers ?? fullReport?.hardware?.adaptiveWorkers ?? null,
    estimatedUnits,
    tests: row.tests || null,
    failedStages,
    failuresCount: failures.length || row.tests?.failed || 0,
    skippedCount: skippedTests.length || row.tests?.skipped || 0,
    failuresSummary: failures.slice(0, 20).map(f => ({ file: f.file || '', test: f.test || '' })),
  };
}

function formatRepoScreening(screen, repoPath) {
  if (!screen || !screen.exists || !screen.isGitRepo) {
    return {
      ok: false,
      path: repoPath || screen?.repo || null,
      remote: 'muhammadmobeenuk/RepX-AI',
      branch: null,
      sha: null,
      clean: false,
      changedFiles: [],
      untrackedFiles: [],
      archiveEstimateBytes: null,
      archiveLimitBytes: 512 * 1024 * 1024,
      secretScreening: {
        passed: false,
        findings: [],
        summary: screen?.issues?.[0]?.message || 'Repository not configured or missing.',
      },
      error: screen?.issues?.[0]?.message || 'Repository not configured or missing.',
    };
  }
  const findings = [
    ...(screen.sensitiveFiles || []).map(p => ({ path: p, reason: 'Sensitive filename blocked from export' })),
    ...(screen.unsafeEntries || []).map(p => ({ path: p, reason: 'Symlink or submodule blocked from export' })),
  ];
  const blockingIssues = (screen.issues || []).filter(i => i.severity === 'error');
  return {
    ok: Boolean(screen.toplevelMatch && screen.originTrusted && screen.isRepxAi && screen.hasLockfile),
    path: screen.repo,
    remote: 'muhammadmobeenuk/RepX-AI',
    branch: screen.branch || (screen.detached ? 'DETACHED' : null),
    sha: screen.head || null,
    clean: Boolean(screen.clean),
    changedFiles: screen.changedFiles || [],
    untrackedFiles: screen.untrackedFiles || [],
    archiveEstimateBytes: screen.estimatedArchiveBytes ?? null,
    archiveLimitBytes: 512 * 1024 * 1024,
    secretScreening: {
      passed: findings.length === 0 && Boolean(screen.isRepxAi && screen.hasLockfile),
      findings,
      summary: findings.length
        ? `${findings.length} blocked entry/entries detected in HEAD`
        : 'Tracked HEAD passed sensitive-file, symlink, and submodule screening.',
    },
    error: blockingIssues.length ? blockingIssues.map(i => i.message).join(' ') : null,
  };
}

function formatWorktrees(listResult) {
  const list = listResult?.worktrees || [];
  return list.map(w => ({
    path: w.path,
    branch: w.branch || (w.detached ? 'DETACHED' : null),
    sha: w.head || null,
    clean: w.clean === null ? null : Boolean(w.clean),
    trusted: Boolean(w.trusted),
    verified: Boolean(w.readyForCheck || w.readyForBaseline),
    isMain: Boolean(w.isPrimary),
    error: w.prunable ? 'Worktree directory is prunable/missing.' : null,
  }));
}

function createErrorResponse(err) {
  if (err?.statusCode) {
    return { status: err.statusCode, body: { ok: false, error: redactSensitive(err.message, 400) } };
  }
  if (err instanceof StudioError) {
    const status = err.code === ERROR_CODES.CONCURRENT_JOB ? 409
      : err.code === ERROR_CODES.EXPIRED_AUTH || err.code === ERROR_CODES.MISSING_CREDENTIALS ? 401
      : err.code === ERROR_CODES.UNTRUSTED_REPO || err.code === ERROR_CODES.MISSING_REPO || err.code === ERROR_CODES.DIRTY_TREE ? 400
      : err.code === ERROR_CODES.INFRASTRUCTURE_ERROR ? 502
      : 400;
    return {
      status,
      body: {
        ok: false,
        code: err.code,
        category: err.category,
        verdict: err.verdict,
        error: err.message,
        remediation: err.remediation,
      },
    };
  }
  if (err instanceof Blocked) {
    return { status: 400, body: { ok: false, error: redactSensitive(err.message, 400) } };
  }
  const classified = classifyError(err);
  return {
    status: classified.verdict === 'INFRASTRUCTURE_ERROR' ? 502 : 400,
    body: {
      ok: false,
      code: classified.code,
      error: classified.message,
      remediation: classified.remediation,
    },
  };
}

export function createDashboardApiHandler(deps = {}) {
  const api = {
    status: deps.status || engineStatus,
    reliability:deps.reliability||inspectReliability,
    repairLocal:deps.repairLocal||repairLocal,
    start: deps.start || start,
    cancelActiveJob: deps.cancelActiveJob || cancelActiveJob,
    getJobReport: deps.getJobReport || getJobReport,
    listJobHistory: deps.listJobHistory || listJobHistory,
    compareJobs: deps.compareJobs || compareJobs,
    inspectHooks: deps.inspectHooks || inspectHooks,
    manageHooks: deps.manageHooks || manageHooks,
    updateSettings: deps.updateSettings || updateSettings,
    resetAutomationState: deps.resetAutomationState || resetAutomationState,
    access: deps.access || access,
    inspectAccount: deps.inspectAccount || inspectAccount,
    terminateRuntime: deps.terminateRuntime || terminateRuntime,
    hasStoredCredentials: deps.hasStoredCredentials || hasStoredCredentials,
    verifyStoredCredentialsReadable: deps.verifyStoredCredentialsReadable || verifyStoredCredentialsReadable,
    isDefaultAuthHelpers: !deps.hasStoredCredentials && !deps.verifyStoredCredentialsReadable,
    automationHome: deps.automationHome || process.env.REPX_AUTOMATION_HOME || automationHome,
    load: deps.load || load,
    save: deps.save || save,
    screenRepository: deps.screenRepository || screenRepository,
    identify: deps.identify || identify,
    hasCustomRepoInspect: Boolean(deps.screenRepository),
    listRepoWorktrees: deps.listRepoWorktrees || listRepoWorktrees,
    verifyLinkedWorktree: deps.verifyLinkedWorktree || verifyLinkedWorktree,
    addTrustedWorktree: deps.addTrustedWorktree || addTrustedWorktree,
    removeTrustedWorktree: deps.removeTrustedWorktree || removeTrustedWorktree,
    getBudgetSummary: deps.getBudgetSummary || getBudgetSummary,
    clearFailedCleanup: deps.clearFailedCleanup || clearFailedCleanup,
    verifyRelease: deps.verifyRelease || verifyRelease,
    queueSnapshot: deps.queueSnapshot || (() => ({ active: 0, waiting: 0, jobs: [] })),
    sampleLoad: deps.sampleLoad || (async () => null),
    isDefaultSampleLoad: !deps.sampleLoad || deps.sampleLoad === defaultSampleLoad,
    identity: deps.identity || (() => ({ version: RELEASE_VERSION, expectedTests: 0, digest: '' })),
    csrfToken: deps.csrfToken,
  };

  async function readLocalQueueSummary() {
    try {
      const q = api.queueSnapshot();
      const resource = await api.sampleLoad();
      return {
        available: true,
        active: q?.active || 0,
        waiting: q?.waiting || 0,
        jobs: Array.isArray(q?.jobs) ? q.jobs : [],
        resource: resource || null,
        error: null,
      };
    } catch {
      return { available: false, active: 0, waiting: 0, jobs: [], resource: null, error: 'Host telemetry unavailable' };
    }
  }

  async function buildColabPayload(live = false) {
    let gpuOptions=[];
    const st = api.status();
    const auth = summarizeAuth(st, api);
    const budget = formatBudgetForUi(st.budget, st);
    let runtimes = [];
    let liveError = null;
    let tier = auth.tier;
    let shapes = auth.shapes;
    let checkedAt = auth.checkedAt;

    if (live) {
      try {
        const token = await api.access();
        const acct = await api.inspectAccount(token);
        gpuOptions=(acct.specs||[]).filter(s=>s.eligible===true).map(s=>gpuKey(s.key)).filter(Boolean);
        checkedAt = acct.checked || new Date().toISOString();
        tier = acct.subscription?.subscriptionTier || acct.subscription?.tier || tier;
        shapes = Array.isArray(acct.cpuShapes) ? acct.cpuShapes.map(s => s.shape) : shapes;
        runtimes = (acct.runtimes || []).map(rt => ({
          id: rt.id,
          name: rt.name,
          variant: rt.runtimeSpec?.variant || null,
          shape: rt.runtimeSpec?.shape || null,
          accelerator: rt.runtimeSpec?.accelerator || null,
          state: rt.state || null,
          studioOwned: Boolean(rt.isStudioManaged),
          protected: !rt.isStudioManaged,
          createTime: rt.createTime || null,
          expireTime: rt.expireTime || null,
        }));
        auth.status = 'connected';
        auth.message = 'Live Colab inventory refreshed.';
      } catch (err) {
        const classified = classifyError(err, { phase: 'auth' });
        liveError = `${classified.message} ${classified.remediation}`.trim();
        if (classified.code === ERROR_CODES.EXPIRED_AUTH || classified.code === ERROR_CODES.MISSING_CREDENTIALS) {
          auth.status = classified.code === ERROR_CODES.MISSING_CREDENTIALS ? 'missing' : 'expired';
        }
      }
    }

    return sanitizePayload({
      ok: true,
      live,gpuOptions,
      suggestion:recommend(gpuOptions,live && workload(st.repo)?.gpu),
      connection: {
        status: auth.status,
        checkedAt,
        tier,
        shapes,
        error: auth.status === 'connected' ? null : auth.message,
      },
      budget,
      runtimes,
      liveError,
      pending: st.pending || null,
    });
  }

  async function buildSettingsPayload() {
    const st = api.status();
    const hookRaw = st.hooks || api.inspectHooks();
    const pkg = api.identity();
    let manifest;
    try {
      const vr = await api.verifyRelease();
      manifest = {
        verified: true,
        version: vr.version || pkg.version,
        files: vr.files,
        digest: pkg.digest,
        error: null,
      };
    } catch (err) {
      manifest = {
        verified: false,
        version: pkg.version,
        files: 0,
        digest: pkg.digest,
        error: redactSensitive(err?.message || 'Release manifest check failed', 300),
      };
    }
    return sanitizePayload({
      ok: true,
      config: {
        enabled: Boolean(st.enabled),
        repo: st.repo || '',
        profile: st.profile || 'full',
        units: st.units ?? null,
        rate: st.rate ?? null,
        daily: st.daily ?? null,
        maxMinutes: st.maxMinutes ?? 60,
        timeoutMinutes: st.maxMinutes ?? 60,
        githubGuard:st.githubGuard===true,releaseChecks:st.releaseChecks===true,
        compute:st.compute,autoWorkers:st.autoWorkers,workerLimit:st.workerLimit,reuse:st.reuse,
        shape: st.shape || 'SHAPE_HIGHMEM',
        continueOnTestFailure: st.continueOnTestFailure !== false,
        allowStandardFallback: st.allowStandardFallback !== false,
        push: 'off',
        pushLocked: true,
      },
      hooks: safeHookSummary(hookRaw),
      forecast:st.budget?forecast(st,st.budget,api.listJobHistory(50)):null,
      workload:workload(st.repo),
      manifest,
    });
  }

  let overviewCache = null;
  const OVERVIEW_CACHE_TTL_MS = 5000;

  function readOverviewRepoFast(repoPath) {
    if (!repoPath) return formatRepoScreening(null, null);
    if (api.hasCustomRepoInspect) {
      return formatRepoScreening(api.screenRepository(repoPath), repoPath);
    }
    try {
      const idInfo = api.identify(repoPath);
      const tokens = idInfo.status ? idInfo.status.split('\0').filter(Boolean) : [];
      let changedCount = 0;
      let untrackedCount = 0;
      for (let i = 0; i < tokens.length; i++) {
        const rec = tokens[i];
        if (rec.startsWith('??')) untrackedCount++;
        else {
          changedCount++;
          if (rec[0] === 'R' || rec[0] === 'C') i++;
        }
      }
      return {
        ok: true,
        path: repoPath,
        remote: 'muhammadmobeenuk/RepX-AI',
        branch: idInfo.branch || (idInfo.detached ? 'DETACHED' : null),
        sha: idInfo.head || null,
        clean: changedCount === 0 && untrackedCount === 0,
        changedFiles: [],
        untrackedFiles: [],
        changedCount,
        untrackedCount,
        archiveEstimateBytes: null,
        archiveLimitBytes: 512 * 1024 * 1024,
        secretScreening: { passed: true, findings: [], summary: 'Run full check in Repository tab' },
        error: null,
      };
    } catch (err) {
      const classified = classifyError(err, { phase: 'repo' });
      return formatRepoScreening({ exists: false, isGitRepo: false, issues: [{ message: classified.message }] }, repoPath);
    }
  }

  return async function handleDashboardApi(req, res, urlObj, send) {
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/api/session') {
      return send(200, {
        ok: true,
        version: api.identity().version,
        repository: 'muhammadmobeenuk/RepX-AI',
        csrfToken: api.csrfToken,
        readOnlyRemote: true,
        autoPushPolicy: 'off',
      });
    }

    if (!pathname.startsWith('/api/autopilot/')) return false;

    if (req.method === 'POST') {
      if (!ALLOWED_AUTOPILOT_POST_PATHS.has(pathname)) {
        send(405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      if (!tokensMatch(String(req.headers['x-repx-csrf'] || ''), api.csrfToken)) {
        send(403, { ok: false, error: 'Invalid or missing CSRF token' });
        return true;
      }
    } else if (req.method !== 'GET') {
      send(405, { ok: false, error: 'Method not allowed' });
      return true;
    }

    try {
      if(req.method==='GET'&&pathname==='/api/autopilot/reliability'){
        const report=api.reliability(api.automationHome);
        try{const rel=await verifyRelease();report.checks.push({name:'Package integrity',state:'OK',detail:`${rel.files} files verified`})}
        catch{report.ok=false;report.localRepair.available=false;report.checks.push({name:'Package integrity',state:'BLOCKED',detail:'Source manifest differs. Close and update Studio before repair.'})}
        send(200,sanitizePayload(report));return true;
      }
      if (req.method === 'GET' && pathname === '/api/autopilot/overview') {
        const st = api.status();
        const hook = safeHookSummary(st.hooks || api.inspectHooks());
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const nowMs = Date.now();
        const canUseCache = !api.hasCustomRepoInspect && api.isDefaultSampleLoad;
        const accountStamp = api.isDefaultAuthHelpers ? readAccountStamp(api.automationHome) : null;
        const connChecked = st.connection?.checked || null;
        let auth;
        let repoInfo;
        let wtList;
        let localQueue;
        if (canUseCache && !forceRefresh && overviewCache && overviewCache.repo === (st.repo || null) && nowMs - overviewCache.at < OVERVIEW_CACHE_TTL_MS) {
          repoInfo = overviewCache.repoInfo;
          wtList = overviewCache.wtList;
          localQueue = overviewCache.localQueue;
          if (api.isDefaultAuthHelpers && overviewCache.auth && overviewCache.authAccountStamp === accountStamp && overviewCache.connChecked === connChecked) {
            auth = overviewCache.auth;
          } else {
            auth = summarizeAuth(st, api);
            if (api.isDefaultAuthHelpers) {
              overviewCache.auth = auth;
              overviewCache.authAccountStamp = accountStamp;
              overviewCache.connChecked = connChecked;
            }
          }
        } else {
          const localQueuePromise = readLocalQueueSummary();
          auth = summarizeAuth(st, api);
          repoInfo = readOverviewRepoFast(st.repo);
          wtList = st.repo ? formatWorktrees(api.listRepoWorktrees(st, { fast: true })) : [];
          localQueue = await localQueuePromise;
          if (canUseCache) {
            overviewCache = {
              repo: st.repo || null,
              at: Date.now(),
              repoInfo,
              wtList,
              localQueue,
              ...(api.isDefaultAuthHelpers ? { auth, authAccountStamp: accountStamp, connChecked } : {}),
            };
          }
        }
        const budget = formatBudgetForUi(st.budget, st);
        const latestNormalized = normalizeJobForUi(st.latest, st);
        const activeJob = st.active || st.latest?.state === 'RUNNING' ? latestNormalized : null;
        send(200, sanitizePayload({
          ok: true,
          timestamp: new Date().toISOString(),
          health:health(st.latest,st.owner,st.active,st.pending,st.budget?.activeReservation,Date.now(),st.cancellation),
          efficiency:st.efficiency,accountProfile:st.accountProfile,archiveBytes:st.latest?.archiveBytes,
          automation: {
            enabled: Boolean(st.enabled),
            active: Boolean(st.active),
            pending: st.pending || null,
            push: 'off',
            profile: st.profile || 'full',
            repo: st.repo || '',
            githubGuard:st.githubGuard===true,releaseChecks:st.releaseChecks===true,
        compute:st.compute,autoWorkers:st.autoWorkers,workerLimit:st.workerLimit,reuse:st.reuse,maxMinutes:st.maxMinutes,rate:st.rate,
            shape: st.shape || 'SHAPE_HIGHMEM',
          },
          auth,
          hook,
          repo: repoInfo,
          worktrees: wtList,
          budget,
          latest: latestNormalized,
          activeJob,
          localQueue,
        }));
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/autopilot/live') {
        const st = api.status();
        const job = normalizeJobForUi(st.latest, st);
        const isRunning = Boolean(st.active || st.latest?.state === 'RUNNING');
        send(200, sanitizePayload({
          ok: true,
          health:health(st.latest,st.owner,st.active,st.pending,st.budget?.activeReservation,Date.now(),st.cancellation),
          telemetry:{stage:st.latest?.stageNo,retries:st.latest?.retries,version:st.latest?.ownerVersion,
            checkpoints:st.latest?.checkpoints?.map(({stageId,state,at,attempt,result,source})=>({stageId,state,at,attempt,result,source})),
            pulse:st.latest?.pulse,samples:st.latest?.samples?.slice(-100),updated:st.latest?.updated},
          active: isRunning,
          cancellable: Boolean(isRunning && !st.latest?.cancelRequested && st.cancellation?.jobId!==st.latest?.id),
          pending: st.pending || null,
          job,
        }));
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/autopilot/history') {
        const st = api.status();
        const rawLimit = Number(urlObj.searchParams.get('limit') || 50);
        const limit = Number.isSafeInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 200 ? rawLimit : 50;
        const rows = api.listJobHistory(limit);
        if(urlObj.searchParams.get('compact')==='1'){
          const runs=rows.map(({id,state,started,finished,sha,branch,profile,seconds})=>({id,state,started,finished,sha,branch,profile,durationSeconds:seconds}));
          send(200,sanitizePayload({ok:true,runs}));
          return true;
        }
        const verdictCounts = {};
        const stageFailureCounts = {};
        const shapesUsed = {};
        let durSum = 0;
        let durCount = 0;
        let peakDur = null;
        let totalEstUnits = 0;

        const runs = rows.map(row => {
          let full = null;
          try { full = api.getJobReport(row.id); } catch { full = null; }
          const item = summarizeRunForHistory(row, full, st);
          verdictCounts[item.state] = (verdictCounts[item.state] || 0) + 1;
          for (const fsName of item.failedStages) {
            stageFailureCounts[fsName] = (stageFailureCounts[fsName] || 0) + 1;
          }
          if (item.shape) shapesUsed[item.shape] = (shapesUsed[item.shape] || 0) + 1;
          if (Number.isFinite(item.durationSeconds)) {
            durSum += item.durationSeconds;
            durCount++;
            peakDur = peakDur === null ? item.durationSeconds : Math.max(peakDur, item.durationSeconds);
          }
          if (Number.isFinite(item.estimatedUnits)) totalEstUnits += item.estimatedUnits;
          return item;
        });

        let localSummary = { available: false, active: 0, waiting: 0, recentCount: 0, passed: 0, failed: 0, avgMs: null };
        try {
          const q = api.queueSnapshot();
          const jobs = Array.isArray(q?.jobs) ? q.jobs : [];
          const durs = jobs.filter(j => j.started && j.finished).map(j => j.finished - j.started);
          localSummary = {
            available: true,
            active: q?.active || 0,
            waiting: q?.waiting || 0,
            recentCount: jobs.length,
            passed: jobs.filter(j => j.state === 'passed').length,
            failed: jobs.filter(j => ['failed', 'stale', 'incomplete', 'interrupted'].includes(j.state)).length,
            avgMs: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null,
          };
        } catch {
          // Local queue optional
        }

        const budgetInfo = formatBudgetForUi(st.budget, st);
        send(200, sanitizePayload({
          ok: true,
          runs,
          analytics: {
            totalRuns: runs.length,
            verdictCounts,
            stageFailureCounts,
            avgDurationSeconds: durCount ? Math.round((durSum / durCount) * 100) / 100 : null,
            peakDurationSeconds: peakDur,
            totalEstimatedUnits: Math.round(totalEstUnits * 1e6) / 1e6,
            budgetAllocatedUnits: budgetInfo.allocatedUnits,
            budgetConfiguredUnits: budgetInfo.configuredUnits,
            shapesUsed,
            localSummary,
          },
        }));
        return true;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/autopilot/job/')) {
        const id = pathname.slice('/api/autopilot/job/'.length);
        if (!UUID_RE.test(id)) {
          send(400, { ok: false, error: 'Invalid job UUID.' });
          return true;
        }
        const st = api.status();
        let raw;
        try {
          raw = api.getJobReport(id);
        } catch (err) {
          if (err instanceof SyntaxError) {
            send(422, { ok: false, error: 'Stored job report is corrupted and cannot be parsed.' });
            return true;
          }
          throw err;
        }
        if (!raw) {
          send(404, { ok: false, error: 'Job report not found.' });
          return true;
        }
        send(200, sanitizePayload({ ok: true, report: normalizeJobForUi(raw, st) }));
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/autopilot/compare') {
        const a = String(urlObj.searchParams.get('a') || '');
        const b = String(urlObj.searchParams.get('b') || '');
        if (!UUID_RE.test(a) || !UUID_RE.test(b) || a === b) {
          send(400, { ok: false, error: 'Supply two distinct valid job UUIDs (a and b).' });
          return true;
        }
        const comparison = api.compareJobs(a, b);
        send(200, sanitizePayload({ ok: true, comparison }));
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/autopilot/repo') {
        const st = api.status();
        const screen = st.repo ? api.screenRepository(st.repo) : null;
        const primary = formatRepoScreening(screen, st.repo);
        const worktrees = st.repo ? formatWorktrees(api.listRepoWorktrees(st)) : [];
        send(200, sanitizePayload({ ok: true, primary, worktrees }));
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/autopilot/colab') {
        const live = urlObj.searchParams.get('live') === '1';
        send(200, await buildColabPayload(live));
        return true;
      }

      if(req.method==='GET' && pathname==='/api/autopilot/github-readiness'){
        const source=workload(api.status().repo);
        if(!source){send(409,{ok:false,error:'Select a trusted RepX AI checkout first.'});return true;}
        try{send(200,{ok:true,...await githubFor(source.sha)})}
        catch{send(503,{ok:false,error:'Cannot read GitHub Actions. Check GitHub CLI authentication and workflow access.'})}
        return true;
      }
      if(req.method==='GET' && pathname==='/api/autopilot/forecast'){
        const st=api.status(), params=urlObj.searchParams;
        const c={...st};
        for(const key of ['daily','rate','units','maxMinutes'])c[key]=Number(params.get(key));
        c.compute=params.get('compute');
        c.profile=params.get('profile');
        c.releaseChecks=c.profile==='full'&&params.get('releaseChecks')==='true';
        const gpu=params.get('gpu')||'';
        if(/^SHAPE_(STANDARD|HIGHMEM)\/[a-zA-Z0-9_.-]{1,64}$/.test(gpu))[c.shapeOverride,c.accelerator]=gpu.split('/');
        send(200,{ok:true,forecast:forecast(c,st.budget,api.listJobHistory(50))});
        return true;
      }
      if (req.method === 'GET' && pathname === '/api/autopilot/settings') {
        send(200, await buildSettingsPayload());
        return true;
      }
      if (req.method === 'GET' && pathname === '/api/autopilot/routing') {
        const st = api.status();
        const auth = summarizeAuth(st, api);
        const budgetSummary = formatBudgetForUi(st.budget, st);
        const hostLoad = await api.sampleLoad().catch(() => null);
        const pref = urlObj.searchParams.get('preference') || 'auto';
        const prof = urlObj.searchParams.get('profileId') || 'repx-ai';
        const authRemote = urlObj.searchParams.get('authorizedRemote') === '1';
        const route = evaluateExecutionRoute({
          repoPath: st.repo || null,
          repository: 'muhammadmobeenuk/RepX-AI',
          profileId: prof,
          preference: pref,
          hostLoad,
          activeLocalRuns: st.active ? 1 : 0,
          vmProbe: null,
          colabStatus: { connected: auth.status === 'connected', shapes: auth.shapes || [], reason: auth.message },
          budgetSummary: { estimatedRemainingDaily: budgetSummary.dailyRemaining, estimatedRemainingAllowance: budgetSummary.remainingAllocation },
          authorizedRemote: authRemote,
        });
        send(200, sanitizePayload({ ok: true, ...route }));
        return true;
      }

      // POST handlers
      overviewCache = null;
      const body = await readJsonBody(req);

      if (pathname === '/api/autopilot/check') {
        const opts = {};
        if(body.fresh===true)opts.fresh=true;
        if(body.compute==='gpu')Object.assign(opts,{compute:'gpu',gpuKey:body.gpuKey,confirmGpu:body.confirmGpu===true,gpuRate:body.gpuRate});
        if (typeof body.worktree === 'string' && body.worktree.trim()) opts.worktree = body.worktree.trim();
        if (typeof body.profile === 'string' && ['quick', 'standard', 'full'].includes(body.profile)) {
          opts.profile = body.profile;
        }
        if (body.continueOnTestFailure !== undefined) {
          opts.continueOnTestFailure = Boolean(body.continueOnTestFailure);
        }

        const runPromise = api.start(null, true, opts);
        let settledEarly = null;
        let earlyError = null;
        const wrapped = runPromise.then(
          res => { settledEarly = res; return res; },
          err => { earlyError = err; throw err; }
        );
        wrapped.catch(() => {});

        await new Promise(resolve => setTimeout(resolve, 250));
        if (earlyError) throw earlyError;
        if (settledEarly) {
          send(202, sanitizePayload({
            ok: true,
            started: true,
            finished: true,
            reused:settledEarly.reused===true,
            jobId: settledEarly.id || null,
            state: settledEarly.state || 'FINISHED',
          }));
          return true;
        }
        const st = api.status();
        send(202, sanitizePayload({
          ok: true,
          started: true,
          finished: false,
          jobId: st.latest?.id || null,
          state: 'RUNNING',
        }));
        return true;
      }

      if(pathname==='/api/autopilot/repair-local'){
        if(body.confirm!==true){send(400,{ok:false,error:'Confirm the local-only repair.'});return true;}
        await verifyRelease();await checkServingBuild();
        const result=api.repairLocal(api.automationHome,Date.now(),{confirmLegacy:body.confirmLegacy===true});send(200,sanitizePayload({ok:true,...result}));return true;
      }
      if (pathname === '/api/autopilot/cancel') {
        const st = api.status();
        if (!st.active && st.latest?.state !== 'RUNNING') {
          send(409, { ok: false, error: 'No active verification job is running.' });
          return true;
        }
        if(body.jobId&&body.jobId!==st.latest?.id){
          send(409,{ok:false,error:'The verification changed. Refresh before cancelling.'});return true;
        }
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Cancelled from local dashboard';
        const result = api.cancelActiveJob(reason);
        send(200, sanitizePayload({ ok: true, ...result }));
        return true;
      }

      if (pathname === '/api/autopilot/colab/test') {
        const payload = await buildColabPayload(true);
        if (payload.liveError) {
          send(payload.connection.status === 'expired' || payload.connection.status === 'missing' ? 401 : 502, {
            ok: false,
            error: payload.liveError,
            ...payload,
          });
          return true;
        }
        send(200, payload);
        return true;
      }

      if (pathname === '/api/autopilot/colab/terminate') {
        const runtimeId = typeof body.runtimeId === 'string' ? body.runtimeId.trim() : '';
        const confirm = typeof body.confirm === 'string' ? body.confirm.trim() : '';
        if (!STUDIO_RUNTIME_RE.test(runtimeId)) {
          send(403, { ok: false, error: 'Refused: only Studio-managed studio-* runtimes may be terminated.' });
          return true;
        }
        if (confirm !== runtimeId) {
          send(400, { ok: false, error: 'Confirmation must match the exact studio-* runtime ID.' });
          return true;
        }
        const token = await api.access();
        const result = await api.terminateRuntime(runtimeId, token);
        const st = api.status();
        if (st.pending?.runtime === runtimeId) {
          api.save('pending.json', null);
        }
        try { api.clearFailedCleanup(runtimeId); } catch {}
        send(200, sanitizePayload({ ok: true, ...result }));
        return true;
      }

      if (pathname === '/api/autopilot/worktrees') {
        const action = body.action;
        const targetPath = typeof body.path === 'string' ? body.path.trim() : '';
        if (!['add', 'remove', 'check'].includes(action) || !targetPath) {
          send(400, { ok: false, error: 'Provide action (add, remove, or check) and a valid path.' });
          return true;
        }
        if (action === 'add') {
          const added = api.addTrustedWorktree(targetPath, { allowDetached: Boolean(body.allowDetached ?? true) });
          send(200, sanitizePayload({ ok: true, action, added: added.added, trustedWorktrees: added.trustedWorktrees }));
          return true;
        }
        if (action === 'remove') {
          const removed = api.removeTrustedWorktree(targetPath);
          send(200, sanitizePayload({ ok: true, action, removed: removed.removed, path: removed.path, trustedWorktrees: removed.trustedWorktrees }));
          return true;
        }
        const st = api.status();
        const verified = api.verifyLinkedWorktree(st.repo, targetPath, { allowDetached: Boolean(body.allowDetached ?? true) });
        send(200, sanitizePayload({ ok: true, action, verified }));
        return true;
      }

      if (pathname === '/api/autopilot/settings') {
        if (body.push !== undefined && body.push !== 'off') {
          send(403, { ok: false, error: 'GitHub auto-push cannot be enabled from the local dashboard.' });
          return true;
        }
        const patch = { ...body };
        if (patch.timeoutMinutes !== undefined && patch.maxMinutes === undefined) {
          patch.maxMinutes = patch.timeoutMinutes;
        }
        delete patch.timeoutMinutes;
        delete patch.push;
        api.updateSettings(patch);
        send(200, await buildSettingsPayload());
        return true;
      }

      if (pathname === '/api/autopilot/hook') {
        if (!['install', 'remove'].includes(body.action)) {
          send(400, { ok: false, error: 'Action must be install or remove.' });
          return true;
        }
        if(body.previousCommand!==undefined){
          const current=safeHookSummary(api.inspectHooks());
          if(current.status!=='mismatched'||current.command!==body.previousCommand||body.confirm!==true){
            send(409,{ok:false,error:'Refresh and review the outdated hook first.'});return true;
          }
          api.manageHooks(body.action==='install',current.command);
        }else api.manageHooks(body.action === 'install');
        send(200, await buildSettingsPayload());
        return true;
      }

      if (pathname === '/api/autopilot/reset') {
        if (body.confirm !== 'RESET') {
          send(400, { ok: false, error: 'Confirm lock reset by sending confirm: "RESET".' });
          return true;
        }
        const result = api.resetAutomationState({ confirm: 'RESET' });
        send(200, sanitizePayload({ ok: true, ...result }));
        return true;
      }

      send(404, { ok: false, error: 'Unknown resource' });
      return true;
    } catch (err) {
      const resp = createErrorResponse(err);
      send(resp.status, sanitizePayload(resp.body));
      return true;
    }
  };
}
