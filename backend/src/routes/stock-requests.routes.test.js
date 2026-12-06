import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createStockRequestsRouter } from './stock-requests.routes.js';

async function harness(t, roleCode, service = {}) {
  const app = express();
  app.use('/api/stock-requests', createStockRequestsRouter({
    service: { list: async () => ({ success: true, data: [] }), ...service },
    validateSessionService: async () => ({ userId: '8', sessionId: '9', roleCode, accountType: 'employee', active: 1, displayName: 'Synthetic' }),
    updateSessionActivityService: async () => true,
  }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/api/stock-requests`;
}

test('Warehouse can retrieve an authenticated empty Stock Request collection', async t => {
  const url = await harness(t, 'warehouse');
  const response = await fetch(url, { headers: { cookie: `enterflow_session=${'a'.repeat(64)}` } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: [] });
});

test('Stock Request retrieval rejects unauthenticated and unauthorized roles', async t => {
  const unauthenticated = await harness(t, 'warehouse');
  assert.equal((await fetch(unauthenticated)).status, 401);
  const unauthorized = await harness(t, 'accounting');
  assert.equal((await fetch(unauthorized, { headers: { cookie: `enterflow_session=${'b'.repeat(64)}` } })).status, 403);
});

test('Sales submits an authenticated Stock Request through the existing POST contract', async t => {
  const calls = [];
  const origin = 'http://localhost:5173';
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = origin;
  let url;
  try {
    url = await harness(t, 'sales', {
      async create(actor, body) {
        calls.push({ actor, body });
        return { success: true, data: { id: '501', orderId: body.orderId, status: 'pending' } };
      }
    });
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
  const request = { orderId: '91', lines: [{ materialId: '61', quantity: 1.25 }] };
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      cookie: `enterflow_session=${'c'.repeat(64)}`,
      Origin: origin,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(request)
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { success: true, data: { id: '501', orderId: '91', status: 'pending' } });
  assert.equal(calls[0].actor.roleCode, 'sales');
  assert.equal(calls[0].actor.userId, '8');
  assert.deepEqual(calls[0].body, request);
});

const recoveryOperationId =
  "12345678-1234-4234-8234-123456789abc";

const recoveryCookie = {
  cookie: "enterflow_session=" + "a".repeat(64)
};

test("Recovery HTTP endpoint accepts Warehouse", async t => {
  const calls = [];

  const url = await harness(t, "warehouse", {
    verifyReplenishment: async (actor, id, operationId) => {
      calls.push({ actor, id, operationId });

      return {
        success: true,
        data: {
          requestId: id,
          operationId,
          state: "not_recorded"
        }
      };
    }
  });

  const response = await fetch(
    url + "/501/replenishment/" + recoveryOperationId,
    { headers: recoveryCookie }
  );

  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.data.state, "not_recorded");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].actor.roleCode, "warehouse");
  assert.equal(calls[0].id, "501");
  assert.equal(calls[0].operationId, recoveryOperationId);
});

test("Recovery HTTP endpoint requires authentication", async t => {
  const url = await harness(t, "warehouse", {
    verifyReplenishment: async () => {
      assert.fail("Unauthenticated request reached service");
    }
  });

  const response = await fetch(
    url + "/501/replenishment/" + recoveryOperationId
  );

  assert.equal(response.status, 401);
});

for (const role of [
  "sales", "accounting", "production", "logistics", "operations"
]) {
  test("Recovery HTTP endpoint rejects " + role, async t => {
    const url = await harness(t, role, {
      verifyReplenishment: async () => {
        assert.fail("Unauthorized role reached service");
      }
    });

    const response = await fetch(
      url + "/501/replenishment/" + recoveryOperationId,
      { headers: recoveryCookie }
    );

    assert.equal(response.status, 403);
  });
}

test("Recovery HTTP endpoint maps missing request to 404", async t => {
  const url = await harness(t, "warehouse", {
    verifyReplenishment: async () => ({
      success: false,
      code: "NOT_FOUND"
    })
  });

  const response = await fetch(
    url + "/501/replenishment/" + recoveryOperationId,
    { headers: recoveryCookie }
  );

  assert.equal(response.status, 404);
});

test("Recovery HTTP endpoint maps invalid operation to 400", async t => {
  const url = await harness(t, "warehouse", {
    verifyReplenishment: async () => ({
      success: false,
      code: "VALIDATION_ERROR"
    })
  });

  const response = await fetch(
    url + "/501/replenishment/invalid",
    { headers: recoveryCookie }
  );

  assert.equal(response.status, 400);
});

test("Recovery HTTP endpoint maps unavailable service to 503", async t => {
  const url = await harness(t, "warehouse", {
    verifyReplenishment: async () => ({
      success: false,
      code: "SERVICE_UNAVAILABLE"
    })
  });

  const response = await fetch(
    url + "/501/replenishment/" + recoveryOperationId,
    { headers: recoveryCookie }
  );

  assert.equal(response.status, 503);
});
