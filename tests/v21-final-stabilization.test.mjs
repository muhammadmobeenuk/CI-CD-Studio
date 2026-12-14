import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import {
  classifyFailure,
  createValidationEngine,
  parseGateOutput,
  summarizeGates,
} from '../validation-engine.mjs';
import { evaluateExecutionRoute } from '../centre/execution-router.mjs';
import { createMonitor } from '../server.mjs';
import { orchestrationLayout, probeOrchestration } from '../local/lifecycle.mjs';
import { runAgentCli } from '../tools/studio-agent.mjs';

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

function makeTempRepo(remoteUrl = 'https://github.com/local/temp-repo.git') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'studio-v21-repo-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(path.join(dir, 'index.mjs'), 'export const value = 1;\n');
  writeFileSync(
    path.join(dir, 'sample.test.mjs'),
    'import test from "node:test"; import assert from "node:assert/strict"; test("ok", () => assert.equal(1, 1));\n'
  );
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'init');
  git(dir, 'remote', 'add', 'origin', remoteUrl);
  return { dir, sha: git(dir, 'rev-parse', 'HEAD') };
}

test('WP03 Vitest regression parser identifies exact failing assertion and ignores passing stderr noise', () => {
  const filler = 'stdout | passing suite\n' + 'x'.repeat(290 * 1024) + '\n';
  const vitestOut = [
    filler,
    'stderr | src/lib/ai/__tests__/coach.service.test.ts > CoachService > should return fallback',
    'SyntaxError: Unexpected token at node_modules/@vitest/runner/dist/chunk-artifact.js:2956:64',
    'stderr | src/backend/tests/productionCsrf.test.ts > CSRF > blocks missing token',
    'ForbiddenError: invalid csrf token at node_modules/csrf-sync/lib/index.js:22',
    '',
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
    ' FAIL  src/backend/tests/analyticsCacheControl.test.ts > analytics > sets Cache-Control header',
    'AssertionError: expected \'no-store\' to be \'private, max-age=60\'',
    'Expected: "private, max-age=60"',
    'Received: "no-store"',
    ' ❯ src/backend/tests/analyticsCacheControl.test.ts:42:19',
    ' Test Files  1 failed | 142 passed (143)',
    '      Tests  1 failed | 1894 passed (1895)',
  ].join('\n');

  const parsed = parseGateOutput(vitestOut, { gateId: 'unit_tests' });
  assert.deepEqual(parsed.testSummary, {
    runner: 'vitest',
    total: 1895,
    passed: 1894,
    failed: 1,
    skipped: 0,
    todo: 0,
  });
  assert.deepEqual(parsed.affectedFiles, ['src/backend/tests/analyticsCacheControl.test.ts']);
  assert.equal(parsed.failingAssertions.length, 1);
  assert.equal(parsed.failingAssertions[0].expected, '"private, max-age=60"');
  assert.equal(parsed.failingAssertions[0].actual, '"no-store"');

  const fc = classifyFailure({
    gateId: 'unit_tests',
    category: 'tests',
    status: 'FAIL',
    required: true,
    outputExcerpt: vitestOut.slice(-4000),
    parsedFailure: parsed,
    exitCode: 1,
  });
  assert.equal(fc, 'test_assertion');
});

test('summarizeGates distinguishes mandatory PASS from unsupported advisory gate', () => {
  const gates = Array.from({ length: 14 }, (_, i) => ({ gateId: `m${i}`, required: true, status: 'PASS' }));
  gates.push({ gateId: 'remote_ci_check', required: false, status: 'NOT_SUPPORTED' });
  const summary = summarizeGates(gates);
  assert.equal(summary.mandatoryTotal, 14);
  assert.equal(summary.mandatoryPassed, 14);
  assert.equal(summary.advisoryUnsupported, 1);
  assert.match(summary.label, /14\/14 mandatory PASS/);
  assert.match(summary.label, /1 advisory unsupported/);
});

test('preflight failure marks dependent gates BLOCKED instead of FAIL', async () => {
  const { dir, sha } = makeTempRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'studio-v21-preflight-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'preflight-demo.json'),
    JSON.stringify({
      id: 'preflight-demo',
      name: 'Preflight Demo',
      version: '1.0.0',
      allowLocalOnlyRepo: true,
      gates: [
        { id: 'repo_identity', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
        { id: 'revision_fence', name: 'Fence', category: 'identity', required: true, kind: 'internal_revision_fence' },
        { id: 'syntax', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'index.mjs'] },
      ],
    })
  );
  const store = createOrchestrationStore(':memory:');
  const engine = createValidationEngine(store, { dataDir });
  try {
    // Pass a wrong commit SHA so git worktree add fails in preflight
    await assert.rejects(
      engine.runValidation({
        repoPath: dir,
        repository: 'local/temp-repo',
        branch: 'main',
        commitSha: 'f'.repeat(40),
        profileId: 'preflight-demo',
        trustedLocalExecution: true,
      })
    );
    const runs = store.listValidationRuns(null, 5);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].gates[0].status, 'FAIL');
    assert.equal(runs[0].gates[1].status, 'BLOCKED');
    assert.equal(runs[0].gates[2].status, 'BLOCKED');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('execution router enforces remote-first policy and blocks silent fallback from cloud/VM', () => {
  const blockedColab = evaluateExecutionRoute({
    repository: 'muhammadmobeenuk/RepX-AI',
    profileId: 'repx-ai',
    preference: 'colab',
    colabStatus: { connected: false, shapes: [], reason: 'Credentials missing' },
    budgetSummary: { estimatedRemainingDaily: 0, estimatedRemainingAllowance: 0 },
  });
  assert.equal(blockedColab.selectedRoute, 'BLOCKED');
  assert.equal(blockedColab.policyBlocked, true);
  assert.equal(blockedColab.fallbackPermitted, false);

  const authRequired = evaluateExecutionRoute({
    repository: 'muhammadmobeenuk/RepX-AI',
    profileId: 'repx-ai',
    preference: 'colab',
    colabStatus: { connected: true, shapes: ['SHAPE_HIGHMEM'] },
    budgetSummary: { estimatedRemainingDaily: 0.5, estimatedRemainingAllowance: 10 },
    authorizedRemote: false,
  });
  assert.equal(authRequired.selectedRoute, 'HOLD');
  assert.equal(authRequired.authorizationRequired, true);

  const authorizedColab = evaluateExecutionRoute({
    repository: 'muhammadmobeenuk/RepX-AI',
    profileId: 'repx-ai',
    preference: 'auto',
    colabStatus: { connected: true, shapes: ['SHAPE_HIGHMEM'] },
    budgetSummary: { estimatedRemainingDaily: 0.5, estimatedRemainingAllowance: 10 },
    authorizedRemote: true,
  });
  assert.equal(authorizedColab.selectedRoute, 'colab');

  const vmBusy = evaluateExecutionRoute({
    repository: 'muhammadmobeenuk/RepX-AI',
    profileId: 'repx-ai',
    preference: 'vm',
    vmProbe: { available: false, reason: 'repx-ci-vm runner service is active; cannot reuse VM concurrently' },
  });
  assert.equal(vmBusy.selectedRoute, 'BLOCKED');
  assert.equal(vmBusy.fallbackPermitted, false);
});

test('studio-agent CLI & server enforce project isolation, duplicate validation guard, full log retrieval, and zero token leaks', async t => {
  const { dir: repoDir, sha } = makeTempRepo('https://github.com/muhammadmobeenuk/CI-CD-Studio.git');
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'studio-v21-srv-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'ci-cd-studio-mini.json'),
    JSON.stringify({
      id: 'ci-cd-studio-mini',
      name: 'Mini Studio Profile',
      version: '1.0.0',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      releaseEligible: true,
      gates: [
        { id: 'repo_identity', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
        { id: 'revision_fence', name: 'Fence', category: 'identity', required: true, kind: 'internal_revision_fence' },
        { id: 'syntax', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'index.mjs'] },
        { id: 'tests', name: 'Tests', category: 'tests', required: true, command: 'node', args: ['--test', '--test-reporter=tap', 'sample.test.mjs'] },
        { id: 'security_gate', name: 'Security', category: 'security', required: true, command: 'node', args: ['-e', 'console.log("OK")'] },
      ],
    })
  );

  const server = createMonitor({ port: 0, controls: true, dataDir, background: false, historyPath: ':memory:' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });

  // 1. Cross-project mismatch: repx-ai profile against CI-CD-Studio repo must be rejected (409)
  await assert.rejects(
    runAgentCli(['bind', '--port', String(port), '--path', repoDir, '--profile', 'repx-ai']),
    err => err.status === 409
  );

  // 2. Bind new task cleanly
  const b1 = await runAgentCli(['bind', '--port', String(port), '--path', repoDir, '--profile', 'ci-cd-studio-mini', '--title', 'Mini Check']);
  assert.equal(b1.classification, 'NEW_TASK');
  assert.equal(JSON.stringify(b1).includes('token'), false);

  // 3. Handoff + Validate
  await runAgentCli(['handoff', b1.task.taskId, '--port', String(port), '--use-head']);
  const v1 = await runAgentCli(['validate', b1.task.taskId, '--port', String(port), '--mode', 'trusted_local', '--trust-local', '--wait']);
  assert.equal(v1.validation.status, 'PASS');
  assert.equal(v1.validation.cleanupStatus, 'cleaned');

  // 4. Full redacted log saved & retrievable via HTTP
  const logRes = await fetch(`http://127.0.0.1:${port}/api/orchestration/validation/${v1.validation.validationId}/log/tests`, {
    headers: { 'X-RepX-Monitor': '1', Origin: `http://127.0.0.1:${port}` },
  });
  assert.equal(logRes.status, 200);
  const logJson = await logRes.json();
  assert.match(logJson.text, /# pass 1/);

  // 5. Re-binding same revision classifies as COMPLETED_VALIDATION and duplicate validate is rejected (409)
  const b2 = await runAgentCli(['bind', '--port', String(port), '--path', repoDir, '--profile', 'ci-cd-studio-mini']);
  assert.equal(b2.classification, 'COMPLETED_VALIDATION');
  await assert.rejects(
    runAgentCli(['validate', b1.task.taskId, '--port', String(port), '--mode', 'trusted_local', '--trust-local']),
    err => err.status === 409
  );

  // 6. Commit a failing test -> bind classifies CORRECTED_REVISION -> rebind -> validate -> FAIL + failures CLI
  writeFileSync(
    path.join(repoDir, 'sample.test.mjs'),
    'import test from "node:test"; import assert from "node:assert/strict"; test("broken", () => assert.equal(1, 2));\n'
  );
  git(repoDir, 'add', '.');
  git(repoDir, 'commit', '-m', 'break test');
  const b3 = await runAgentCli(['bind', '--port', String(port), '--path', repoDir, '--profile', 'ci-cd-studio-mini']);
  assert.equal(b3.classification, 'CORRECTED_REVISION');
  await runAgentCli(['rebind', b1.task.taskId, '--port', String(port), '--use-head']);
  await runAgentCli(['handoff', b1.task.taskId, '--port', String(port), '--use-head']);
  const v2 = await runAgentCli(['validate', b1.task.taskId, '--port', String(port), '--mode', 'trusted_local', '--trust-local', '--wait']);
  assert.equal(v2.validation.status, 'FAIL');

  const fails = await runAgentCli(['failures', b1.task.taskId, '--port', String(port)]);
  assert.equal(fails.failedGates.length, 1);
  assert.equal(fails.failedGates[0].gateId, 'tests');
  assert.match(fails.latestRepairPrompt, /Untrusted Log Data/);
});

test('orchestrationLayout and probeOrchestration report STOPPED on unused port', async () => {
  const layout = orchestrationLayout(os.tmpdir());
  assert.equal(typeof layout.port, 'number');
  const probe = await probeOrchestration({ port: 1, dataDir: os.tmpdir() }, async () => {
    throw Object.assign(Error('refused'), { code: 'ECONNREFUSED' });
  });
  assert.equal(probe.state, 'STOPPED');
});

test('resolveVmHostKeyAlias and resolveVmTarget handle DHCP-rotated IP safely without wildcard or multi-host ambiguity', async () => {
  const { resolveVmHostKeyAlias, resolveVmTarget } = await import('../infrastructure.mjs');
  const pinnedKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHvMq0P9p1y21qHuqrydBAWMly/7l9axtLHFOvtV09C5';
  assert.equal(resolveVmHostKeyAlias(`172.23.163.46 ${pinnedKey}\n`, '172.23.163.46'), null);
  assert.equal(resolveVmHostKeyAlias(`172.23.163.46 ${pinnedKey}\n`, '172.31.101.97'), '172.23.163.46');
  assert.equal(resolveVmHostKeyAlias(`* ${pinnedKey}\n`, '172.31.101.97'), null);
  assert.equal(resolveVmHostKeyAlias(`172.23.163.46 ${pinnedKey}\n10.0.0.2 ${pinnedKey}\n`, '172.31.101.97'), null);
  const vm = resolveVmTarget();
  assert.match(vm.kexAlgorithms, /curve25519-sha256/);
  assert.doesNotMatch(vm.kexAlgorithms, /sha1/i);
});
