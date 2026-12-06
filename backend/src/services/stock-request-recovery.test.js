import test from "node:test";
import assert from "node:assert/strict";
import {
  createStockRequestsService
} from "./stock-requests.service.js";

const operationId =
  "12345678-1234-4234-8234-123456789abc";

const warehouse = {
  accountType: "employee",
  roleCode: "warehouse",
  userId: "9"
};

const change = {
  materialId: "61",
  before: "2.0000",
  added: "3.0000",
  after: "5.0000",
  operationKey: "sr:" + operationId + ":61"
};

function audit(overrides = {}, payloadOverrides = {}) {
  return {
    evidenceType: "audit",
    requestId: "501",
    actorId: "9",
    auditValue: JSON.stringify({
      operationId,
      inventoryModified: true,
      status: "updated",
      inventoryChanges: [change],
      ...payloadOverrides
    }),
    ...overrides
  };
}

function movement(overrides = {}) {
  return {
    evidenceType: "movement",
    actorId: "9",
    operationKey: change.operationKey,
    materialId: "61",
    beforeQuantity: "2.0000",
    afterQuantity: "5.0000",
    addedQuantity: "3.0000",
    ...overrides
  };
}

function harness(evidence = [], requestExists = true) {
  const calls = [];
  const unexpected = [];

  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });

      assert.equal(
        [...sql].filter(character => character === "?").length,
        params.length
      );

      if (!/^\s*SELECT\b/i.test(sql)) {
        unexpected.push(sql);
        throw new Error("Recovery attempted a non-read query.");
      }

      if (sql.includes("FROM user_account")) {
        return [[{
          userId: "9",
          roleCode: "warehouse",
          status: "active",
          clientId: null,
          mustChangePassword: 0
        }]];
      }

      if (
        sql.includes("FROM audit_event") &&
        sql.includes("FROM stock_movement")
      ) {
        assert.deepEqual(params, [
          operationId,
          "sr:" + operationId + ":%"
        ]);

        return [structuredClone(evidence)];
      }

      if (sql.includes("FROM stock_request WHERE")) {
        return [requestExists ? [{ id: "501" }] : []];
      }

      unexpected.push(sql);
      throw new Error("Unexpected recovery SQL: " + sql);
    },

    release() {}
  };

  const db = {
    getConnection: async () => connection,
    execute: connection.execute.bind(connection)
  };

  return {
    calls,
    unexpected,
    service: createStockRequestsService({ db })
  };
}

async function verify(h, actor = warehouse, id = operationId) {
  const result = await h.service.verifyReplenishment(
    actor, "501", id
  );

  assert.deepEqual(h.unexpected, []);

  return result;
}

async function expectState(evidence, state) {
  const h = harness(evidence);
  const result = await verify(h);

  assert.equal(
    result.success,
    true,
    JSON.stringify(result)
  );

  assert.equal(result.data.state, state);

  return result.data;
}

test("No evidence returns not_recorded", async () => {
  await expectState([], "not_recorded");
});

test("Matching audit and movement confirm committed adjustment", async () => {
  const data = await expectState(
    [audit(), movement()], "committed"
  );

  assert.equal(data.status, "updated");
  assert.deepEqual(data.inventoryChanges, [change]);
});

test("Partial replenishment can be committed", async () => {
  const data = await expectState([
    audit({}, { status: "update_requested" }),
    movement()
  ], "committed");

  assert.equal(data.status, "update_requested");
});

test("Audit without movement is inconsistent", async () => {
  await expectState([audit()], "inconsistent");
});

test("Movement without audit is inconsistent", async () => {
  await expectState([movement()], "inconsistent");
});

test("Duplicate audit records are inconsistent", async () => {
  await expectState([
    audit(), audit(), movement()
  ], "inconsistent");
});

test("Different request cannot confirm the operation", async () => {
  await expectState([
    audit({ requestId: "502" }), movement()
  ], "inconsistent");
});

test("Different employee cannot confirm the operation", async () => {
  await expectState([
    audit({ actorId: "10" }),
    movement({ actorId: "10" })
  ], "inconsistent");
});

test("Movement actor mismatch is inconsistent", async () => {
  await expectState([
    audit(), movement({ actorId: "10" })
  ], "inconsistent");
});

test("Movement material mismatch is inconsistent", async () => {
  await expectState([
    audit(), movement({ materialId: "62" })
  ], "inconsistent");
});

test("Incorrect resulting stock is inconsistent", async () => {
  await expectState([
    audit(), movement({ afterQuantity: "6.0000" })
  ], "inconsistent");
});

test("Incorrect added quantity is inconsistent", async () => {
  await expectState([
    audit(), movement({ addedQuantity: "4.0000" })
  ], "inconsistent");
});

test("Incorrect starting stock is inconsistent", async () => {
  await expectState([
    audit(), movement({ beforeQuantity: "1.0000" })
  ], "inconsistent");
});

test("Missing movement quantity is inconsistent", async () => {
  await expectState([
    audit(), movement({ beforeQuantity: null })
  ], "inconsistent");
});

test("Malformed audit JSON is inconsistent", async () => {
  await expectState([
    audit({ auditValue: "{invalid" }), movement()
  ], "inconsistent");
});

test("Audit must explicitly record inventory modification", async () => {
  await expectState([
    audit({}, { inventoryModified: false }),
    movement()
  ], "inconsistent");
});

test("Duplicate material evidence is inconsistent", async () => {
  await expectState([
    audit({}, { inventoryChanges: [change, change] }),
    movement(), movement()
  ], "inconsistent");
});

test("Multiple matching materials confirm one operation", async () => {
  const second = {
    materialId: "62",
    before: "1.2500",
    added: "0.7500",
    after: "2.0000",
    operationKey: "sr:" + operationId + ":62"
  };

  const data = await expectState([
    audit({}, { inventoryChanges: [change, second] }),
    movement(),
    movement({
      materialId: "62",
      operationKey: second.operationKey,
      beforeQuantity: second.before,
      addedQuantity: second.added,
      afterQuantity: second.after
    })
  ], "committed");

  assert.equal(data.inventoryChanges.length, 2);
});

test("Exact maximum decimal quantity reconciles correctly", async () => {
  const boundary = {
    ...change,
    before: "99999999999.9998",
    added: "0.0001",
    after: "99999999999.9999"
  };

  await expectState([
    audit({}, { inventoryChanges: [boundary] }),
    movement({
      beforeQuantity: boundary.before,
      addedQuantity: boundary.added,
      afterQuantity: boundary.after
    })
  ], "committed");
});

test("Sales cannot verify Warehouse replenishment", async () => {
  const h = harness();

  const result = await verify(h, {
    ...warehouse,
    roleCode: "sales"
  });

  assert.equal(result.success, false);
  assert.equal(result.code, "FORBIDDEN");
  assert.equal(h.calls.length, 0);
});

test("Invalid operation identifier is rejected", async () => {
  const h = harness();

  const result = await verify(
    h, warehouse, "invalid-operation"
  );

  assert.equal(result.success, false);
  assert.equal(h.calls.length, 0);
});

test("Missing stock request is rejected", async () => {
  const h = harness([], false);
  const result = await verify(h);

  assert.equal(result.success, false);
  assert.equal(result.code, "NOT_FOUND");
});

test("Recovery reads audit and movements in one statement", async () => {
  const h = harness([audit(), movement()]);
  const result = await verify(h);

  assert.equal(result.success, true);

  const evidenceQueries = h.calls.filter(call =>
    call.sql.includes("FROM audit_event") ||
    call.sql.includes("FROM stock_movement")
  );

  assert.equal(evidenceQueries.length, 1);
  assert.match(evidenceQueries[0].sql, /UNION ALL/);
});
