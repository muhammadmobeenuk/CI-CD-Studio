import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import {
  GATE_STATUSES,
  buildRestrictedEnv,
  classifyFailure,
  createValidationEngine,
  evaluateOverallStatus,
} from '../validation-engine.mjs';

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' },
  }).trim();
}

function initTempRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-val-repo-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(path.join(dir, 'index.mjs'), 'console.log("ok");\n');
  writeFileSync(path.join(dir, 'ok.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; test("passes", () => assert.equal(1, 1));\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'initial commit');
  git(dir, 'remote', 'add', 'origin', 'https://github.com/local/temp-repo.git');
  const sha = git(dir, 'rev-parse', 'HEAD');
  return { dir, sha };
}

test('buildRestrictedEnv strips secret tokens and credentials from gate execution environment', () => {
  const env = buildRestrictedEnv({
    PATH: process.env.PATH,
    GH_TOKEN: 'secret-gh',
    GITHUB_TOKEN: 'secret-gh-2',
    OPENAI_API_KEY: 'sk-secret',
    ANTIGRAVITY_CSRF_TOKEN: 'csrf-secret',
    DATABASE_URL: 'postgres://user:pass@localhost/db',
    CUSTOM_API_KEY: 'custom-secret',
  });
  for (const forbidden of ['GH_TOKEN', 'GITHUB_TOKEN', 'OPENAI_API_KEY', 'ANTIGRAVITY_CSRF_TOKEN', 'DATABASE_URL', 'CUSTOM_API_KEY']) {
    assert.equal(Object.hasOwn(env, forbidden), false, `${forbidden} must be stripped`);
  }
  assert.equal(env.CI, 'true');
  assert.equal(env.NODE_ENV, 'test');
});

test('evaluateOverallStatus ensures skipped, cancelled, stale, or not_supported required gates never count as PASS', () => {
  assert.equal(GATE_STATUSES.length, 10);
  for (const status of ['FAIL', 'SKIPPED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT', 'STALE', 'NOT_SUPPORTED']) {
    const overall = evaluateOverallStatus([
      { gateId: 'a', required: true, status: 'PASS' },
      { gateId: 'b', required: true, status },
    ]);
    assert.notEqual(overall, 'PASS', `Required gate status ${status} must never pass`);
  }
  // Optional NOT_SUPPORTED does not block PASS when all required gates PASS
  assert.equal(
    evaluateOverallStatus([
      { gateId: 'a', required: true, status: 'PASS' },
      { gateId: 'opt', required: false, status: 'NOT_SUPPORTED' },
    ]),
    'PASS'
  );
});

test('classifyFailure identifies code, test_assertion, infrastructure, dependency, configuration, security, resource_exhaustion, timeout, cancellation, unsupported_advisory, and unknown failures', () => {
  assert.equal(classifyFailure({ outputExcerpt: 'AssertionError: expected 1 to equal 2', exitCode: 1 }), 'test_assertion');
  assert.equal(classifyFailure({ outputExcerpt: 'SyntaxError: Unexpected token', exitCode: 1 }), 'code');
  assert.equal(classifyFailure({ outputExcerpt: 'ECONNREFUSED 127.0.0.1:8798' }), 'infrastructure');
  assert.equal(classifyFailure({ outputExcerpt: 'ENOSPC: no space left on device' }), 'resource_exhaustion');
  assert.equal(classifyFailure({ outputExcerpt: 'npm ERR! ERESOLVE unable to resolve dependency tree' }), 'dependency');
  assert.equal(classifyFailure({ outputExcerpt: 'Invalid manifest budget exceeded', category: 'budget' }), 'configuration');
  assert.equal(classifyFailure({ outputExcerpt: 'npm audit found critical vulnerability', category: 'security' }), 'security');
  assert.equal(classifyFailure({ status: 'TIMED_OUT', outputExcerpt: 'Command timed out' }), 'timeout');
  assert.equal(classifyFailure({ status: 'CANCELLED', outputExcerpt: 'Cancelled' }), 'cancellation');
  assert.equal(classifyFailure({ status: 'NOT_SUPPORTED', required: false, outputExcerpt: 'Offline' }), 'unsupported_advisory');
  assert.equal(classifyFailure({ outputExcerpt: 'mysterious exit', exitCode: 42 }), 'unknown');
});

test('validation engine executes in isolated worktree snapshot, enforces freshness invalidation, and detects repeated failures', async () => {
  const { dir: repoDir, sha } = initTempRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-val-data-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'temp-repo.json'),
    JSON.stringify({
      id: 'temp-repo',
      name: 'Temp Repo Profile',
      version: '1.0.0',
      gates: [
        { id: 'repo_identity', name: 'Identity', category: 'identity', required: true, kind: 'internal_repo_identity' },
        { id: 'revision_fence', name: 'Revision fence', category: 'identity', required: true, kind: 'internal_revision_fence' },
        { id: 'syntax', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'index.mjs'], commandLabel: 'node --check index.mjs' },
        { id: 'tests', name: 'Unit test', category: 'tests', required: true, command: 'node', args: ['--test', 'ok.test.mjs'], commandLabel: 'node --test ok.test.mjs' },
        { id: 'env_check', name: 'Secret stripping check', category: 'security', required: true, command: 'node', args: ['-e', 'if (process.env.GH_TOKEN || process.env.ANTIGRAVITY_CSRF_TOKEN) process.exit(1); console.log("CLEAN_ENV")'], commandLabel: 'verify restricted env' },
      ],
    })
  );

  const store = createOrchestrationStore(':memory:');
  const engine = createValidationEngine(store, { dataDir });

  try {
    const task = store.createTask({
      taskId: 'task-v1',
      title: 'Validate temp repo',
      objective: 'Ensure isolated snapshot & gates pass',
      repository: 'local/temp-repo',
      repoPath: repoDir,
      branch: 'main',
      currentSha: sha,
      state: 'HANDOFF',
      gateProfileId: 'temp-repo',
      maxRepairs: 2,
      currentAttemptId: 'att-v1',
      attemptCount: 1,
      initialAttempt: { attemptId: 'att-v1', attemptNumber: 1, revisionSha: sha },
    });

    const val1 = await engine.runValidation({
      taskId: task.taskId,
      repoPath: repoDir,
      branch: 'main',
      commitSha: sha,
      profileId: 'temp-repo',
      trustedLocalExecution: true,
      extraEnvCheck: { GH_TOKEN: 'must-be-stripped', ANTIGRAVITY_CSRF_TOKEN: 'must-be-stripped' },
    });

    assert.equal(val1.status, 'PASS');
    assert.ok(/^[a-f0-9]{64}$/.test(val1.evidenceDigest));
    assert.equal(val1.gates.every(g => g.status === 'PASS'), true);
    assert.equal(store.getTask('task-v1').state, 'AWAITING_APPROVAL');

    // Freshness passes while repo clean at exact commit
    const freshOk = await engine.verifyEvidenceFreshness({ taskId: 'task-v1', validationId: val1.validationId });
    assert.equal(freshOk.fresh, true);

    // Modify repo -> freshness invalidates evidence & moves task to EVIDENCE_STALE
    writeFileSync(path.join(repoDir, 'index.mjs'), 'console.log("modified");\n');
    const staleRes = await engine.verifyEvidenceFreshness({ taskId: 'task-v1', validationId: val1.validationId });
    assert.equal(staleRes.fresh, false);
    assert.equal(staleRes.staleDetected, true);
    assert.equal(store.getTask('task-v1').state, 'EVIDENCE_STALE');
    assert.equal(store.getValidationRun(val1.validationId).status, 'STALE');

    // Commit a failing test and run validation -> FAILED + Repair Package + repeated-failure escalation
    writeFileSync(path.join(repoDir, 'ok.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; test("broken test", () => assert.equal(1, 2));\n');
    git(repoDir, 'add', '.');
    git(repoDir, 'commit', '-m', 'break test');
    const shaFail = git(repoDir, 'rev-parse', 'HEAD');
    store.updateTaskFields('task-v1', { currentSha: shaFail });

    const valFail = await engine.runValidation({ taskId: 'task-v1', repoPath: repoDir, branch: 'main', commitSha: shaFail, profileId: 'temp-repo', trustedLocalExecution: true });
    assert.equal(valFail.status, 'FAIL');
    assert.equal(store.getTask('task-v1').state, 'FAILED');

    const pkg1 = engine.buildRepairPackage({ task: store.getTask('task-v1'), validationRun: valFail });
    assert.equal(pkg1.failureClass, 'test_assertion');
    assert.equal(pkg1.repeatedFailureCount, 0);
    assert.equal(pkg1.escalated, false);
    assert.ok(pkg1.package.constraints.some(c => /untrusted diagnostic data/i.test(c)));

    const pkg2 = engine.buildRepairPackage({ task: store.getTask('task-v1'), validationRun: valFail });
    assert.equal(pkg2.repeatedFailureCount, 1);
    const pkg3 = engine.buildRepairPackage({ task: store.getTask('task-v1'), validationRun: valFail });
    assert.equal(pkg3.repeatedFailureCount, 2);
    assert.equal(pkg3.escalated, true);
  } finally {
    store.close();
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
