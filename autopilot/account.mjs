import {readState,writeState,durableWrite} from './state-io.mjs';
import { gpuKey } from './policy.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { offlineGrant } from '../colab/discover.mjs';
import { isValidRuntimeId, rpc, runStagedJob } from '../colab/cloud.mjs';
import { ERROR_CODES, StudioError, classifyError, redactSensitive } from './diagnostics.mjs';

export const home = process.env.REPX_AUTOMATION_HOME || join(process.env.LOCALAPPDATA || homedir(), 'RepX-Studio-Automation');

export const load = (name, otherwise = null) => {
  const full = safeHomePath(name);
  return readState(full,otherwise);
};

export function save(name, value) {
  writeState(safeHomePath(name),value);
}

export function loadText(relPath, otherwise = null) {
  const full = safeHomePath(relPath);
  if (!existsSync(full)) return otherwise;
  return readFileSync(full, 'utf8');
}

export function saveText(relPath, text) {
  durableWrite(safeHomePath(relPath),String(text ?? ''));
}

function safeHomePath(relPath) {
  const dest = join(home, relPath);
  const rel = relative(home, dest);
  if (!rel || rel === '.' || isAbsolute(rel) || rel.startsWith('..' + sep) || rel === '..') {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Invalid storage path outside automation home.');
  }
  return dest;
}

function crypt(text, protect) {
  if (process.platform !== 'win32') throw new StudioError(ERROR_CODES.UNSUPPORTED_API, 'Windows user protection required');
  const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script =
    'Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd();' +
    (protect
      ? '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))'
      : '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))');
  const result = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script], {
    input: text,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  }).trim();
  if (!result) throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Credential store unavailable');
  return result;
}

export function hasStoredCredentials() {
  return existsSync(join(home, 'account.json'));
}

export function verifyStoredCredentialsReadable() {
  const encrypted = load('account.json');
  if (!encrypted) throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Google credentials are not connected. Run setup.');
  try {
    const parsed = JSON.parse(crypt(encrypted, false));
    if (!parsed?.client_id || !parsed?.client_secret || !parsed?.refresh_token) {
      throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'Stored credentials are incomplete. Reconnect Google.');
    }
    return { ok: true, clientId: parsed.client_id };
  } catch (err) {
    if (err instanceof StudioError) throw err;
    throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Stored credentials could not be decrypted. Reconnect Google.');
  }
}

export async function connect(file, options = {}) {
  const grant = await offlineGrant(file, { forbiddenRoots: options.forbiddenRoots || [] });
  const send = options.send || fetch;
  let accountInfo = null;
  let specs;
  try {
    accountInfo = await inspectAccount(grant.access_token, send);
    specs = accountInfo.cpuShapes;
  } catch {
    specs = await eligible(grant.access_token, send);
  }
  if (!specs || !specs.length) {
    throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'No eligible CPU runtime');
  }
  save('account.json', crypt(JSON.stringify(grant.credentials), true));
  save('connection.json', {
    checked: new Date().toISOString(),
    shapes: specs.map(x => x.shape),
    ...(accountInfo
      ? {
          subscription: accountInfo.subscription,
          studioRuntimeCount: accountInfo.studioRuntimes.length,
          userRuntimeCount: accountInfo.userRuntimes.length,
        }
      : {}),
  });
  return specs;
}

export async function access(send = fetch) {
  const encrypted = load('account.json');
  if (!encrypted) {
    throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Google credentials missing. Run setup first.');
  }
  let credentials;
  try {
    credentials = JSON.parse(crypt(encrypted, false));
  } catch {
    throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Reconnect Google');
  }
  const res = await send('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ ...credentials, grant_type: 'refresh_token' }),
  });
  if (!res.ok) {
    let tag = '';
    try {
      const parsed = JSON.parse(await res.text());
      if (typeof parsed?.error === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(parsed.error)) tag = parsed.error;
    } catch {
      tag = '';
    }
    throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Reconnect Google' + (tag ? ` (${tag})` : ''), { httpStatus: res.status });
  }
  const data = await res.json();
  if (!data.access_token || data.token_type !== 'Bearer') {
    throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Google token unavailable');
  }
  return data.access_token;
}

export async function eligible(token, send = fetch) {
  const data = await rpc(send, token, 'list_runtime_specs', {}, 30000);
  const specs = (data?.runtimeSpecs || [])
    .filter(
      s =>
        s?.eligible === true &&
        s.key?.variant === 'VARIANT_CPU' &&
        s.key.accelerator === 'NONE' &&
        ['SHAPE_STANDARD', 'SHAPE_HIGHMEM'].includes(s.key.shape)
    )
    .map(s => s.key);
  if (!specs.length) throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'No eligible CPU runtime');
  return specs;
}

function sanitizeSubscription(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sub = raw.subscription ?? raw;
  const out = {};
  for (const key of ['subscriptionTier', 'tier', 'paidComputeUnitsBalance', 'computeUnits', 'remainingComputeUnits', 'state', 'status']) {
    if (sub[key] !== undefined && typeof sub[key] !== 'object') {
      out[key] = typeof sub[key] === 'string' ? redactSensitive(sub[key], 120) : sub[key];
    }
  }
  if (Array.isArray(sub.eligibleGpus)) out.eligibleGpus = sub.eligibleGpus.slice(0, 12);
  return out;
}

function sanitizeRuntimeEntry(rt) {
  const name = String(rt?.name || '');
  const id = name.startsWith('runtimes/') ? name.slice(9) : name;
  return {
    id,
    name,
    isStudioManaged: id.startsWith('studio-'),
    runtimeSpec: rt?.runtimeSpec || null,
    state: rt?.state || null,
    createTime: rt?.createTime || null,
    expireTime: rt?.connectionInfo?.expireTime || null,
    hasConnection: Boolean(rt?.connectionInfo?.url),
    // connectionInfo.token and connectionInfo.url are intentionally stripped.
  };
}

/**
 * Inspects Colab account subscription, runtime specs, and active runtimes,
 * strictly stripping connectionInfo.token and connectionInfo.url.
 */
export async function inspectAccount(token, send = fetch) {
  const checked = new Date().toISOString();
  let subscription = null;
  let subscriptionError = null;
  try {
    const subRaw = await rpc(send, token, 'get_subscription', {}, 30000);
    subscription = sanitizeSubscription(subRaw);
  } catch (err) {
    if (err?.mcpCode === 'UNAUTHENTICATED' || err?.httpStatus === 401) throw classifyError(err, { phase: 'auth' });
    subscriptionError = redactSensitive(err?.message || 'Subscription query unavailable', 200);
  }

  const specsRaw = await rpc(send, token, 'list_runtime_specs', {}, 30000);
  const allSpecs = Array.isArray(specsRaw?.runtimeSpecs) ? specsRaw.runtimeSpecs : [];
  const cpuShapes = allSpecs
    .filter(
      s =>
        s?.eligible === true &&
        s.key?.variant === 'VARIANT_CPU' &&
        s.key.accelerator === 'NONE' &&
        ['SHAPE_STANDARD', 'SHAPE_HIGHMEM'].includes(s.key.shape)
    )
    .map(s => s.key);

  let runtimes = [];
  let runtimesError = null;
  try {
    const rtRaw = await rpc(send, token, 'list_runtimes', {}, 30000);
    const list = Array.isArray(rtRaw?.runtimes) ? rtRaw.runtimes : Array.isArray(rtRaw) ? rtRaw : [];
    runtimes = list.map(sanitizeRuntimeEntry);
  } catch (err) {
    if (err?.mcpCode === 'UNAUTHENTICATED' || err?.httpStatus === 401) throw classifyError(err, { phase: 'auth' });
    runtimesError = redactSensitive(err?.message || 'Runtime list unavailable', 200);
  }

  const studioRuntimes = runtimes.filter(r => r.isStudioManaged);
  const userRuntimes = runtimes.filter(r => !r.isStudioManaged);

  try {
    save('connection.json', {
      checked,
      shapes: cpuShapes.map(x => x.shape),
      subscription,
      studioRuntimeCount: studioRuntimes.length,
      userRuntimeCount: userRuntimes.length,
    });
  } catch {
    // Non-fatal if automation home is read-only during tests
  }

  return {
    checked,
    subscription,
    ...(subscriptionError ? { subscriptionError } : {}),
    specs: allSpecs.map(s => ({ key: s.key, eligible: Boolean(s.eligible) })),
    cpuShapes,
    runtimes,
    studioRuntimes,
    userRuntimes,
    ...(runtimesError ? { runtimesError } : {}),
  };
}

export const RUNTIME_VERIFICATION_OUTCOMES = Object.freeze({
  CONFIRMED_TERMINATED: 'CONFIRMED_TERMINATED',
  INCOMPLETE_INVENTORY: 'INCOMPLETE_INVENTORY',
  MALFORMED_RESPONSE: 'MALFORMED_RESPONSE',
  AUTH_FAILURE: 'AUTH_FAILURE',
  NETWORK_TIMEOUT: 'NETWORK_TIMEOUT',
  EVENTUAL_CONSISTENCY: 'EVENTUAL_CONSISTENCY',
  STILL_ACTIVE: 'STILL_ACTIVE',
  UNKNOWN: 'UNKNOWN',
});

function isNotFoundError(err) {
  if (!err) return false;
  if (err.mcpCode === 'NOT_FOUND' || err.httpStatus === 404) return true;
  const msg = String(err.message || '');
  return /requested entity was not found|not_found|404/i.test(msg);
}

function isAuthError(err) {
  if (!err) return false;
  if (err.mcpCode === 'UNAUTHENTICATED' || err.mcpCode === 'PERMISSION_DENIED') return true;
  if (err.httpStatus === 401 || err.httpStatus === 403) return true;
  return /unauthenticated|invalid authentication credentials|permission_denied/i.test(String(err.message || ''));
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.mcpCode === 'DEADLINE_EXCEEDED' || err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  return /timeout|timed out|deadline_exceeded|etimedout/i.test(String(err.message || ''));
}

function isTerminalRuntimeState(rt) {
  const state = String(rt?.state || '').toUpperCase();
  return state === 'TERMINATED' || state === 'STATE_TERMINATED' || state === 'DELETED' || state === 'STATE_DELETED';
}

/**
 * Paginates `list_runtimes` with strict schema validation and bounded page count.
 * Proto3 JSON omits empty repeated fields (`{}`), which is valid when no error/partial/token is present.
 */
export async function listAllRuntimes(token, send = fetch, options = {}) {
  const maxPages = Math.max(1, Number(options.maxPages) || 20);
  const timeoutMs = Number(options.timeoutMs) || 30000;
  const runtimes = [];
  const seenTokens = new Set();
  let pageToken = undefined;

  for (let page = 0; page < maxPages; page++) {
    const args = pageToken ? { pageToken } : {};
    const rtRaw = await rpc(send, token, 'list_runtimes', args, timeoutMs);

    if (rtRaw === null || typeof rtRaw !== 'object') {
      const err = new Error('Malformed list_runtimes response: expected object.');
      err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.MALFORMED_RESPONSE;
      throw err;
    }
    if (rtRaw.error || rtRaw.partial === true) {
      const err = new Error('Runtime inventory incomplete: provider reported error or partial result.');
      err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.INCOMPLETE_INVENTORY;
      throw err;
    }

    let pageList;
    if (Array.isArray(rtRaw)) {
      pageList = rtRaw;
    } else if ('runtimes' in rtRaw) {
      if (!Array.isArray(rtRaw.runtimes)) {
        const err = new Error('Malformed list_runtimes response: runtimes field is not an array.');
        err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.MALFORMED_RESPONSE;
        throw err;
      }
      pageList = rtRaw.runtimes;
    } else {
      // Proto3 JSON omits empty `runtimes` array -> `{}` (optionally with `nextPageToken`).
      const allowedKeys = new Set(['runtimes', 'nextPageToken']);
      if (Object.keys(rtRaw).some(k => !allowedKeys.has(k))) {
        const err = new Error('Malformed list_runtimes response: unexpected keys in inventory object.');
        err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.MALFORMED_RESPONSE;
        throw err;
      }
      pageList = [];
    }

    if (pageList.some(r => !r || typeof r !== 'object' || typeof r.name !== 'string')) {
      const err = new Error('Malformed list_runtimes response: runtime entry missing string name.');
      err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.MALFORMED_RESPONSE;
      throw err;
    }

    runtimes.push(...pageList);

    const next = typeof rtRaw.nextPageToken === 'string' ? rtRaw.nextPageToken.trim() : '';
    if (!next) {
      return { runtimes, pages: page + 1, complete: true };
    }
    if (seenTokens.has(next)) {
      const err = new Error('Runtime inventory incomplete: pagination token loop detected.');
      err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.INCOMPLETE_INVENTORY;
      throw err;
    }
    seenTokens.add(next);
    pageToken = next;
  }

  const err = new Error(`Runtime inventory incomplete: exceeded maxPages (${maxPages}).`);
  err.verificationOutcome = RUNTIME_VERIFICATION_OUTCOMES.INCOMPLETE_INVENTORY;
  throw err;
}

/**
 * Authoritatively verifies whether a runtime is terminated by cross-checking
 * complete paginated `list_runtimes` inventory AND `get_runtime` for `runtimes/<id>`.
 */
export async function verifyRuntimeTermination(runtimeIdOrName, token, send = fetch, options = {}) {
  const id = String(runtimeIdOrName || '').replace(/^runtimes\//, '').trim();
  const name = 'runtimes/' + id;
  const timeoutMs = Number(options.timeoutMs) || 30000;

  let inventory;
  try {
    inventory = await listAllRuntimes(token, send, options);
  } catch (err) {
    const outcome = err.verificationOutcome
      || (isAuthError(err) ? RUNTIME_VERIFICATION_OUTCOMES.AUTH_FAILURE
        : isTimeoutError(err) ? RUNTIME_VERIFICATION_OUTCOMES.NETWORK_TIMEOUT
        : RUNTIME_VERIFICATION_OUTCOMES.UNKNOWN);
    return {
      outcome,
      verified: false,
      terminated: false,
      runtimeId: id,
      name,
      reason: redactSensitive(err?.message || 'Inventory check failed', 200),
      cause: err,
    };
  }

  const listedEntry = inventory.runtimes.find(r => r.name === name) || null;

  let getRuntimeResult = null;
  let getRuntimeNotFound = false;
  let getRuntimeError = null;
  try {
    getRuntimeResult = await rpc(send, token, 'get_runtime', { name }, timeoutMs);
  } catch (err) {
    if (isNotFoundError(err)) {
      getRuntimeNotFound = true;
    } else if (isAuthError(err)) {
      return {
        outcome: RUNTIME_VERIFICATION_OUTCOMES.AUTH_FAILURE,
        verified: false,
        terminated: false,
        runtimeId: id,
        name,
        reason: redactSensitive(err?.message || 'Authentication failed during get_runtime', 200),
        cause: err,
      };
    } else if (isTimeoutError(err)) {
      return {
        outcome: RUNTIME_VERIFICATION_OUTCOMES.NETWORK_TIMEOUT,
        verified: false,
        terminated: false,
        runtimeId: id,
        name,
        reason: redactSensitive(err?.message || 'Timeout during get_runtime', 200),
        cause: err,
      };
    } else {
      getRuntimeError = err;
    }
  }

  if (getRuntimeError) {
    return {
      outcome: RUNTIME_VERIFICATION_OUTCOMES.UNKNOWN,
      verified: false,
      terminated: false,
      runtimeId: id,
      name,
      reason: redactSensitive(getRuntimeError?.message || 'get_runtime failed', 200),
      cause: getRuntimeError,
    };
  }

  const getSaysTerminated = getRuntimeNotFound || (getRuntimeResult && isTerminalRuntimeState(getRuntimeResult));
  const listSaysAbsent = !listedEntry;

  if (listSaysAbsent && getSaysTerminated) {
    return {
      outcome: RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED,
      verified: true,
      terminated: true,
      runtimeId: id,
      name,
      pagesChecked: inventory.pages,
      getRuntimeNotFound,
      reason: getRuntimeNotFound ? 'Absent from inventory and get_runtime returned NOT_FOUND.' : 'Absent from inventory and get_runtime reported terminal state.',
    };
  }

  if (!listSaysAbsent && !getSaysTerminated) {
    return {
      outcome: RUNTIME_VERIFICATION_OUTCOMES.STILL_ACTIVE,
      verified: false,
      terminated: false,
      runtimeId: id,
      name,
      reason: 'Runtime still present in inventory and active in get_runtime.',
    };
  }

  return {
    outcome: RUNTIME_VERIFICATION_OUTCOMES.EVENTUAL_CONSISTENCY,
    verified: false,
    terminated: false,
    runtimeId: id,
    name,
    reason: listSaysAbsent
      ? 'Absent from list_runtimes but get_runtime still reports runtime.'
      : 'get_runtime reports terminated/not found but list_runtimes still lists runtime.',
  };
}

/**
 * Safely deletes ONLY Studio-managed (`studio-*`) runtimes with post-delete verification.
 * NEVER touches or deletes pre-existing non-`studio-*` user runtimes.
 */
export async function terminateRuntime(runtimeIdOrName, token, send = fetch, options = {}) {
  const id = String(runtimeIdOrName || '').replace(/^runtimes\//, '').trim();
  if (!isValidRuntimeId(id)) {
    throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'Invalid runtime identifier.');
  }
  if (!id.startsWith('studio-')) {
    throw new StudioError(
      ERROR_CODES.CLEANUP_REQUIRED,
      'Refusing to delete pre-existing non-studio user runtime: ' + id,
      { runtimeId: id }
    );
  }

  const name = 'runtimes/' + id;
  let alreadyAbsent = false;
  try {
    await rpc(send, token, 'delete_runtime', { name }, 60000);
  } catch (err) {
    if (isNotFoundError(err)) {
      alreadyAbsent = true;
    } else if (err?.mcpCode === 'DEADLINE_EXCEEDED' || err?.mcpCode === 'UNAVAILABLE') {
      // Proceed to post-delete verification to see if deletion actually completed
    } else {
      throw classifyError(err, { phase: 'cleanup', cleanupFailed: true, runtimeId: id });
    }
  }

  const maxChecks = options.maxVerifyChecks ?? 3;
  const verifyDelayMs = options.verifyDelayMs ?? 1500;
  let lastVerification = null;
  for (let checkIdx = 0; checkIdx < maxChecks; checkIdx++) {
    lastVerification = await verifyRuntimeTermination(id, token, send, options);
    if (lastVerification.outcome === RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED) {
      return {
        deleted: true,
        verified: true,
        alreadyAbsent,
        runtimeId: id,
        name,
        outcome: lastVerification.outcome,
        verification: lastVerification,
      };
    }
    if (lastVerification.outcome === RUNTIME_VERIFICATION_OUTCOMES.AUTH_FAILURE) {
      throw new StudioError(
        ERROR_CODES.EXPIRED_AUTH,
        'Post-delete verification failed for runtime ' + id + ': ' + lastVerification.reason,
        { runtimeId: id, outcome: lastVerification.outcome, cause: lastVerification.cause }
      );
    }
    if (checkIdx < maxChecks - 1) await delay(verifyDelayMs * Math.pow(2, checkIdx));
  }

  const outcome = lastVerification?.outcome || RUNTIME_VERIFICATION_OUTCOMES.UNKNOWN;
  const message = outcome === RUNTIME_VERIFICATION_OUTCOMES.STILL_ACTIVE
    ? 'Runtime ' + id + ' still reported active after delete_runtime; manual verification required.'
    : 'Post-delete verification failed for runtime ' + id + ' (' + outcome + '): ' + (lastVerification?.reason || 'unknown');

  throw new StudioError(
    ERROR_CODES.CLEANUP_REQUIRED,
    message,
    { runtimeId: id, outcome, verification: lastVerification }
  );
}

async function createRuntimeWithPolicy(specs, config, token, progress, send, options = {}) {
  const preferred = specs.find(s => s.shape === config.shape);
  const standard = specs.find(s => s.shape === 'SHAPE_STANDARD');
  const allowFallback = config.allowStandardFallback !== false;

  let activeSpec = preferred || (allowFallback && config.shape === 'SHAPE_HIGHMEM' ? standard : null);
  if (!activeSpec) {
    throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'Configured CPU shape unavailable');
  }

  const backoffBase = options.backoffMs ?? 2000;
  let id = 'studio-' + randomUUID();
  let name = 'runtimes/' + id;
  let requestId = randomUUID();
  let fallbackUsed = false;
  let ambiguousCreate=false;

  progress('Provisioning', id);

  for (let attempt = 1; attempt <= 4; attempt++) {
    if (options.signal?.aborted) {
      throw new StudioError(ERROR_CODES.CANCELLED, 'Cancelled while provisioning runtime.');
    }
    try {
      const created = await rpc(
        send,
        token,
        'create_runtime',
        { runtime: { runtimeSpec: activeSpec }, runtimeId: id, requestId },
        150000,
        { signal: options.signal }
      );
      if (created?.name !== name) {
        throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'Runtime identity mismatch');
      }
      return { id, name, spec: activeSpec, fallbackUsed };
    } catch (err) {
      if (options.signal?.aborted || err?.mcpCode === 'CANCELLED') {
        throw new StudioError(ERROR_CODES.CANCELLED, 'Cancelled while provisioning runtime.', { cause: err });
      }

      if (err?.mcpCode === 'ALREADY_EXISTS') {
        const list = await rpc(send, token, 'list_runtimes', {}, 30000);
        const found = (list?.runtimes || []).find(r => r?.name === name);
        if (found) return { id, name, spec: activeSpec, fallbackUsed };
      }

      if ((err?.mcpCode === 'DEADLINE_EXCEEDED' || err?.mcpCode === 'UNAVAILABLE') && attempt < 4) {
        ambiguousCreate=true;
        // Idempotent retry using the SAME requestId & runtimeId
        await delay(Math.min(10000, backoffBase * attempt), undefined, { signal: options.signal }).catch(() => {});
        continue;
      }

      if (err?.mcpCode === 'RESOURCE_EXHAUSTED' && attempt < 4) {
        await delay(Math.min(15000, backoffBase * Math.pow(2, attempt - 1)), undefined, { signal: options.signal }).catch(() => {});
        continue;
      }

      if (
        err?.mcpCode === 'FAILED_PRECONDITION' &&
        activeSpec.shape === 'SHAPE_HIGHMEM' &&
        allowFallback &&
        standard &&
        !fallbackUsed && !ambiguousCreate
      ) {
        fallbackUsed = true;
        activeSpec = standard;
        id = 'studio-' + randomUUID();
        name = 'runtimes/' + id;
        requestId = randomUUID();
        progress('Provisioning SHAPE_STANDARD fallback', id);
        continue;
      }

      throw err;
    }
  }
  throw new StudioError(ERROR_CODES.MISSING_RUNTIME, 'Failed to allocate Colab CPU runtime after retries.');
}

export async function execute(job, config, token, progress = () => {}, send = fetch, run = runStagedJob, options = {}) {
  if (config.runtime !== 'auto') throw new StudioError(ERROR_CODES.UNSUPPORTED_API, 'Dedicated CPU required');
  let specs;
  if (config.gpuKey) {
    const listed=await rpc(send,token,'list_runtime_specs',{},30000);
    specs=(listed?.runtimeSpecs||[]).filter(s=>s?.eligible===true && gpuKey(s.key)===config.gpuKey).map(s=>s.key);
    if(!specs.length) throw new StudioError(ERROR_CODES.MISSING_RUNTIME,'GPU no longer eligible. Refresh Colab inventory.');
    config={...config,allowStandardFallback:false};
  } else specs = await eligible(token, send);
  const allocated = await createRuntimeWithPolicy(specs, config, token, progress, send, options);
  const { id, name, spec } = allocated;



  let primaryError = null;
  let result;
  try {
    options.onRuntimeCreated?.({ runtimeId: id, name, shape: spec.shape, fallbackUsed: allocated.fallbackUsed });
    progress('Uploading and checking', id);
    if (run === runStagedJob) {
      result = await run(job, id, token, {
        send,
        shape: spec.shape,
        expectedGpu: config.gpuKey || null,
        workerLimit: config.workerLimit,
        releaseChecks:config.releaseChecks===true && options.profile==='full',
        chunkSize: config.chunkMiB * 1048576 || undefined,
        profile: options.profile || 'full',
        maxMinutes: options.maxMinutes ?? config.maxMinutes ?? 60,
        continueOnTestFailure: options.continueOnTestFailure ?? config.continueOnTestFailure ?? true,
        changedFiles: options.changedFiles || [],
        signal: options.signal,
        isCancelled: options.isCancelled,
        onProgress: info => progress(info.phase || 'Running', id, info),
      });
    } else {
      result = await run(job, id, token, send, () => progress('Check session cleanup', id));
    }
  } catch (err) {
    primaryError = err;
  }

  let cleanupError = null;
  try {
    try { progress('Releasing runtime', id); } catch { /* Always attempt deletion. */ }
    if (options.verifyDelete) {
      await terminateRuntime(id, token, send, {
        maxVerifyChecks: options.maxVerifyChecks ?? 3,
        verifyDelayMs: options.verifyDelayMs ?? 1500,
      });
    } else {
      if (!id.startsWith('studio-')) {
        throw new StudioError(ERROR_CODES.CLEANUP_REQUIRED, 'Refusing to delete non-studio runtime.');
      }
      for (let delTry = 1; delTry <= 2; delTry++) {
        try {
          await rpc(send, token, 'delete_runtime', { name }, 60000);
          break;
        } catch (delErr) {
          if (delErr?.mcpCode === 'NOT_FOUND') break;
          if ((delErr?.mcpCode === 'DEADLINE_EXCEEDED' || delErr?.mcpCode === 'UNAVAILABLE') && delTry < 2) {
            await delay(1000);
            continue;
          }
          throw delErr;
        }
      }
    }
    options.onRuntimeReleased?.({ runtimeId: id, name, ok: true });
    progress('Released');
  } catch (err) {
    cleanupError = err;
    options.onRuntimeReleased?.({ runtimeId: id, name, ok: false, error: redactSensitive(err?.message, 300) });
  }

  if (primaryError) {
    if (cleanupError) primaryError.cleanupFailed = true;
    throw primaryError;
  }
  if (cleanupError) {
    throw classifyError(cleanupError, { phase: 'cleanup', cleanupFailed: true, runtimeId: id });
  }
  return result;
}
