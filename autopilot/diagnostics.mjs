import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeLog } from '../redact.mjs';

const STUDIO_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));

export const VERDICTS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  BLOCKED: 'BLOCKED',
  CANCELLED: 'CANCELLED',
  TIMEOUT: 'TIMEOUT',
  STALE: 'STALE',
  INCOMPLETE: 'INCOMPLETE',
  INFRASTRUCTURE_ERROR: 'INFRASTRUCTURE_ERROR',
  CLEANUP_REQUIRED: 'CLEANUP_REQUIRED',
});

export const ERROR_CODES = Object.freeze({
  STATE_CORRUPT: 'STATE_CORRUPT',
  RECOVERY_REQUIRED: 'RECOVERY_REQUIRED',
  VERSION_MISMATCH: 'VERSION_MISMATCH',
  CANCELLATION_PENDING: 'CANCELLATION_PENDING',
  MISSING_CREDENTIALS: 'MISSING_CREDENTIALS',
  WRONG_CREDENTIAL_EXTENSION: 'WRONG_CREDENTIAL_EXTENSION',
  INVALID_OAUTH_JSON: 'INVALID_OAUTH_JSON',
  EXPIRED_AUTH: 'EXPIRED_AUTH',
  UNSUPPORTED_API: 'UNSUPPORTED_API',
  MISSING_REPO: 'MISSING_REPO',
  UNTRUSTED_REPO: 'UNTRUSTED_REPO',
  DIRTY_TREE: 'DIRTY_TREE',
  INSUFFICIENT_BUDGET: 'INSUFFICIENT_BUDGET',
  MISSING_RUNTIME: 'MISSING_RUNTIME',
  CLEANUP_REQUIRED: 'CLEANUP_REQUIRED',
  UPLOAD_FAILED: 'UPLOAD_FAILED',
  ARCHIVE_INTEGRITY_ERROR: 'ARCHIVE_INTEGRITY_ERROR',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  STALE_COMMIT: 'STALE_COMMIT',
  INFRASTRUCTURE_ERROR: 'INFRASTRUCTURE_ERROR',
  CONCURRENT_JOB: 'CONCURRENT_JOB',
  VERIFICATION_FAILED: 'VERIFICATION_FAILED',
  INCOMPLETE_RUN: 'INCOMPLETE_RUN',
});

const ERROR_META = {
  [ERROR_CODES.STATE_CORRUPT]: {category:'storage',verdict:VERDICTS.BLOCKED,remediation:'Preserve the original state file. Inspect the local reliability report before repairing.'},
  [ERROR_CODES.RECOVERY_REQUIRED]: {category:'recovery',verdict:VERDICTS.BLOCKED,remediation:'Run the local recovery inspection. Do not start another reservation until state is reconciled.'},
  [ERROR_CODES.VERSION_MISMATCH]: {category:'installation',verdict:VERDICTS.BLOCKED,remediation:'Finish active work and close the older Studio normally. Launch the verified folder and recheck its identity.'},
  [ERROR_CODES.CANCELLATION_PENDING]: {category:'cleanup',verdict:VERDICTS.CLEANUP_REQUIRED,remediation:'Cancellation is not confirmed. Inspect the owner and runtime; do not retry or release the budget yet.'},
  [ERROR_CODES.MISSING_CREDENTIALS]: {
    category: 'auth',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Provide your Google Desktop OAuth client JSON file and run Connect / setup.',
  },
  [ERROR_CODES.WRONG_CREDENTIAL_EXTENSION]: {
    category: 'auth',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Select a valid .json Google Desktop OAuth client file outside Studio and RepX-AI.',
  },
  [ERROR_CODES.INVALID_OAUTH_JSON]: {
    category: 'auth',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Download a fresh Google Desktop app ("installed") OAuth client JSON and reconnect.',
  },
  [ERROR_CODES.EXPIRED_AUTH]: {
    category: 'auth',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Google authorization expired or was revoked. Reconnect your Google account.',
  },
  [ERROR_CODES.UNSUPPORTED_API]: {
    category: 'api',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Check Google Colab API/MCP availability, runtime specification, and Node >= 22 requirements.',
  },
  [ERROR_CODES.MISSING_REPO]: {
    category: 'repo',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Point Studio to an existing local checkout or linked worktree of RepX-AI.',
  },
  [ERROR_CODES.UNTRUSTED_REPO]: {
    category: 'repo',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Select a trusted RepX-AI repository or add the linked worktree via worktrees add.',
  },
  [ERROR_CODES.DIRTY_TREE]: {
    category: 'repo',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Commit, stash, or remove local modifications and untracked files before running cloud verification.',
  },
  [ERROR_CODES.INSUFFICIENT_BUDGET]: {
    category: 'budget',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Wait for the UTC daily limit reset, adjust configured allowance/daily cap, or check Colab quota.',
  },
  [ERROR_CODES.MISSING_RUNTIME]: {
    category: 'runtime',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Check eligible CPU runtime availability in Colab or retry with SHAPE_STANDARD fallback enabled.',
  },
  [ERROR_CODES.CLEANUP_REQUIRED]: {
    category: 'cleanup',
    verdict: VERDICTS.CLEANUP_REQUIRED,
    remediation: 'Inspect and terminate any stranded studio-* runtime via cleanup <runtimeId> before running new jobs.',
  },
  [ERROR_CODES.UPLOAD_FAILED]: {
    category: 'upload',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Check archive size (<= 512 MiB) and Colab proxy connectivity, then retry verification.',
  },
  [ERROR_CODES.ARCHIVE_INTEGRITY_ERROR]: {
    category: 'integrity',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Regenerate the git archive cleanly; SHA-256, commit comment, or entry safety checks failed.',
  },
  [ERROR_CODES.TIMEOUT]: {
    category: 'execution',
    verdict: VERDICTS.TIMEOUT,
    remediation: 'Inspect the last completed stage and increase maxMinutes or review slow tests before retrying.',
  },
  [ERROR_CODES.CANCELLED]: {
    category: 'execution',
    verdict: VERDICTS.CANCELLED,
    remediation: 'Run was cancelled. Confirm runtime release and re-run check when ready.',
  },
  [ERROR_CODES.STALE_COMMIT]: {
    category: 'repo',
    verdict: VERDICTS.STALE,
    remediation: 'Repository HEAD or branch changed during verification. Run check again on the new clean commit.',
  },
  [ERROR_CODES.INFRASTRUCTURE_ERROR]: {
    category: 'infrastructure',
    verdict: VERDICTS.INFRASTRUCTURE_ERROR,
    remediation: 'Transient Colab or network infrastructure error occurred. Inspect runtime status and retry.',
  },
  [ERROR_CODES.CONCURRENT_JOB]: {
    category: 'concurrency',
    verdict: VERDICTS.BLOCKED,
    remediation: 'Wait for the active verification job to finish, cancel it, or inspect stranded locks with doctor/reset.',
  },
  [ERROR_CODES.VERIFICATION_FAILED]: {
    category: 'verification',
    verdict: VERDICTS.FAIL,
    remediation: 'Review failed stages, failed tests, or skipped tests in the job report before retrying.',
  },
  [ERROR_CODES.INCOMPLETE_RUN]: {
    category: 'verification',
    verdict: VERDICTS.INCOMPLETE,
    remediation: 'Run the full verification profile so all required cloud stages complete.',
  },
};

/**
 * Redacts tokens, OAuth JSON fields, proxy headers, and credentials from any diagnostic string.
 * @param {unknown} value
 * @param {number} [maxLength=4000]
 * @returns {string}
 */
export function redactSensitive(value, maxLength = 4000) {
  let text = sanitizeLog(value);
  text = text
    .replace(/\bya29\.[A-Za-z0-9._-]{10,}\b/g, '[REDACTED OAUTH TOKEN]')
    .replace(/\b1\/\/[A-Za-z0-9._-]{10,}\b/g, '[REDACTED REFRESH TOKEN]')
    .replace(/\bGOCSPX-[A-Za-z0-9._-]{10,}\b/g, '[REDACTED CLIENT SECRET]')
    .replace(/("(?:client_secret|refresh_token|access_token|id_token|proxy_token|x-colab-runtime-proxy-token)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/(\b(?:x-colab-runtime-proxy-token|authorization)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;'"}\]]+/gi, '$1[REDACTED]')
    .replace(/((?:client_secret|refresh_token|access_token|code)=)[^&\s'"]+/gi, '$1[REDACTED]');
  if (maxLength > 0 && text.length > maxLength) {
    text = text.slice(-maxLength);
  }
  return text;
}

export class Blocked extends Error {}

export class StudioError extends Blocked {
  /**
   * @param {string} code
   * @param {string} message
   * @param {object} [options]
   */
  constructor(code, message, options = {}) {
    const resolvedCode = ERROR_META[code] ? code : ERROR_CODES.INFRASTRUCTURE_ERROR;
    const meta = ERROR_META[resolvedCode];
    const safeMsg = redactSensitive(message || meta.remediation, 1500);
    super(safeMsg);
    this.name = 'StudioError';
    this.code = resolvedCode;
    this.category = options.category || meta.category;
    this.verdict = options.verdict || meta.verdict;
    this.remediation = redactSensitive(options.remediation || meta.remediation, 1000);
    this.safeDetail = redactSensitive(options.safeDetail || safeMsg, 2000);
    if (options.httpStatus !== undefined) this.httpStatus = options.httpStatus;
    if (options.mcpCode !== undefined) this.mcpCode = options.mcpCode;
    if (options.retryable !== undefined) this.retryable = Boolean(options.retryable);
    if (options.runtimeId !== undefined) this.runtimeId = options.runtimeId;
    if (options.cause !== undefined) this.cause = options.cause;
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      category: this.category,
      verdict: this.verdict,
      message: this.message,
      remediation: this.remediation,
      safeDetail: this.safeDetail,
      ...(this.runtimeId ? { runtimeId: this.runtimeId } : {}),
      ...(this.mcpCode ? { mcpCode: this.mcpCode } : {}),
      ...(this.httpStatus !== undefined ? { httpStatus: this.httpStatus } : {}),
    };
  }
}

function isInsideRoot(targetRealPath, rootPath) {
  try {
    const rootReal = realpathSync(rootPath);
    const rel = relative(rootReal, targetRealPath);
    const normTarget = process.platform === 'win32' ? targetRealPath.toLowerCase() : targetRealPath;
    const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
    if (normTarget === normRoot) return true;
    const normRel = process.platform === 'win32' ? rel.toLowerCase() : rel;
    return !isAbsolute(normRel) && normRel !== '' && !normRel.startsWith('..' + sep) && normRel !== '..';
  } catch {
    return false;
  }
}

/**
 * Validates a Google Desktop OAuth client JSON file without returning secrets.
 * @param {string} filePath
 * @param {{ forbiddenRoots?: string[] }} [options]
 * @returns {{ ok: true, path: string, clientId: string }}
 */
export function validateCredentialFile(filePath, options = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Provide a Desktop OAuth client JSON file path outside Studio and RepX-AI.');
  }
  const trimmed = filePath.trim();
  const ext = extname(trimmed).toLowerCase();

  let stat;
  try {
    stat = lstatSync(trimmed);
  } catch (err) {
    if (ext !== '.json') {
      throw new StudioError(ERROR_CODES.WRONG_CREDENTIAL_EXTENSION, 'OAuth credential file must use the .json extension.');
    }
    if (err?.code === 'ENOENT') {
      throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Google OAuth credential file does not exist.');
    }
    throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Unable to read Google OAuth credential file.');
  }

  if (stat.isDirectory()) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'Select a Google OAuth .json file, not a directory.');
  }
  if (ext !== '.json') {
    throw new StudioError(ERROR_CODES.WRONG_CREDENTIAL_EXTENSION, 'OAuth credential file must use the .json extension.');
  }

  let real;
  let targetStat;
  try {
    real = realpathSync(trimmed);
    targetStat = lstatSync(real);
  } catch {
    throw new StudioError(ERROR_CODES.MISSING_CREDENTIALS, 'Google OAuth credential file target could not be resolved.');
  }

  if (!targetStat.isFile() || targetStat.size <= 0 || targetStat.size > 1024 * 1024) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'OAuth credential file must be a non-empty JSON file under 1 MiB.');
  }

  const forbidden = [STUDIO_ROOT, ...(Array.isArray(options.forbiddenRoots) ? options.forbiddenRoots : [])].filter(Boolean);
  for (const root of forbidden) {
    if (isInsideRoot(real, root)) {
      throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Move the OAuth client file outside Studio and RepX-AI repositories.');
    }
  }

  let parsed;
  try {
    const raw = readFileSync(real, 'utf8').replace(/^\uFEFF/, '');
    parsed = JSON.parse(raw);
  } catch {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'OAuth credential file does not contain valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'OAuth credential JSON must be an object.');
  }
  if (parsed.web && !parsed.installed) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'Use a Google Desktop app ("installed") OAuth client JSON, not a "web" client.');
  }
  const installed = parsed.installed;
  if (!installed || typeof installed !== 'object' || Array.isArray(installed)) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'Desktop OAuth client JSON must contain an "installed" object.');
  }
  if (
    typeof installed.client_id !== 'string' ||
    !/^[A-Za-z0-9_.-]{1,128}\.apps\.googleusercontent\.com$/.test(installed.client_id) ||
    typeof installed.client_secret !== 'string' ||
    installed.client_secret.trim().length < 8
  ) {
    throw new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, 'Desktop OAuth client JSON is missing valid client_id or client_secret.');
  }

  return { ok: true, path: real, clientId: installed.client_id };
}

/**
 * Classifies any thrown error into a sanitized StudioError covering all 17 error domains.
 * @param {unknown} err
 * @param {object} [context]
 * @returns {StudioError}
 */
export function classifyError(err, context = {}) {
  // Cleanup uncertainty takes precedence over the original execution failure.
  if (context.cleanupFailed && err?.code !== ERROR_CODES.CLEANUP_REQUIRED) {
    return new StudioError(ERROR_CODES.CLEANUP_REQUIRED, 'Remote runtime cleanup is not confirmed.', {runtimeId:context.runtimeId || err?.runtimeId,cause:err});
  }
  if (err instanceof StudioError) return err;

  if(err instanceof SyntaxError&&context.phase!=='auth'&&/json|unexpected token/i.test(err.message)){
    return new StudioError(ERROR_CODES.STATE_CORRUPT,'Invalid JSON outside credential validation. Preserve the original file and inspect local state.',{cause:err});
  }
  const rawMsg = typeof err === 'string' ? err : err?.message || String(err || 'Unknown error');
  const msg = redactSensitive(rawMsg, 1500);
  const lower = msg.toLowerCase();
  const mcpCode = String(err?.mcpCode || '').toUpperCase();
  const httpStatus = Number.isInteger(err?.httpStatus) ? err.httpStatus : Number.isInteger(err?.status) ? err.status : undefined;
  const sysCode = String(err?.code || '').toUpperCase();

  if (context.cancelled || mcpCode === 'CANCELLED' || /\b(cancelled by user|user_canceled|cancellation requested|verification cancelled)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.CANCELLED, msg || 'Verification cancelled.', { safeDetail: msg, cause: err });
  }

  if (
    mcpCode === 'DEADLINE_EXCEEDED' ||
    httpStatus === 504 ||
    err?.name === 'TimeoutError' ||
    (sysCode === 'ETIMEDOUT' && context.phase === 'execution') ||
    /\b(time\s*limit|timed?\s*out|deadline_exceeded|plan expired)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.TIMEOUT, msg || 'Verification time limit exceeded.', {
      mcpCode: mcpCode || undefined,
      httpStatus,
      safeDetail: msg,
      cause: err,
    });
  }

  if (
    context.cleanupFailed ||
    /\b(previous runtime|cleanup required|failed to release|post-delete|pending\.json|stranded runtime|refusing to delete pre-existing)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.CLEANUP_REQUIRED, msg, {
      runtimeId: context.runtimeId || err?.runtimeId,
      safeDetail: msg,
      cause: err,
    });
  }

  if (/\b(stale lock|interrupted job|interrupted run|orphaned lock|recovery required)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.RECOVERY_REQUIRED, msg, {cause:err});
  }
  if (/\b(checkout moved|head moved|checkout changed|before upload|during verification|commit.*mismatch)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.STALE_COMMIT, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(commit all intended|untracked|dirty|working tree|resolve untracked)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.DIRTY_TREE, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(check is active|another.*active|concurrent|active or interrupted)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.CONCURRENT_JOB, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(\.json extension|wrong.*extension)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.WRONG_CREDENTIAL_EXTENSION, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(desktop oauth|invalid oauth|"installed" object|credential file must be a non-empty)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.INVALID_OAUTH_JSON, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(run setup first|connect first|credential file does not exist|missing.*credential|provide a desktop oauth)\b/i.test(lower) || (sysCode === 'ENOENT' && context.phase === 'auth')) {
    return new StudioError(ERROR_CODES.MISSING_CREDENTIALS, msg, { safeDetail: msg, cause: err });
  }

  if (
    httpStatus === 401 ||
    mcpCode === 'UNAUTHENTICATED' ||
    /\b(reconnect google|invalid_grant|token unavailable|access declined|credential store unavailable|authorization failed|expired.*auth|sign-in expired)\b/i.test(lower) ||
    lower.trim() === 'token'
  ) {
    return new StudioError(ERROR_CODES.EXPIRED_AUTH, msg || 'Google authorization expired. Run Connect again.', {
      httpStatus,
      mcpCode: mcpCode || undefined,
      safeDetail: msg,
      cause: err,
    });
  }

  if (
    mcpCode === 'RESOURCE_EXHAUSTED' ||
    httpStatus === 429 ||
    /\b(budget|allowance exhausted|daily reservation|balance too low|underfunded|insufficient.*balance|resource_exhausted|quota)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.INSUFFICIENT_BUDGET, msg, {
      httpStatus,
      mcpCode: mcpCode || undefined,
      safeDetail: msg,
      cause: err,
    });
  }

  if (/\b(sha256 mismatch|archive changed|unsafe archive|archive revision|archive exceeds|archive too large|repx ai with.*lockfile|expected repx ai)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.ARCHIVE_INTEGRITY_ERROR, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(upload|chunk|proxy.*url|unexpected or expired runtime connection)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.UPLOAD_FAILED, msg, { httpStatus, safeDetail: msg, cause: err });
  }

  if (
    (sysCode === 'ENOENT' && context.phase === 'repo') ||
    /\b(not a git repository|repository.*not found|repo.*does not exist|missing.*checkout)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.MISSING_REPO, msg, { safeDetail: msg, cause: err });
  }

  if (/\b(repx ai repository root|untrusted|origin|sensitive filename|trustedworktree|worktree.*trusted|outside.*repo|keep oauth files outside|detached head is only)\b/i.test(lower)) {
    return new StudioError(ERROR_CODES.UNTRUSTED_REPO, msg, { safeDetail: msg, cause: err });
  }

  if (
    (mcpCode === 'NOT_FOUND' && context.phase !== 'upload') ||
    (httpStatus === 404 && context.phase === 'runtime') ||
    /\b(no eligible cpu|shape unavailable|runtime.*not found|invalid runtime|runtime identity mismatch|select an existing cpu runtime)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.MISSING_RUNTIME, msg, {
      httpStatus,
      mcpCode: mcpCode || undefined,
      safeDetail: msg,
      cause: err,
    });
  }

  if (
    httpStatus === 501 ||
    mcpCode === 'UNIMPLEMENTED' ||
    /\b(node 22\+|unsupported|dedicated cpu required|unexpected grant|unexpected report|unknown target|unexpected run target|variant_gpu)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.UNSUPPORTED_API, msg, {
      httpStatus,
      mcpCode: mcpCode || undefined,
      safeDetail: msg,
      cause: err,
    });
  }

  if (
    ['UNAVAILABLE', 'ABORTED', 'FAILED_PRECONDITION', 'INTERNAL'].includes(mcpCode) ||
    (httpStatus !== undefined && httpStatus >= 500) ||
    ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'ABORT_ERR'].includes(sysCode) || err?.name === 'AbortError' ||
    /\b(fetch failed|connection lost|unavailable|failed_precondition|aborted|google request refused|mcp request failed)\b/i.test(lower)
  ) {
    return new StudioError(ERROR_CODES.INFRASTRUCTURE_ERROR, msg, {
      httpStatus,
      mcpCode: mcpCode || undefined,
      retryable: true,
      safeDetail: msg,
      cause: err,
    });
  }

  if (err instanceof Blocked) {
    return new StudioError(context.defaultCode || ERROR_CODES.UNTRUSTED_REPO, msg, {
      verdict: VERDICTS.BLOCKED,
      safeDetail: msg,
      cause: err,
    });
  }

  return new StudioError(context.defaultCode || ERROR_CODES.INFRASTRUCTURE_ERROR, context.fallbackMessage || msg, {
    verdict: context.defaultVerdict || VERDICTS.BLOCKED,
    httpStatus,
    mcpCode: mcpCode || undefined,
    safeDetail: msg,
    cause: err,
  });
}
