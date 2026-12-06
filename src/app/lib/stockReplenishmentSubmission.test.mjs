import test from "node:test";
import assert from "node:assert/strict";

import {
  createStockReplenishmentRecovery
} from "./stockReplenishmentRecovery.mjs";

import {
  createStockReplenishmentSubmission,
  matchesCommittedCommand
} from "./stockReplenishmentSubmission.mjs";

const requestId = "501";

const operationId =
  "12345678-1234-4234-8234-123456789abc";

const command = {
  confirmed: true,
  operationId,
  reason: "Received physical stock",
  items: [{
    materialId: "61",
    expectedQuantity: "2.0000",
    addedQuantity: "3.0000"
  }]
};

const committed = {
  requestId,
  operationId,
  state: "committed",
  status: "updated",
  inventoryChanges: [{
    materialId: "61",
    before: "2.0000",
    added: "3.0000",
    after: "5.0000",
    operationKey: "sr:" + operationId + ":61"
  }]
};

function harness(options = {}) {
  const records = new Map();
  const calls = [];

  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key)
  };

  const recovery =
    createStockReplenishmentRecovery(storage);

  const controls = {
    processFailure: false,
    verifyFailure: false,
    synchronizeFailure: false,
    evidence: structuredClone(committed),
    ...options
  };

  function createCoordinator() {
    return createStockReplenishmentSubmission({
      recovery,

      async process(id, body) {
        calls.push("process");

        assert.equal(id, requestId);
        assert.deepEqual(body.replenishment, command);

        assert.equal(
          recovery.read(id).command.operationId,
          operationId,
          "Operation must be persisted before mutation"
        );

        if (controls.processFailure) {
          throw new Error("Simulated connection interruption");
        }
      },

      async verify(id, operation) {
        calls.push("verify");

        assert.equal(id, requestId);
        assert.equal(operation, operationId);

        if (controls.verifyFailure) {
          throw new Error("Verification unavailable");
        }

        return structuredClone(controls.evidence);
      },

      async synchronize(id) {
        calls.push("synchronize");

        assert.equal(id, requestId);
        assert.equal(
          recovery.read(id).state,
          "acknowledged"
        );

        if (controls.synchronizeFailure) {
          throw new Error("Refresh unavailable");
        }
      }
    });
  }

  return {
    calls,
    controls,
    recovery,
    createCoordinator,
    coordinator: createCoordinator()
  };
}

test("Successful submission persists, verifies and synchronizes", async () => {
  const h = harness();

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(result.state, "completed");

  assert.deepEqual(h.calls, [
    "process", "verify", "synchronize"
  ]);

  assert.equal(h.recovery.read(requestId), null);
});

test("Interrupted response can recover committed adjustment", async () => {
  const h = harness({ processFailure: true });

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(result.state, "completed");
  assert.equal(
    h.calls.filter(call => call === "process").length,
    1
  );
});

test("Unrecorded operation is retained without automatic retry", async () => {
  const h = harness({
    processFailure: true,
    evidence: {
      requestId,
      operationId,
      state: "not_recorded"
    }
  });

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(result.state, "verification_required");
  assert.equal(h.recovery.read(requestId).state, "pending");
  assert.deepEqual(h.calls, ["process", "verify"]);
});

test("Verification failure retains original operation", async () => {
  const h = harness({ verifyFailure: true });

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(result.state, "verification_required");
  assert.equal(
    h.recovery.read(requestId).command.operationId,
    operationId
  );

  assert.deepEqual(h.calls, ["process", "verify"]);
});

test("Refresh failure retains acknowledged adjustment", async () => {
  const h = harness({ synchronizeFailure: true });

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(
    result.state,
    "synchronization_required"
  );

  assert.equal(
    h.recovery.read(requestId).state,
    "acknowledged"
  );
});

test("Refresh recovery never repeats inventory mutation", async () => {
  const h = harness({ synchronizeFailure: true });

  await h.coordinator.submit(requestId, command);

  h.controls.synchronizeFailure = false;

  const result = await h.coordinator.recover(requestId);

  assert.equal(result.state, "completed");
  assert.equal(h.recovery.read(requestId), null);

  assert.deepEqual(h.calls, [
    "process",
    "verify",
    "synchronize",
    "verify",
    "synchronize"
  ]);
});

test("Recovery survives coordinator recreation", async () => {
  const h = harness({ verifyFailure: true });

  await h.coordinator.submit(requestId, command);

  h.controls.verifyFailure = false;

  const reopened = h.createCoordinator();

  const result = await reopened.recover(requestId);

  assert.equal(result.state, "completed");

  assert.equal(
    h.calls.filter(call => call === "process").length,
    1
  );
});

test("Existing unresolved operation blocks new submission", async () => {
  const h = harness({ verifyFailure: true });

  await h.coordinator.submit(requestId, command);

  await assert.rejects(
    h.coordinator.submit(requestId, command),
    /previous stock adjustment/i
  );

  assert.equal(
    h.calls.filter(call => call === "process").length,
    1
  );
});

test("Concurrent submission is rejected", async () => {
  const h = harness();

  const first = h.coordinator.submit(requestId, command);

  await assert.rejects(
    h.coordinator.submit(requestId, command),
    /already processing/i
  );

  assert.equal((await first).state, "completed");

  assert.equal(
    h.calls.filter(call => call === "process").length,
    1
  );
});

test("Recovery without pending operation performs no API calls", async () => {
  const h = harness();

  const result = await h.coordinator.recover(requestId);

  assert.equal(result.state, "idle");
  assert.deepEqual(h.calls, []);
});

test("Inconsistent evidence blocks synchronization", async () => {
  const h = harness({
    evidence: {
      requestId,
      operationId,
      state: "inconsistent"
    }
  });

  const result = await h.coordinator.submit(
    requestId, command
  );

  assert.equal(result.state, "inconsistent");
  assert.equal(h.recovery.read(requestId).state, "pending");
  assert.deepEqual(h.calls, ["process", "verify"]);
});

test("Exact committed command matches", () => {
  assert.equal(
    matchesCommittedCommand(requestId, command, committed),
    true
  );
});

test("Equivalent decimal formatting matches", () => {
  const evidence = structuredClone(committed);

  evidence.inventoryChanges[0].before = "2";
  evidence.inventoryChanges[0].added = "3.0";
  evidence.inventoryChanges[0].after = "5.00";

  assert.equal(
    matchesCommittedCommand(requestId, command, evidence),
    true
  );
});

for (const [name, modify] of [
  ["wrong request", e => { e.requestId = "502"; }],
  ["wrong operation", e => { e.operationId = "other"; }],
  ["wrong material", e => { e.inventoryChanges[0].materialId = "62"; }],
  ["wrong starting quantity", e => { e.inventoryChanges[0].before = "1"; }],
  ["wrong added quantity", e => { e.inventoryChanges[0].added = "4"; }],
  ["wrong resulting quantity", e => { e.inventoryChanges[0].after = "6"; }],
  ["wrong movement key", e => { e.inventoryChanges[0].operationKey = "other"; }],
  ["missing movement", e => { e.inventoryChanges = []; }],
  ["duplicate movement", e => { e.inventoryChanges.push(e.inventoryChanges[0]); }],
  ["malformed quantity", e => { e.inventoryChanges[0].added = "NaN"; }]
]) {
  test("Command reconciliation rejects " + name, () => {
    const evidence = structuredClone(committed);
    modify(evidence);

    assert.equal(
      matchesCommittedCommand(requestId, command, evidence),
      false
    );
  });
}

test("Multi-material evidence matches regardless of order", () => {
  const multi = structuredClone(command);
  const evidence = structuredClone(committed);

  multi.items.push({
    materialId: "62",
    expectedQuantity: "1.2500",
    addedQuantity: "0.7500"
  });

  evidence.inventoryChanges.unshift({
    materialId: "62",
    before: "1.2500",
    added: "0.7500",
    after: "2.0000",
    operationKey: "sr:" + operationId + ":62"
  });

  assert.equal(
    matchesCommittedCommand(requestId, multi, evidence),
    true
  );
});

test("Duplicate command materials are rejected", () => {
  const multi = structuredClone(command);
  const evidence = structuredClone(committed);

  multi.items.push(structuredClone(multi.items[0]));

  evidence.inventoryChanges.push({
    ...evidence.inventoryChanges[0],
    materialId: "62"
  });

  assert.equal(
    matchesCommittedCommand(requestId, multi, evidence),
    false
  );
});

test("Storage failure prevents mutation", async () => {
  let mutations = 0;

  const recovery = createStockReplenishmentRecovery({
    getItem: () => null,
    setItem: () => {
      throw new Error("Storage unavailable");
    },
    removeItem: () => {}
  });

  const coordinator = createStockReplenishmentSubmission({
    recovery,
    process: async () => { mutations++; },
    verify: async () => committed,
    synchronize: async () => {}
  });

  await assert.rejects(
    coordinator.submit(requestId, command),
    /Storage unavailable/
  );

  assert.equal(mutations, 0);
});
