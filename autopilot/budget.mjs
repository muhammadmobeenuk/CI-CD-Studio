import {readState,writeState,ownerAlive} from './state-io.mjs';
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,readdirSync} from 'node:fs';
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
const roundSignedUnits = n => Math.round(n * 1e6) / 1e6;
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
      failedCleanupsHistory: Array.isArray(ledger.failedCleanupsHistory) ? ledger.failedCleanupsHistory.slice(-100) : [],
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
    failedCleanupsHistory: [],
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
    failedCleanupsHistory: Array.isArray(raw.failedCleanupsHistory) ? raw.failedCleanupsHistory.filter(Boolean).slice(-100) : [],
    entries: Array.isArray(raw.entries) ? raw.entries.filter(Boolean).slice(-MAX_BUDGET_ENTRIES) : [],
  };
}

function ledgerPath(homeDir = defaultAutomationHome()) {
  return join(homeDir, 'budget.json');
}

export function readLedgerFile(homeDir = defaultAutomationHome()) {
  const file = ledgerPath(homeDir);
  if (!existsSync(file)) return null;
  const raw=readState(file);
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||![1,2,undefined].includes(raw.schema)||
    !Number.isFinite(raw.spent)||raw.spent<0||!Number.isSafeInteger(raw.count)||raw.count<0||
    (raw.allocated!==undefined&&(!Number.isFinite(raw.allocated)||raw.allocated<0))||
    (raw.schema===2&&(!Number.isFinite(raw.allocated)||!Array.isArray(raw.activeRuntimes)||!Array.isArray(raw.failedCleanups)||!Array.isArray(raw.entries)||
      !(raw.activeReservation===null||(raw.activeReservation&&typeof raw.activeReservation==='object'&&!Array.isArray(raw.activeReservation)&&typeof raw.activeReservation.jobId==='string'&&raw.activeReservation.jobId.length>0&&Number.isFinite(raw.activeReservation.preliminaryDelta)&&raw.activeReservation.preliminaryDelta>=0))||
      raw.activeRuntimes.some(r=>!r||typeof r.jobId!=='string'||typeof r.runtimeId!=='string')||raw.failedCleanups.some(r=>!r||typeof r.jobId!=='string'||typeof r.runtimeId!=='string'))))
    throw new StudioError(ERROR_CODES.STATE_CORRUPT,'Budget ledger is structurally invalid. Preserve it; no reservation is permitted.');
  return raw;
}

export function writeLedgerFile(ledger, homeDir = defaultAutomationHome()) {
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const dest = ledgerPath(homeDir);
  const clean = {
    ...ledger,
    schema: BUDGET_SCHEMA,
    usageSource: USAGE_SOURCE,
    spent: Math.max(0, roundUnits(ledger.spent || 0)),
    allocated: Math.max(0, roundUnits(ledger.allocated || 0)),
    entries: Array.isArray(ledger.entries) ? ledger.entries.slice(-MAX_BUDGET_ENTRIES) : [],
    failedCleanups: Array.isArray(ledger.failedCleanups) ? ledger.failedCleanups.slice(-50) : [],
    failedCleanupsHistory: Array.isArray(ledger.failedCleanupsHistory) ? ledger.failedCleanupsHistory.slice(-100) : [],
  };
  writeState(dest,clean);
  return clean;
}

export function withBudgetLock(fn, homeDir = defaultAutomationHome()) {
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  // SQLite gives cooperating V19.4 processes a crash-released OS mutex. The
  // legacy directory still fences older builds during ledger updates.
  const db=new DatabaseSync(join(homeDir,'reliability-lock.sqlite'));
  let acquired=false,owned=false;
  const lockDir=join(homeDir,'budget.lock');
  const nonce=randomUUID();
  try{
    db.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');acquired=true;
    if(existsSync(lockDir)){
      const st=lstatSync(lockDir),entries=st.isDirectory()&&!st.isSymbolicLink()?readdirSync(lockDir):[];
      const owner=entries.length===1&&entries[0]==='owner.json'?readState(join(lockDir,'owner.json')):null;
      const age=Date.now()-Date.parse(owner?.at);
      if(owner?.protocol===194&&typeof owner.nonce==='string'&&ownerAlive(owner.pid)===false&&Number.isFinite(age)&&age>=300000){
        renameSync(lockDir,join(homeDir,'quarantined-budget-lock-'+randomUUID()));
      }else throw new StudioError(ERROR_CODES.CONCURRENT_JOB,'Budget lock has an active or unconfirmed owner. Inspect recovery diagnostics.');
    }
    mkdirSync(lockDir);owned=true;
    writeState(join(lockDir,'owner.json'),{protocol:194,pid:process.pid,at:new Date().toISOString(),nonce});
    return fn();
  }catch(e){
    if(e?.errcode===5||e?.errcode===6)throw new StudioError(ERROR_CODES.CONCURRENT_JOB,'Concurrent budget update in progress.');
    throw e;
  }finally{
    try{
      if(owned){const entries=readdirSync(lockDir);const owner=readState(join(lockDir,'owner.json'));
        if(entries.length===1&&entries[0]==='owner.json'&&owner?.nonce===nonce)rmSync(lockDir,{recursive:true});}
    }finally{try{if(acquired)db.exec('ROLLBACK')}finally{db.close()}}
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
    const prelim = Number.isFinite(res.preliminaryDelta) ? res.preliminaryDelta : 0;
    const measured = runtimeCreated && rate > 0 ? roundUnits(rate * durationSeconds / 3600) : 0;
    const uncertain = ledger.activeRuntimes.some(x=>x.jobId===res.jobId) || ledger.failedCleanups.some(x=>x.jobId===res.jobId) || details.cleanupUnconfirmed===true;
    const actualUnits = uncertain ? Math.max(prelim,measured) : measured;

    if (ledger.day === res.day) {
      ledger.spent = Math.max(0, roundUnits(ledger.spent - prelim + actualUnits));
      if (!runtimeCreated && !uncertain && ledger.count > 0) ledger.count -= 1;
    } else if (runtimeCreated) {
      ledger.spent = Math.max(0, roundUnits(ledger.spent + actualUnits));
    }
    ledger.allocated = Math.max(0, roundUnits(ledger.allocated - prelim + actualUnits));
    ledger.activeReservation = null;

    appendEntry(ledger, {
      type: uncertain ? 'settle_unconfirmed' : 'settle',
      jobId: res.jobId,
      runtimeId: res.runtimeId || null,
      day,
      estimatedUnits: actualUnits,
      actualDurationSeconds: Math.round(durationSeconds * 100) / 100,
      note: uncertain ? 'Cleanup unconfirmed; conservative reservation estimate retained.' : runtimeCreated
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

export function reconcileRuntimeCleanup(runtimeId, details = {}, options = {}) {
  const homeDir = options.homeDir || defaultAutomationHome();
  const day = options.day || utcDay();
  const id = String(runtimeId || '').replace(/^runtimes\//, '').trim();
  return withBudgetLock(() => {
    const raw = options.store ? options.store.read('budget.json') : readLedgerFile(homeDir);
    const config = details.config || options.config || {};
    const ledger = normalizeLedger(raw, config, day);
    const matchedFailures = ledger.failedCleanups.filter(f => f.runtimeId === id);
    const matchedActive = ledger.activeRuntimes.filter(r => r.runtimeId === id);

    if (matchedFailures.length === 0 && matchedActive.length === 0) {
      return { reconciled: true, alreadyReconciled: true, ledger };
    }

    const reconciledAt = new Date().toISOString();
    const history = Array.isArray(ledger.failedCleanupsHistory) ? ledger.failedCleanupsHistory : [];
    for (const f of matchedFailures) {
      history.push({
        ...f,
        reconciledAt,
        reconciliationOutcome: details.outcome || 'CONFIRMED_TERMINATED',
        reconciledBy: details.reconciledBy || 'cli-reconcile',
      });
    }
    ledger.failedCleanupsHistory = history.slice(-100);
    ledger.failedCleanups = ledger.failedCleanups.filter(f => f.runtimeId !== id);
    ledger.activeRuntimes = ledger.activeRuntimes.filter(r => r.runtimeId !== id);

    const rate = Number.isFinite(config.rate) && config.rate > 0 ? config.rate : ledger.ratePerHour;
    let settlementDelta = 0;
    let settledDuration = Number.isFinite(details.durationSeconds) && details.durationSeconds >= 0 ? details.durationSeconds : null;
    let lastMeasuredUnits = 0;

    for (const entry of ledger.entries) {
      if (entry && entry.type === 'settle_unconfirmed' && !entry.reconciled && (entry.runtimeId === id || (details.jobId && entry.jobId === details.jobId))) {
        const dur = settledDuration !== null ? settledDuration : (Number.isFinite(entry.actualDurationSeconds) ? entry.actualDurationSeconds : 0);
        const measured = rate > 0 ? roundUnits(rate * dur / 3600) : 0;
        const originalEstimatedUnits = Number.isFinite(entry.estimatedUnits) ? entry.estimatedUnits : 0;
        const delta = roundSignedUnits(measured - originalEstimatedUnits);
        if (entry.day === ledger.day) {
          ledger.spent = Math.max(0, roundUnits(ledger.spent + delta));
        }
        ledger.allocated = Math.max(0, roundUnits(ledger.allocated + delta));
        entry.reconciled = true;
        entry.reconciledAt = reconciledAt;
        entry.originalEstimatedUnits = originalEstimatedUnits;
        entry.reconciledMeasuredUnits = measured;
        settlementDelta = roundSignedUnits(settlementDelta + delta);
        settledDuration = dur;
        lastMeasuredUnits = measured;
      }
    }

    ledger.lastConfirmedShutdown = {
      runtimeId: id,
      name: 'runtimes/' + id,
      confirmedAt: reconciledAt,
      durationSeconds: settledDuration ?? 0,
      estimatedUnits: lastMeasuredUnits,
      usageSource: USAGE_SOURCE,
      reconciled: true,
    };

    appendEntry(ledger, {
      type: 'reconcile',
      jobId: details.jobId || matchedFailures[0]?.jobId || matchedActive[0]?.jobId || null,
      runtimeId: id,
      day,
      estimatedUnits: settlementDelta,
      actualDurationSeconds: settledDuration ?? 0,
      note: `Reconciled cleanup (${details.outcome || 'CONFIRMED_TERMINATED'}); failure history preserved.`,
    });

    const saved = options.store ? (options.store.write('budget.json', ledger), ledger) : writeLedgerFile(ledger, homeDir);
    return { reconciled: true, alreadyReconciled: false, settlementDelta, ledger: saved };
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
      try { cfg = readState(cfgPath); } catch { cfg = null; }
    }
  }
  const raw = options.store ? options.store.read('budget.json') : (existsSync(ledgerPath(homeDir)) ? readLedgerFile(homeDir) : null);
  const ledger = normalizeLedger(raw, cfg || {}, day);
  const configuredAllowance = Number.isFinite(cfg?.units) ? cfg.units : ledger.configuredAllowance;
  const dailyLimitUtc = Number.isFinite(cfg?.daily) ? cfg.daily : ledger.dailyLimitUtc;
  const ratePerHour = Number.isFinite(cfg?.rate) ? cfg.rate : ledger.ratePerHour;
  const dailyRemaining = Math.max(0, roundUnits(dailyLimitUtc - ledger.spent));
  const allowanceRemaining = Math.max(0, roundUnits(configuredAllowance - ledger.allocated));

  const unconfirmedItems = (ledger.entries || []).filter(e => e && e.type === 'settle_unconfirmed' && !e.reconciled);
  const unconfirmedTotal = roundUnits(unconfirmedItems.reduce((sum, e) => sum + (Number.isFinite(e.estimatedUnits) ? e.estimatedUnits : 0), 0));

  let providerEntitlement = null;
  if (!options.store) {
    const connPath = join(homeDir, 'connection.json');
    if (existsSync(connPath)) {
      try {
        const conn = readState(connPath);
        if (conn && typeof conn === 'object') {
          providerEntitlement = {
            tier: conn.subscription?.subscriptionTier || conn.subscription?.tier || null,
            shapes: Array.isArray(conn.shapes) ? conn.shapes : [],
            checkedAt: conn.checked || null,
            ...(Number.isFinite(conn.subscription?.paidComputeUnitsBalance) ? { paidComputeUnitsBalance: conn.subscription.paidComputeUnitsBalance } : {}),
            ...(Number.isFinite(conn.subscription?.remainingComputeUnits) ? { remainingComputeUnits: conn.subscription.remainingComputeUnits } : {}),
          };
        }
      } catch {
        providerEntitlement = null;
      }
    }
  }

  const lifecycleState = ledger.failedCleanups.length > 0
    ? 'RECOVERY_REQUIRED'
    : (ledger.activeRuntimes.length > 0 || ledger.activeReservation ? 'ACTIVE' : 'IDLE');

  return {
    schema: BUDGET_SCHEMA,
    day,
    allocation: ledger.allocation,
    configuredAllowance,
    dailyLimitUtc,
    ratePerHour,
    estimatedSpentToday: ledger.spent,
    estimatedAllocatedTotal: ledger.allocated,
    estimatedRemainingDaily: dailyRemaining,
    estimatedRemainingAllowance: allowanceRemaining,
    runsToday: ledger.count,
    maxRunsPerDay: MAX_DAILY_RUNS,
    usageSource: USAGE_SOURCE,
    providerVerified: false,
    providerBillingAvailable: false,
    confirmedProviderConsumption: null,
    estimatedConsumption: {
      daily: ledger.spent,
      allocatedTotal: ledger.allocated,
      usageSource: USAGE_SOURCE,
    },
    unconfirmedSettlement: {
      totalUnits: unconfirmedTotal,
      count: unconfirmedItems.length,
      items: unconfirmedItems,
    },
    availableConfiguredBudget: {
      dailyRemaining,
      allowanceRemaining,
      dailyCap: dailyLimitUtc,
      configuredAllowance,
    },
    providerEntitlement,
    lifecycleState,
    disclaimer: 'Usage is estimated from runtime duration and configured hourly rate; Google Colab quota/billing is authoritative.',
    activeReservation: ledger.activeReservation,
    activeRuntimes: ledger.activeRuntimes,
    lastConfirmedShutdown: ledger.lastConfirmedShutdown,
    failedCleanups: ledger.failedCleanups,
    failedCleanupsHistory: ledger.failedCleanupsHistory,
    entries: ledger.entries,
  };
}
