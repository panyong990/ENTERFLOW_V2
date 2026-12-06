import test from "node:test";
import assert from "node:assert/strict";

import {
  createStockReplenishmentRecovery
} from "./stockReplenishmentRecovery.mjs";

import {
  createStockReplenishmentSubmission,
  isDefinitiveReplenishmentRejection
} from "./stockReplenishmentSubmission.mjs";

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

function harness(error, options = {}) {
  const records = new Map();
  let mutations = 0;
  let verifications = 0;
  let synchronizations = 0;

  const recovery = createStockReplenishmentRecovery({
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key)
  });

  const coordinator = createStockReplenishmentSubmission({
    recovery,

    process: async () => {
      mutations++;
      throw error;
    },

    verify: async () => {
      verifications++;

      if (options.verificationFails) {
        throw new Error("Verification unavailable");
      }

      return options.evidence ?? {
        state: "not_recorded",
        requestId: "501",
        operationId: command.operationId
      };
    },

    synchronize: async () => {
      synchronizations++;

      if (options.synchronizationFails) {
        throw new Error("Synchronization unavailable");
      }
    }
  });

  return {
    recovery,
    coordinator,
    counts: () => ({
      mutations, verifications, synchronizations
    })
  };
}

test("Validation rejection permits a corrected attempt", async () => {
  const h = harness({
    status: 400,
    code: "VALIDATION_ERROR"
  });

  const result = await h.coordinator.submit("501", command);

  assert.equal(result.state, "rejected");
  assert.equal(h.recovery.read("501"), null);

  assert.deepEqual(h.counts(), {
    mutations: 1,
    verifications: 1,
    synchronizations: 1
  });
});

test("Stale stock rejection requires fresh inventory", async () => {
  const h = harness({
    status: 409,
    code: "STALE_RECORD"
  });

  const result = await h.coordinator.submit("501", command);

  assert.equal(result.state, "rejected");
  assert.equal(h.counts().synchronizations, 1);
  assert.equal(h.recovery.read("501"), null);
});

for (const [name, error] of [
  ["Network failure", { status: 0, code: "NETWORK_ERROR" }],
  ["Unknown commit", { status: 503, code: "WRITE_OUTCOME_UNKNOWN" }],
  ["Unavailable service", { status: 503, code: "SERVICE_UNAVAILABLE" }],
  ["Generic bad request", { status: 400 }],
  ["Duplicate operation", { status: 409, code: "DUPLICATE_REQUEST" }],
  ["Unexpected validation status", { status: 500, code: "VALIDATION_ERROR" }]
]) {
  test(name + " preserves recovery", async () => {
    const h = harness(error);

    const result = await h.coordinator.submit("501", command);

    assert.equal(result.state, "verification_required");
    assert.ok(h.recovery.read("501"));
    assert.equal(h.counts().mutations, 1);
    assert.equal(h.counts().synchronizations, 0);
  });
}

test("Failed rejection verification retains operation", async () => {
  const h = harness(
    { status: 400, code: "VALIDATION_ERROR" },
    { verificationFails: true }
  );

  const result = await h.coordinator.submit("501", command);

  assert.equal(result.state, "verification_required");
  assert.ok(h.recovery.read("501"));
});

test("Failed rejection synchronization retains operation", async () => {
  const h = harness(
    { status: 409, code: "STALE_RECORD" },
    { synchronizationFails: true }
  );

  const result = await h.coordinator.submit("501", command);

  assert.equal(result.state, "verification_required");
  assert.ok(h.recovery.read("501"));
});

test("Wrong operation evidence cannot clear rejection", async () => {
  const h = harness(
    { status: 400, code: "VALIDATION_ERROR" },
    {
      evidence: {
        state: "not_recorded",
        requestId: "501",
        operationId: "different-operation"
      }
    }
  );

  await h.coordinator.submit("501", command);

  assert.ok(h.recovery.read("501"));
});

test("Wrong request evidence cannot clear rejection", async () => {
  const h = harness(
    { status: 400, code: "VALIDATION_ERROR" },
    {
      evidence: {
        state: "not_recorded",
        requestId: "502",
        operationId: command.operationId
      }
    }
  );

  await h.coordinator.submit("501", command);

  assert.ok(h.recovery.read("501"));
});

test("Acknowledged adjustment cannot be rejected", () => {
  const h = harness(null);

  h.recovery.begin("501", command);
  h.recovery.acknowledge("501", command.operationId);

  assert.throws(() =>
    h.recovery.reject("501", command.operationId)
  );

  assert.equal(h.recovery.read("501").state, "acknowledged");
});

test("Mismatched operation cannot be rejected", () => {
  const h = harness(null);

  h.recovery.begin("501", command);

  assert.throws(() =>
    h.recovery.reject("501", "different-operation")
  );

  assert.ok(h.recovery.read("501"));
});

test("Missing or malformed errors are not definitive", () => {
  for (const error of [null, undefined, "", {}, new Error()]) {
    assert.equal(
      isDefinitiveReplenishmentRejection(error),
      false
    );
  }
});
