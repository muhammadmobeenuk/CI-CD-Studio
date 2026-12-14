// Resource-aware, policy-enforcing execution router across trusted_local, isolated_vm, and colab.
// Read-only evaluation: never allocates remote compute, mutates git state, or bypasses execution policy.

export function evaluateExecutionRoute({
  repoPath = null,
  repository = 'muhammadmobeenuk/CI-CD-Studio',
  profileId = 'ci-cd-studio',
  preference = 'auto', // 'auto' | 'local' | 'vm' | 'colab'
  hostLoad = null,
  activeLocalRuns = 0,
  vmProbe = null,
  colabStatus = null,
  budgetSummary = null,
  authorizedRemote = false,
} = {}) {
  const isRepx = String(repository || '').toLowerCase() === 'muhammadmobeenuk/repx-ai' || /^repx-ai/i.test(String(profileId || ''));
  const isQuick = /quick/i.test(String(profileId || ''));

  const cpu = Number.isFinite(hostLoad?.cpu) ? hostLoad.cpu : null;
  const memUsed = Number.isFinite(hostLoad?.used) ? hostLoad.used : null;
  const constrained = hostLoad?.constrained === true || (cpu !== null && cpu >= 80) || (memUsed !== null && memUsed >= 85);
  const localBusy = Number(activeLocalRuns) > 0 && !isQuick;

  const vmAvailable = vmProbe?.available === true;
  const vmReason = vmAvailable ? 'repx-ci-vm available and GitHub runner idle' : (vmProbe?.reason || 'Linux VM unavailable');

  const colabConnected = colabStatus?.connected === true;
  const shapes = Array.isArray(colabStatus?.shapes) ? colabStatus.shapes : [];
  const dailyRem = Number(budgetSummary?.estimatedRemainingDaily ?? 0);
  const totalRem = Number(budgetSummary?.estimatedRemainingAllowance ?? 0);
  const hasBudget = dailyRem > 0 && totalRem > 0;
  const hasRecoveryIssue = budgetSummary?.lifecycleState === 'RECOVERY_REQUIRED'
    || (Array.isArray(budgetSummary?.failedCleanups) && budgetSummary.failedCleanups.length > 0)
    || (Array.isArray(budgetSummary?.activeRuntimes) && budgetSummary.activeRuntimes.length > 0);
  const colabEligible = isRepx && colabConnected && shapes.length > 0 && hasBudget && !hasRecoveryIssue;
  const colabReason = !isRepx
    ? 'Colab execution profile is only defined for muhammadmobeenuk/RepX-AI'
    : hasRecoveryIssue
      ? 'Colab runtime cleanup/recovery required before new allocation'
      : !colabConnected
      ? (colabStatus?.reason || 'Google Colab credentials not verified')
      : !shapes.length
        ? 'No eligible Colab CPU shapes exposed for this account'
        : !hasBudget
          ? 'Insufficient remaining daily or total UTC budget units'
          : `Colab CPU eligible (${shapes.join(', ')}); remaining daily=${dailyRem.toFixed(4)} units`;

  const localEligible = !localBusy;
  const localReason = localBusy
    ? 'Another full local validation is already running on this workstation'
    : constrained
      ? `Workstation under resource pressure (CPU=${cpu ?? '?'}%, RAM=${memUsed ?? '?'}%)`
      : 'Workstation local worktree available (trusted code only; not an OS sandbox)';

  const unsupportedGates = {
    trusted_local: ['remote_ci_check (advisory)'],
    isolated_vm: isRepx ? ['remote_ci_check (advisory)'] : ['ci-cd-studio profile runs locally'],
    colab: isRepx ? ['remote_ci_check (advisory)'] : ['all ci-cd-studio gates unsupported on Colab'],
  };

  const result = (selectedRoute, reason, { policyBlocked = false, fallbackPermitted = false, authorizationRequired = false } = {}) => ({
    selectedRoute,
    preference,
    profileId,
    repository,
    repoPath,
    reason,
    policyBlocked,
    fallbackPermitted,
    authorizationRequired,
    hostPressure: { cpuPercent: cpu, memoryUsedPercent: memUsed, constrained, activeLocalRuns: Number(activeLocalRuns) || 0 },
    environments: {
      trusted_local: { eligible: localEligible, reason: localReason, unsupportedGates: unsupportedGates.trusted_local },
      isolated_vm: { eligible: isRepx && vmAvailable, available: vmAvailable, reason: isRepx ? vmReason : 'VM runner is scoped to RepX-AI', unsupportedGates: unsupportedGates.isolated_vm },
      colab: { eligible: colabEligible, authorized: authorizedRemote === true, reason: colabReason, shapes, unsupportedGates: unsupportedGates.colab },
    },
  });

  if (!['auto', 'local', 'vm', 'colab'].includes(preference)) {
    return result('BLOCKED', `Unsupported execution preference: ${preference}`, { policyBlocked: true });
  }

  if (preference === 'colab') {
    if (!colabEligible) {
      return result('BLOCKED', `Colab execution blocked (${colabReason}); silent fallback to CPU-intensive local execution is prohibited.`, {
        policyBlocked: true,
        fallbackPermitted: false,
      });
    }
    if (authorizedRemote !== true) {
      return result('HOLD', 'Colab CPU is eligible; explicit execution authorization is required before allocating a runtime.', {
        authorizationRequired: true,
        fallbackPermitted: false,
      });
    }
    return result('colab', colabReason);
  }

  if (preference === 'vm') {
    if (!isRepx || !vmAvailable) {
      return result('BLOCKED', `Isolated Linux VM unavailable (${isRepx ? vmReason : 'not applicable to this project'}); silent local fallback blocked.`, {
        policyBlocked: true,
        fallbackPermitted: false,
      });
    }
    return result('isolated_vm', vmReason);
  }

  if (preference === 'local') {
    if (!localEligible) {
      return result('BLOCKED', localReason, { policyBlocked: true, fallbackPermitted: false });
    }
    return result('trusted_local', localReason);
  }

  // 'auto': remote-first when explicitly authorized & available (or when laptop is constrained)
  if (isRepx && authorizedRemote === true && colabEligible) {
    return result('colab', `Remote-first Colab CPU selected (${shapes[0]}) to reduce laptop CPU/RAM/heat.`);
  }
  if (isRepx && vmAvailable) {
    return result('isolated_vm', `Isolated Linux VM (${vmProbe.target || 'repx-ci-vm'}) selected.`);
  }
  if (constrained && isRepx && colabEligible) {
    return result('HOLD', `Laptop resources constrained (CPU=${cpu ?? '?'}%, RAM=${memUsed ?? '?'}%); authorize Colab CPU execution rather than overloading the laptop.`, {
      authorizationRequired: true,
      fallbackPermitted: false,
    });
  }
  if (!localEligible) {
    return result('BLOCKED', localReason, { policyBlocked: true, fallbackPermitted: false });
  }
  return result('trusted_local', localReason);
}
