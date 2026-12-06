export function createRevalidationController({
  refresh,
  isVisible = () => true,
  isProtected = () => false,
  protection = null,
  minIntervalMs = 3000,
  now = () => Date.now(),
  onError = () => {},
}) {
  let disposed = false;
  let running = null;
  let pending = false;
  let lastStarted = -Infinity;
  let controller = null;

  function blocked() {
    return isProtected() ||
      Boolean(protection?.isProtected());
  }

  function request({ force = false } = {}) {
    if (disposed) return Promise.resolve(false);

    if (!isVisible() || blocked()) {
      pending = true;
      return Promise.resolve(false);
    }

    if (running) {
      if (force) pending = true;
      return running;
    }

    if (!force && now() - lastStarted < minIntervalMs) {
      return Promise.resolve(false);
    }

    pending = false;
    lastStarted = now();
    controller = new AbortController();
    const signal = controller.signal;
    const revision = protection?.capture();

    function canApply() {
      return !disposed &&
        !signal.aborted &&
        isVisible() &&
        !blocked() &&
        (!protection || protection.canApply(revision));
    }

    function commit(apply) {
      if (!canApply()) {
        if (!disposed) pending = true;
        return false;
      }

      apply();
      return true;
    }

    running = Promise.resolve()
      .then(() => {
        if (disposed || signal.aborted) return false;

        if (!isVisible() || blocked()) {
          pending = true;
          return false;
        }

        return refresh(signal, { canApply, commit });
      })
      .then(result =>
        canApply() && result !== false
      )
      .catch(error => {
        if (!disposed && !signal.aborted) onError(error);
        return false;
      })
      .finally(() => {
        running = null;
        controller = null;

        if (
          pending &&
          !disposed &&
          isVisible() &&
          !blocked()
        ) {
          void request({ force: true });
        }
      });

    return running;
  }

  function resume() {
    if (!pending) return Promise.resolve(false);
    return request({ force: true });
  }

  function defer() {
    if (!disposed) pending = true;
  }

  const unsubscribe = protection?.subscribe(() => {
    if (disposed) return;

    if (blocked()) {
      if (running) pending = true;
      return;
    }

    if (pending) void resume();
  });

  function dispose() {
    disposed = true;
    pending = false;
    controller?.abort();
    unsubscribe?.();
  }

  return {
    request,
    resume,
    defer,
    dispose,
    get running() { return running !== null; },
    get pending() { return pending; },
    get disposed() { return disposed; },
  };
}
