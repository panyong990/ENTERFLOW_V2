import test from "node:test";
import assert from "node:assert/strict";

import {
  createRevalidationController
} from "./revalidationController.mjs";

import {
  createRevalidationProtection
} from "./revalidationProtection.mjs";

function deferred() {
  let resolve;
  let reject;

  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

test("01 - Initial refresh retrieves data", async () => {
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => { calls++; }
  });

  assert.equal(await c.request(), true);
  assert.equal(calls, 1);
  c.dispose();
});

test("02 - Concurrent requests are coalesced", async () => {
  const gate = deferred();
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => {
      calls++;
      await gate.promise;
    }
  });

  const a = c.request();
  const b = c.request();
  const d = c.request();

  assert.equal(a, b);
  assert.equal(b, d);

  gate.resolve();

  await Promise.all([a, b, d]);

  assert.equal(calls, 1);
  c.dispose();
});

test("03 - Minimum interval prevents excessive requests", async () => {
  let time = 10000;
  let calls = 0;

  const c = createRevalidationController({
    now: () => time,
    minIntervalMs: 3000,
    refresh: async () => { calls++; }
  });

  await c.request();

  time += 1000;
  assert.equal(await c.request(), false);
  assert.equal(calls, 1);

  time += 2000;
  assert.equal(await c.request(), true);
  assert.equal(calls, 2);

  c.dispose();
});

test("04 - Forced refresh bypasses minimum interval", async () => {
  let calls = 0;

  const c = createRevalidationController({
    now: () => 10000,
    minIntervalMs: 3000,
    refresh: async () => { calls++; }
  });

  await c.request();
  await c.request({ force: true });

  assert.equal(calls, 2);
  c.dispose();
});

test("05 - Hidden tab defers refresh", async () => {
  let visible = false;
  let calls = 0;

  const c = createRevalidationController({
    isVisible: () => visible,
    refresh: async () => { calls++; }
  });

  assert.equal(await c.request(), false);
  assert.equal(calls, 0);
  assert.equal(c.pending, true);

  visible = true;

  assert.equal(await c.resume(), true);
  assert.equal(calls, 1);

  c.dispose();
});

test("06 - Editing protection blocks refresh", async () => {
  const guard = createRevalidationProtection();
  const release = guard.acquire("quotation");
  let calls = 0;

  const c = createRevalidationController({
    protection: guard,
    refresh: async () => { calls++; }
  });

  assert.equal(await c.request(), false);
  assert.equal(calls, 0);

  release();
  await c.request();

  assert.equal(calls, 1);
  c.dispose();
});

test("07 - Forced refresh cannot bypass editing protection", async () => {
  const guard = createRevalidationProtection();
  const release = guard.acquire("editing");
  let calls = 0;

  const c = createRevalidationController({
    protection: guard,
    refresh: async () => { calls++; }
  });

  assert.equal(await c.request({ force: true }), false);
  assert.equal(calls, 0);

  c.dispose();
  release();
});

test("08 - Incoming response cannot overwrite active draft", async () => {
  const guard = createRevalidationProtection();
  const gate = deferred();

  let draft = "Original quotation";
  let applied = 0;

  const c = createRevalidationController({
    protection: guard,
    refresh: async (signal, context) => {
      await gate.promise;

      return context.commit(() => {
        draft = "Server quotation";
        applied++;
      });
    }
  });

  const pending = c.request();

  await Promise.resolve();

  const release = guard.acquire("quotation-edit");

  draft = "Unsaved employee quotation";

  gate.resolve();

  assert.equal(await pending, false);
  assert.equal(draft, "Unsaved employee quotation");
  assert.equal(applied, 0);

  c.dispose();
  release();
});

test("09 - Response started before an edit remains obsolete", async () => {
  const guard = createRevalidationProtection();
  const gate = deferred();

  let staleApplied = false;
  let calls = 0;

  const c = createRevalidationController({
    protection: guard,
    refresh: async (signal, context) => {
      calls++;

      if (calls === 1) {
        await gate.promise;

        return context.commit(() => {
          staleApplied = true;
        });
      }

      return context.commit(() => {});
    }
  });

  const first = c.request();

  await Promise.resolve();

  const release = guard.acquire("editing");
  release();

  gate.resolve();

  assert.equal(await first, false);

  await c.request();

  assert.equal(staleApplied, false);
  assert.equal(calls, 2);

  c.dispose();
});

test("10 - Multiple independent locks remain protected", () => {
  const guard = createRevalidationProtection();

  const a = guard.acquire("editing");
  const b = guard.acquire("uploading");
  const c = guard.acquire("submitting");

  assert.equal(guard.count, 3);

  a();
  b();

  assert.equal(guard.isProtected(), true);
  assert.equal(guard.count, 1);

  c();

  assert.equal(guard.isProtected(), false);
  assert.equal(guard.count, 0);
});

test("11 - Repeated lock release is harmless", () => {
  const guard = createRevalidationProtection();
  const release = guard.acquire("editing");

  release();
  release();

  assert.equal(guard.count, 0);
});

test("12 - Failed refresh preserves existing snapshot", async () => {
  const records = ["INQ-001", "INQ-002"];
  let errors = 0;

  const c = createRevalidationController({
    refresh: async () => {
      throw new Error("Connection unavailable");
    },
    onError: () => { errors++; }
  });

  assert.equal(await c.request(), false);
  assert.equal(errors, 1);
  assert.deepEqual(records, ["INQ-001", "INQ-002"]);

  c.dispose();
});

test("13 - Retry recovers after failed refresh", async () => {
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => {
      calls++;

      if (calls === 1) {
        throw new Error("Temporary failure");
      }
    }
  });

  assert.equal(await c.request(), false);
  assert.equal(await c.request({ force: true }), true);
  assert.equal(calls, 2);

  c.dispose();
});

test("14 - Leaving page aborts active refresh", async () => {
  const gate = deferred();

  let capturedSignal;
  let applied = false;

  const c = createRevalidationController({
    refresh: async (signal, context) => {
      capturedSignal = signal;
      await gate.promise;

      return context.commit(() => {
        applied = true;
      });
    }
  });

  const running = c.request();

  await Promise.resolve();

  c.dispose();

  assert.equal(capturedSignal.aborted, true);

  gate.resolve();

  assert.equal(await running, false);
  assert.equal(applied, false);
});

test("15 - Disposed controller cannot start new requests", async () => {
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => { calls++; }
  });

  c.dispose();

  assert.equal(await c.request(), false);
  assert.equal(await c.request({ force: true }), false);
  assert.equal(calls, 0);
});

test("16 - Disposed controller unsubscribes from protection", async () => {
  const guard = createRevalidationProtection();
  const release = guard.acquire("editing");
  let calls = 0;

  const c = createRevalidationController({
    protection: guard,
    refresh: async () => { calls++; }
  });

  await c.request();

  c.dispose();
  release();

  await Promise.resolve();

  assert.equal(calls, 0);
});

test("17 - Explicitly deferred refresh resumes once", async () => {
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => { calls++; }
  });

  c.defer();

  assert.equal(await c.resume(), true);
  assert.equal(await c.resume(), false);
  assert.equal(calls, 1);

  c.dispose();
});

test("18 - Forced refresh during active request schedules follow-up", async () => {
  const gate = deferred();
  let calls = 0;

  const c = createRevalidationController({
    refresh: async () => {
      calls++;

      if (calls === 1) await gate.promise;
    }
  });

  const first = c.request();

  await Promise.resolve();

  c.request({ force: true });
  c.request({ force: true });

  gate.resolve();

  await first;
  await c.request();

  assert.equal(calls, 2);

  c.dispose();
});

test("19 - Protection revision rejects obsolete responses", () => {
  const guard = createRevalidationProtection();

  const original = guard.capture();

  assert.equal(guard.canApply(original), true);

  const release = guard.acquire("editing");

  assert.equal(guard.canApply(original), false);

  release();

  assert.equal(guard.canApply(original), false);
  assert.equal(guard.canApply(guard.capture()), true);
});

test("20 - Independent workflows do not block unrelated refresh", async () => {
  const salesGuard = createRevalidationProtection();
  const warehouseGuard = createRevalidationProtection();

  const release = salesGuard.acquire("quotation-edit");

  let salesCalls = 0;
  let warehouseCalls = 0;

  const sales = createRevalidationController({
    protection: salesGuard,
    refresh: async () => { salesCalls++; }
  });

  const warehouse = createRevalidationController({
    protection: warehouseGuard,
    refresh: async () => { warehouseCalls++; }
  });

  assert.equal(await sales.request(), false);
  assert.equal(await warehouse.request(), true);

  assert.equal(salesCalls, 0);
  assert.equal(warehouseCalls, 1);

  sales.dispose();
  warehouse.dispose();
  release();
});
