import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitor } from '../server.mjs';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import { createAntigravityAdapter } from '../antigravity-adapter.mjs';
import {
  computeGateConfigDigest,
  createValidationEngine,
  evaluateReleasePolicy,
  getBuiltinProfiles,
  isProcessAlive,
  parseCanonicalGitHubRemote,
  validateProfileDefinition,
} from '../validation-engine.mjs';

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim();
}

function initRepo(remoteUrl = 'https://github.com/muhammadmobeenuk/RepX-AI.git') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-v1501-repo-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(path.join(dir, 'index.mjs'), 'export const value = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'init');
  if (remoteUrl) {
    git(dir, 'remote', 'add', 'origin', remoteUrl);
  }
  return { dir, sha: git(dir, 'rev-parse', 'HEAD') };
}

async function startStudio(opts = {}) {
  const dataDir = opts.dataDir || mkdtempSync(path.join(os.tmpdir(), 'repx-v1501-data-'));
  const server = createMonitor({
    port: 0,
    dataDir,
    historyPath: path.join(dataDir, 'history.sqlite'),
    request: async () => ({ workflow_runs: [], runners: [] }),
    probeVm: async () => ({ available: false, target: 'ciadmin@172.23.163.46', reason: 'Unit test VM offline' }),
    ...opts,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const state0 = await (await fetch(`${base}/api/orchestration/state`, { headers: { 'X-RepX-Monitor': '1' } })).json();
  const post = (p, b) => fetch(`${base}${p}`, {
    method: 'POST',
    headers: {
      'X-RepX-Monitor': '1',
      Origin: base,
      'X-RepX-Orchestration-Token': state0.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(b),
  });
  const getJson = p => fetch(`${base}${p}`, { headers: { 'X-RepX-Monitor': '1' } }).then(r => r.json());
  const close = async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  };
  return { port, base, dataDir, token: state0.token, post, getJson, close };
}

function makeReleaseProfile(id = 'rel-fast', version = '1.0.0', extraScript = 'process.exit(0)') {
  return {
    id,
    name: 'Test Release Policy Profile',
    version,
    repository: 'muhammadmobeenuk/RepX-AI',
    releaseEligible: true,
    gates: [
      { id: 'repo_identity', name: 'Repo identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
      { id: 'revision_fence', name: 'Revision fence', category: 'identity', required: true, kind: 'internal_revision_fence' },
      { id: 'dep_chk', name: 'Deps check', category: 'dependency', required: true, command: 'node', args: ['-e', extraScript] },
      { id: 'stat_chk', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'index.mjs'] },
      { id: 'bld_chk', name: 'Build', category: 'build', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
      { id: 'tst_chk', name: 'Tests', category: 'tests', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
      { id: 'sec_chk', name: 'Security', category: 'security', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
    ],
  };
}

test('1 & P0.5: missing, malformed, and mismatched repository remotes are rejected strictly', async () => {
  // Canonical remote parser rejects spoofed hosts, extra paths, http, userinfo, malformed strings
  assert.deepEqual(parseCanonicalGitHubRemote('https://github.com/muhammadmobeenuk/RepX-AI.git'), {
    host: 'github.com',
    owner: 'muhammadmobeenuk',
    repo: 'RepX-AI',
    fullName: 'muhammadmobeenuk/RepX-AI',
  });
  assert.deepEqual(parseCanonicalGitHubRemote('git@github.com:muhammadmobeenuk/CI-CD-Studio'), {
    host: 'github.com',
    owner: 'muhammadmobeenuk',
    repo: 'CI-CD-Studio',
    fullName: 'muhammadmobeenuk/CI-CD-Studio',
  });
  for (const bad of [
    '',
    'https://evilgithub.com/muhammadmobeenuk/RepX-AI.git',
    'https://github.com.evil.tld/muhammadmobeenuk/RepX-AI',
    'http://github.com/muhammadmobeenuk/RepX-AI',
    'https://user@github.com/muhammadmobeenuk/RepX-AI',
    'https://github.com/muhammadmobeenuk/RepX-AI/tree/main',
    'D:\\WorkStation\\RepX-AI',
  ]) {
    assert.equal(parseCanonicalGitHubRemote(bad), null, `Must reject malformed remote: ${bad}`);
  }

  for (const remote of [null, 'https://evilgithub.com/muhammadmobeenuk/RepX-AI.git', 'https://github.com/other/RepX-AI.git']) {
    const { dir, sha } = initRepo(remote);
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-rem-data-'));
    mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
    writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-fast.json'), JSON.stringify(makeReleaseProfile('rel-fast')));
    const studio = await startStudio({ dataDir });
    try {
      const created = await (await studio.post('/api/orchestration/tasks', {
        title: `Remote test ${remote || 'missing'}`,
        repoPath: dir,
        branch: 'main',
        commitSha: sha,
        repository: 'muhammadmobeenuk/RepX-AI',
        gateProfileId: 'rel-fast',
      })).json();
      await studio.post('/api/orchestration/handoff', { taskId: created.task.taskId, commitSha: sha });
      const valRes = await (await studio.post('/api/orchestration/validate', {
        taskId: created.task.taskId,
        wait: true,
        trustedLocalExecution: true,
      })).json();
      assert.equal(valRes.validation.status, 'FAIL');
      assert.equal(valRes.validation.gates.find(g => g.gateId === 'repo_identity').status, 'FAIL');
      assert.equal(valRes.task.state, 'FAILED');
    } finally {
      await studio.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(dataDir, { recursive: true, force: true });
    }
  }
});

test('2 & P0.2: quick/non-release profiles cannot authorize approval or delivery, repx-ai has no vm_only_unsupported', async () => {
  const builtins = getBuiltinProfiles();
  assert.equal(builtins['repx-ai'].releaseEligible, true);
  assert.equal(builtins['repx-ai'].gates.some(g => g.kind === 'vm_only_unsupported'), false);
  assert.equal(builtins['repx-ai'].gates.some(g => g.gateId === 'security_audit' || g.id === 'security_audit'), true);
  assert.equal(builtins['repx-ai'].gates.some(g => g.id === 'browser_acceptance'), true);
  assert.equal(builtins['ci-cd-studio'].releaseEligible, true);
  assert.equal(builtins['ci-cd-studio-quick'].releaseEligible, false);
  assert.equal(builtins['repx-ai-quick'].releaseEligible, false);

  // Incomplete custom profile claiming releaseEligible:true is stripped to releaseEligible:false by server policy
  assert.equal(
    evaluateReleasePolicy({
      id: 'cheat',
      releaseEligible: true,
      gates: [{ id: 'a', name: 'Only syntax', category: 'static', required: true, command: 'node', args: ['-v'] }],
    }).releaseEligible,
    false
  );

  // Quick profile execution passes, but approval & delivery authorization reject (409)
  const { dir, sha } = initRepo('https://github.com/muhammadmobeenuk/RepX-AI.git');
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-quick-data-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'quick-only.json'), JSON.stringify({
    id: 'quick-only',
    name: 'Quick Check',
    version: '1.0.0',
    repository: 'muhammadmobeenuk/RepX-AI',
    releaseEligible: false,
    gates: [
      { id: 'id', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
      { id: 'syn', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'index.mjs'] },
    ],
  }));
  const studio = await startStudio({ dataDir });
  try {
    const t = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Quick profile check',
      repoPath: dir,
      branch: 'main',
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'quick-only',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });
    const val = await (await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      wait: true,
      trustedLocalExecution: true,
    })).json();
    assert.equal(val.validation.status, 'PASS');
    assert.equal(val.validation.releaseEligible, false);
    assert.equal(val.task.state, 'AWAITING_APPROVAL');

    const appr = await studio.post('/api/orchestration/approve', {
      taskId: t.taskId,
      commitSha: sha,
      evidenceDigest: val.validation.evidenceDigest,
      confirm: `APPROVE ${sha.slice(0, 12)}`,
    });
    assert.equal(appr.status, 409);
    const errBody = await appr.json();
    assert.match(errBody.error, /mandatory release policy/i);
  } finally {
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('3 & 4: empty mandatory gate sets and duplicate gate IDs are rejected', async () => {
  const emptyReq = validateProfileDefinition({
    id: 'empty-req',
    gates: [{ id: 'opt', name: 'Optional only', category: 'static', required: false, command: 'node', args: ['-v'] }],
  });
  assert.equal(emptyReq.valid, false);
  assert.match(emptyReq.error, /zero required gates/i);

  const dupIds = validateProfileDefinition({
    id: 'dup-gates',
    gates: [
      { id: 'same', name: 'First', category: 'static', required: true, command: 'node', args: ['-v'] },
      { id: 'same', name: 'Second', category: 'tests', required: true, command: 'node', args: ['-v'] },
    ],
  });
  assert.equal(dupIds.valid, false);
  assert.match(dupIds.error, /duplicate gate/i);

  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-badprof-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'zero-req.json'), JSON.stringify({
    id: 'zero-req',
    gates: [{ id: 'g1', name: 'Optional', required: false, command: 'node', args: ['-v'] }],
  }));
  writeFileSync(path.join(dataDir, 'gate-profiles', 'dup-id.json'), JSON.stringify({
    id: 'dup-id',
    gates: [
      { id: 'dup', name: 'One', required: true, command: 'node', args: ['-v'] },
      { id: 'dup', name: 'Two', required: true, command: 'node', args: ['-v'] },
    ],
  }));

  const studio = await startStudio({ dataDir });
  try {
    const rZero = await studio.post('/api/orchestration/tasks', {
      title: 'Zero req',
      repoPath: dir,
      commitSha: sha,
      gateProfileId: 'zero-req',
    });
    assert.equal(rZero.status, 400);

    const rDup = await studio.post('/api/orchestration/tasks', {
      title: 'Dup id',
      repoPath: dir,
      commitSha: sha,
      gateProfileId: 'dup-id',
    });
    assert.equal(rDup.status, 400);
  } finally {
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('5, P0.3 & P0.4: same-version gate config changes invalidate evidence and ad-hoc validate overrides require explicit rebind', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-cfgdig-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  const profPath = path.join(dataDir, 'gate-profiles', 'rel-fast.json');
  const p1 = makeReleaseProfile('rel-fast', '1.0.0', 'process.exit(0)');
  const p2 = makeReleaseProfile('rel-fast', '1.0.0', 'console.log("changed-cmd"); process.exit(0)');
  assert.notEqual(computeGateConfigDigest(p1), computeGateConfigDigest(p2));
  writeFileSync(profPath, JSON.stringify(p1));

  const studio = await startStudio({ dataDir });
  try {
    const t = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Config digest test',
      repoPath: dir,
      branch: 'main',
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fast',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });

    // Ad-hoc override of branch/profile/sha rejected without /api/orchestration/rebind
    assert.equal((await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      profileId: 'ci-cd-studio-quick',
      trustedLocalExecution: true,
    })).status, 409);
    assert.equal((await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      branch: 'other-branch',
      trustedLocalExecution: true,
    })).status, 409);

    // Offline VM refuses silent local execution when trustedLocalExecution is false
    assert.equal((await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      trustedLocalExecution: false,
    })).status, 409);

    const val = await (await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      wait: true,
      trustedLocalExecution: true,
    })).json();
    assert.equal(val.validation.status, 'PASS');
    assert.equal(val.validation.gateConfigDigest, computeGateConfigDigest(p1));

    // Modify gate command while keeping version='1.0.0' identical
    writeFileSync(profPath, JSON.stringify(p2));

    const freshRes = await (await studio.post('/api/orchestration/check-freshness', { taskId: t.taskId })).json();
    assert.equal(freshRes.fresh, false);
    assert.equal(freshRes.staleDetected, true);
    assert.match(freshRes.reason, /digest changed/i);
    assert.equal((await studio.getJson(`/api/orchestration/state?taskId=${t.taskId}`)).tasks[0].state, 'EVIDENCE_STALE');

    // Explicit rebind moves attempt & allows re-validation cleanly
    const rebind = await studio.post('/api/orchestration/rebind', {
      taskId: t.taskId,
      gateProfileId: 'rel-fast',
      commitSha: sha,
      reason: 'Rebind after config update',
    });
    assert.equal(rebind.status, 200);
    const revVal = await (await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      wait: true,
      trustedLocalExecution: true,
    })).json();
    assert.equal(revVal.validation.status, 'PASS');
    assert.equal(revVal.validation.gateConfigDigest, computeGateConfigDigest(p2));
  } finally {
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('6 & P0.6: deleted repository path fails closed as STALE and blocks approval', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-delrepo-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-fast.json'), JSON.stringify(makeReleaseProfile('rel-fast')));
  const studio = await startStudio({ dataDir });
  try {
    const t = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Deleted repo test',
      repoPath: dir,
      branch: 'main',
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fast',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });
    const val = await (await studio.post('/api/orchestration/validate', {
      taskId: t.taskId,
      wait: true,
      trustedLocalExecution: true,
    })).json();
    assert.equal(val.validation.status, 'PASS');

    // Delete repository directory completely before approval
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);

    const appr = await studio.post('/api/orchestration/approve', {
      taskId: t.taskId,
      commitSha: sha,
      evidenceDigest: val.validation.evidenceDigest,
      confirm: `APPROVE ${sha.slice(0, 12)}`,
    });
    assert.equal(appr.status, 409);
    const body = await appr.json();
    assert.match(body.error, /missing or deleted/i);
    assert.equal((await studio.getJson(`/api/orchestration/state?taskId=${t.taskId}`)).tasks[0].state, 'EVIDENCE_STALE');
  } finally {
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('7: cross-task validationIds and mismatched workspace connections are rejected', async () => {
  const { dir: dirA, sha: shaA } = initRepo();
  const { dir: dirB, sha: shaB } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-xtask-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-fail.json'), JSON.stringify(makeReleaseProfile('rel-fail', '1.0.0', 'process.exit(1)')));
  const studio = await startStudio({ dataDir });
  try {
    // Connection bound to repo A cannot bind to repo B task
    const regA = await (await studio.post('/api/agent/connect', {
      connectionId: 'conn-a',
      workspacePath: dirA,
      conversationId: 'conv-a',
    })).json();
    assert.equal(regA.connection.connectionId, 'conn-a');

    const badTask = await studio.post('/api/orchestration/tasks', {
      title: 'Cross workspace connection',
      repoPath: dirB,
      commitSha: shaB,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fail',
      connectionId: 'conn-a',
    });
    assert.equal(badTask.status, 409);

    const tA = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Task A',
      repoPath: dirA,
      commitSha: shaA,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fail',
    })).json()).task;
    const tB = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Task B',
      repoPath: dirB,
      commitSha: shaB,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fail',
    })).json()).task;

    await studio.post('/api/orchestration/handoff', { taskId: tA.taskId, commitSha: shaA });
    await studio.post('/api/orchestration/handoff', { taskId: tB.taskId, commitSha: shaB });
    const valA = await (await studio.post('/api/orchestration/validate', { taskId: tA.taskId, wait: true, trustedLocalExecution: true })).json();
    await studio.post('/api/orchestration/validate', { taskId: tB.taskId, wait: true, trustedLocalExecution: true });
    assert.equal(valA.validation.status, 'FAIL');

    // Supplying task A's validationId to task B fails cleanly with 403
    assert.equal((await studio.post('/api/orchestration/check-freshness', { taskId: tB.taskId, validationId: valA.validation.validationId })).status, 403);
    assert.equal((await studio.post('/api/orchestration/repair-authorize', { taskId: tB.taskId, validationId: valA.validation.validationId })).status, 403);
  } finally {
    await studio.close();
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('8 & 9: concurrent repair authorization is fenced and failed/uncertain dispatch moves to RECOVERY_REQUIRED', async () => {
  let dispatchCalls = 0;
  let lsMode = 'slow_ok';
  const lsServer = http.createServer(async (req, res) => {
    for await (const _ of req) {}
    if (req.url.endsWith('/CreateConversation')) {
      dispatchCalls++;
      if (lsMode === 'fail_500') {
        res.writeHead(500);
        res.end('Internal LS failure');
        return;
      }
      await new Promise(r => setTimeout(r, 120));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation: { id: `conv-rep-${dispatchCalls}`, state: { runState: 'RUN_STATE_RUNNING' } } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise(r => lsServer.listen(0, '127.0.0.1', r));
  const lsPort = lsServer.address().port;

  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-repconc-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-fail.json'), JSON.stringify(makeReleaseProfile('rel-fail', '1.0.0', 'process.exit(1)')));

  const studio = await startStudio({ dataDir });
  try {
    await studio.post('/api/agent/connect', {
      connectionId: 'agy-conc',
      conversationId: 'conv-orig',
      workspacePath: dir,
      lsAddress: `127.0.0.1:${lsPort}`,
      csrfToken: 'csrf-test-secret',
    });

    // Test 8: Concurrent repair authorization
    const t1 = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Concurrent repair test',
      repoPath: dir,
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fail',
      connectionId: 'agy-conc',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t1.taskId, commitSha: sha });
    await studio.post('/api/orchestration/validate', { taskId: t1.taskId, wait: true, trustedLocalExecution: true });

    const [r1, r2] = await Promise.all([
      studio.post('/api/orchestration/repair-authorize', { taskId: t1.taskId }),
      studio.post('/api/orchestration/repair-authorize', { taskId: t1.taskId }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(dispatchCalls, 1);
    const st1 = await studio.getJson(`/api/orchestration/state?taskId=${t1.taskId}`);
    assert.equal(st1.repairPackages.length, 1);
    assert.equal(st1.repairPackages[0].dispatchStatus, 'dispatched');

    // Test 9: Failed / uncertain agent dispatch transitions to RECOVERY_REQUIRED
    lsMode = 'fail_500';
    const t2 = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Uncertain dispatch test',
      repoPath: dir,
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fail',
      connectionId: 'agy-conc',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t2.taskId, commitSha: sha });
    const v2 = await (await studio.post('/api/orchestration/validate', { taskId: t2.taskId, wait: true, trustedLocalExecution: true })).json();

    const failRep = await studio.post('/api/orchestration/repair-authorize', { taskId: t2.taskId });
    assert.equal(failRep.status, 502);
    const failBody = await failRep.json();
    assert.equal(failBody.uncertain, true);
    assert.equal(failBody.task.state, 'RECOVERY_REQUIRED');
    assert.equal(failBody.repairPackage.dispatchStatus, 'uncertain');

    // Duplicate repair attempt while in RECOVERY_REQUIRED or for same validation claim is blocked
    assert.equal((await studio.post('/api/orchestration/repair-authorize', { taskId: t2.taskId, validationId: v2.validation.validationId })).status, 409);

    // Also verify startup reconciliation on interrupted 'claiming' repair row
    const dbPath = path.join(dataDir, 'reconcile-claim.sqlite');
    const s = createOrchestrationStore(dbPath);
    s.createTask({
      taskId: 'task-crash',
      title: 'Crash claiming',
      objective: 'Test crash recovery',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: dir,
      branch: 'main',
      currentSha: sha,
      state: 'REPAIR_AUTHORIZED',
      currentAttemptId: 'att-c2',
      attemptCount: 2,
    });
    s.createRepairPackage({
      packageId: 'rep-crash',
      taskId: 'task-crash',
      attemptId: 'att-c2',
      validationId: 'val-crash',
      revisionSha: sha,
      failureClass: 'code',
      failureFingerprint: 'f'.repeat(64),
      dispatchMode: 'pending',
      dispatchStatus: 'claiming',
      claimKey: 'task-crash:val-crash:att-c1',
    });
    const rec = s.reconcileOnStartup();
    assert.equal(rec.uncertainDispatches, 1);
    assert.equal(s.getTask('task-crash').state, 'RECOVERY_REQUIRED');
    assert.equal(s.listRepairPackages('task-crash')[0].dispatchStatus, 'uncertain');
    s.close();
  } finally {
    await studio.close();
    lsServer.closeAllConnections();
    await new Promise(r => lsServer.close(r));
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('10 & P0.9: validation cancellation kills parent and grandchild processes with PID confirmation', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-proctree-'));
  const pidFile = path.join(dataDir, 'pids.json');
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  const spawnTreeScript = `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
    fs.writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ parentPid: process.pid, childPid: grandchild.pid }));
    setInterval(() => {}, 1000);
  `;
  writeFileSync(path.join(dataDir, 'gate-profiles', 'proctree.json'), JSON.stringify({
    id: 'proctree',
    name: 'Process tree cancel test',
    version: '1.0.0',
    allowLocalOnlyRepo: true,
    gates: [
      { id: 'tree', name: 'Spawn parent+grandchild', category: 'tests', required: true, command: 'node', args: ['-e', spawnTreeScript], timeoutMs: 30000 },
    ],
  }));

  const studio = await startStudio({ dataDir });
  try {
    const t = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Tree cancel test',
      repoPath: dir,
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'proctree',
    })).json()).task;
    await studio.post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });
    const started = await (await studio.post('/api/orchestration/validate', { taskId: t.taskId, trustedLocalExecution: true })).json();
    assert.equal(started.started, true);

    const deadline = Date.now() + 8000;
    while (!existsSync(pidFile) && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 40));
    }
    assert.equal(existsSync(pidFile), true, 'Child process should record parent & grandchild PIDs');
    const { parentPid, childPid } = JSON.parse(readFileSync(pidFile, 'utf8'));
    assert.equal(isProcessAlive(parentPid), true);
    assert.equal(isProcessAlive(childPid), true);

    const cancelRes = await (await studio.post('/api/orchestration/cancel', { taskId: t.taskId, reason: 'Operator abort' })).json();
    assert.equal(cancelRes.terminationConfirmed, true);
    assert.equal(cancelRes.task.state, 'CANCELLED');
    assert.equal(isProcessAlive(parentPid), false, 'Parent PID must be dead after cancel resolves');
    assert.equal(isProcessAlive(childPid), false, 'Grandchild PID must be dead after cancel resolves');
  } finally {
    if (existsSync(pidFile)) {
      try {
        const { parentPid, childPid } = JSON.parse(readFileSync(pidFile, 'utf8'));
        for (const p of [childPid, parentPid]) {
          try { process.kill(p, 'SIGKILL'); } catch {}
        }
      } catch {}
    }
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('11: required remote CI unavailable or pending fails closed (BLOCKED / FAIL, never PASS)', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-remci-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  const prof = makeReleaseProfile('rel-ci');
  prof.gates.push({ id: 'remote_ci_check', name: 'Required Remote CI', category: 'ci', required: true, kind: 'internal_remote_ci', timeoutMs: 10000 });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-ci.json'), JSON.stringify(prof));

  for (const mode of ['none', 'pending', 'unavailable']) {
    const studio = await startStudio({
      dataDir,
      readRemoteCi: mode === 'none'
        ? null
        : async () => ({ status: mode, passed: false, detail: `CI status: ${mode}` }),
    });
    try {
      const t = (await (await studio.post('/api/orchestration/tasks', {
        title: `Remote CI ${mode}`,
        repoPath: dir,
        commitSha: sha,
        repository: 'muhammadmobeenuk/RepX-AI',
        gateProfileId: 'rel-ci',
      })).json()).task;
      await studio.post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });
      const val = await (await studio.post('/api/orchestration/validate', {
        taskId: t.taskId,
        wait: true,
        trustedLocalExecution: true,
      })).json();
      assert.equal(val.validation.status, 'FAIL');
      assert.equal(val.validation.gates.find(g => g.gateId === 'remote_ci_check').status, 'BLOCKED');
      assert.equal(val.task.state, 'FAILED');
    } finally {
      await studio.close();
    }
  }
  rmSync(dir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

test('12, 13 & 14: agent background work keeps IMPLEMENTING; revision change revokes approval; delivery auth != COMPLETE', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-flow-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'rel-fast.json'), JSON.stringify(makeReleaseProfile('rel-fast')));
  const studio = await startStudio({ dataDir, bridgeToken: 'bridge-test-secret-token-123' });
  try {
    const t = (await (await studio.post('/api/orchestration/tasks', {
      title: 'Full lifecycle integrity test',
      repoPath: dir,
      commitSha: sha,
      repository: 'muhammadmobeenuk/RepX-AI',
      gateProfileId: 'rel-fast',
      conversationId: 'conv-flow-1',
    })).json()).task;

    // 12: Agent Stop hook with fullyIdle=false must NOT enter HANDOFF
    const bgRes = await fetch(`${studio.base}/api/agent/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RepX-Monitor': '1',
        'X-RepX-Bridge-Token': 'bridge-test-secret-token-123',
        Origin: studio.base,
      },
      body: JSON.stringify({
        hookEventName: 'Stop',
        conversationId: 'conv-flow-1',
        taskId: t.taskId,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: false,
        executionNum: 0,
      }),
    }).then(r => r.json());
    assert.match(bgRes.handoffNote, /fullyIdle=false/);
    assert.equal((await studio.getJson(`/api/orchestration/state?taskId=${t.taskId}`)).tasks[0].state, 'IMPLEMENTING');

    // Now fullyIdle=true hands off properly
    await fetch(`${studio.base}/api/agent/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RepX-Monitor': '1',
        'X-RepX-Bridge-Token': 'bridge-test-secret-token-123',
        Origin: studio.base,
      },
      body: JSON.stringify({
        hookEventName: 'Stop',
        conversationId: 'conv-flow-1',
        taskId: t.taskId,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
        executionNum: 1,
      }),
    });

    const v1 = await (await studio.post('/api/orchestration/validate', { taskId: t.taskId, wait: true, trustedLocalExecution: true })).json();
    assert.equal(v1.task.state, 'AWAITING_APPROVAL');

    await studio.post('/api/orchestration/approve', {
      taskId: t.taskId,
      commitSha: sha,
      evidenceDigest: v1.validation.evidenceDigest,
      confirm: `APPROVE ${sha.slice(0, 12)}`,
    });

    // 13: Revision changes after approval invalidate prior approval and mark evidence stale
    writeFileSync(path.join(dir, 'index.mjs'), 'export const value = 2;\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'second commit');
    const sha2 = git(dir, 'rev-parse', 'HEAD');

    const delAttemptOnOldSha = await studio.post('/api/orchestration/authorize-delivery', {
      taskId: t.taskId,
      confirm: `AUTHORIZE DELIVERY ${sha}`,
    });
    assert.equal(delAttemptOnOldSha.status, 409);
    const afterInvalid = await studio.getJson(`/api/orchestration/state?taskId=${t.taskId}`);
    assert.equal(afterInvalid.tasks[0].state, 'EVIDENCE_STALE');
    assert.ok(afterInvalid.approvals[0].invalidatedAt);

    // Rebind to new SHA, validate, approve, authorize delivery (DELIVERY_AUTHORIZED, NOT COMPLETE)
    await studio.post('/api/orchestration/rebind', { taskId: t.taskId, commitSha: sha2, reason: 'Advance to sha2' });
    const v2 = await (await studio.post('/api/orchestration/validate', { taskId: t.taskId, wait: true, trustedLocalExecution: true })).json();
    await studio.post('/api/orchestration/approve', {
      taskId: t.taskId,
      commitSha: sha2,
      evidenceDigest: v2.validation.evidenceDigest,
      confirm: `APPROVE ${sha2.slice(0, 12)}`,
    });

    // 14: Delivery authorized != delivered/COMPLETE
    const authDel = await (await studio.post('/api/orchestration/authorize-delivery', {
      taskId: t.taskId,
      confirm: `AUTHORIZE DELIVERY ${sha2}`,
    })).json();
    assert.equal(authDel.task.state, 'DELIVERY_AUTHORIZED');
    assert.equal(authDel.delivered, false);

    // Missing deliveryReference rejected (400)
    assert.equal((await studio.post('/api/orchestration/confirm-delivery', {
      taskId: t.taskId,
      confirm: `CONFIRM DELIVERED ${sha2}`,
      deliveryReference: '   ',
    })).status, 400);

    // Confirm delivery with explicit reference moves to COMPLETE
    const conf = await (await studio.post('/api/orchestration/confirm-delivery', {
      taskId: t.taskId,
      confirm: `CONFIRM DELIVERED ${sha2}`,
      deliveryReference: 'https://github.com/muhammadmobeenuk/RepX-AI/pull/99',
    })).json();
    assert.equal(conf.task.state, 'COMPLETE');
    assert.equal(conf.delivered, true);
  } finally {
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('P0.8: local execution isolates Studio env/appdata paths and fails if protected gate config is tampered mid-run', async () => {
  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-tamper-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'agent-bridge-token'), 'secret-bridge-token-do-not-expose\n');

  const profFile = path.join(dataDir, 'gate-profiles', 'tamper-test.json');
  const envCheckScript = `
    const fs = require('node:fs');
    const path = require('node:path');
    if (process.env.LOCALAPPDATA && process.env.LOCALAPPDATA.toLowerCase().includes('repx-ci-studio')) process.exit(1);
    const leaked = fs.existsSync(path.join(process.env.REPX_DATA_DIR || '', 'agent-bridge-token'));
    if (leaked) process.exit(2);
    console.log('ISOLATED_ENV_OK');
  `;
  writeFileSync(profFile, JSON.stringify({
    id: 'tamper-test',
    name: 'Env Isolation Test',
    version: '1.0.0',
    allowLocalOnlyRepo: true,
    gates: [{ id: 'iso', name: 'Isolated env check', category: 'security', required: true, command: 'node', args: ['-e', envCheckScript] }],
  }));

  const store = createOrchestrationStore(':memory:');
  const engine = createValidationEngine(store, {
    dataDir,
    probeVm: async () => ({ available: false, reason: 'offline' }),
  });

  try {
    const task = store.createTask({
      taskId: 'task-iso',
      title: 'Isolation test',
      objective: 'Verify Studio files excluded from child env',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: dir,
      branch: 'main',
      currentSha: sha,
      state: 'HANDOFF',
      gateProfileId: 'tamper-test',
    });
    const okRun = await engine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'tamper-test',
      trustedLocalExecution: true,
    });
    assert.equal(okRun.status, 'PASS');
    assert.equal(okRun.executionMode, 'trusted_local');

    // Now test tamper detection when a gate script mutates a protected Studio file
    const tamperScript = `require('node:fs').writeFileSync(${JSON.stringify(profFile)}, '{"tampered":true}')`;
    writeFileSync(profFile, JSON.stringify({
      id: 'tamper-test',
      name: 'Tamper Detection Test',
      version: '1.0.0',
      allowLocalOnlyRepo: true,
      gates: [{ id: 'tamper', name: 'Attempt tamper', category: 'security', required: true, command: 'node', args: ['-e', tamperScript] }],
    }));
    store.updateTaskFields('task-iso', { state: 'HANDOFF' });
    const badRun = await engine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'tamper-test',
      trustedLocalExecution: true,
    });
    assert.equal(badRun.status, 'FAIL');
    assert.match(badRun.invalidatedReason, /tamper check failed/i);
    assert.equal(store.getTask('task-iso').state, 'FAILED');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('14-gate RepX-AI profile, failFast behavior, and live subprocess diagnostics telemetry', async () => {
  const builtins = getBuiltinProfiles();
  const repx = builtins['repx-ai'];
  assert.equal(repx.releaseEligible, true);
  const reqIds = repx.gates.filter(g => g.required).map(g => g.id);
  assert.deepEqual(reqIds, [
    'repo_identity',
    'revision_fence',
    'dependency_check',
    'static_analysis',
    'type_check',
    'production_build',
    'bundle_budgets',
    'unit_tests',
    'public_assets',
    'security_audit',
    'browser_acceptance',
    'city_arena_responsive',
    'city_arena_multitab',
    'build_integrity',
  ]);
  assert.equal(repx.gates.find(g => g.id === 'type_check').failFast, true);

  const { dir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-diag-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'diag-failfast.json'), JSON.stringify({
    id: 'diag-failfast',
    name: 'Diag FailFast Profile',
    version: '1.0.0',
    repository: 'muhammadmobeenuk/RepX-AI',
    releaseEligible: false,
    gates: [
      { id: 'slow_ok', name: 'Slow step', category: 'static', required: true, command: 'node', args: ['-e', 'console.log("DIAG_HEARTBEAT_LINE"); setTimeout(() => process.exit(0), 600);'] },
      { id: 'ff_fail', name: 'FailFast step', category: 'types', required: true, failFast: true, command: 'node', args: ['-e', 'process.exit(2)'] },
      { id: 'after_ff', name: 'Should be blocked', category: 'tests', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
    ],
  }));

  const store = createOrchestrationStore(':memory:');
  const engine = createValidationEngine(store, {
    dataDir,
    probeVm: async () => ({ available: false, reason: 'offline' }),
  });

  try {
    const task = store.createTask({
      taskId: 'task-diag-1',
      title: 'Diagnostics + FailFast test',
      objective: 'Verify live subprocess diagnostics and failFast blocking',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: dir,
      branch: 'main',
      currentSha: sha,
      state: 'HANDOFF',
      gateProfileId: 'diag-failfast',
    });

    let activeValId = null;
    const runPromise = engine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'diag-failfast',
      trustedLocalExecution: true,
      onStarted: id => { activeValId = id; },
    });

    let capturedDiag = null;
    for (let i = 0; i < 40; i++) {
      const list = engine.getActiveDiagnostics();
      if (list.length && list[0].currentGateId === 'slow_ok' && list[0].lastActivityLine) {
        capturedDiag = list[0];
        break;
      }
      await new Promise(r => setTimeout(r, 40));
    }

    const res = await runPromise;
    assert.ok(activeValId);
    assert.ok(capturedDiag);
    assert.equal(capturedDiag.currentGateId, 'slow_ok');
    assert.match(capturedDiag.currentSubprocess, /^node -e/);
    assert.equal(capturedDiag.lastActivityLine, 'DIAG_HEARTBEAT_LINE');
    assert.equal(res.status, 'FAIL');
    assert.equal(res.gates.find(g => g.gateId === 'ff_fail').status, 'FAIL');
    assert.equal(res.gates.find(g => g.gateId === 'after_ff').status, 'BLOCKED');
    assert.equal(engine.getActiveDiagnostics().length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
