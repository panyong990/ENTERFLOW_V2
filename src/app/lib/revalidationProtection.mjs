export function createRevalidationProtection() {
  const locks = new Map();
  const listeners = new Set();
  let revision = 0;

  function notify() {
    for (const listener of [...listeners]) {
      listener();
    }
  }

  function acquire(reason = "editing") {
    const token = Symbol(reason);

    locks.set(token, reason);
    revision++;
    notify();

    let released = false;

    return function release() {
      if (released) return;

      released = true;
      locks.delete(token);
      revision++;
      notify();
    };
  }

  function subscribe(listener) {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

  function capture() {
    return revision;
  }

  function canApply(capturedRevision) {
    return locks.size === 0 &&
      revision === capturedRevision;
  }

  return {
    acquire,
    subscribe,
    capture,
    canApply,
    isProtected: () => locks.size > 0,
    get count() { return locks.size; },
    get reasons() { return [...locks.values()]; },
  };
}
