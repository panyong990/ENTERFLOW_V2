import test from "node:test";
import assert from "node:assert/strict";
import { createRevalidationController } from "./revalidationController.mjs";
import { createRevalidationProtection } from "./revalidationProtection.mjs";
import { synchronizeStockRequests } from "./stockRequestSynchronization.mjs";

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

test("Synchronization retrieves a fresh snapshot", async () => {
  const protection = createRevalidationProtection();
  let calls = 0;

  const instance = createRevalidationController({
    protection,
    refresh: async (_, context) => {
      calls++;
      return context.commit(() => {});
    }
  });

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    true
  );

  assert.equal(calls, 1);
  instance.dispose();
});

test("Pre-transaction response cannot complete synchronization", async () => {
  const protection = createRevalidationProtection();
  const old = deferred();
  const fresh = deferred();
  const started = deferred();
  let calls = 0;
  const applied = [];

  const instance = createRevalidationController({
    protection,
    refresh: async (_, context) => {
      const number = ++calls;

      if (number === 1) {
        started.resolve();
        await old.promise;
      } else {
        await fresh.promise;
      }

      return context.commit(() => applied.push(number));
    }
  });

  const initial = instance.request();
  await started.promise;

  const synchronization =
    synchronizeStockRequests(instance, protection);

  old.resolve();
  assert.equal(await initial, false);

  fresh.resolve();

  assert.equal(await synchronization, true);
  assert.deepEqual(applied, [2]);
  assert.equal(calls, 2);

  instance.dispose();
});

test("Active editing protection prevents synchronization", async () => {
  const protection = createRevalidationProtection();
  const release = protection.acquire("active-draft");
  let calls = 0;

  const instance = createRevalidationController({
    protection,
    refresh: async () => {
      calls++;
      return true;
    }
  });

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    false
  );

  assert.equal(calls, 0);

  instance.dispose();
  release();
});

test("Hidden tab does not report successful synchronization", async () => {
  const protection = createRevalidationProtection();

  const instance = createRevalidationController({
    protection,
    isVisible: () => false,
    refresh: async () => {
      throw new Error("Hidden refresh must not run");
    }
  });

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    false
  );

  instance.dispose();
});

test("Failed refresh does not report successful synchronization", async () => {
  const protection = createRevalidationProtection();
  let calls = 0;

  const instance = createRevalidationController({
    protection,
    refresh: async () => {
      calls++;
      return false;
    }
  });

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    false
  );

  assert.equal(calls, 1);
  instance.dispose();
});

test("Disposed controller cannot synchronize", async () => {
  const protection = createRevalidationProtection();

  const instance = createRevalidationController({
    protection,
    refresh: async () => true
  });

  instance.dispose();

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    false
  );
});

test("Synchronization bypasses the normal refresh interval", async () => {
  const protection = createRevalidationProtection();
  let calls = 0;

  const instance = createRevalidationController({
    protection,
    minIntervalMs: 60000,
    now: () => 1000,
    refresh: async (_, context) => {
      calls++;
      return context.commit(() => {});
    }
  });

  assert.equal(await instance.request(), true);

  assert.equal(
    await synchronizeStockRequests(instance, protection),
    true
  );

  assert.equal(calls, 2);
  instance.dispose();
});

test("Synchronization waits until the fresh response is applied", async () => {
  const protection = createRevalidationProtection();
  const response = deferred();
  const started = deferred();

  let completed = false;
  let applied = false;

  const instance = createRevalidationController({
    protection,
    refresh: async (_, context) => {
      started.resolve();
      await response.promise;

      return context.commit(() => {
        applied = true;
      });
    }
  });

  const synchronization =
    synchronizeStockRequests(instance, protection)
      .then(result => {
        completed = true;
        return result;
      });

  await started.promise;

  assert.equal(completed, false);
  assert.equal(applied, false);

  response.resolve();

  assert.equal(await synchronization, true);
  assert.equal(applied, true);

  instance.dispose();
});
