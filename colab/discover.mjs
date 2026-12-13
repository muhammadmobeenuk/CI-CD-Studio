import { createServer } from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { ERROR_CODES, StudioError, validateCredentialFile } from '../autopilot/diagnostics.mjs';

const scope = 'https://www.googleapis.com/auth/colaboratory.readonly';
const random = () => randomBytes(32).toString('base64url');
const safe = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(value) && !value.includes('..') && value !== '.';

export function authorize(clientId, redirect, state, verifier, requested = scope, offline = false) {
  if (!safe(clientId) || !clientId.endsWith('.apps.googleusercontent.com')) throw Error('Invalid desktop client');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    response_type: 'code',
    access_type: offline ? 'offline' : 'online',
    scope: requested,
    prompt: offline ? 'consent select_account' : 'select_account',
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params;
}

export function callback(req, host, state) {
  if (req.method !== 'GET' || req.headers.host !== host || !req.url.startsWith('/?')) return null;
  const q = new URLSearchParams(req.url.slice(2));
  const incoming = Buffer.from(q.get('state') || '');
  if (
    q.getAll('state').length !== 1 ||
    incoming.length !== Buffer.byteLength(state) ||
    !timingSafeEqual(incoming, Buffer.from(state))
  ) {
    return null;
  }
  if (q.has('error')) return { denied: true };
  return q.getAll('code').length === 1 && q.get('code') ? { code: q.get('code') } : null;
}

async function request(send, url, options) {
  const r = await send(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!r.ok) {
    let tag = '';
    try {
      const body = typeof r.text === 'function' ? await r.text() : '';
      const parsed = body ? JSON.parse(body) : null;
      if (typeof parsed?.error === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(parsed.error)) {
        tag = parsed.error;
      }
    } catch {
      tag = '';
    }
    const err = new StudioError(
      r.status === 401 || r.status === 403 || tag === 'invalid_grant' ? ERROR_CODES.EXPIRED_AUTH : ERROR_CODES.INFRASTRUCTURE_ERROR,
      'Google request failed (HTTP ' + r.status + (tag ? ': ' + tag : '') + ')',
      { httpStatus: r.status }
    );
    err.oauthError = tag || undefined;
    throw err;
  }
  return r.json();
}

async function exchange(client, redirect, verifier, code, send, requested, offline = false) {
  const result = await request(send, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
      grant_type: 'authorization_code',
    }),
  });
  if (!result.access_token || result.token_type !== 'Bearer' || result.scope !== requested) {
    throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Unexpected grant');
  }
  if (offline) {
    if (!result.refresh_token) {
      throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'No renewable Google grant');
    }
    return {
      access_token: result.access_token,
      credentials: {
        client_id: client.client_id,
        client_secret: client.client_secret,
        refresh_token: result.refresh_token,
      },
    };
  }
  return result.access_token;
}

export async function discover(client, redirect, verifier, code, send = fetch) {
  const token = await exchange(client, redirect, verifier, code, send, scope);
  const data = await request(send, 'https://colaboratory.googleapis.com/v1beta/runtimes', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.runtimes ?? [])) {
    throw Error('Invalid response');
  }
  return (data.runtimes ?? []).map(({ name, runtimeSpec: s }) => {
    if (!name?.startsWith('runtimes/') || !safe(name.slice(9)) || !safe(s?.accelerator) || !safe(s.variant) || !safe(s.shape)) {
      throw Error('Invalid runtime');
    }
    return { id: name.slice(9), variant: s.variant, shape: s.shape, accelerator: s.accelerator };
  });
}

export const inspectColab = (file, options) => login(file, scope, discover, false, options);

export const withColabExecution = (file, run, options) => {
  const full = 'https://www.googleapis.com/auth/colaboratory';
  return login(file, full, async (...args) => run(await exchange(...args, fetch, full)), false, options);
};

export function offlineGrant(file, options = {}) {
  const full = 'https://www.googleapis.com/auth/colaboratory';
  return login(file, full, (...args) => exchange(...args, fetch, full, true), true, options);
}

async function login(file, requested, finish, offline = false, options = {}) {
  const { path } = validateCredentialFile(file, { forbiddenRoots: options.forbiddenRoots || [] });
  const parsed = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  const client = parsed.installed;
  const state = random();
  const verifier = random();
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const host = '127.0.0.1:' + server.address().port;
    const redirect = 'http://' + host + '/';
    const url = authorize(client.client_id, redirect, state, verifier, requested, offline);
    const grant = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new StudioError(ERROR_CODES.TIMEOUT, 'Sign-in expired')), 180000);
      server.on('request', (req, res) => {
        const reply = callback(req, host, state);
        res.writeHead(reply ? 200 : 400, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        res.end(reply ? 'Return to Studio terminal. You may close this tab.' : 'Invalid callback');
        if (reply) {
          clearTimeout(timer);
          resolve(reply);
        }
      });
      console.error('Open this private sign-in link on this computer within three minutes:\n' + url);
    });
    if (grant.denied) throw new StudioError(ERROR_CODES.EXPIRED_AUTH, 'Access declined');
    server.close();
    return await finish(client, redirect, verifier, grant.code);
  } finally {
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}
