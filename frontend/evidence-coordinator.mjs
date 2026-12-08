// DOM-free request fencing. A token is valid only for the current selection and lane.
export function createEvidenceCoordinator() {
  let selection = null;
  const current = { detail: null, log: null };
  const sources = { overview: 'idle', detail: 'idle', log: 'idle' };
  const identityOf = run => run == null ? null : JSON.stringify([run.id, run.run_attempt || 1, run.head_sha ?? null]);
  const invalidate = (lane, status = 'idle') => {
    if (!Object.hasOwn(current, lane)) throw new Error('Unknown evidence lane');
    current[lane] = null;
    sources[lane] = status;
  };
  function choose(run) {
    const next = identityOf(run);
    if (selection === next) return false;
    selection = next;
    invalidate('detail');
    invalidate('log');
    return true;
  }
  function begin(lane) {
    if (!Object.hasOwn(current, lane)) throw new Error('Unknown evidence lane');
    const token = Object.freeze({ lane, selection });
    current[lane] = token;
    sources[lane] = 'loading';
    return token;
  }
  const isCurrent = token => !!token && token.selection === selection && current[token.lane] === token;
  function finish(token, status) {
    if (!isCurrent(token)) return false;
    sources[token.lane] = status;
    return true;
  }
  function overview(status) {
    sources.overview = status;
    if (status === 'unavailable') {
      invalidate('detail', 'stale');
      invalidate('log', 'unavailable');
    }
  }
  return Object.freeze({choose, begin, finish, isCurrent, invalidate, overview,
    snapshot: () => Object.freeze({selection, ...sources})});
}

// A single promise shared by all callers, cleared on success or failure.
export function createSingleFlight(task) {
  let pending = null;
  return function run(allowed = true) {
    if (pending) return pending;
    if (!allowed) return Promise.resolve();
    // Schedule after assigning pending: synchronous callers and reentrant tasks share it.
    pending = Promise.resolve().then(task).finally(() => { pending = null; });
    return pending;
  };
}
