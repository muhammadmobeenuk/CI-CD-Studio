// Best-effort masking of recognizable credentials; logs can still contain arbitrary sensitive content.
export function sanitizeLog(value) {
  return String(value ?? '')
    .replace(/\x1b\][^\x07\x1b\r\n]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, '[REDACTED TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED JWT]')
    .replace(/(\bAuthorization\s*:\s*(?:Bearer|Basic)\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(\b(?:x-antigravity-csrf-token|x-repx-session|x-repx-bridge-token|x-repx-orchestration-token|Cookie|Set-Cookie)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/-----BEGIN (?:[A-Z0-9 ]{0,40})PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]{0,40})PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
    .replace(/(https?:\/\/|postgres(?:ql)?:\/\/|mysql:\/\/|redis:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/(\b(?:AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|ANTIGRAVITY_CSRF_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY|ANTHROPIC_API_KEY|STRIPE_SECRET_KEY|DATABASE_URL|REPX_BRIDGE_TOKEN|[A-Z0-9_]{2,40}_(?:SECRET|TOKEN|PASSWORD|API_KEY))\s*=\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;]+)/gi, '$1[REDACTED]')
    .slice(-240000);
}

export const redactSecrets = sanitizeLog;
