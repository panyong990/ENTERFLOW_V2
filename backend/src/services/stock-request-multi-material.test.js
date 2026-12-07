import test from "node:test";
import assert from "node:assert/strict";
import {
  createStockRequestsService
} from "./stock-requests.service.js";

const actor = {
  accountType: "employee",
  roleCode: "warehouse",
  userId: "9"
};

const operationId =
  "12345678-1234-4234-8234-123456789abc";

function harness({
  secondQuantity = "3.0000",
  failSecondMovement = false,
  failAudit = false
} = {}) {
  const initial = {
    quantities: {
      "61": "2.0000",
      "62": secondQuantity
    },
    movements: [],
    observations: [],
    audits: [],
    status: "pending"
  };

  let state = structuredClone(initial);
  let snapshot;
  const calls = [];
  const unexpected = [];

  const connection = {
    async beginTransaction() {
      calls.push("BEGIN");
      snapshot = structuredClone(state);
    },

    async commit() {
      calls.push("COMMIT");
    },

    async rollback() {
      calls.push("ROLLBACK");
      state = structuredClone(snapshot);
    },

    release() {},

    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM stock_request sr JOIN inquiry') && sql.includes('sr.requested_by_user_id')) {
        assert.deepEqual(params,['501']);
        return [[{userId:'8',inquiryReference:'INQ-091',status:state.status}]];
      }
      if (sql.startsWith('INSERT INTO notification')) {

        assert.equal(params.length,8);assert.equal(params[0],'8');
        assert.equal(params[3],'stock_request');assert.deepEqual(params.slice(0,4),params.slice(4));
        return [{affectedRows:1}];
      }


      assert.equal(
        [...sql].filter(c => c === "?").length,
        params.length
      );

      if (sql.includes("FROM user_account")) {
        return [[{
          userId: "9",
          roleCode: "warehouse",
          status: "active",
          clientId: null,
          mustChangePassword: 0
        }]];
      }

      if (sql.includes("FROM inquiry WHERE")) {
        return [[{
          id: "91",
          clientId: "7",
          status: "quotation"
        }]];
      }

      if (
        sql.includes(
          "SELECT CAST(inquiry_id AS CHAR) id FROM stock_request"
        )
      ) {
        return [[{ id: "91" }]];
      }

      if (sql.includes("FROM stock_request WHERE")) {
        return [[{
          stock_request_id: "501",
          inquiry_id: "91",
          status: state.status
        }]];
      }

      if (sql.includes("FROM stock_request_item")) {
        return [[
          {
            stock_request_item_id: "601",
            raw_material_id: "61",
            qty_requested: "5.0000",
            qty_available: null,
            uom_id: "1"
          },
          {
            stock_request_item_id: "602",
            raw_material_id: "62",
            qty_requested: "7.0000",
            qty_available: null,
            uom_id: "1"
          }
        ]];
      }

      if (sql.includes("FROM raw_material WHERE")) {
        const id = String(params[0]);

        return [[{
          material_id: id,
          qty_in_stock: state.quantities[id],
          quantity_status: "verified",
          uom_id: "1",
          is_active: 1
        }]];
      }

      if (sql.includes("FROM unit_of_measure")) {
        return [[{ abbreviation: "pc" }]];
      }

      if (sql.includes("FROM stock_movement")) {
        return [
          state.movements.filter(
            movement => movement.operationKey === params[0]
          )
        ];
      }

      if (sql.startsWith("INSERT INTO stock_movement")) {
        const materialId = String(params[0]);

        if (materialId === "62" && failSecondMovement) {
          throw new Error("Simulated second material failure");
        }

        state.movements.push({
          materialId,
          operationKey: params[params.length - 1],
          params: structuredClone(params)
        });

        return [{ affectedRows: 1, insertId: "1" }];
      }

      if (sql.startsWith("UPDATE raw_material")) {
        const materialId = String(params[params.length - 1]);

        assert.ok(
          Object.hasOwn(state.quantities, materialId),
          "Unexpected material identifier"
        );

        state.quantities[materialId] = String(params[0]);

        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith("UPDATE stock_request_item")) {
        state.observations.push(structuredClone(params));
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith("UPDATE stock_request SET")) {
        state.status = params[0];
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith("INSERT INTO audit_event")) {
        if (failAudit) {
          throw new Error("Simulated audit failure");
        }

        state.audits.push(structuredClone(params));

        return [{ affectedRows: 1, insertId: "1" }];
      }

      unexpected.push(sql);
      throw new Error("Unexpected SQL: " + sql);
    }
  };

  return {
    initial,
    calls,
    unexpected,
    get state() {
      return state;
    },
    service: createStockRequestsService({
      db: {
        getConnection: async () => connection
      }
    })
  };
}

function command(secondExpected = "3.0000") {
  return {
    replenishment: {
      confirmed: true,
      operationId,
      reason: "Received physical stock",
      items: [
        {
          materialId: "61",
          expectedQuantity: "2.0000",
          addedQuantity: "3.0000"
        },
        {
          materialId: "62",
          expectedQuantity: secondExpected,
          addedQuantity: "4.0000"
        }
      ]
    }
  };
}

async function submit(h, body = command()) {
  const result = await h.service.process(
    actor, "501", body
  );

  assert.deepEqual(h.unexpected, []);

  return result;
}

function assertRollback(h) {
  assert.deepEqual(h.state, h.initial);
  assert.ok(h.calls.includes("ROLLBACK"));
  assert.ok(!h.calls.includes("COMMIT"));

  assert.ok(
    h.calls.some(call =>
      typeof call === "object" &&
      call.sql.startsWith("UPDATE raw_material") &&
      String(call.params[call.params.length - 1]) === "61"
    ),
    "First material must have been updated before failure"
  );
}

test("Two materials replenish in one committed transaction", async () => {
  const h = harness();
  const result = await submit(h);

  assert.equal(result.success, true, JSON.stringify(result));

  assert.equal(Number(h.state.quantities["61"]), 5);
  assert.equal(Number(h.state.quantities["62"]), 7);

  assert.equal(h.state.movements.length, 2);
  assert.equal(h.state.observations.length, 2);
  assert.equal(h.state.audits.length, 1);
  assert.equal(h.state.status, "updated");

  assert.equal(
    new Set(
      h.state.movements.map(m => m.operationKey)
    ).size,
    2
  );

  assert.equal(
    h.calls.filter(call => call === "COMMIT").length,
    1
  );
});

test("Stale second material rolls back first adjustment", async () => {
  const h = harness({ secondQuantity: "4.0000" });

  const result = await submit(h);

  assert.equal(result.success, false);
  assert.equal(result.code, "STALE_RECORD");

  assertRollback(h);
});

test("Second movement failure rolls back both materials", async () => {
  const h = harness({ failSecondMovement: true });

  const result = await submit(h);

  assert.equal(result.success, false);

  assert.ok(
    h.calls.some(call =>
      typeof call === "object" &&
      call.sql.startsWith("INSERT INTO stock_movement") &&
      String(call.params[0]) === "62"
    )
  );

  assertRollback(h);
});

test("Audit failure rolls back both completed adjustments", async () => {
  const h = harness({ failAudit: true });

  const result = await submit(h);

  assert.equal(result.success, false);

  assert.equal(
    h.calls.filter(call =>
      typeof call === "object" &&
      call.sql.startsWith("UPDATE raw_material")
    ).length,
    2
  );

  assertRollback(h);
});

test("Second material overflow rolls back first adjustment", async () => {
  const h = harness({
    secondQuantity: "99999999999.0000"
  });

  const result = await submit(
    h,
    command("99999999999.0000")
  );

  assert.equal(result.success, false);
  assert.equal(result.code, "VALIDATION_ERROR");

  assertRollback(h);
});
