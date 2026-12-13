import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES, StudioError, redactSensitive } from './diagnostics.mjs';

export const BUDGET_SCHEMA = 2;
export const USAGE_SOURCE = 'estimated_from_duration';
export const MAX_BUDGET_ENTRIES = 100;
export const MAX_DAILY_RUNS = 10;

export function defaultAutomationHome() {
  return process.env.REPX_AUTOMATION_HOME || join(process.env.LOCALAPPDATA || homedir(), 'RepX-Studio-Automation');
}

const roundUnits = n => Math.max(0, Math.round(n * 1e6) / 1e6);
const utcDay = () => new Date().toISOString().slice(0, 10);

/**
 * Pure reservation function compatible with tests/autopilot.test.mjs and Schema 2 ledgers.
 * @param {object} c
 * @param {object|null} ledger
 * @param {string} day
 */
export function reserve(c, ledger, day) {
  const sameDay = ledger?.day === day;
  const spent = sameDay ? ledger.spent : 0;
  const count = sameDay ? ledger.count : 0;
  if (
    !c ||
    ![c.rate, c.daily, c.units].every(n => Number.isFinite(n) && n > 0) ||
    !Number.isFinite(spent) ||
    spent < 0 ||
    !Number.isSafeInteger(count) ||
    count < 0
  ) {
    throw new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET, 'Check the unit budget.');
  }
  const minutes = c.reserveMinutes ?? 15;
  if (!Number.isSafeInteger(minutes) || minutes<1 || minutes>180) throw new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET,'Invalid runtime duration.');
  const allowance = Math.ceil(c.rate * minutes / 60 * 1.2 * 1e6) / 1e6;
  const sameAllocation = ledger && ledger.allocation === c.allocation;
  const allocated = sameAllocation ? (ledger.allocated ?? 0) : 0;
  if (!Number.isFinite(allocated) || allocated < 0 || allocated + allowance > c.units) {
    throw new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET, 'Setup allowance exhausted. Review the real balance before reconnecting.');
  }
  if (count >= MAX_DAILY_RUNS || spent + allowance > c.daily || allowance > c.units) {
    throw new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET, 'Daily reservation limit reached or balance too low.');
  }
  return {
    ...(ledger && typeof ledger === 'object' ? {
      schema: BUDGET_SCHEMA,
      activeReservation: ledger.activeReservation ?? null,
      activeRuntimes: Array.isArray(ledger.activeRuntimes) ? ledger.activeRuntimes : [],
      lastConfirmedShutdown: ledger.lastConfirmedShutdown ?? null,
      failedCleanups: Array.isArray(ledger.failedCleanups) ? ledger.failedCleanups : [],
      entries: Array.isArray(ledger.entries) ? ledger.entries.slice(-MAX_BUDGET_ENTRIES) : [],
    } : {}),
    schema: BUDGET_SCHEMA,
    day,
    spent: roundUnits(spent + allowance),
    count: count + 1,
    allocation: c.allocation,
    allocated: roundUnits(allocated + allowance),
    configuredAllowance: c.units,
    dailyLimitUtc: c.daily,
    ratePerHour: c.rate,
    usageSource: USAGE_SOURCE,
  };
}

export function createEmptyLedger(config = {}, day = utcDay()) {
  return {
    schema: BUDGET_SCHEMA,
    allocation: config?.allocation || null,
    day,
    configuredAllowance: Number.isFinite(config?.units) ? config.units : 0,
    dailyLimitUtc: Number.isFinite(config?.daily) ? config.daily : 0,
    ratePerHour: Number.isFinite(config?.rate) ? config.rate : 0,
    allocated: 0,
    spent: 0,
    count: 0,
    usageSource: USAGE_SOURCE,
    activeReservation: null,
    activeRuntimes: [],
    lastConfirmedShutdown: null,
    failedCleanups: [],
    entries: [],
  };
}

export function normalizeLedger(raw, config = {}, day = utcDay()) {
  const base = createEmptyLedger(config, day);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const sameAlloc = !config?.allocation || raw.allocation === config.allocation;
  const sameDay = raw.day === day;
  const spent = sameDay && Number.isFinite(raw.spent) && raw.spent >= 0 ? roundUnits(raw.spent) : 0;
  const count = sameDay && Number.isSafeInteger(raw.count) && raw.count >= 0 ? raw.count : 0;
  const allocated = sameAlloc && Number.isFinite(raw.allocated) && raw.allocated >= 0 ? roundUnits(raw.allocated) : 0;

  return {
    schema: BUDGET_SCHEMA,
    allocation: config?.allocation ?? raw.allocation ?? null,
    day,
    configuredAllowance: Number.isFinite(config?.units) ? config.units : (Number.isFinite(raw.configuredAllowance) ? raw.configuredAllowance : 0),
    dailyLimitUtc: Number.isFinite(config?.daily) ? config.daily : (Number.isFinite(raw.dailyLimitUtc) ? raw.dailyLimitUtc : 0),
    ratePerHour: Number.isFinite(config?.rate) ? config.rate : (Number.isFinite(raw.ratePerHour) ? raw.ratePerHour : 0),
    allocated,
    spent,
    count,
    usageSource: USAGE_SOURCE,
    activeReservation: raw.activeReservation && typeof raw.activeReservation === 'object' ? raw.activeReservation : null,
    activeRuntimes: Array.isArray(raw.activeRuntimes) ? raw.activeRuntimes.filter(Boolean) : [],
    lastConfirmedShutdown: raw.lastConfirmedShutdown && typeof raw.lastConfirmedShutdown === 'object' ? raw.lastConfirmedShutdown : null,
    failedCleanups: Array.isArray(raw.failedCleanups) ? raw.failedCleanups.filter(Boolean).slice(-50) : [],
    entries: Array.isArray(raw.entries) ? raw.entries.filter(Boolean).slice(-MAX_BUDGET_ENTRIES) : [],
  };
}

function ledgerPath(homeDir = defaultAutomationHome()) {
  return join(homeDir, 'budget.json');
}

export function readLedgerFile(homeDir = defaultAutomationHome()) {
  const file = ledgerPath(homeDir);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET, 'Budget ledger file is corrupted and must be inspected before reserving units.');
  }
}

export function writeLedgerFile(ledger, homeDir = defaultAutomationHome()) {
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const dest = ledgerPath(homeDir);
  const temp = `${dest}.${randomUUID()}.tmp`;
  const clean = {
    ...ledger,
    schema: BUDGET_SCHEMA,
    usageSource: USAGE_SOURCE,
    spent: Math.max(0, roundUnits(ledger.spent || 0)),
    allocated: Math.max(0, roundUnits(ledger.allocated || 0)),
    entries: Array.isArray(ledger.entries) ? ledger.entries.slice(-MAX_BUDGET_ENTRIES) : [],
    failedCleanups: Array.isArray(ledger.failedCleanups) ? ledger.failedCleanups.slice(-50) : [],
  };
  writeFileSync(temp, JSON.stringify(clean, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temp, dest);
  return clean;
}

export function withBudgetLock(fn, homeDir = defaultAutomationHome()) {
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const lockDir = join(homeDir, 'budget.lock');
  try {
    mkdirSync(lockDir);
  } catch {
    throw new StudioError(ERROR_CODES.CONCURRENT_JOB, 'Concurrent budget update in progress. Retry after active reservation settles.');
  }
  try {
    return fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

function appendEntry(ledger, entry) {
  const list = Array.isArray(ledger.entries) ? ledger.entries.slice(-(MAX_BUDGET_ENTRIES - 1)) : [];
  list.push({
    id: randomUUID(),
    at: new Date().toISOString(),
    usageSource: USAGE_SOURCE,
    ...entry,
  });
  ledger.entries = list;
}

/**
 * Atomically reserves budget for a run, guarding against duplicate reservations,
 * stranded runtimes, failed cleanups, and negative balances.
 */
export function reserveRun(config, jobId, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();

  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const current = normalizeLedger(raw, config, day);

    if (current.failedCleanups.length > 0 || current.activeRuntimes.length > 0) {
      throw new StudioError(
        ERROR_CODES.CLEANUP_REQUIRED,
        'Unconfirmed or failed runtime cleanup prevents starting a new cloud reservation.',
        { runtimeId: current.failedCleanups[0]?.runtimeId || current.activeRuntimes[0]?.runtimeId }
      );
    }
    if (current.activeReservation) {
      throw new StudioError(
        ERROR_CODES.CONCURRENT_JOB,
        'An active budget reservation already exists for job ' + current.activeReservation.jobId + '.'
      );
    }

    const reserved = reserve(config, current, day);
    const reserveDelta = roundUnits(reserved.spent - current.spent);
    reserved.activeReservation = {
      reservationId: randomUUID(),
      jobId,
      day,
      estimatedUnits: reserveDelta,
      preliminaryDelta: reserveDelta,
      startedAt: new Date().toISOString(),
      runtimeId: null,
      usageSource: USAGE_SOURCE,
    };

    appendEntry(reserved, {
      type: 'reserve',
      jobId,
      runtimeId: null,
      day,
      estimatedUnits: reserveDelta,
      actualDurationSeconds: 0,
      note: 'Preliminary run reservation with 20% buffer',
    });

    if (options.store) {
      options.store.write('budget.json', reserved);
      return reserved;
    }
    return writeLedgerFile(reserved, homeDir);
  }, homeDir);
}

export function markRuntimeActive(jobId, runtimeInfo, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const ledger = normalizeLedger(raw, options.config || {}, day);
    const entry = {
      runtimeId: runtimeInfo.runtimeId,
      name: runtimeInfo.name || 'runtimes/' + runtimeInfo.runtimeId,
      shape: runtimeInfo.shape || null,
      jobId,
      startedAt: new Date().toISOString(),
      status: 'running',
    };
    ledger.activeRuntimes = ledger.activeRuntimes.filter(r => r.runtimeId !== entry.runtimeId);
    ledger.activeRuntimes.push(entry);
    if (ledger.activeReservation && ledger.activeReservation.jobId === jobId) {
      ledger.activeReservation.runtimeId = entry.runtimeId;
    }
    appendEntry(ledger, {
      type: 'runtime_started',
      jobId,
      runtimeId: entry.runtimeId,
      day,
      estimatedUnits: 0,
      actualDurationSeconds: 0,
      note: 'Provisioned ' + (entry.shape || 'CPU'),
    });
    if (options.store) {
      options.store.write('budget.json', ledger);
      return ledger;
    }
    return writeLedgerFile(ledger, homeDir);
  }, homeDir);
}

export function markRuntimeReleased(jobId, runtimeId, details = {}, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const ledger = normalizeLedger(raw, details.config || options.config || {}, day);
    const name = 'runtimes/' + runtimeId;
    const durationSeconds = Number.isFinite(details.durationSeconds) && details.durationSeconds >= 0 ? details.durationSeconds : 0;
    const rate = Number.isFinite(details.config?.rate) && details.config.rate > 0 ? details.config.rate : ledger.ratePerHour;
    const estimatedUnits = rate > 0 ? roundUnits(rate * durationSeconds / 3600) : 0;

    if (details.ok !== false) {
      ledger.activeRuntimes = ledger.activeRuntimes.filter(r => r.runtimeId !== runtimeId);
      ledger.failedCleanups = ledger.failedCleanups.filter(f => f.runtimeId !== runtimeId);
      ledger.lastConfirmedShutdown = {
        runtimeId,
        name,
        jobId,
        confirmedAt: new Date().toISOString(),
        durationSeconds: Math.round(durationSeconds * 100) / 100,
        estimatedUnits,
        usageSource: USAGE_SOURCE,
      };
      appendEntry(ledger, {
        type: 'release',
        jobId,
        runtimeId,
        day,
        estimatedUnits,
        actualDurationSeconds: Math.round(durationSeconds * 100) / 100,
        note: 'Confirmed runtime deletion',
      });
    } else {
      ledger.activeRuntimes = ledger.activeRuntimes.filter(r => r.runtimeId !== runtimeId);
      const failure = {
        runtimeId,
        name,
        jobId,
        failedAt: new Date().toISOString(),
        error: redactSensitive(details.error || 'Runtime deletion not confirmed', 500),
      };
      ledger.failedCleanups = [...ledger.failedCleanups.filter(f => f.runtimeId !== runtimeId), failure].slice(-50);
      appendEntry(ledger, {
        type: 'cleanup_failed',
        jobId,
        runtimeId,
        day,
        estimatedUnits,
        actualDurationSeconds: Math.round(durationSeconds * 100) / 100,
        note: failure.error,
      });
    }

    if (options.store) {
      options.store.write('budget.json', ledger);
      return ledger;
    }
    return writeLedgerFile(ledger, homeDir);
  }, homeDir);
}

export function settleReservation(jobId, details = {}, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const config = details.config || options.config || {};
    const ledger = normalizeLedger(raw, config, day);
    const res = ledger.activeReservation;
    if (!res || (jobId && res.jobId !== jobId)) return ledger;

    const durationSeconds = Number.isFinite(details.durationSeconds) && details.durationSeconds >= 0 ? details.durationSeconds : 0;
    const runtimeCreated = Boolean(details.runtimeCreated || res.runtimeId);
    const rate = Number.isFinite(config.rate) && config.rate > 0 ? config.rate : ledger.ratePerHour;
    const actualUnits = runtimeCreated && rate > 0 ? roundUnits(rate * durationSeconds / 3600) : 0;
    const prelim = Number.isFinite(res.preliminaryDelta) ? res.preliminaryDelta : 0;

    if (ledger.day === res.day) {
      ledger.spent = Math.max(0, roundUnits(ledger.spent - prelim + actualUnits));
      if (!runtimeCreated && ledger.count > 0) ledger.count -= 1;
    } else if (runtimeCreated) {
      ledger.spent = Math.max(0, roundUnits(ledger.spent + actualUnits));
    }
    ledger.allocated = Math.max(0, roundUnits(ledger.allocated - prelim + actualUnits));
    ledger.activeReservation = null;

    appendEntry(ledger, {
      type: 'settle',
      jobId: res.jobId,
      runtimeId: res.runtimeId || null,
      day,
      estimatedUnits: actualUnits,
      actualDurationSeconds: Math.round(durationSeconds * 100) / 100,
      note: runtimeCreated
        ? (details.cancelled ? 'Settled after cancellation (estimated_from_duration)' : 'Settled from runtime duration (estimated_from_duration)')
        : 'Released unused reservation prior to runtime creation',
    });

    if (options.store) {
      options.store.write('budget.json', ledger);
      return ledger;
    }
    return writeLedgerFile(ledger, homeDir);
  }, homeDir);
}

export function clearFailedCleanup(runtimeId, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const ledger = normalizeLedger(raw, options.config || {}, day);
    ledger.failedCleanups = ledger.failedCleanups.filter(f => f.runtimeId !== runtimeId);
    ledger.activeRuntimes = ledger.activeRuntimes.filter(r => r.runtimeId !== runtimeId);
    ledger.lastConfirmedShutdown = {
      runtimeId,
      name: 'runtimes/' + runtimeId,
      confirmedAt: new Date().toISOString(),
      durationSeconds: 0,
      estimatedUnits: 0,
      usageSource: USAGE_SOURCE,
    };
    appendEntry(ledger, {
      type: 'release',
      jobId: null,
      runtimeId,
      day,
      estimatedUnits: 0,
      actualDurationSeconds: 0,
      note: 'Manual cleanup confirmed',
    });
    if (options.store) {
      options.store.write('budget.json', ledger);
      return ledger;
    }
    return writeLedgerFile(ledger, homeDir);
  }, homeDir);
}

/**
 * Returns a safe budget summary for CLI and Dashboard API.
 * Usage is explicitly tagged `estimated_from_duration` and `providerVerified: false`.
 */
export function getBudgetSummary(config = null, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  let cfg = config;
  if (!cfg && !options.store) {
    const cfgPath = join(homeDir, 'config.json');
    if (existsSync(cfgPath)) {
      try { cfg = JSON.parse(readFileSync(cfgPath, 'utf8')); } catch { cfg = null; }
    }
  }
  const raw = options.store ? options.store.read('budget.json') : (existsSync(ledgerPath(homeDir)) ? readLedgerFile(homeDir) : null);
  const ledger = normalizeLedger(raw, cfg || {}, day);
  const configuredAllowance = Number.isFinite(cfg?.units) ? cfg.units : ledger.configuredAllowance;
  const dailyLimitUtc = Number.isFinite(cfg?.daily) ? cfg.daily : ledger.dailyLimitUtc;
  const ratePerHour = Number.isFinite(cfg?.rate) ? cfg.rate : ledger.ratePerHour;

  return {
    schema: BUDGET_SCHEMA,
    day,
    allocation: ledger.allocation,
    configuredAllowance,
    dailyLimitUtc,
    ratePerHour,
    estimatedSpentToday: ledger.spent,
    estimatedAllocatedTotal: ledger.allocated,
    estimatedRemainingDaily: Math.max(0, roundUnits(dailyLimitUtc - ledger.spent)),
    estimatedRemainingAllowance: Math.max(0, roundUnits(configuredAllowance - ledger.allocated)),
    runsToday: ledger.count,
    maxRunsPerDay: MAX_DAILY_RUNS,
    usageSource: USAGE_SOURCE,
    providerVerified: false,
    disclaimer: 'Usage is estimated from runtime duration and configured hourly rate; Google Colab quota/billing is authoritative.',
    activeReservation: ledger.activeReservation,
    activeRuntimes: ledger.activeRuntimes,
    lastConfirmedShutdown: ledger.lastConfirmedShutdown,
    failedCleanups: ledger.failedCleanups,
    entries: ledger.entries,
  };
}
