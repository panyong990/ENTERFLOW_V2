// One owner per authenticated provider. Consumers cannot abort shared work.
export function createInventoryReadCoordinator({ load }) {
  let running = null;
  let successor = null;
  let disposed = false;
  const lifetime = new AbortController();
  const closed = () => new Error("Inventory provider closed.");
  let rejectClosed;
  const closure = new Promise((_, reject) => { rejectClosed = reject; });
  // Disposal without an active read must not create an unhandled rejection.
  void closure.catch(() => {});

  function request({ fresh = false } = {}) {
    if (disposed) return Promise.reject(closed());
    if (running) {
      if (!fresh) return running;
      // All callers queued behind this read need the same successor, which
      // starts after their freshness boundary, even if the older read fails.
      if (!successor) {
        successor = running.catch(() => {}).then(() => {
          successor = null;
          return request();
        });
      }
      return successor;
    }
    running = Promise.race([
      Promise.resolve().then(() => {
        if (disposed) throw closed();
        return load(lifetime.signal);
      }),
      closure
    ]).finally(() => { running = null; });
    return running;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    lifetime.abort();
    rejectClosed(closed());
  }
  return { request, dispose };
}
