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
  if (!existsSync(full)) return otherwise;
  return JSON.parse(readFileSync(full, 'utf8'));
};

export function save(name, value) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const dest = safeHomePath(name);
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  const temp = dest + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  renameSync(temp, dest);
}

export function loadText(relPath, otherwise = null) {
  const full = safeHomePath(relPath);
  if (!existsSync(full)) return otherwise;
  return readFileSync(full, 'utf8');
}

export function saveText(relPath, text) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const dest = safeHomePath(relPath);
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  const temp = dest + '.' + randomUUID();
  writeFileSync(temp, String(text ?? ''), { flag: 'wx', mode: 0o600 });
  renameSync(temp, dest);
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
    if (err?.mcpCode === 'NOT_FOUND' || err?.httpStatus === 404) {
      alreadyAbsent = true;
    } else if (err?.mcpCode === 'DEADLINE_EXCEEDED' || err?.mcpCode === 'UNAVAILABLE') {
      // Proceed to post-delete verification to see if deletion actually completed
    } else {
      throw classifyError(err, { phase: 'cleanup', cleanupFailed: true, runtimeId: id });
    }
  }

  const maxChecks = options.maxVerifyChecks ?? 3;
  const verifyDelayMs = options.verifyDelayMs ?? 1500;
  for (let checkIdx = 0; checkIdx < maxChecks; checkIdx++) {
    try {
      const rtRaw = await rpc(send, token, 'list_runtimes', {}, 30000);
      const list = Array.isArray(rtRaw?.runtimes) ? rtRaw.runtimes : [];
      const stillExists = list.find(r => r?.name === name && r?.state !== 'DELETING');
      if (!stillExists) {
        return { deleted: true, verified: true, alreadyAbsent, runtimeId: id, name };
      }
    } catch (err) {
      if (err?.mcpCode === 'NOT_FOUND') {
        return { deleted: true, verified: true, alreadyAbsent, runtimeId: id, name };
      }
      if (checkIdx === maxChecks - 1) {
        throw new StudioError(
          ERROR_CODES.CLEANUP_REQUIRED,
          'Post-delete verification failed for runtime ' + id + ': ' + redactSensitive(err?.message, 200),
          { runtimeId: id, cause: err }
        );
      }
    }
    if (checkIdx < maxChecks - 1) await delay(verifyDelayMs);
  }

  throw new StudioError(
    ERROR_CODES.CLEANUP_REQUIRED,
    'Runtime ' + id + ' still reported active after delete_runtime; manual verification required.',
    { runtimeId: id }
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
        !fallbackUsed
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
