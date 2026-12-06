import test from "node:test";
import assert from "node:assert/strict";
import {
  createStockReplenishmentRecovery
} from "./stockReplenishmentRecovery.mjs";

function memoryStorage() {
  const values = new Map();

  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

const command = {
  confirmed: true,
  operationId: "12345678-1234-4234-8234-123456789abc",
  reason: "Received physical stock",
  items: [{
    materialId: "61",
    expectedQuantity: "2.0000",
    addedQuantity: "3.0000"
  }]
};

test("New request has no unresolved operation", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  assert.equal(recovery.read("501"), null);
});

test("Command is persisted before submission", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);

  assert.equal(recovery.read("501").state, "pending");
  assert.deepEqual(recovery.read("501").command, command);
});

test("Operation survives recreation of recovery controller", () => {
  const storage = memoryStorage();

  createStockReplenishmentRecovery(storage).begin("501", command);

  const restored = createStockReplenishmentRecovery(storage);

  assert.deepEqual(restored.read("501").command, command);
});

test("Unresolved operation blocks another adjustment", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);

  assert.throws(() => recovery.begin("501", {
    ...command,
    operationId: "another-operation"
  }), /requires verification/);
});

test("Different requests have independent records", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);
  recovery.begin("502", {
    ...command,
    operationId: "another-operation"
  });

  assert.equal(recovery.read("501").command.operationId,
    command.operationId);

  assert.equal(recovery.read("502").command.operationId,
    "another-operation");
});

test("Unacknowledged operation cannot be cleared", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);

  assert.throws(() =>
    recovery.complete("501", command.operationId)
  );

  assert.equal(recovery.read("501").state, "pending");
});

test("Incorrect operation cannot be acknowledged", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);

  assert.throws(() =>
    recovery.acknowledge("501", "incorrect-operation")
  );

  assert.equal(recovery.read("501").state, "pending");
});

test("Successful mutation remains recorded until synchronization", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);
  recovery.acknowledge("501", command.operationId);

  assert.equal(recovery.read("501").state, "acknowledged");

  assert.throws(() => recovery.begin("501", command));
});

test("Verified operation can be completed", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  recovery.begin("501", command);
  recovery.acknowledge("501", command.operationId);
  recovery.complete("501", command.operationId);

  assert.equal(recovery.read("501"), null);
});

test("Storage failure prevents submission preparation", () => {
  const storage = memoryStorage();

  storage.setItem = () => {
    throw new Error("Storage unavailable");
  };

  const recovery = createStockReplenishmentRecovery(storage);

  assert.throws(() => recovery.begin("501", command),
    /Storage unavailable/);
});

test("Corrupted recovery data fails closed", () => {
  const storage = memoryStorage();

  storage.getItem = () => "{invalid";

  const recovery = createStockReplenishmentRecovery(storage);

  assert.throws(() => recovery.begin("501", command),
    /unreadable/);
});

test("Unconfirmed adjustment is rejected", () => {
  const recovery = createStockReplenishmentRecovery(memoryStorage());

  assert.throws(() => recovery.begin("501", {
    ...command,
    confirmed: false
  }));

  assert.equal(recovery.read("501"), null);
});

import {
  createScopedStockReplenishmentRecovery
} from "./stockReplenishmentRecovery.mjs";

function scopedRecoveryHarness() {
  const records = new Map();

  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key)
  };

  const command = {
    confirmed: true,
    operationId: "12345678-1234-4234-8234-123456789abc",
    reason: "Received physical stock",
    items: [{
      materialId: "61",
      expectedQuantity: "2",
      addedQuantity: "3"
    }]
  };

  const scoped = (userId, environment = "phase2-shared") =>
    createScopedStockReplenishmentRecovery(
      storage, { userId, environment }
    );

  return { records, storage, command, scoped };
}

test("Recovery records are isolated by employee", () => {
  const h = scopedRecoveryHarness();

  h.scoped("9").begin("501", h.command);

  assert.ok(h.scoped("9").read("501"));
  assert.equal(h.scoped("10").read("501"), null);
});

test("Recovery records are isolated by environment", () => {
  const h = scopedRecoveryHarness();

  h.scoped("9", "phase2-shared").begin("501", h.command);

  assert.equal(
    h.scoped("9", "phase2-local").read("501"),
    null
  );
});

test("Scoped recovery survives controller recreation", () => {
  const h = scopedRecoveryHarness();

  h.scoped("9").begin("501", h.command);

  assert.equal(
    h.scoped("9").read("501").command.operationId,
    h.command.operationId
  );
});

test("Another employee cannot acknowledge an operation", () => {
  const h = scopedRecoveryHarness();

  h.scoped("9").begin("501", h.command);

  assert.throws(() =>
    h.scoped("10").acknowledge(
      "501", h.command.operationId
    )
  );

  assert.equal(
    h.scoped("9").read("501").state,
    "pending"
  );
});

test("Completing recovery preserves other employee records", () => {
  const h = scopedRecoveryHarness();

  const first = h.scoped("9");
  const second = h.scoped("10");

  first.begin("501", h.command);
  second.begin("501", h.command);

  first.acknowledge("501", h.command.operationId);
  first.complete("501", h.command.operationId);

  assert.equal(first.read("501"), null);
  assert.equal(second.read("501").state, "pending");
});

test("Scoped recovery requires authenticated identity", () => {
  const h = scopedRecoveryHarness();

  for (const identity of [
    undefined, null, "", "0", "anonymous", "-1"
  ]) {
    assert.throws(() => h.scoped(identity));
  }
});

test("Scoped recovery requires environment identity", () => {
  const h = scopedRecoveryHarness();

  assert.throws(() => h.scoped("9", ""));
});

test("Scoped recovery does not expose unscoped records", () => {
  const h = scopedRecoveryHarness();

  const legacy =
    createStockReplenishmentRecovery(h.storage);

  legacy.begin("501", h.command);

  assert.equal(h.scoped("9").read("501"), null);
  assert.ok(legacy.read("501"));
});
