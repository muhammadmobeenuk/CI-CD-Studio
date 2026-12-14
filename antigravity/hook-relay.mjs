import { readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function defaultDataDir() {
  if (process.env.REPX_DATA_DIR) return path.resolve(process.env.REPX_DATA_DIR);
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'CI-CD-Studio-RC1-Orchestration');
}

function redactBasic(value) {
  return String(value ?? '')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, '[REDACTED]')
    .slice(0, 8192);
}

function responseForEvent(hookEventName) {
  if (hookEventName === 'PreToolUse') return JSON.stringify({ decision: 'allow' }) + '\n';
  if (hookEventName === 'Stop') return JSON.stringify({ decision: 'stop' }) + '\n';
  return '{}\n';
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    process.stdout.write('{}\n');
    return;
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  const okOut = responseForEvent(payload?.hookEventName);
  const port = Number(process.env.REPX_STUDIO_PORT || 8798);
  const dataDir = defaultDataDir();
  const tokenPath = process.env.REPX_BRIDGE_TOKEN_FILE || path.join(dataDir, 'agent-bridge-token');

  let bridgeToken = process.env.REPX_BRIDGE_TOKEN || '';
  if (!bridgeToken) {
    try {
      bridgeToken = readFileSync(tokenPath, 'utf8').trim();
    } catch {
      process.stdout.write(okOut);
      return;
    }
  }
  if (!bridgeToken) {
    process.stdout.write(okOut);
    return;
  }

  const sanitized = {
    hookEventName: String(payload.hookEventName || ''),
    conversationId: typeof payload.conversationId === 'string' ? payload.conversationId : null,
    workspacePaths: Array.isArray(payload.workspacePaths) ? payload.workspacePaths.slice(0, 10) : [],
    modelName: typeof payload.modelName === 'string' ? payload.modelName : null,
    stepIdx: Number.isSafeInteger(payload.stepIdx) ? payload.stepIdx : null,
    invocationNum: Number.isSafeInteger(payload.invocationNum) ? payload.invocationNum : null,
    executionNum: Number.isSafeInteger(payload.executionNum) ? payload.executionNum : null,
    terminationReason: typeof payload.terminationReason === 'string' ? payload.terminationReason : null,
    fullyIdle: typeof payload.fullyIdle === 'boolean' ? payload.fullyIdle : null,
    continuationActive: typeof payload.continuationActive === 'boolean' ? payload.continuationActive : null,
    error: payload.error ? redactBasic(payload.error) : null,
    taskId: typeof payload.taskId === 'string' ? payload.taskId : null,
  };

  try {
    await fetch(`http://127.0.0.1:${port}/api/agent/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RepX-Monitor': '1',
        'X-RepX-Bridge-Token': bridgeToken,
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify(sanitized),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // Always fail open so Studio downtime never blocks Antigravity tool execution.
  }
  process.stdout.write(okOut);
}

main().catch(() => {
  process.stdout.write('{}\n');
});
