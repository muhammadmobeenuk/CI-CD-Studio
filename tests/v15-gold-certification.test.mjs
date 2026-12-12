import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitor } from '../server.mjs';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import { createValidationEngine } from '../validation-engine.mjs';
import { createAntigravityAdapter } from '../antigravity-adapter.mjs';
import { validateWorkspaces, workspaceHistoryPath } from '../workspaces.mjs';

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

function initRepo(remoteUrl, branchName = 'main') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-gold-repo-'));
  git(dir, 'init', '-b', branchName);
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'remote', 'add', 'origin', remoteUrl);
  writeFileSync(path.join(dir, 'index.mjs'), 'export const v = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'init');
  const sha = git(dir, 'rev-parse', 'HEAD');
  return { dir, sha };
}

function makeReleaseProfile(id, repository, gateScript) {
  return {
    id,
    name: `${id} test release`,
    version: '15.0.2-test',
    repository,
    releaseEligible: true,
    gates: [
      { id: 'repo_identity', name: 'Repo identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
      { id: 'revision_fence', name: 'Revision fence', category: 'identity', required: true, kind: 'internal_revision_fence' },
      { id: 'dependency_check', name: 'Dependency check', category: 'dependency', required: true, command: 'node', args: ['-e', 'console.log("deps ok")'] },
      { id: 'static_analysis', name: 'Static check', category: 'static', required: true, command: 'node', args: ['-e', 'console.log("static ok")'] },
      { id: 'production_build', name: 'Build', category: 'build', required: true, command: 'node', args: ['-e', 'console.log("build ok")'] },
      { id: 'unit_tests', name: 'Tests', category: 'tests', required: true, command: 'node', args: ['-e', gateScript || 'console.log("tests ok")'] },
      { id: 'security_audit', name: 'Security', category: 'security', required: true, command: 'node', args: ['-e', 'console.log("sec ok")'] },
    ],
  };
}

async function startStudio({ dataDir, probeVm = async () => ({ available: false, reason: 'offline' }), runVmGate = null, request = async () => ({ workflow_runs: [], runners: [] }), agentFetch = globalThis.fetch } = {}) {
  const server = createMonitor({
    port: 0,
    repository: 'muhammadmobeenuk/RepX-AI',
    dataDir,
    historyPath: path.join(dataDir, 'history.sqlite'),
    bridgeToken: 'gold-bridge-token-123',
    probeVm,
    runVmGate,
    request,
    agentFetch,
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const getJson = async (p) => {
    const r = await fetch(base + p, { headers: { 'X-RepX-Monitor': '1' } });
    return { status: r.status, body: await r.json() };
  };
  const { body: init } = await getJson('/api/orchestration/state');
  const post = async (p, payload, headers = {}) => {
    const r = await fetch(base + p, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RepX-Monitor': '1',
        'X-RepX-Orchestration-Token': init.token,
        Origin: base,
        ...headers,
      },
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json() };
  };
  const hook = async (payload) => {
    const r = await fetch(base + '/api/agent/events', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RepX-Monitor': '1',
        'X-RepX-Bridge-Token': 'gold-bridge-token-123',
        Origin: base,
      },
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json() };
  };
  const close = () => new Promise(resolve => server.close(resolve));
  return { base, getJson, post, hook, close };
}

test('Section 1: isolated_vm execution path, tamper protection, cancellation, and live offline repx-ci-vm refusal', async () => {
  const { dir, sha: baseSha } = initRepo('https://github.com/muhammadmobeenuk/RepX-AI.git');
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'repx-test', lockfileVersion: 3 }) + '\n');
  git(dir, 'add', 'package-lock.json');
  git(dir, 'commit', '-m', 'add lockfile');
  const sha = git(dir, 'rev-parse', 'HEAD');
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-gold-vm-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  const profPath = path.join(dataDir, 'gate-profiles', 'repx-vm-test.json');
  writeFileSync(profPath, JSON.stringify({
    id: 'repx-vm-test',
    name: 'VM Test Profile',
    version: '15.0.2',
    repository: 'muhammadmobeenuk/RepX-AI',
    releaseEligible: true,
    gates: [
      { id: 'repo_identity', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
      { id: 'dep', name: 'Deps', category: 'dependency', required: true, kind: 'repx_provision_deps' },
      { id: 'st', name: 'Static', category: 'static', required: true, kind: 'repx_npm_script', script: 'check:structure' },
      { id: 'bd', name: 'Build', category: 'build', required: true, kind: 'repx_npm_script', script: 'build' },
      { id: 'ut', name: 'Tests', category: 'tests', required: true, kind: 'repx_npm_cmd', args: ['test'] },
      { id: 'sc', name: 'Sec', category: 'security', required: true, kind: 'repx_npm_cmd', args: ['audit'] },
    ],
  }));

  const store = createOrchestrationStore(':memory:');
  try {
    // 1. Live default offline VM check against host config refuses isolated_vm
    const liveEngine = createValidationEngine(store, { dataDir });
    const liveProbe = await liveEngine.probeIsolatedVm();
    assert.equal(liveProbe.available, false);

    const task = store.createTask({
      taskId: 'task-vm-1',
      title: 'VM test',
      objective: 'Verify VM path',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: dir,
      branch: 'main',
      currentSha: sha,
      state: 'HANDOFF',
      gateProfileId: 'repx-vm-test',
    });

    await assert.rejects(
      () => liveEngine.runValidation({ taskId: task.taskId, repoPath: dir, commitSha: sha, profileId: 'repx-vm-test', executionMode: 'isolated_vm' }),
      /Isolated VM execution required/i
    );

    // 2. Simulated healthy VM runner executes isolated_vm with credential stripping
    const seenEnvs = [];
    const vmEngine = createValidationEngine(store, {
      dataDir,
      probeVm: async () => ({ available: true, target: 'ciadmin@172.23.163.46', hostname: 'repx-ci-vm', runnerService: 'inactive' }),
      runVmGate: async ({ gate, env }) => {
        seenEnvs.push({ gateId: gate.id, hasGhToken: 'GH_TOKEN' in env, hasBridge: 'REPX_BRIDGE_TOKEN' in env });
        return { status: 'PASS', exitCode: 0, rawOutput: `vm-${gate.id}-ok` };
      },
    });
    const vmRun = await vmEngine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'repx-vm-test',
      executionMode: 'isolated_vm',
      extraEnvCheck: { GH_TOKEN: 'secret-gh-token', REPX_BRIDGE_TOKEN: 'secret-bridge' },
    });
    assert.equal(vmRun.status, 'PASS');
    assert.equal(vmRun.executionMode, 'isolated_vm');
    assert.match(vmRun.environment.executionBoundaryNote, /Isolated Linux VM/);
    assert.ok(seenEnvs.length >= 5);
    assert.ok(seenEnvs.every(e => !e.hasGhToken && !e.hasBridge));

    // 3. Tamper detection protects control files during isolated_vm
    store.updateTaskFields('task-vm-1', { state: 'HANDOFF' });
    const tamperEngine = createValidationEngine(store, {
      dataDir,
      probeVm: async () => ({ available: true, target: 'ciadmin@172.23.163.46', hostname: 'repx-ci-vm', runnerService: 'inactive' }),
      runVmGate: async ({ gate }) => {
        if (gate.id === 'ut') writeFileSync(profPath, '{"tampered":true}');
        return { status: 'PASS', exitCode: 0, rawOutput: 'ok' };
      },
    });
    const tampered = await tamperEngine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'repx-vm-test',
      executionMode: 'isolated_vm',
    });
    assert.equal(tampered.status, 'FAIL');
    assert.match(tampered.invalidatedReason, /tamper check failed/i);

    // 4. Cancellation inside isolated_vm moves cleanly to CANCELLED
    writeFileSync(profPath, JSON.stringify({
      id: 'repx-vm-test',
      name: 'VM Test Profile',
      version: '15.0.2',
      repository: 'muhammadmobeenuk/RepX-AI',
      releaseEligible: true,
      gates: [
        { id: 'repo_identity', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
        { id: 'dep', name: 'Slow VM gate', category: 'dependency', required: true, kind: 'repx_provision_deps' },
        { id: 'st', name: 'Static', category: 'static', required: true, kind: 'repx_npm_script', script: 'check:structure' },
        { id: 'bd', name: 'Build', category: 'build', required: true, kind: 'repx_npm_script', script: 'build' },
        { id: 'ut', name: 'Tests', category: 'tests', required: true, kind: 'repx_npm_cmd', args: ['test'] },
        { id: 'sc', name: 'Sec', category: 'security', required: true, kind: 'repx_npm_cmd', args: ['audit'] },
      ],
    }));
    store.updateTaskFields('task-vm-1', { state: 'HANDOFF' });
    let activeId = null;
    const cancelEngine = createValidationEngine(store, {
      dataDir,
      probeVm: async () => ({ available: true, target: 'ciadmin@172.23.163.46', hostname: 'repx-ci-vm', runnerService: 'inactive' }),
      runVmGate: async ({ signal }) => new Promise(resolve => {
        const timer = setTimeout(() => resolve({ status: 'PASS', exitCode: 0, rawOutput: 'done' }), 5000);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve({ status: 'CANCELLED', exitCode: -1, rawOutput: 'aborted' });
        }, { once: true });
      }),
    });
    const runProm = cancelEngine.runValidation({
      taskId: task.taskId,
      repoPath: dir,
      commitSha: sha,
      profileId: 'repx-vm-test',
      executionMode: 'isolated_vm',
      onStarted: id => { activeId = id; },
    });
    for (let i = 0; i < 30 && !activeId; i++) await new Promise(r => setTimeout(r, 25));
    await cancelEngine.cancelValidation(activeId, 'Operator stop');
    const cancelled = await runProm;
    assert.equal(cancelled.status, 'CANCELLED');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Section 2: Antigravity cross-repo hook rejection, background guard, repair dispatch, and disconnect/reconnect recovery', async () => {
  const { dir, sha } = initRepo('https://github.com/muhammadmobeenuk/RepX-AI.git');
  const otherDir = mkdtempSync(path.join(os.tmpdir(), 'repx-other-ws-'));
  const store = createOrchestrationStore(':memory:');
  let nowMs = Date.parse('2026-12-11T19:00:00.000Z');
  const adapter = createAntigravityAdapter(store, { now: () => nowMs });
  try {
    const task = store.createTask({
      taskId: 'task-agy-full',
      title: 'Agy loop',
      objective: 'Verify disconnect & reconnect',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: dir,
      branch: 'main',
      currentSha: sha,
      state: 'IMPLEMENTING',
    });

    // Cross-repository taskId hook must be rejected and audited
    const mismatch = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-other',
      workspacePaths: [otherDir],
      taskId: task.taskId,
      fullyIdle: true,
      terminationReason: 'NO_TOOL_CALL',
    });
    assert.equal(mismatch.taskId, null);
    assert.equal(store.getTask(task.taskId).state, 'IMPLEMENTING');
    assert.ok(store.listAudit(10).some(a => a.action === 'hook_workspace_mismatch' && a.outcome === 'rejected'));

    // Matching workspace SessionStart binds active IMPLEMENTING task connectionId + conversationId
    const matched = adapter.ingestHookEvent({
      hookEventName: 'SessionStart',
      conversationId: 'conv-live-1',
      workspacePaths: [dir],
      modelName: 'gemini-3.5-flash-lite',
      taskId: task.taskId,
    });
    assert.equal(matched.taskId, task.taskId);
    assert.equal(store.getTask(task.taskId).connectionId, 'agy-conv-live-1');

    // Background activity withholds HANDOFF
    nowMs += 5000;
    const bg = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-live-1',
      workspacePaths: [dir],
      fullyIdle: false,
      terminationReason: 'NO_TOOL_CALL',
    });
    assert.match(bg.handoffNote, /fullyIdle=false/);
    assert.equal(store.getTask(task.taskId).state, 'IMPLEMENTING');

    // Heartbeat silence detects disconnection cleanly
    adapter.ingestHookEvent({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-live-1',
      workspacePaths: [dir],
    });
    nowMs += 300000;
    const stale = adapter.checkHeartbeats(120000);
    assert.equal(stale.length, 1);
    assert.equal(store.getTask(task.taskId).state, 'DISCONNECTED');

    // Reconnect via PreToolUse recovers back to IMPLEMENTING, then idle Stop hands off cleanly
    nowMs += 1000;
    const reconn = adapter.ingestHookEvent({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-live-1',
      workspacePaths: [dir],
    });
    assert.equal(reconn.transition.toState, 'IMPLEMENTING');

    nowMs += 1000;
    const handoff = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-live-1',
      workspacePaths: [dir],
      fullyIdle: true,
      terminationReason: 'NO_TOOL_CALL',
    });
    assert.equal(handoff.transition.toState, 'HANDOFF');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(otherDir, { recursive: true, force: true });
  }
});

test('Section 3 & 4: multi-repo isolation, profile-repo mismatch, concurrent approval lock, attempt preservation & persistence across restart', async () => {
  const repx = initRepo('https://github.com/muhammadmobeenuk/RepX-AI.git', 'expert');
  const studioRepo = initRepo('https://github.com/muhammadmobeenuk/CI-CD-Studio.git', 'feat/v15-studio-upgrade');
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-gold-multi-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'gate-profiles', 'repx-fast-rel.json'), JSON.stringify(makeReleaseProfile('repx-fast-rel', 'muhammadmobeenuk/RepX-AI')));
  writeFileSync(path.join(dataDir, 'gate-profiles', 'studio-fast-rel.json'), JSON.stringify(makeReleaseProfile('studio-fast-rel', 'muhammadmobeenuk/CI-CD-Studio')));

  // Workspace isolation check for CI-CD-Studio vs RepX-AI
  const parsedWs = validateWorkspaces([{ repository: 'muhammadmobeenuk/RepX-AI' }, { repository: 'muhammadmobeenuk/CI-CD-Studio' }]);
  assert.notEqual(workspaceHistoryPath(parsedWs[0].repository, path.join(dataDir, 'history.sqlite')), workspaceHistoryPath(parsedWs[1].repository, path.join(dataDir, 'history.sqlite')));

  let studio = await startStudio({ dataDir, request: async () => { throw new Error('GitHub offline 502'); } });
  try {
    // 1. Offline GitHub fails /api/overview (502) while local orchestration stays healthy
    const ov = await studio.getJson('/api/overview');
    assert.equal(ov.status, 502);
    const orchUp = await studio.getJson('/api/orchestration/state');
    assert.equal(orchUp.status, 200);

    // 2. Profile vs repository mismatch is rejected (409)
    const mismatchTask = await studio.post('/api/orchestration/tasks', {
      title: 'Wrong profile',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: studioRepo.dir,
      branch: 'feat/v15-studio-upgrade',
      commitSha: studioRepo.sha,
      gateProfileId: 'repx-fast-rel',
    });
    assert.equal(mismatchTask.status, 409);

    // 3. Create independent tasks for RepX-AI and CI-CD-Studio
    const tRepx = (await studio.post('/api/orchestration/tasks', {
      title: 'RepX task',
      repository: 'muhammadmobeenuk/RepX-AI',
      repoPath: repx.dir,
      branch: 'expert',
      commitSha: repx.sha,
      gateProfileId: 'repx-fast-rel',
    })).body.task;

    const tStudio = (await studio.post('/api/orchestration/tasks', {
      title: 'Studio task',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: studioRepo.dir,
      branch: 'feat/v15-studio-upgrade',
      commitSha: studioRepo.sha,
      gateProfileId: 'studio-fast-rel',
    })).body.task;

    assert.equal(tRepx.repository, 'muhammadmobeenuk/RepX-AI');
    assert.equal(tStudio.repository, 'muhammadmobeenuk/CI-CD-Studio');

    // Cross-repo rebind mismatch rejected
    const badRebind = await studio.post('/api/orchestration/rebind', {
      taskId: tStudio.taskId,
      gateProfileId: 'repx-fast-rel',
    });
    assert.equal(badRebind.status, 409);

    // Handoff + validate both independently
    await studio.post('/api/orchestration/handoff', { taskId: tRepx.taskId });
    await studio.post('/api/orchestration/handoff', { taskId: tStudio.taskId });

    const vRepx = (await studio.post('/api/orchestration/validate', { taskId: tRepx.taskId, wait: true, trustedLocalExecution: true })).body;
    const vStudio = (await studio.post('/api/orchestration/validate', { taskId: tStudio.taskId, wait: true, trustedLocalExecution: true })).body;
    assert.equal(vRepx.validation.status, 'PASS');
    assert.equal(vStudio.validation.status, 'PASS');

    // Cross-repository validation rejection
    const crossApprove = await studio.post('/api/orchestration/approve', {
      taskId: tStudio.taskId,
      validationId: vRepx.validation.validationId,
      commitSha: studioRepo.sha,
      evidenceDigest: vStudio.validation.evidenceDigest,
      confirm: `APPROVE ${studioRepo.sha.slice(0, 12)}`,
    });
    assert.equal(crossApprove.status, 403);

    // 4. Concurrent approve race on tRepx: strictly 1 succeeds (200), sibling gets 409, single DB approval row
    const [a1, a2] = await Promise.all([
      studio.post('/api/orchestration/approve', {
        taskId: tRepx.taskId,
        validationId: vRepx.validation.validationId,
        commitSha: repx.sha,
        evidenceDigest: vRepx.validation.evidenceDigest,
        confirm: `APPROVE ${repx.sha.slice(0, 12)}`,
      }),
      studio.post('/api/orchestration/approve', {
        taskId: tRepx.taskId,
        validationId: vRepx.validation.validationId,
        commitSha: repx.sha,
        evidenceDigest: vRepx.validation.evidenceDigest,
        confirm: `APPROVE ${repx.sha.slice(0, 12)}`,
      }),
    ]);
    assert.deepEqual([a1.status, a2.status].sort((x, y) => x - y), [200, 409]);

    // 5. Rebind + handoff with new revision on already-validated tStudio creates a fresh attempt preserving prior attempt evidence
    writeFileSync(path.join(studioRepo.dir, 'index.mjs'), 'export const v = 2;\n');
    git(studioRepo.dir, 'add', '.');
    git(studioRepo.dir, 'commit', '-m', 'second studio commit');
    const studioSha2 = git(studioRepo.dir, 'rev-parse', 'HEAD');
    const rebindRes = await studio.post('/api/orchestration/rebind', { taskId: tStudio.taskId, commitSha: studioSha2, reason: 'Advance studio to v2' });
    assert.equal(rebindRes.status, 200);
    assert.equal(rebindRes.body.task.state, 'EVIDENCE_STALE');
    const handoffNew = await studio.post('/api/orchestration/handoff', { taskId: tStudio.taskId, commitSha: studioSha2 });
    assert.equal(handoffNew.status, 200);
    assert.equal(handoffNew.body.task.attemptCount, 2);
    const stStudio = (await studio.getJson(`/api/orchestration/state?taskId=${tStudio.taskId}`)).body;
    assert.equal(stStudio.attempts.length, 2);
    assert.equal(stStudio.attempts.find(a => a.attemptNumber === 1).revisionSha, studioRepo.sha);
    assert.equal(stStudio.attempts.find(a => a.attemptNumber === 2).revisionSha, studioSha2);

    // 6. Restart Studio and verify persistent repo bindings, tasks, and approvals survive
    await studio.close();
    studio = await startStudio({ dataDir });
    const afterRestart = (await studio.getJson(`/api/orchestration/state?taskId=${tRepx.taskId}`)).body;
    assert.equal(afterRestart.tasks.length, 2);
    const repxAfter = afterRestart.tasks.find(t => t.taskId === tRepx.taskId);
    const studioAfter = afterRestart.tasks.find(t => t.taskId === tStudio.taskId);
    assert.equal(repxAfter.state, 'APPROVED');
    assert.equal(afterRestart.approvals.filter(a => a.decision === 'approved').length, 1);
    assert.equal(studioAfter.currentSha, studioSha2);
  } finally {
    await studio.close();
    rmSync(repx.dir, { recursive: true, force: true });
    rmSync(studioRepo.dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
