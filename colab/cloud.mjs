import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, lstatSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { sample } from '../scheduler/engine.mjs';
import { sanitizeLog } from '../redact.mjs';
import { compareColabReceipt, validateReceipt } from './report.mjs';
import { withColabExecution } from './discover.mjs';
import {stageIdentity,wrapStage,readCheckpoint,checkpointPath,validateStageResult} from './checkpoints.mjs';

const api = 'https://colaboratory.googleapis.com';
const ALLOWED_PROXY_HOST_RE = /\.(googleusercontent\.com|googleapis\.com|colab\.google\.com|colab\.research\.google\.com|colab\.dev)$/i;
const MCP_STATUS_CODES = [
  'DEADLINE_EXCEEDED',
  'UNAVAILABLE',
  'FAILED_PRECONDITION',
  'RESOURCE_EXHAUSTED',
  'NOT_FOUND',
  'ABORTED',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'INVALID_ARGUMENT',
  'ALREADY_EXISTS',
  'UNIMPLEMENTED',
  'INTERNAL',
];

export class CloudError extends Error {
  constructor(message, details = {}) {
    super(sanitizeLog(message).slice(0, 1500));
    this.name = 'CloudError';
    if (details.code !== undefined) this.code = details.code;
    if (details.mcpCode !== undefined) this.mcpCode = details.mcpCode;
    if (details.httpStatus !== undefined) this.httpStatus = details.httpStatus;
    if (details.retryable !== undefined) this.retryable = Boolean(details.retryable);
    if (details.category !== undefined) this.category = details.category;
    if (details.verdict !== undefined) this.verdict = details.verdict;
    if (details.remediation !== undefined) this.remediation = details.remediation;
    if (details.cause !== undefined) this.cause = details.cause;
  }
}

const check = (ok, message, details) => {
  if (!ok) throw new CloudError(message, details);
};
import {gpuKey} from '../autopilot/policy.mjs';
const hash = bytes => typeof bytes?.digest==='function' ? bytes.digest() : createHash('sha256').update(bytes).digest('hex');

export function isValidRuntimeId(id) {
  return (
    typeof id === 'string' &&
    /^[A-Za-z0-9_.-]{1,128}$/.test(id) &&
    !id.includes('..') &&
    !id.includes('/') &&
    id !== '.'
  );
}

export function validateProxyUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new CloudError('Unexpected or expired runtime connection', { code: 'UPLOAD_FAILED' });
  }
  check(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      ALLOWED_PROXY_HOST_RE.test(url.hostname),
    'Unexpected or expired runtime connection',
    { code: 'UPLOAD_FAILED' }
  );
  return url;
}

export function planJob(receipt, options, workers) {
  const { commit, digest } = validateReceipt(receipt);
  const { target, minutes, rate, units, maxMinutes = 9 } = options;
  check(['type-check', 'test', 'build', 'quick', 'standard', 'full'].includes(target), 'Unknown target');
  check(Number.isInteger(maxMinutes) && maxMinutes >= 1 && maxMinutes <= 180, 'Invalid maxMinutes');
  check(
    Number.isInteger(minutes) && minutes >= 1 && minutes <= maxMinutes,
    maxMinutes === 9 ? 'Choose 1–9 minutes per direct run' : 'Choose 1–' + maxMinutes + ' minutes per run'
  );
  check([rate, units].every(n => Number.isFinite(n) && n > 0), 'Enter positive units and hourly rate');
  const estimate = rate * minutes / 60;
  const affordable = estimate > 0 && estimate * 1.2 <= units;
  const route = !affordable ? 'wait' : workers === 2 && target === 'type-check' ? 'local' : 'cloud';
  return {
    target,
    maxMinutes,
    settings: {
      commit,
      digest,
      minutes,
      rate,
      units,
    },
    estimate,
    affordable,
    route,
  };
}

function file(path, limit) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Missing, linked or oversized input');
  return readFileSync(path);
}

export function loadJob(folder, target, minutes, rate, units, workers, maxMinutes) {
  const receipt = JSON.parse(file(join(folder, 'receipt.json'), 32768));
  const plan = planJob(receipt, { target, minutes, rate, units, ...(maxMinutes !== undefined ? { maxMinutes } : {}) }, workers);
  const bytes = file(join(folder, 'source.zip'), 512 * 1024 ** 2);
  check(hash(bytes) === plan.settings.digest, 'Archive changed');
  return { plan, receipt, bytes };
}

export function program(plan, filename) {
  check(/^studio-[a-f0-9-]{36}\.zip$/.test(filename), 'Invalid upload name');
  const cells = JSON.parse(readFileSync(new URL('./RepX-Colab.ipynb', import.meta.url))).cells;
  const runner = cells[1].source.join('');
  // Execute the same reviewed runner in a child so npm output cannot fill the MCP reply.
  const script =
    runner +
    '\n' +
    `
import io
archive=Path('/content/${filename}')
try:
    with tempfile.TemporaryDirectory() as work:
        summary=run_reviewed(lambda:{'source.zip':archive.read_bytes()},${JSON.stringify(plan.settings)},None,${JSON.stringify(plan.target)},Path(work)/'report.json')
        Path('result.json').write_text(json.dumps(summary))
finally:
    archive.unlink(missing_ok=True)
`;
  return `import subprocess, tempfile, sys, pathlib
with tempfile.TemporaryDirectory() as job:
    import json
    with tempfile.TemporaryFile() as log:
        subprocess.run([sys.executable,'-c',${JSON.stringify(script)}],cwd=job,check=True,stdout=log,stderr=subprocess.STDOUT)
        evidence=json.loads(pathlib.Path(job,'result.json').read_text())
        if evidence.get('state')!='finished' and not evidence.get('diagnostics'):
            log.seek(max(0,log.tell()-1200))
            evidence['diagnostics']=[dict(file='',test=evidence['steps'][-1]['name'],message=log.read().decode(errors='replace')[-480:])]
        print(json.dumps(evidence))`;
}

function combineSignal(timeoutMs, externalSignal) {
  const tSig = AbortSignal.timeout(Math.max(1, timeoutMs));
  if (!externalSignal) return tSig;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([tSig, externalSignal]);
  return tSig;
}

async function http(send, url, options, ms = 30000, externalSignal = null) {
  let r;
  try {
    r = await send(url, { ...options, redirect: 'error', signal: combineSignal(ms, externalSignal) });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new CloudError('Cancelled', { mcpCode: 'CANCELLED', retryable: false, cause: err });
    }
    if (err?.name === 'TimeoutError') {
      throw new CloudError('Google request timed out (DEADLINE_EXCEEDED)', {
        mcpCode: 'DEADLINE_EXCEEDED',
        retryable: true,
        cause: err,
      });
    }
    throw new CloudError('Google request refused or unavailable', {
      mcpCode: 'UNAVAILABLE',
      retryable: true,
      cause: err,
    });
  }
  if (!r.ok) {
    const mcpByHttp = {
      400: 'FAILED_PRECONDITION',
      401: 'UNAUTHENTICATED',
      403: 'PERMISSION_DENIED',
      404: 'NOT_FOUND',
      409: 'ABORTED',
      429: 'RESOURCE_EXHAUSTED',
      500: 'INTERNAL',
      501: 'UNIMPLEMENTED',
      503: 'UNAVAILABLE',
      504: 'DEADLINE_EXCEEDED',
    };
    const mcpCode = mcpByHttp[r.status] || (r.status >= 500 ? 'UNAVAILABLE' : undefined);
    throw new CloudError('Google request refused or unavailable (HTTP ' + r.status + ')', {
      httpStatus: r.status,
      mcpCode,
      retryable: r.status >= 500 || r.status === 429,
    });
  }
  return r;
}

export function parseMcpError(rawText, httpStatus, parsedMsg) {
  const candidates = [];
  if (parsedMsg?.error) {
    candidates.push(
      parsedMsg.error.status,
      parsedMsg.error.data?.status,
      parsedMsg.error.message
    );
  }
  if (parsedMsg?.result) {
    candidates.push(
      parsedMsg.result.structuredContent?.status,
      parsedMsg.result.structuredContent?.error?.status,
      parsedMsg.result.structuredContent?.error?.message,
      ...(Array.isArray(parsedMsg.result.content) ? parsedMsg.result.content.map(c => c?.text) : [])
    );
  }
  candidates.push(rawText);

  let detected = null;
  for (const cand of candidates) {
    if (typeof cand !== 'string' || !cand) continue;
    const upper = cand.toUpperCase();
    for (const code of MCP_STATUS_CODES) {
      if (upper.includes(code)) {
        detected = code;
        break;
      }
    }
    if (detected) break;
  }

  if (!detected && httpStatus) {
    const map = {
      400: 'FAILED_PRECONDITION',
      401: 'UNAUTHENTICATED',
      403: 'PERMISSION_DENIED',
      404: 'NOT_FOUND',
      409: 'ABORTED',
      429: 'RESOURCE_EXHAUSTED',
      501: 'UNIMPLEMENTED',
      503: 'UNAVAILABLE',
      504: 'DEADLINE_EXCEEDED',
    };
    detected = map[httpStatus] || (httpStatus >= 500 ? 'UNAVAILABLE' : null);
  }

  let detail =
    parsedMsg?.error?.message ||
    parsedMsg?.result?.structuredContent?.error?.message ||
    (Array.isArray(parsedMsg?.result?.content) ? parsedMsg.result.content.map(c => c?.text).filter(Boolean).join(' ') : '') ||
    '';
  if (!detail && rawText && !rawText.trim().startsWith('{')) detail = rawText;
  detail = sanitizeLog(detail).slice(0, 400).trim();

  const retryable =
    ['DEADLINE_EXCEEDED', 'UNAVAILABLE', 'ABORTED', 'RESOURCE_EXHAUSTED'].includes(detected) ||
    (httpStatus !== undefined && httpStatus >= 500);

  const msg = detected
    ? `MCP request failed (${detected})${detail ? ': ' + detail : ''}`
    : detail || 'MCP request failed';

  return new CloudError(msg, {
    mcpCode: detected || undefined,
    httpStatus,
    retryable,
  });
}

export async function rpc(send, token, name, args, timeout = 30000, options = {}) {
  const id = randomUUID();
  let r;
  try {
    r = await send(api + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      redirect: 'error',
      signal: combineSignal(timeout, options.signal),
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new CloudError('Cancelled', { mcpCode: 'CANCELLED', retryable: false, cause: err });
    }
    if (err?.name === 'TimeoutError') {
      throw new CloudError('MCP call timed out (DEADLINE_EXCEEDED)', {
        mcpCode: 'DEADLINE_EXCEEDED',
        retryable: true,
        cause: err,
      });
    }
    throw new CloudError('Google MCP unavailable: ' + (err?.message || 'network failure'), {
      mcpCode: 'UNAVAILABLE',
      retryable: true,
      cause: err,
    });
  }

  const raw = typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json());
  let frames = [];
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      frames = [JSON.parse(trimmed)];
    } else {
      frames = trimmed
        .split(/\r?\n/)
        .filter(x => x.startsWith('data:'))
        .map(x => x.slice(5).trim())
        .filter(Boolean)
        .map(x => JSON.parse(x));
    }
  } catch {
    if (!r.ok) throw parseMcpError(raw.slice(0, 2000), r.status, null);
    throw new CloudError('Malformed MCP response', {
      httpStatus: r.status,
      mcpCode: r.status >= 500 ? 'UNAVAILABLE' : undefined,
      retryable: r.status >= 500,
    });
  }

  const matching = frames.filter(x => x?.id === id);
  const msg = matching.length===1?matching[0]:null;
  if(r.ok && !msg && frames.some(x=>x?.result && !x?.result?.isError)) throw new CloudError('Mismatched MCP response identity',{retryable:false});
  // Errors may omit a request ID; they are never accepted as success.
  if(!msg && !r.ok) throw parseMcpError(raw.slice(0,2000),r.status,null);
  if (!r.ok || !msg?.result || msg.error || msg.result.isError) {
    throw parseMcpError(raw.slice(0, 2000), r.ok ? undefined : r.status, msg || frames.find(x=>x?.error||x?.result?.isError));
  }
  if (['delete_session', 'delete_runtime'].includes(name)) return;
  if (msg.result.structuredContent !== undefined) return msg.result.structuredContent;
  const textContent = msg.result.content?.[0]?.text;
  return textContent ? JSON.parse(textContent) : {};
}

/**
 * Executes code via Colab MCP `execute_code` and re-attaches using the exact SAME
 * `session` and `executionId` on DEADLINE_EXCEEDED / UNAVAILABLE (600s MCP cutoff).
 */
export async function executeCodeResumable(send, token, params, options = {}) {
  const { session, executionId, code } = params;
  check(typeof session === 'string' && session.includes('/sessions/'), 'Invalid Colab session');
  check(typeof executionId === 'string' && executionId.length >= 8, 'Invalid executionId');
  check(typeof code === 'string' && code.length > 0, 'Empty code payload');

  const rpcTimeoutMs = options.rpcTimeoutMs ?? 600000;
  const overallTimeoutMs = options.overallTimeoutMs ?? 1800000;
  const maxAttempts = options.maxAttempts ?? 6;
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const deadline = Date.now() + overallTimeoutMs;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.signal?.aborted) {
      throw new CloudError('Execution cancelled', { mcpCode: 'CANCELLED', retryable: false });
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new CloudError('Execution deadline exceeded (DEADLINE_EXCEEDED)', {
        mcpCode: 'DEADLINE_EXCEEDED',
        retryable: false,
      });
    }
    try {
      const result = await rpc(
        send,
        token,
        'execute_code',
        { session, executionId, code },
        Math.min(rpcTimeoutMs, remaining),
        { signal: options.signal }
      );
      check(
        result?.executionId === executionId && result?.session === session,
        'Mismatched or stale execution response'
      );
      if (result.executionError) {
        const errInfo = result.executionError;
        const msg = sanitizeLog(`${errInfo.ename || 'ExecutionError'}: ${errInfo.evalue || 'failed'}`).slice(0, 600);
        throw new CloudError(msg, { code: 'EXECUTION_ERROR' });
      }
      return result;
    } catch (err) {
      if (options.signal?.aborted || err?.mcpCode === 'CANCELLED') throw err;
      const resumable =
        err?.mcpCode === 'DEADLINE_EXCEEDED' ||
        err?.mcpCode === 'UNAVAILABLE' ||
        err?.httpStatus === 503 ||
        err?.httpStatus === 504;
      if (resumable && options.recoverResult && Date.now() < deadline) {
        // Read-only recovery before reattaching, never a second execution ID.
        const recovered = await options.recoverResult(Math.max(1, Math.min(5000, deadline-Date.now())));
        if (options.signal?.aborted) throw new CloudError('Execution cancelled', {mcpCode:'CANCELLED'});
        if (recovered && Date.now()<deadline) return {session,executionId,stdout:JSON.stringify(recovered),checkpointRecovered:true};
      }
      if (!resumable || attempt >= maxAttempts || Date.now() >= deadline) {
        throw err;
      }
      options.onRetry?.({ attempt, mcpCode: err.mcpCode, session, executionId });
      const waitMs =
        err?.mcpCode === 'DEADLINE_EXCEEDED'
          ? retryDelayMs
          : Math.min(15000, retryDelayMs * Math.pow(2, attempt - 1));
      await delay(Math.min(waitMs, Math.max(0, deadline - Date.now())), undefined, {
        signal: options.signal,
      }).catch(() => {
        throw new CloudError('Execution cancelled', { mcpCode: 'CANCELLED', retryable: false });
      });
    }
  }
}

export async function getRuntimeConnection(send, token, runtimeId, options = {}) {
  check(isValidRuntimeId(runtimeId), 'Invalid runtime');
  const runtime = 'runtimes/' + runtimeId;
  let info = null;

  if (!options.preferRest) {
    try {
      const mcpRes = await rpc(send, token, 'get_runtime', { name: runtime }, 30000, { signal: options.signal });
      info = mcpRes?.runtime ?? mcpRes;
    } catch (err) {
      if (
        options.signal?.aborted ||
        err?.mcpCode === 'CANCELLED' ||
        err?.mcpCode === 'UNAUTHENTICATED' ||
        err?.mcpCode === 'PERMISSION_DENIED' ||
        err?.httpStatus === 401 ||
        err?.httpStatus === 403
      ) {
        throw err;
      }
      info = null;
    }
  }

  if (!info || !info.connectionInfo) {
    const r = await http(
      send,
      api + '/v1beta/' + runtime,
      { method: 'GET', headers: { Authorization: 'Bearer ' + token } },
      30000,
      options.signal
    );
    info = await r.json();
  }

  const { name, runtimeSpec: s, connectionInfo: c } = info || {};
  check(
    name === runtime && (options.expectedGpu ? gpuKey(s)===options.expectedGpu : s?.variant === 'VARIANT_CPU' && s.accelerator === 'NONE'),
    'Unexpected Colab runtime hardware',
    { code: 'MISSING_RUNTIME' }
  );
  check(c && c.url && c.token && Date.parse(c.expireTime) > Date.now() + 60000, 'Unexpected or expired runtime connection', {
    code: 'UPLOAD_FAILED',
  });
  const url = validateProxyUrl(c.url);
  return {
    name,
    runtimeSpec: s,
    connectionInfo: { url: url.href.replace(/\/$/, ''), token: c.token, expireTime: c.expireTime },
  };
}

/**
 * Uploads an archive in 12 MiB chunks via Jupyter Contents API (`chunk: 1..N,-1`),
 * refreshing proxy connectionInfo when expireTime < now+120s or on 404,
 * retrying transient network/5xx errors, and cleaning up partial files on failure.
 */
export async function uploadArchiveChunked(send, token, runtimeId, filename, bytes, options = {}) {
  check(isValidRuntimeId(runtimeId), 'Invalid runtime');
  check(/^studio-[a-f0-9-]{36}\.zip$/.test(filename), 'Invalid upload name');
  check(bytes && bytes.length > 0 && bytes.length <= 512 * 1024 ** 2, 'Missing or oversized archive', {
    code: 'UPLOAD_FAILED',
  });

  const chunkSize = options.chunkSize ?? 12 * 1024 * 1024;
  const uploadDeadline = Date.now() + (options.timeoutMs ?? 600000);
  const retryDelayMs = options.retryDelayMs ?? 1000;
  let conn = options.connectionInfo || null;
  let startedUpload = false;

  const refreshConn = async () => {
    const rt = await getRuntimeConnection(send, token, runtimeId, { signal: options.signal, preferRest: options.preferRest, expectedGpu:options.expectedGpu });
    conn = rt.connectionInfo;
    return conn;
  };

  const cleanupRemote = async targetConn => {
    if (!targetConn?.url || !targetConn?.token) return;
    try {
      const delPath = targetConn.url.replace(/\/$/, '') + '/api/contents/content/' + filename;
      await send(delPath, {
        method: 'DELETE',
        headers: { 'X-Colab-Runtime-Proxy-Token': targetConn.token },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      // Best effort cleanup of partial upload
    }
  };

  try {
    if (!conn || !conn.url || !conn.token || Date.parse(conn.expireTime) <= Date.now() + 120000) {
      await refreshConn();
    } else {
      validateProxyUrl(conn.url);
    }

    let pos = 0;
    let totalChunks = 0;
    let restartCount = 0;

    while (pos < bytes.length) {
      if (options.signal?.aborted) {
        throw new CloudError('Upload cancelled', { mcpCode: 'CANCELLED', retryable: false });
      }
      check(Date.now() < uploadDeadline, 'Upload time limit reached', {
        code: 'UPLOAD_FAILED',
        mcpCode: 'DEADLINE_EXCEEDED',
      });

      if (Date.parse(conn.expireTime) <= Date.now() + 120000) {
        await refreshConn();
      }

      const end = Math.min(bytes.length, pos + chunkSize);
      const chunk = bytes.length <= chunkSize ? undefined : end >= bytes.length ? -1 : Math.floor(pos / chunkSize) + 1;
      const bodyPayload = JSON.stringify({
        type: 'file',
        format: 'base64',
        ...(chunk !== undefined ? { chunk } : {}),
        content: bytes.subarray(pos, end).toString('base64'),
      });

      let uploaded = false;
      let restartNeeded = false;

      for (let attempt = 1; attempt <= 4; attempt++) {
        if (options.signal?.aborted) {
          throw new CloudError('Upload cancelled', { mcpCode: 'CANCELLED', retryable: false });
        }
        const remaining = uploadDeadline - Date.now();
        check(remaining > 0, 'Upload time limit reached', { code: 'UPLOAD_FAILED', mcpCode: 'DEADLINE_EXCEEDED' });

        const baseUrl = conn.url.replace(/\/$/, '');
        const putUrl = baseUrl + '/api/contents/content/' + filename;
        let res;
        try {
          res = await send(putUrl, {
            method: 'PUT',
            headers: {
              'X-Colab-Runtime-Proxy-Token': conn.token,
              'Content-Type': 'application/json',
            },
            body: bodyPayload,
            redirect: 'error',
            signal: combineSignal(Math.min(120000, remaining), options.signal),
          });
          startedUpload = true;
        } catch (err) {
          if (options.signal?.aborted) {
            throw new CloudError('Upload cancelled', { mcpCode: 'CANCELLED', retryable: false, cause: err });
          }
          if (attempt >= 4) {
            throw new CloudError('Chunk upload network failure: ' + (err?.message || 'error'), {
              code: 'UPLOAD_FAILED',
              mcpCode: 'UNAVAILABLE',
              retryable: true,
              cause: err,
            });
          }
          await delay(Math.min(retryDelayMs * Math.pow(2, attempt - 1), 8000), undefined, {
            signal: options.signal,
          }).catch(() => {});
          continue;
        }

        if (res.ok) {
          uploaded = true;
          break;
        }

        if (res.status === 404 || res.status === 401 || res.status === 403) {
          if (attempt >= 3) {
            throw new CloudError('Upload proxy connection rejected (HTTP ' + res.status + ')', {
              code: 'UPLOAD_FAILED',
              httpStatus: res.status,
            });
          }
          const prevUrl = baseUrl;
          await refreshConn();
          const newUrl = conn.url.replace(/\/$/, '');
          if (pos > 0 && newUrl !== prevUrl && restartCount < 2) {
            restartCount++;
            restartNeeded = true;
            break;
          }
          continue;
        }

        if (res.status >= 500 || res.status === 429) {
          if (attempt >= 4) {
            throw new CloudError('Upload chunk failed (HTTP ' + res.status + ')', {
              code: 'UPLOAD_FAILED',
              httpStatus: res.status,
              mcpCode: res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE',
            });
          }
          await delay(Math.min(retryDelayMs * Math.pow(2, attempt - 1), 8000), undefined, {
            signal: options.signal,
          }).catch(() => {});
          continue;
        }

        throw new CloudError('Upload rejected (HTTP ' + res.status + ')', {
          code: 'UPLOAD_FAILED',
          httpStatus: res.status,
        });
      }

      if (restartNeeded) {
        pos = 0;
        totalChunks = 0;
        continue;
      }
      if (!uploaded) {
        throw new CloudError('Upload failed after retries', { code: 'UPLOAD_FAILED' });
      }
      totalChunks++;
      pos = end;
      options.onProgress?.({ phase: 'Uploading source', uploadedBytes: pos, totalBytes: bytes.length, chunk });
    }

    return {
      filename,
      remotePath: '/content/' + filename,
      bytes: bytes.length,
      chunks: totalChunks,
      connectionInfo: conn,
    };
  } catch (err) {
    if (startedUpload) await cleanupRemote(conn);
    throw err;
  }
}

/**
 * Downloads a file from the Colab runtime via GET {url}/files/{path} using X-Colab-Runtime-Proxy-Token,
 * bypassing the 32 KiB execute_code stdout limit.
 */
export async function downloadRuntimeFile(send, connectionInfo, remotePath, options = {}) {
  let conn = connectionInfo;
  check(conn && conn.url && conn.token, 'Missing runtime proxy connection for file download', { code: 'UPLOAD_FAILED' });

  const normalized = String(remotePath || '').replace(/^\/+/, '');
  check(
    normalized.length > 0 &&
      !normalized.includes('\\') &&
      !normalized.includes('?') &&
      !normalized.includes('#') &&
      !normalized.split('/').some(seg => !seg || seg === '.' || seg === '..'),
    'Invalid remote file path',
    { code: 'UPLOAD_FAILED' }
  );

  const maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
  const retryDelayMs = options.retryDelayMs ?? 1000;

  if (options.refreshConnection && Date.parse(conn.expireTime) <= Date.now() + 120000) {
    conn = await options.refreshConnection();
  }
  validateProxyUrl(conn.url);

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (options.signal?.aborted) {
      throw new CloudError('Download cancelled', { mcpCode: 'CANCELLED', retryable: false });
    }
    const targetUrl = conn.url.replace(/\/$/, '') + '/files/' + normalized;
    let res;
    try {
      res = await send(targetUrl, {
        method: 'GET',
        headers: { 'X-Colab-Runtime-Proxy-Token': conn.token },
        redirect: 'error',
        signal: combineSignal(options.timeoutMs ?? 60000, options.signal),
      });
    } catch (err) {
      if (options.signal?.aborted) {
        throw new CloudError('Download cancelled', { mcpCode: 'CANCELLED', retryable: false, cause: err });
      }
      if (attempt >= 3) {
        throw new CloudError('Runtime file download failed: ' + (err?.message || 'network error'), {
          code: 'UPLOAD_FAILED',
          mcpCode: 'UNAVAILABLE',
          cause: err,
        });
      }
      await delay(retryDelayMs * attempt, undefined, { signal: options.signal }).catch(() => {});
      continue;
    }

    if (res.status === 404 && options.refreshConnection && attempt < 2) {
      conn = await options.refreshConnection();
      validateProxyUrl(conn.url);
      continue;
    }
    if ((res.status >= 500 || res.status === 429) && attempt < 3) {
      await delay(retryDelayMs * attempt, undefined, { signal: options.signal }).catch(() => {});
      continue;
    }
    if (!res.ok) {
      throw new CloudError('Runtime file download failed (HTTP ' + res.status + ')', {
        code: 'UPLOAD_FAILED',
        httpStatus: res.status,
      });
    }

    const buf = Buffer.from(await res.arrayBuffer());
    check(buf.length <= maxBytes, 'Downloaded file exceeds safety size limit', { code: 'UPLOAD_FAILED' });
    return {
      bytes: buf,
      text: buf.toString('utf8'),
      status: res.status,
      connectionInfo: conn,
    };
  }
}

export async function runJob(job, id, token, send = fetch, warn = console.error) {
  check(isValidRuntimeId(id), 'Invalid runtime');
  const { receipt, bytes } = job;
  const plan = planJob(receipt, { ...job.plan.settings, target: job.plan.target }, 0);
  check(plan.affordable && hash(bytes) === plan.settings.digest, 'Budget or archive check failed');
  const runtime = 'runtimes/' + id;
  const r = await http(send, api + '/v1beta/' + runtime, { method: 'GET', headers: { Authorization: 'Bearer ' + token } });
  const { name, runtimeSpec: s, connectionInfo: c } = await r.json();
  check(name === runtime && s?.variant === 'VARIANT_CPU' && s.accelerator === 'NONE', 'Select an existing CPU runtime');
  const url = validateProxyUrl(c.url);
  check(c.token && Date.parse(c.expireTime) > Date.now() + 60000, 'Unexpected or expired runtime connection');
  const key = randomUUID();
  const filename = 'studio-' + key + '.zip';
  const session = runtime + '/sessions/s-' + key;
  const path = url.href.replace(/\/$/, '') + '/api/contents/content/' + filename;
  const headers = { 'X-Colab-Runtime-Proxy-Token': c.token, 'Content-Type': 'application/json' };
  let started = false;
  const uploadDeadline = Date.now() + 240000;
  try {
    const size = 12 * 1024 ** 2;
    for (let pos = 0; pos < bytes.length; pos += size) {
      check(Date.now() < uploadDeadline, 'Upload time limit reached');
      const chunk = bytes.length <= size ? undefined : pos + size >= bytes.length ? -1 : pos / size + 1;
      await http(
        send,
        path,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            type: 'file',
            format: 'base64',
            ...(chunk !== undefined ? { chunk } : {}),
            content: bytes.subarray(pos, pos + size).toString('base64'),
          }),
        },
        Math.max(1, Math.min(120000, uploadDeadline - Date.now()))
      );
    }
    const code = program(plan, filename);
    started = true;
    const executionId = randomUUID();
    const result = await rpc(send, token, 'execute_code', { session, executionId, code }, 600000);
    check(
      result.executionId === executionId &&
        result.session === session &&
        !result.executionError &&
        !result.outputTruncated &&
        typeof result.stdout === 'string' &&
        result.stdout.length <= 32768,
      'Incomplete execution response'
    );
    const report = JSON.parse(result.stdout);
    check((report.schema === 3 || report.schema === 4) && report.target === plan.target && report.state !== 'checkpoint', 'Unexpected report');
    const summary = compareColabReceipt(receipt, report);
    return { report, summary };
  } finally {
    if (started) {
      try {
        await rpc(send, token, 'delete_session', { name: session });
      } catch {
        warn('Check session cleanup in Colab: ' + session);
      }
    }
    try {
      const res = await send(path, { method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!res.ok && res.status !== 404) throw Error();
    } catch {
      warn('Check for an upload left in /content/' + filename);
    }
  }
}

export const STAGED_SEQUENCE = [
  { id: '01-preflight', name: 'preflight', label: '01 Environment Preflight' },
  { id: '02-source-integrity', name: 'source-integrity', label: '02 Source Integrity & Extract' },
  { id: '03-install', name: 'install', label: '03 Install Dependencies' },
  { id: '04-structure-and-typecheck', name: 'structure-and-typecheck', label: '04 Structure & Typecheck' },
  { id: '05-changed-files', name: 'changed-files', label: '05 Changed Files Check' },
  { id: '06-build', name: 'build', label: '06 Production Build & Budgets' },
  { id: '07-test', name: 'test', label: '07 Full Test Suite' },
  { id: '08-backend-validation', name: 'backend-validation', label: '08 Backend Validation & Build Proof' },
  { id: '09-assets', name: 'assets', label: '09 Asset Verification' },
  { id: '10-browser', name: 'browser', label: '10 Playwright Browser Suite' },
  { id: '11-responsive', name: 'responsive', label: '11 Responsive UX Verification' },
  { id: '12-report', name: 'report', label: '12 Schema 4 Report Download' },
  { id: '13-cleanup', name: 'cleanup', label: '13 Remote & Session Cleanup' },
];

function pythonPreamble(ctx) {
  return `import os, sys, json, re, time, shutil, zipfile, hashlib, platform, subprocess, stat, signal
from pathlib import Path

RUN_HEX = ${JSON.stringify(ctx.runHex)}
COMMIT = ${JSON.stringify(ctx.commit)}
DIGEST = ${JSON.stringify(ctx.digest)}
SHAPE = ${JSON.stringify(ctx.shape)}
GPU = ${JSON.stringify(ctx.gpu || '')}
WORKER_CAP = ${JSON.stringify(ctx.workers || 2)}
RELEASE_CHECKS = ${ctx.releaseChecks?'True':'False'}
TARGET = ${JSON.stringify(ctx.target)}
PROFILE = ${JSON.stringify(ctx.profile)}
ZIP_PATH = Path(${JSON.stringify(ctx.remoteZip)})
WORK_DIR = Path(${JSON.stringify(ctx.remoteWork)})
HOME_DIR = Path(${JSON.stringify(ctx.remoteHome)})
META_PATH = Path(${JSON.stringify(ctx.remoteMeta)})
REPORT_PATH = Path(${JSON.stringify(ctx.remoteReport)})
VITEST_JSON = Path(${JSON.stringify(ctx.remoteVitest)})
PW_DIR = ${JSON.stringify(ctx.pwDir)}
CHANGED_FILES = ${JSON.stringify(ctx.changedFiles)}

HOME_DIR.mkdir(parents=True, exist_ok=True)
ENV = {
    'PATH': os.environ.get('PATH', '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'),
    'HOME': str(HOME_DIR),
    'CI': 'true',
    'LANG': 'C.UTF-8',
    'DATABASE_URL': '',
    'GEMINI_API_KEY': '',
    'WORKOUTX_API_KEY': '',
    'WORKOUTX_ENABLED': 'false',
    'NODE_OPTIONS': '--max-old-space-size=3072',
    'PLAYWRIGHT_BROWSERS_PATH': PW_DIR if Path(PW_DIR).exists() else str(HOME_DIR / 'ms-playwright'),
}

def redact(text):
    s = str(text or '')
    s = re.sub(r'\\x1b\\[[0-?]*[ -/]*[@-~]', '', s)
    s = re.sub(r'\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|ya29\\.[A-Za-z0-9._-]+|1//[A-Za-z0-9._-]+|GOCSPX-[A-Za-z0-9._-]+)\\b', '[REDACTED]', s)
    s = re.sub(r'((?:Authorization|X-Colab-Runtime-Proxy-Token)\\s*[:=]\\s*(?:Bearer\\s+)?)[^\\s,;]+', r'\\1[REDACTED]', s, flags=re.I)
    return s

def load_meta():
    if META_PATH.exists():
        return json.loads(META_PATH.read_text())
    return dict(schema=4, run=RUN_HEX, commit=COMMIT, digest=DIGEST, target=TARGET, profile=PROFILE, sourceMode='upload', stages=[], hardware={}, startedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))

def save_meta(m):
    tmp = META_PATH.with_suffix('.tmp')
    tmp.write_text(json.dumps(m, indent=2))
    os.replace(tmp, META_PATH)

def upsert_stage(meta, stage):
    stages = [s for s in meta.get('stages', []) if s.get('id') != stage['id']]
    stages.append(stage)
    stages.sort(key=lambda s: s.get('order', 99))
    meta['stages'] = stages

def run_cmd(cmd, cwd=None, timeout_sec=1500):
    t0 = time.monotonic()
    log_path = HOME_DIR / f'cmd-{int(t0*1000)}.log'
    code = 1
    timed_out = False
    with open(log_path, 'wb') as logf:
        try:
            p = subprocess.Popen(cmd, cwd=str(cwd or WORK_DIR), env=ENV, stdout=logf, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                code = p.wait(timeout=timeout_sec)
            except subprocess.TimeoutExpired:
                timed_out = True
                try: os.killpg(p.pid, signal.SIGKILL)
                except ProcessLookupError: pass
                p.wait()
                code = 124
        except OSError as exc:
            logf.write(f'OSError: {type(exc).__name__}: {exc}\\n'.encode())
            code = 127
    raw = log_path.read_bytes().decode(errors='replace') if log_path.exists() else ''
    try: log_path.unlink(missing_ok=True)
    except Exception: pass
    return code, round(time.monotonic() - t0, 2), redact(raw), timed_out
`;
}

import {boundedStage,parsePulse,reporterSource} from './pulse.mjs';
export function buildStageScript(stageId, ctx) {
  const pre = pythonPreamble(ctx);
  switch (stageId) {
    case '01-preflight':
      return pre + `
t0 = time.monotonic()
meta = load_meta()
cpus = os.cpu_count() or 2
mem_gb = None
try:
    for line in Path('/proc/meminfo').read_text().splitlines():
        if line.startswith('MemTotal:'):
            mem_gb = round(int(line.split()[1]) / (1024 * 1024), 2)
            break
except Exception:
    pass
disk_free_gb = round(shutil.disk_usage('/content').free / (1024 ** 3), 2)
node_v = subprocess.check_output(['node', '--version'], env=ENV, text=True).strip()
npm_v = subprocess.check_output(['npm', '--version'], env=ENV, text=True).strip()
py_v = platform.python_version()
major = int(node_v.lstrip('v').split('.')[0])
workers = max(1, min(WORKER_CAP, 2 if SHAPE == "SHAPE_STANDARD" else 4, cpus // 2, int(max(0, (mem_gb or 0) - 4) // 4)))
gpu_name = ''
if GPU and shutil.which('nvidia-smi'):
    probe = subprocess.run(['nvidia-smi', '--query-gpu=name', '--format=csv,noheader'], capture_output=True, text=True, timeout=15)
    gpu_name = probe.stdout.strip()[:120] if probe.returncode == 0 else ''
ok = major >= 22 and disk_free_gb >= 1.5 and (not GPU or bool(gpu_name))
hw = dict(accelerator=gpu_name or "CPU", cpuCount=cpus, ramGb=mem_gb, diskFreeGb=disk_free_gb, os=platform.platform(), shape=SHAPE, adaptiveWorkers=workers)
meta.update(node=node_v, npm=npm_v, python=py_v, hardware=hw)
stage = dict(
    id='01-preflight', name='preflight', label='Environment Preflight', order=1,
    status='passed' if ok else 'failed', exitCode=0 if ok else 1,
    seconds=round(time.monotonic() - t0, 2),
    summary=f'Node {node_v}, npm {npm_v}, Python {py_v}, {cpus} CPUs, {mem_gb} GB RAM, {disk_free_gb} GB free, workers={workers}',
    reason=None if ok else ('Node 22+ required' if major < 22 else ('GPU unavailable' if GPU and not gpu_name else 'Insufficient disk space in /content')),
    details=hw,
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '02-source-integrity':
      return pre + `
t0 = time.monotonic()
meta = load_meta()
reason = None
details = {}
ok = False
try:
    if not ZIP_PATH.exists() or ZIP_PATH.is_symlink() or not ZIP_PATH.is_file():
        raise ValueError('Uploaded archive missing or unsafe')
    sz = ZIP_PATH.stat().st_size
    if sz <= 0 or sz > 512 * 1024 ** 2:
        raise ValueError('Archive size out of bounds')
    with open(ZIP_PATH, 'rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    if digest != DIGEST:
        raise ValueError('Archive SHA-256 mismatch against receipt.digest')
    if WORK_DIR.exists():
        shutil.rmtree(WORK_DIR, ignore_errors=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP_PATH, 'r') as z:
        comment = z.comment.decode(errors='replace')
        if comment != COMMIT or not re.fullmatch('[a-f0-9]{40}', comment):
            raise ValueError('Archive git comment does not match receipt.commit')
        total_uncompressed = sum(i.file_size for i in z.infolist())
        if total_uncompressed > 8 * 1024 ** 3:
            raise ValueError('Uncompressed archive exceeds 8 GiB limit')
        for info in z.infolist():
            p = Path(info.filename)
            if p.is_absolute() or '..' in p.parts or stat.S_ISLNK(info.external_attr >> 16):
                raise ValueError(f'Unsafe archive entry rejected: {info.filename}')
        z.extractall(WORK_DIR)
        for info in z.infolist():
            if not info.is_dir() and (info.external_attr >> 16) & 0o111:
                (WORK_DIR / info.filename).chmod(0o755)
        details = dict(zipBytes=sz, uncompressedBytes=total_uncompressed, entries=len(z.infolist()), commit=comment)
    pkg = json.loads((WORK_DIR / 'package.json').read_text())
    if pkg.get('name') != 'repx-ai' or not (WORK_DIR / 'package-lock.json').is_file():
        raise ValueError('Extracted project is not repx-ai or is missing package-lock.json')
    ok = True
except Exception as exc:
    reason = redact(str(exc))[:400]
finally:
    try: ZIP_PATH.unlink(missing_ok=True)
    except Exception: pass

stage = dict(
    id='02-source-integrity', name='source-integrity', label='Source Integrity & Extract', order=2,
    status='passed' if ok else 'failed', exitCode=0 if ok else 1,
    seconds=round(time.monotonic() - t0, 2),
    summary='SHA-256, commit comment, zip safety verified and archive deleted' if ok else (reason or 'Source integrity failed'),
    reason=reason,
    details=details,
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '03-install':
      return pre + `
meta = load_meta()
code, secs, out, timed_out = run_cmd(['npm', 'ci', '--include=dev', '--no-audit', '--no-fund'], timeout_sec=1500)
gpu_task = 'not requested'
if GPU and code == 0 and not timed_out:
    scripts = json.loads((WORK_DIR / 'package.json').read_text()).get('scripts', {})
    gpu_task = 'hardware probe only'
    if 'verify:gpu' in scripts:
        gpu_task = 'verify:gpu'
        code, extra, output, timed_out = run_cmd(['npm', 'run', 'verify:gpu'], timeout_sec=900)
        secs += extra
        out += output
status = 'timeout' if timed_out else ('passed' if code == 0 else 'failed')
stage = dict(
    id='03-install', name='install', label='Install Dependencies', order=3,
    status=status, exitCode=code, seconds=secs,
    summary=('Dependencies installed • '+gpu_task) if code == 0 else f'Install / {gpu_task} failed with exit {code}',
    reason=None if code == 0 else out[-1200:],
    details=dict(tail=out[-1200:]),
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '04-structure-and-typecheck':
      return pre + `
meta = load_meta()
c1, s1, o1, to1 = run_cmd(['npm', 'run', 'check:structure'], timeout_sec=300)
if c1 == 0 and not to1:
    c2, s2, o2, to2 = run_cmd(['npm', 'run', 'type-check'], timeout_sec=600)
else:
    c2, s2, o2, to2 = (0 if to1 else c1), 0.0, '', False
total_s = round(s1 + s2, 2)
timed_out = to1 or to2
code = 124 if timed_out else (c2 if c1 == 0 else c1)
ok = code == 0 and not timed_out
status = 'timeout' if timed_out else ('passed' if ok else 'failed')
meta['typeCheckPassed'] = ok
stage = dict(
    id='04-structure-and-typecheck', name='structure-and-typecheck', label='Structure & Typecheck', order=4,
    status=status, exitCode=code, seconds=total_s,
    summary='check:structure and type-check passed' if ok else ('check:structure failed' if c1 != 0 else f'type-check failed with exit {c2}'),
    reason=None if ok else (o1 if c1 != 0 else o2)[-1400:],
    details=dict(structureCode=c1, typeCheckCode=c2, tail=(o1 + '\\n' + o2)[-1400:]),
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '05-changed-files':
      return pre + `
t0 = time.monotonic()
meta = load_meta()
workers = meta.get('hardware', {}).get('adaptiveWorkers', 2)
if not CHANGED_FILES:
    stage = dict(
        id='05-changed-files', name='changed-files', label='Changed Files Check', order=5,
        status='not_applicable', exitCode=0, seconds=round(time.monotonic() - t0, 2),
        summary='Not applicable: no changedFiles subset supplied',
        reason='No changedFiles list supplied; full test suite runs in Stage 07.',
        details=dict(changedFiles=[], selectedTests=[]),
    )
else:
    sel_script = f"import {{selectTestsForChanges}} from '{WORK_DIR}/scripts/dev/validateChanged.ts'; const r = await selectTestsForChanges({json.dumps(CHANGED_FILES)}); console.log(JSON.stringify(r));"
    c_sel, s_sel, o_sel, to_sel = run_cmd(['node', '--input-type=module', '--import', 'tsx', '-e', sel_script], timeout_sec=120)
    selected = []
    if c_sel == 0:
        try:
            selected = json.loads(o_sel.strip().splitlines()[-1]).get('selectedTests', [])
        except Exception:
            selected = []
    if not isinstance(selected,list) or len(selected)>500 or not all(isinstance(x,str) and x and not x.startswith(('-', '/')) and '..' not in x.split('/') and len(x)<512 for x in selected):
        selected = []
    if not selected:
        stage = dict(
            id='05-changed-files', name='changed-files', label='Changed Files Check', order=5,
            status='not_applicable', exitCode=0, seconds=round(time.monotonic() - t0, 2),
            summary=f'No targeted test files matched {len(CHANGED_FILES)} changed file(s); covered by full suite',
            reason='No direct test file mapped to changedFiles; full suite covers all checks.',
            details=dict(changedFiles=CHANGED_FILES[:50], selectedTests=[]),
        )
    else:
        c_run, s_run, o_run, to_run = run_cmd(['npx', 'vitest', 'run', *selected, f'--maxWorkers={workers}', '--reporter=dot'], timeout_sec=600)
        status = 'timeout' if to_run else ('passed' if c_run == 0 else 'failed')
        stage = dict(
            id='05-changed-files', name='changed-files', label='Changed Files Check', order=5,
            status=status, exitCode=c_run, seconds=round(s_sel + s_run, 2),
            summary=f'Targeted Vitest ({len(selected)} file(s)): {status}',
            reason=None if c_run == 0 else o_run[-1200:],
            details=dict(changedFiles=CHANGED_FILES[:50], selectedTests=selected[:50], tail=o_run[-1000:]),
        )
if PROFILE == 'quick' and stage['status']=='not_applicable':
    stage.update(status='failed',exitCode=1,summary='Quick could not select tests',reason='No safe targeted tests were selected. Check the repository selector or run Full.')
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '06-build':
      return pre + `
meta = load_meta()
c1, s1, o1, to1 = run_cmd(['npm', 'run', 'build'], timeout_sec=900)
if c1 == 0 and not to1:
    c2, s2, o2, to2 = run_cmd(['npm', 'run', 'check:budgets'], timeout_sec=180)
else:
    c2, s2, o2, to2 = (0 if to1 else c1), 0.0, '', False
total_s = round(s1 + s2, 2)
timed_out = to1 or to2
code = 124 if timed_out else (c2 if c1 == 0 else c1)
ok = code == 0 and not timed_out
status = 'timeout' if timed_out else ('passed' if ok else 'failed')
meta['buildPassed'] = ok
stage = dict(
    id='06-build', name='build', label='Production Build & Budgets', order=6,
    status=status, exitCode=code, seconds=total_s,
    summary='build and check:budgets passed' if ok else ('build failed' if c1 != 0 else 'check:budgets failed'),
    reason=None if ok else (o1 if c1 != 0 else o2)[-1400:],
    details=dict(buildCode=c1, budgetsCode=c2, distExists=(WORK_DIR / 'dist' / 'index.html').is_file(), tail=(o1 + '\\n' + o2)[-1400:]),
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '07-test':
      return pre + `
meta = load_meta()
workers = meta.get('hardware', {}).get('adaptiveWorkers', 2)
reporter = HOME_DIR / 'studio-progress.mjs'
reporter.write_text(${JSON.stringify(reporterSource(ctx.runHex,ctx.commit))}, encoding='utf-8')
code, secs, out, timed_out = run_cmd(
    ['npm', 'test', '--', f'--maxWorkers={workers}', '--reporter=default', f'--reporter={reporter}', '--reporter=json', f'--outputFile.json={VITEST_JSON}'],
    timeout_sec=1500
)
counts = None
diagnostics = []
skipped_tests = []
if VITEST_JSON.is_file() and not VITEST_JSON.is_symlink() and VITEST_JSON.stat().st_size <= 64 * 1024 ** 2:
    try:
        v = json.loads(VITEST_JSON.read_text())
        keys = ['numTotalTests', 'numPassedTests', 'numFailedTests', 'numPendingTests', 'numTodoTests']
        nums = [v[k] for k in keys]
        if type(v.get('success')) is bool and all(type(x) is int and 0 <= x <= 10000000 for x in nums) and nums[0] == sum(nums[1:]):
            counts = dict(zip(['total', 'passed', 'failed', 'skipped', 'todo'], nums), success=v['success'])
        root_prefix = str(WORK_DIR).replace('\\\\', '/').rstrip('/') + '/'
        for suite in v.get('testResults', []):
            if not isinstance(suite, dict): continue
            rel_file = str(suite.get('name', '')).replace('\\\\', '/').replace(root_prefix, '')[-200:]
            assertions = suite.get('assertionResults', []) or []
            if suite.get('status') == 'failed' and not assertions and suite.get('message'):
                msg = redact(suite.get('message'))
                diagnostics.append(dict(file=rel_file, test='Suite execution error', message=msg[:600], stack=msg[:1500], expected=None, actual=None, status='failed'))
            for case in assertions:
                if not isinstance(case, dict): continue
                st = case.get('status')
                tname = redact(case.get('fullName') or case.get('title') or '')[:200]
                if st == 'failed':
                    msgs = case.get('failureMessages') or []
                    dets = case.get('failureDetails') or []
                    raw_msg = redact(msgs[0] if msgs else 'failed')
                    original_stack = raw_msg
                    d0 = dets[0] if dets and isinstance(dets[0], dict) else {}
                    evidence = [d0.get('message'), d0.get('cause'), *msgs]
                    useful = [redact(str(x)) for x in evidence if x and 'STACK_TRACE_ERROR' not in str(x).splitlines()[0]]
                    if useful:
                        raw_msg = useful[0]
                    elif 'STACK_TRACE_ERROR' in raw_msg:
                        frames = [line.strip() for line in raw_msg.splitlines() if rel_file in line]
                        raw_msg = 'Cause unavailable in Vitest JSON. ' + ' '.join(frames[:1])
                    exp = d0.get('expected')
                    act = d0.get('actual')
                    if exp is None:
                        m_e = re.search(r'Expected:\\s*(.+)', raw_msg)
                        if m_e: exp = m_e.group(1)[:200]
                    if act is None:
                        m_a = re.search(r'(?:Received|Actual):\\s*(.+)', raw_msg)
                        if m_a: act = m_a.group(1)[:200]
                    diagnostics.append(dict(
                        file=rel_file, test=tname, message=raw_msg[:600], stack=original_stack[:1500],
                        expected=redact(str(exp))[:200] if exp is not None else None,
                        actual=redact(str(act))[:200] if act is not None else None,
                        status='failed',
                    ))
                elif st in ('pending', 'skipped', 'todo'):
                    cmeta = case.get('meta') if isinstance(case.get('meta'), dict) else {}
                    skipped_tests.append(dict(file=rel_file, test=tname, status=st, reason=redact(cmeta.get('skipReason') or st)[:200]))
    except Exception as exc:
        diagnostics.append(dict(file='', test='Vitest JSON parse', message=redact(str(exc))[:400], stack=None, expected=None, actual=None, status='failed'))

if timed_out:
    status = 'timeout'
elif code == 0 and (not counts or not counts['success'] or not counts['total'] or counts['failed'] > 0):
    code = 65
    status = 'failed'
elif code != 0 or not counts or counts['failed'] > 0 or counts['skipped'] > 0 or counts['todo'] > 0 or len(skipped_tests) > 0:
    status = 'failed'
else:
    status = 'passed'

if not counts and not diagnostics:
    hints = [s for s in out.splitlines() if re.search(r'Error|[Tt]imed out|Aborted|failed|SIG[A-Z]+',s)]
    diagnostics.append(dict(file='',test='Vitest process',message=redact(('Exit '+str(code)+' • '+' '.join(hints[-5:]))[:600]),stack=None,status='failed'))
meta['tests'] = counts
meta['diagnostics'] = diagnostics[:30]
meta['skippedTests'] = skipped_tests
summary = (
    f"{counts['passed']}/{counts['total']} passed, {counts['failed']} failed, {counts['skipped']} skipped, {counts['todo']} todo"
    if counts else f'Vitest exited {code} without usable counts'
)
reason = None if status == 'passed' else (
    'Time limit exceeded' if timed_out else
    (f"{counts['failed']} failed, {counts['skipped']} skipped, {counts['todo']} todo" if counts and counts['failed'] else out[-1000:])
)
stage = dict(
    id='07-test', name='test', label='Full Test Suite', order=7,
    status=status, exitCode=code, seconds=secs,
    summary=summary, reason=reason,
    details=dict(workers=workers, counts=counts, failureCount=len(diagnostics), skippedCount=len(skipped_tests), tail=out[-1000:]),
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '08-backend-validation':
      return pre + `
t0 = time.monotonic()
meta = load_meta()
type_ok = bool(meta.get('typeCheckPassed'))
backend = dict(files=0, total=0, passed=0, failed=0, skipped=0, todo=0, typeCheckPassed=type_ok, buildIntegrityPassed=False)
parse_err = None
if VITEST_JSON.is_file():
    try:
        v = json.loads(VITEST_JSON.read_text())
        root_prefix = str(WORK_DIR).replace('\\\\', '/').rstrip('/') + '/'
        for suite in v.get('testResults', []):
            if not isinstance(suite, dict): continue
            rel_file = str(suite.get('name', '')).replace('\\\\', '/').replace(root_prefix, '').lstrip('/')
            if rel_file.startswith('src/backend/') or '/backend/' in rel_file:
                backend['files'] += 1
                for case in suite.get('assertionResults', []) or []:
                    st = case.get('status')
                    backend['total'] += 1
                    if st == 'passed': backend['passed'] += 1
                    elif st == 'failed': backend['failed'] += 1
                    elif st == 'todo': backend['todo'] += 1
                    else: backend['skipped'] += 1
    except Exception as exc:
        parse_err = redact(str(exc))[:300]
try:
    VITEST_JSON.unlink(missing_ok=True)
except Exception:
    pass

c_chk, s_chk, o_chk, to_chk = run_cmd(['npm', 'run', 'check:build'], timeout_sec=180)
backend['buildIntegrityPassed'] = (c_chk == 0 and not to_chk)
ok = (
    not parse_err and
    type_ok and
    backend['buildIntegrityPassed'] and
    backend['total'] > 0 and
    backend['failed'] == 0 and
    backend['skipped'] == 0 and
    backend['todo'] == 0 and
    backend['passed'] == backend['total']
)
status = 'timeout' if to_chk else ('passed' if ok else 'failed')
reason = None if ok else (parse_err or ('Typecheck failed in Stage 04' if not type_ok else ('check:build failed' if not backend['buildIntegrityPassed'] else f"Backend tests: {backend['passed']}/{backend['total']} passed, {backend['failed']} failed, {backend['skipped']} skipped")))
meta['backendTests'] = backend
stage = dict(
    id='08-backend-validation', name='backend-validation', label='Backend Validation & Build Proof', order=8,
    status=status, exitCode=0 if ok else (124 if to_chk else (c_chk or 1)),
    seconds=round(time.monotonic() - t0, 2),
    summary=f"Backend {backend['passed']}/{backend['total']} passed ({backend['files']} files), typeCheck={type_ok}, check:build={backend['buildIntegrityPassed']}",
    reason=reason,
    details=backend,
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '09-assets':
      return pre + `
meta = load_meta()
c1, s1, o1, to1 = run_cmd(['npm', 'run', 'assets:check-public'], timeout_sec=180)
c2, s2, o2, to2 = run_cmd(['npm', 'run', 'assets:check'], timeout_sec=180)
timed_out = to1 or to2
code = 124 if timed_out else (c1 if c1 != 0 else c2)
ok = code == 0 and not timed_out
status = 'timeout' if timed_out else ('passed' if ok else 'failed')
stage = dict(
    id='09-assets', name='assets', label='Asset Verification', order=9,
    status=status, exitCode=code, seconds=round(s1 + s2, 2),
    summary='assets:check-public and assets:check passed' if ok else 'Asset verification failed',
    reason=None if ok else (o1 + '\\n' + o2)[-1000:],
    details=dict(publicCode=c1, equipmentCode=c2, publicOut=o1.strip()[-300:], equipmentOut=o2.strip()[-300:]),
)
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '10-browser':
      return pre + `
meta = load_meta()
t0 = time.monotonic()
probe_js = "import { chromium } from '@playwright/test'; import { existsSync } from 'node:fs'; const p = chromium.executablePath(); if (!existsSync(p)) { console.log('MISSING'); process.exit(2); } const b = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] }); await b.close(); console.log('READY:' + p);"
c_probe, _, o_probe, _ = run_cmd(['node', '--input-type=module', '-e', probe_js], timeout_sec=120)
installed_now = False
if c_probe != 0:
    c_inst, _, o_inst, _ = run_cmd(['npx', 'playwright', 'install', 'chromium'], timeout_sec=600)
    c_probe, _, o_probe, _ = run_cmd(['node', '--input-type=module', '-e', probe_js], timeout_sec=120)
    if c_probe != 0:
        c_deps, _, o_deps, _ = run_cmd(['npx', 'playwright', 'install-deps', 'chromium'], timeout_sec=600)
        c_probe, _, o_probe, _ = run_cmd(['node', '--input-type=module', '-e', probe_js], timeout_sec=120)
    installed_now = c_probe == 0

if c_probe != 0:
    b_res = dict(status='blocked', browserInstalled=False, total=0, passed=0, failed=0, skipped=0, reason=o_probe.strip()[-500:] or 'Playwright Chromium unavailable')
    meta['browser'] = b_res
    stage = dict(
        id='10-browser', name='browser', label='Playwright Browser Suite', order=10,
        status='blocked', exitCode=1, seconds=round(time.monotonic() - t0, 2),
        summary='Blocked: Playwright Chromium could not install or launch',
        reason=b_res['reason'],
        details=b_res,
    )
else:
    code, secs, out, timed_out = run_cmd(['npm', 'run', 'verify:browser'], timeout_sec=900)
    m_pass = re.search(r'(\\d+)\\s+passed', out)
    m_fail = re.search(r'(\\d+)\\s+failed', out)
    m_skip = re.search(r'(\\d+)\\s+skipped', out)
    p_cnt = int(m_pass.group(1)) if m_pass else 0
    f_cnt = int(m_fail.group(1)) if m_fail else 0
    s_cnt = int(m_skip.group(1)) if m_skip else 0
    t_cnt = p_cnt + f_cnt + s_cnt
    if timed_out:
        st = 'timeout'
    elif code == 0 and f_cnt == 0 and s_cnt == 0 and p_cnt > 0:
        st = 'passed'
    else:
        st = 'failed'
    b_res = dict(status=st, browserInstalled=True, installedNow=installed_now, total=t_cnt, passed=p_cnt, failed=f_cnt, skipped=s_cnt, reason=None if st == 'passed' else out[-1000:])
    meta['browser'] = b_res
    stage = dict(
        id='10-browser', name='browser', label='Playwright Browser Suite', order=10,
        status=st, exitCode=code, seconds=round(time.monotonic() - t0, 2),
        summary=f'Browser tests: {p_cnt} passed, {f_cnt} failed, {s_cnt} skipped',
        reason=b_res['reason'],
        details=dict(**b_res, tail=out[-1000:]),
    )
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '11-responsive':
      return pre + `
meta = load_meta()
t0 = time.monotonic()
browser_info = meta.get('browser', {})
if not (WORK_DIR / 'dist' / 'index.html').is_file():
    r_res = dict(status='blocked', reason='Missing dist/index.html from Stage 06 build')
    stage = dict(
        id='11-responsive', name='responsive', label='Responsive UX Verification', order=11,
        status='blocked', exitCode=1, seconds=round(time.monotonic() - t0, 2),
        summary='Blocked: dist/index.html missing', reason=r_res['reason'], details=r_res,
    )
elif browser_info.get('status') == 'blocked' and not browser_info.get('browserInstalled'):
    r_res = dict(status='blocked', reason='Blocked because Playwright Chromium unavailable')
    stage = dict(
        id='11-responsive', name='responsive', label='Responsive UX Verification', order=11,
        status='blocked', exitCode=1, seconds=round(time.monotonic() - t0, 2),
        summary='Blocked: Chromium unavailable', reason=r_res['reason'], details=r_res,
    )
else:
    code, secs, out, timed_out = run_cmd(['node', '--import', 'tsx', 'scripts/verification/verify-city-arena-responsive-ux.ts'], timeout_sec=900)
    accepted = 'FINAL VERDICT: ACCEPTED' in out
    extra_results = []
    if RELEASE_CHECKS and accepted and code == 0 and not timed_out:
        for label,command in [('multi-tab',['node','--import','tsx','scripts/verification/verify-city-arena-multitab-locks.ts']),('dependency audit',['npm','audit','--audit-level=high']),('build integrity',['npm','run','check:build'])]:
            code, elapsed, detail, timed_out = run_cmd(command,timeout_sec=600)
            secs += elapsed
            extra_results.append(dict(name=label,exitCode=code,seconds=elapsed))
            if code or timed_out:
                out = label + ' failed • ' + detail[-900:]
                accepted = False
                break
    meta['releaseChecks'] = extra_results
    if timed_out:
        st = 'timeout'
    elif code == 0 and accepted:
        st = 'passed'
    else:
        st = 'failed'
    r_res = dict(status=st, accepted=accepted, exitCode=code, reason=None if st == 'passed' else out[-1000:])
    stage = dict(
        id='11-responsive', name='responsive', label='Responsive UX Verification', order=11,
        status=st, exitCode=code, seconds=secs,
        summary=('Responsive UX and release checks passed' if RELEASE_CHECKS else 'Responsive UX verification ACCEPTED') if st == 'passed' else ((extra_results[-1]['name'] if extra_results else 'Responsive UX')+f' {st} (exit {code})'),
        reason=r_res['reason'],
        details=dict(**r_res, releaseResults=extra_results, tail=out[-1000:]),
    )
meta['responsive'] = r_res
upsert_stage(meta, stage)
save_meta(meta)
print(json.dumps(stage))
`;

    case '12-report':
      return pre + `
t0 = time.monotonic()
meta = load_meta()
stages = meta.get('stages', [])
statuses = {s.get('status') for s in stages}
if 'cancelled' in statuses:
    final_state = 'cancelled'
elif 'timeout' in statuses:
    final_state = 'timeout'
elif 'failed' in statuses:
    final_state = 'failed'
elif 'blocked' in statuses:
    final_state = 'blocked'
else:
    final_state = 'finished'

meta['schema'] = 4
meta['state'] = final_state
meta['active'] = None
meta['finishedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
meta['durationSeconds'] = round(sum(float(s.get('seconds') or 0) for s in stages), 2)
tmp = REPORT_PATH.with_suffix('.tmp')
tmp.write_text(json.dumps(meta, indent=2))
os.replace(tmp, REPORT_PATH)
stage = dict(
    id='12-report', name='report', label='Schema 4 Report Download', order=12,
    status='passed', exitCode=0, seconds=round(time.monotonic() - t0, 2),
    summary=f'Wrote Schema 4 report ({REPORT_PATH.stat().st_size} bytes)',
    reason=None,
    details=dict(reportPath=str(REPORT_PATH), bytes=REPORT_PATH.stat().st_size, preliminaryState=final_state),
)
print(json.dumps(stage))
`;

    case '13-cleanup':
      return pre + `
t0 = time.monotonic()
for target in (ZIP_PATH, META_PATH, REPORT_PATH, VITEST_JSON):
    try: target.unlink(missing_ok=True)
    except Exception: pass
for d in (WORK_DIR, HOME_DIR):
    try:
        if d.exists(): shutil.rmtree(d, ignore_errors=True)
    except Exception: pass
print(json.dumps(dict(cleaned=True, seconds=round(time.monotonic() - t0, 2))))
`;

    default:
      throw new CloudError('Unknown stage: ' + stageId);
  }
}

/**
 * Runs 13 staged cloud verification checks sequentially inside a single persistent Colab session.
 */
export async function runStagedJob(job, runtimeId, token, options = {}) {
  check(isValidRuntimeId(runtimeId), 'Invalid runtime', { code: 'MISSING_RUNTIME' });
  const { receipt, bytes } = job;
  const maxMinutes = options.maxMinutes ?? job.plan?.settings?.maxMinutes ?? 60;
  const target = options.profile || job.plan?.target || 'full';
  const plan = planJob(
    receipt,
    {
      ...job.plan.settings,
      target,
      minutes: Math.min(maxMinutes, job.plan?.settings?.minutes || maxMinutes),
      maxMinutes,
    },
    0
  );
  check(plan.affordable && hash(bytes) === plan.settings.digest, 'Budget or archive check failed');

  const send = options.send || fetch;
  const warn = options.warn || console.error;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const isCancelled = typeof options.isCancelled === 'function' ? () => Boolean(options.isCancelled() || options.signal?.aborted) : () => Boolean(options.signal?.aborted);
  const continueOnTestFailure = options.continueOnTestFailure !== false;
  const changedFiles = Array.isArray(options.changedFiles) ? options.changedFiles : [];
  const profile = ['quick', 'standard', 'full'].includes(options.profile) ? options.profile : 'full';

  const runHex = randomUUID().replace(/-/g, '');
  const runtime = 'runtimes/' + runtimeId;
  const session = runtime + '/sessions/s-' + randomUUID();
  const filename = 'studio-' + randomUUID() + '.zip';

  const overallDeadline = Date.now() + maxMinutes * 60 * 1000;
  const rtInfo = await getRuntimeConnection(send, token, runtimeId, { signal: options.signal, preferRest: options.preferRest, expectedGpu:options.expectedGpu });
  let conn = rtInfo.connectionInfo;
  onProgress({phase:'Runtime connected',runtimeId,remoteSignal:{kind:'connection',state:'OBSERVED'}});
  const shape = options.shape || rtInfo.runtimeSpec?.shape || 'SHAPE_HIGHMEM';

  const ctx = {
    runHex,
    commit: receipt.commit,
    digest: receipt.digest,
    shape,
    gpu: options.expectedGpu || '',
    releaseChecks:options.releaseChecks===true && profile==='full',
    workers: [1,2,3,4].includes(options.workerLimit)?options.workerLimit:2,
    target,
    profile,
    remoteZip: '/content/' + filename,
    remoteWork: '/content/studio-work-' + runHex,
    remoteHome: '/content/studio-home-' + runHex,
    remoteMeta: '/content/studio-meta-' + runHex + '.json',
    remoteReport: '/content/studio-report-' + runHex + '.json',
    remoteVitest: '/content/studio-vitest-' + runHex + '.json',
    pwDir: '/root/.cache/ms-playwright',
    changedFiles,
  };

  const stages = [];
  const recoveredStages = new Map();
  let sessionStarted = false;
  let uploadedStarted = false;
  let remoteReportObj = null;

  const emitProgress = (phase, stage = null) => {
    onProgress({
      phase,
      runtimeId,
      session,
      stageId: stage?.id || null,
      stageIndex: stages.length,
      totalStages: 13,
      status: stage?.status || 'running',
      message: stage?.summary || phase,
      stages: stages.map(s => ({ ...s })),
    });
  };

  const refreshConn = async () => {
    const fresh = await getRuntimeConnection(send, token, runtimeId, { signal: options.signal, preferRest: options.preferRest, expectedGpu:options.expectedGpu });
    conn = fresh.connectionInfo;
    return conn;
  };

  const runStageExec = async (stageDef, timeoutMs = 1500000) => {
    sessionStarted = true;
    const executionId = randomUUID();
    const rawCode = buildStageScript(stageDef.id, ctx);
    const identity = stageIdentity(ctx,session,executionId,stageDef.id,rawCode);
    const code = wrapStage(rawCode,identity,ctx.remoteHome);
    const remaining = overallDeadline - Date.now();
    if (remaining <= 0) {
      throw new CloudError('Overall job time limit exceeded (DEADLINE_EXCEEDED)', { mcpCode: 'DEADLINE_EXCEEDED' });
    }
    const limit = Math.min(timeoutMs,remaining);
    const checkpoint = (state,extra={}) => onProgress({phase:stageDef.label,runtimeId,checkpoint:{...identity,state,at:new Date().toISOString(),...extra}});
    checkpoint('DISPATCHED');
    const result = await boundedStage(async signal=>{
      let pulse=null,busy=false,runtimeBusy=false;
      const runtimePoll=async()=>{
        if(runtimeBusy||signal.aborted)return;runtimeBusy=true;
        try{
          const data=await rpc(send,token,'list_runtimes',{},5000,{signal});
          const rows=Array.isArray(data)?data:data?.runtimes;
          if(signal.aborted||!Array.isArray(rows)||data.nextPageToken||data.error||rows.some(r=>typeof r?.name!=='string'))return;
          const found=rows.find(r=>r.name===runtime);
          onProgress({phase:stageDef.label,runtimeId,remoteSignal:{kind:'inventory',state:found?'OBSERVED':'NOT_LISTED'}});
        }catch{/* Inventory silence is not proof of termination. */}
        finally{runtimeBusy=false;}
      };
      const poll=async()=>{
        if(busy||signal.aborted)return;
        busy=true;
        try{
          const dl=await downloadRuntimeFile(send,conn,ctx.remoteHome+'/progress.json',
            {signal,maxBytes:2048,timeoutMs:4000,retryDelayMs:250});
          const next=parsePulse(dl.text,ctx,pulse);
          if(next&&!signal.aborted){
            pulse=next;
            onProgress({phase:stageDef.label,runtimeId,pulse});
          }
        }catch{/* A missing pulse never changes the test verdict. */}
        finally{busy=false}
      };
      const timer=stageDef.id==='07-test'?setInterval(poll,10000):null;
      const runtimeTimer=setInterval(runtimePoll,30000);
      try{return await executeCodeResumable(
      send,
      token,
      { session, executionId, code },
      {
        rpcTimeoutMs: 300000,
        overallTimeoutMs: limit,
        signal,
        recoverResult: async ms => {
          try {
            return await boundedStage(async readSignal=>{
              const dl=await downloadRuntimeFile(send,conn,checkpointPath(ctx,stageDef.id),{signal:readSignal,maxBytes:262144,timeoutMs:Math.min(1500,ms),retryDelayMs:100});
              return readCheckpoint(dl.text,identity);
            },ms,signal);
          } catch { return null; }
        },
        onRetry: info => {checkpoint('REATTACHING',{attempt:info.attempt});emitProgress(`Re-attaching ${stageDef.label} (attempt ${info.attempt})`);},
      }
    )}finally{clearInterval(timer);clearInterval(runtimeTimer)}
    },limit,options.signal).catch(err=>{checkpoint('UNCONFIRMED');throw err});
    onProgress({phase:stageDef.label,runtimeId,remoteSignal:{kind:'execution',state:'OBSERVED'}});
    const lines = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    try {
      const parsed = validateStageResult(JSON.parse(lines.at(-1)),stageDef.id);
      if(result.checkpointRecovered && stageDef.id!=='12-report')recoveredStages.set(stageDef.id,parsed);
      checkpoint('COMPLETE',{result:parsed.status,source:result.checkpointRecovered?'checkpoint':'response'});
      return parsed;
    }catch(err){checkpoint('UNCONFIRMED');throw err}
  };

  try {
    if (isCancelled()) throw new CloudError('Run cancelled before upload', { mcpCode: 'CANCELLED' });

    if(Date.now()>=overallDeadline)throw new CloudError('Overall job time limit exceeded before upload',{mcpCode:'DEADLINE_EXCEEDED'});
    emitProgress('Uploading source archive');
    const up = await uploadArchiveChunked(send, token, runtimeId, filename, bytes, {
      expectedGpu: options.expectedGpu,
      timeoutMs:Math.min(600000,Math.max(1,overallDeadline-Date.now())),
      chunkSize: options.chunkSize,
      connectionInfo: conn,
      signal: options.signal,
      preferRest: options.preferRest,
      onProgress: p => emitProgress(`Uploading source (${Math.round((p.uploadedBytes / p.totalBytes) * 100)}%)`),
    });
    uploadedStarted = true;
    conn = up.connectionInfo;

    let fatalBlockReason = null;
    let stopOnTestFailureReason = null;

    for (let idx = 0; idx < 11; idx++) {
      const def = STAGED_SEQUENCE[idx];
      if (isCancelled()) {
        throw new CloudError('Verification cancelled by user', { mcpCode: 'CANCELLED' });
      }

      const gatedByQuick = profile === 'quick' && idx >= 5;
      const gatedByStandard = profile === 'standard' && idx >= 9;

      if (fatalBlockReason) {
        const s = {
          id: def.id,
          name: def.name,
          label: def.label,
          order: idx + 1,
          status: 'blocked',
          exitCode: 1,
          seconds: 0,
          summary: 'Blocked: ' + fatalBlockReason,
          reason: fatalBlockReason,
          details: {},
        };
        stages.push(s);
        emitProgress(def.label, s);
        continue;
      }

      if (gatedByQuick || gatedByStandard) {
        const s = {
          id: def.id,
          name: def.name,
          label: def.label,
          order: idx + 1,
          status: 'not_applicable',
          exitCode: 0,
          seconds: 0,
          summary: `Skipped by profile=${profile}`,
          reason: `Not included in profile=${profile}`,
          details: {},
        };
        stages.push(s);
        emitProgress(def.label, s);
        continue;
      }

      if (stopOnTestFailureReason) {
        const s = {
          id: def.id,
          name: def.name,
          label: def.label,
          order: idx + 1,
          status: 'skipped',
          exitCode: 1,
          seconds: 0,
          summary: 'Stopped after failure (continueOnTestFailure=false)',
          reason: stopOnTestFailureReason,
          details: {},
        };
        stages.push(s);
        emitProgress(def.label, s);
        continue;
      }

      emitProgress(def.label);
      const stageOut = await runStageExec(def, idx === 6 || idx === 2 ? 1500000 : 900000);
      stages.push(stageOut);
      emitProgress(def.label, stageOut);

      if ((def.name === 'preflight' || def.name === 'source-integrity' || def.name === 'install') && stageOut.status !== 'passed') {
        fatalBlockReason = `${def.label} ${stageOut.status}`;
      } else if (!continueOnTestFailure && ['structure-and-typecheck', 'changed-files', 'build', 'test'].includes(def.name) && stageOut.status !== 'passed' && stageOut.status !== 'not_applicable') {
        stopOnTestFailureReason = `${def.label} failed`;
      }
    }

    // Stage 12: generate Schema 4 report on runtime & download via proxy
    const s12Def = STAGED_SEQUENCE[11];
    emitProgress(s12Def.label);
    let s12Stage;
    const t12 = Date.now();
    try {
      s12Stage = await runStageExec(s12Def, 120000);
      const remaining=overallDeadline-Date.now();
      if(remaining<=0)throw new CloudError('Report download exceeds job deadline',{mcpCode:'DEADLINE_EXCEEDED'});
      const dl = await boundedStage(signal=>downloadRuntimeFile(send, conn, ctx.remoteReport, {
        signal,
        timeoutMs:Math.min(60000,remaining),
        refreshConnection: refreshConn,
      }),remaining,options.signal);
      conn = dl.connectionInfo;
      remoteReportObj = JSON.parse(dl.text);
      check(
        remoteReportObj?.schema === 4 &&
          remoteReportObj.run === runHex &&
          remoteReportObj.commit === receipt.commit &&
          remoteReportObj.digest === receipt.digest,
        'Downloaded Schema 4 report failed identity validation'
      );
      for(const [id,observed] of recoveredStages){
        const rows=Array.isArray(remoteReportObj.stages)?remoteReportObj.stages.filter(s=>s.id===id):[];
        check(rows.length===1&&rows[0].order===observed.order&&rows[0].status===observed.status&&rows[0].exitCode===observed.exitCode,'Recovered checkpoint conflicts with remote report');
      }
      if(ctx.releaseChecks && remoteReportObj.state==='finished'){
        const gates=remoteReportObj.releaseChecks;
        check(Array.isArray(gates)&&gates.length===3&&['multi-tab','dependency audit','build integrity'].every((name,i)=>gates[i]?.name===name&&gates[i].exitCode===0),'Missing release evidence');
      }
      s12Stage.seconds = Math.round(((Date.now() - t12) / 1000) * 100) / 100;
    } catch (err) {
      s12Stage = {
        id: s12Def.id,
        name: s12Def.name,
        label: s12Def.label,
        order: 12,
        status: 'failed',
        exitCode: 1,
        seconds: Math.round(((Date.now() - t12) / 1000) * 100) / 100,
        summary: 'Report download failed: ' + sanitizeLog(err?.message).slice(0, 200),
        reason: sanitizeLog(err?.message).slice(0, 400),
        details: {},
      };
    }
    stages.push(s12Stage);
    emitProgress(s12Def.label, s12Stage);

    // Stage 13: cleanup remote files + delete_session
    const s13Def = STAGED_SEQUENCE[12];
    emitProgress(s13Def.label);
    const t13 = Date.now();
    let cleanupOk = true;
    const cleanupNotes = [];
    if (sessionStarted) {
      try {
        await executeCodeResumable(
          send,
          token,
          { session, executionId: randomUUID(), code: buildStageScript('13-cleanup', ctx) },
          { rpcTimeoutMs: 60000, overallTimeoutMs: 60000, maxAttempts: 2 }
        );
      } catch (err) {
        cleanupNotes.push('remote-files: ' + sanitizeLog(err?.message).slice(0, 120));
      }
      try {
        await rpc(send, token, 'delete_session', { name: session }, 30000);
        sessionStarted = false;
      } catch (err) {
        cleanupOk = false;
        cleanupNotes.push('delete_session: ' + sanitizeLog(err?.message).slice(0, 120));
      }
    }
    if (uploadedStarted) {
      for (const pathItem of [filename, 'studio-report-' + runHex + '.json', 'studio-meta-' + runHex + '.json']) {
        try {
          const res = await send(conn.url.replace(/\/$/, '') + '/api/contents/content/' + pathItem, {
            method: 'DELETE',
            headers: { 'X-Colab-Runtime-Proxy-Token': conn.token },
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          });
          if (!res.ok && res.status !== 404) cleanupNotes.push('DELETE ' + pathItem + ' HTTP ' + res.status);
        } catch {
          // best effort
        }
      }
      uploadedStarted = false;
    }

    const s13Stage = {
      id: s13Def.id,
      name: s13Def.name,
      label: s13Def.label,
      order: 13,
      status: cleanupOk ? 'passed' : 'failed',
      exitCode: cleanupOk ? 0 : 1,
      seconds: Math.round(((Date.now() - t13) / 1000) * 100) / 100,
      summary: cleanupOk ? 'Remote workspace and Colab session cleaned' : 'Cleanup incomplete: ' + cleanupNotes.join('; '),
      reason: cleanupOk ? null : cleanupNotes.join('; '),
      details: { notes: cleanupNotes },
    };
    stages.push(s13Stage);
    emitProgress(s13Def.label, s13Stage);

    const finalStatuses = new Set(stages.map(s => s.status));
    const finalState = finalStatuses.has('cancelled')
      ? 'cancelled'
      : finalStatuses.has('timeout')
      ? 'timeout'
      : finalStatuses.has('failed')
      ? 'failed'
      : finalStatuses.has('blocked')
      ? 'blocked'
      : 'finished';

    const finalReport = {
      ...(remoteReportObj || {}),
      schema: 4,
      run: runHex,
      commit: receipt.commit,
      digest: receipt.digest,
      target,
      profile,
      sourceMode: 'upload',
      state: finalState,
      active: null,
      stages,
      durationSeconds: Math.round(stages.reduce((n, s) => n + (s.seconds || 0), 0) * 100) / 100,
    };
    const summary = compareColabReceipt(receipt, finalReport);
    return { report: finalReport, summary };
  } finally {
    if (sessionStarted) {
      try {
        await rpc(send, token, 'delete_session', { name: session }, 30000);
      } catch {
        warn('Check session cleanup in Colab: ' + session);
      }
    }
    if (uploadedStarted && conn?.url && conn?.token) {
      try {
        const res = await send(conn.url.replace(/\/$/, '') + '/api/contents/content/' + filename, {
          method: 'DELETE',
          headers: { 'X-Colab-Runtime-Proxy-Token': conn.token },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok && res.status !== 404) throw Error();
      } catch {
        warn('Check for an upload left in /content/' + filename);
      }
    }
  }
}

export async function cloudCommand([mode, folder, target, m, r, u, id, client, ...rest]) {
  check(['colab-plan', 'colab-run'].includes(mode) && folder && rest.length === 0, 'See V18.md for usage');
  const resource = await sample();
  const job = loadJob(resolve(folder), target, Number(m), Number(r), Number(u), resource.workers);
  console.log(JSON.stringify({ ...job.plan, local: resource }, null, 2));
  if (mode === 'colab-plan') return;
  check(
    job.plan.affordable && id && isValidRuntimeId(id) && client && process.stdin.isTTY,
    'Check budget, runtime, credentials and interactive terminal'
  );
  const { verifyRelease } = await import('../tools/verify-release.mjs');
  await verifyRelease();
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const approval = 'UPLOAD ' + job.plan.settings.digest.slice(0, 12);
  try {
    check(
      (await rl.question(
        'Send reviewed source.zip to Google, run npm through ' +
          target +
          ' on ' +
          JSON.stringify(id) +
          ' and use compute units? Type ' +
          approval +
          ': '
      )) === approval,
      'Cancelled'
    );
  } finally {
    rl.close();
  }
  const { report, summary } = await withColabExecution(client, token => runJob(job, id, token));
  const dest = resolve(folder, 'report-' + report.run + '.json');
  writeFileSync(dest, JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ dest, status: summary.status, complete: summary.complete }));
  if (!summary.complete) process.exitCode = summary.state === 'finished' ? 2 : 1;
}
