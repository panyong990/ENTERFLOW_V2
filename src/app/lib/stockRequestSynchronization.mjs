export async function synchronizeStockRequests(instance, protection) {
  if (!instance || instance.disposed) return false;

  const release = protection.acquire(
    "stock-request-post-transaction-sync"
  );

  try {
    instance.defer();
  } finally {
    release();
  }

  if (instance.disposed || protection.isProtected()) {
    return false;
  }

  // Release may already have started the deferred refresh.
  // Join that request instead of relying on its pending flag.
  const first = await instance.request();

  if (first || instance.disposed) return first;

  // An invalidated pre-transaction request may have settled.
  // Join its automatically scheduled successor, if present.
  if (instance.running) {
    return instance.request();
  }

  return false;
}
