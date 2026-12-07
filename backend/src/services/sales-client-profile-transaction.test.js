import test from "node:test";
import assert from "node:assert/strict";
import { createSalesClientsService } from "./sales-clients.service.js";
import { salesProfileRevision } from "./sales-client-profile-revision.js";

const actor = {
  userId: "2",
  roleCode: "sales",
  accountType: "employee"
};

const original = {
  id: "9007199254740993",
  companyName: "Fixture Company",
  industry: "Manufacturing",
  contactPerson: "Fixture Contact",
  email: "fixture@example.invalid",
  phone: null,
  addressLine1: "Industrial Road",
  addressLine2: null,
  cityProvince: "Caloocan",
  postalCode: "1400",
  paymentTermCode: "NET15",
  active: 1,
  totalOrders: 5,
  activeJobs: 2,
  lastOrderAt: null
};

function harness(options = {}) {
  let row = structuredClone(original);
  let before;
  let auditBefore;
  const audits = [];
  const calls = [];

  const connection = {
    async beginTransaction() {
      calls.push("begin");
      before = structuredClone(row);
      auditBefore = audits.length;
    },

    async commit() {
      calls.push("commit");
      if (options.commitFailure) {
        throw new Error("Simulated uncertain commit");
      }
    },

    async rollback() {
      calls.push("rollback");
      if (before) row = structuredClone(before);
      if (auditBefore !== undefined) audits.length = auditBefore;
    },

    release() { calls.push("release"); },
    destroy() { calls.push("destroy"); },

    async execute(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (/FROM user_account u JOIN role r/.test(normalized)) {
        calls.push("authorize");

        return [[{
          userId: actor.userId,
          roleCode: "sales",
          status: options.inactiveActor ? "inactive" : "active",
          mustChangePassword: 0,
          clientId: null
        }]];
      }

      if (/^SELECT .* FROM client c WHERE c.client_id=\?/.test(
        normalized.replace(/\s*=\s*/g, "=")
      )) {
        calls.push(
          normalized.includes("FOR UPDATE") ? "lock" : "read"
        );

        return [
          options.missing || params[0] !== row.id
            ? []
            : [structuredClone(row)]
        ];
      }

      if (/^UPDATE client SET /.test(normalized)) {
        calls.push("update");

        assert.ok(calls.includes("lock"));
        assert.equal(params.at(-1), row.id);

        if (options.updateFailure) {
          throw new Error("Simulated database update failure");
        }

        const assignments = normalized
          .split(" SET ")[1]
          .split(" WHERE ")[0]
          .split(",");

        const allowed = {
          industry: "industry",
          address_line1: "addressLine1",
          address_line2: "addressLine2",
          city_province: "cityProvince",
          zip_code: "postalCode"
        };

        assignments.forEach((assignment, index) => {
          const column = assignment.split("=")[0].trim();
          assert.ok(Object.hasOwn(allowed, column));
          row[allowed[column]] = params[index];
        });

        return [{ affectedRows: 1, warningStatus: 0 }];
      }

      if (/^INSERT INTO audit_event/.test(normalized)) {
        calls.push("audit");

        if (options.auditFailure) {
          throw new Error("Simulated audit failure");
        }

        audits.push(structuredClone(params));

        return [{
          affectedRows: 1,
          warningStatus: 0,
          insertId: "1"
        }];
      }

      throw new Error("Unexpected SQL in isolated fixture");
    }
  };

  const db = {
    async getConnection() {
      calls.push("acquire");
      return connection;
    }
  };

  return {
    service: createSalesClientsService({ db }),
    calls,
    audits,
    current: () => structuredClone(row)
  };
}

const input = changes => ({
  revision: salesProfileRevision(original),
  changes
});

test("actual service locks, updates, audits and commits", async () => {
  const h = harness();

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering", postalCode: "1401" })
  );

  assert.equal(result.success, true);
  assert.equal(result.data.industry, "Engineering");
  assert.equal(result.data.postalCode, "1401");
  assert.equal(result.data.companyName, original.companyName);
  assert.equal(result.data.paymentTermCode, original.paymentTermCode);
  assert.equal(result.data.profileRevision, salesProfileRevision(h.current()));
  assert.equal(h.audits.length, 1);
  assert.equal(h.audits[0][0], actor.userId);
  assert.equal(h.audits[0][1], "client.profile.updated");

  assert.deepEqual(h.calls, [
    "acquire", "begin", "authorize", "lock",
    "update", "audit", "read", "commit", "release"
  ]);
});

test("stale revision rejects without updating", async () => {
  const h = harness();

  const result = await h.service.updateProfile(actor, original.id, {
    revision: "b".repeat(64),
    changes: { industry: "Engineering" }
  });

  assert.equal(result.code, "CONFLICT");
  assert.equal(h.calls.includes("update"), false);
  assert.equal(h.calls.includes("commit"), false);
  assert.ok(h.calls.includes("rollback"));
  assert.deepEqual(h.current(), original);
});

test("unchanged profile produces no update or audit", async () => {
  const h = harness();

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: original.industry })
  );

  assert.equal(result.success, true);
  assert.equal(h.calls.includes("update"), false);
  assert.equal(h.audits.length, 0);
});

test("unauthorized role cannot acquire database connection", async () => {
  const h = harness();

  const result = await h.service.updateProfile(
    { ...actor, roleCode: "owner" },
    original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.code, "FORBIDDEN");
  assert.deepEqual(h.calls, []);
});

test("inactive Sales identity cannot update client", async () => {
  const h = harness({ inactiveActor: true });

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.code, "FORBIDDEN");
  assert.equal(h.calls.includes("update"), false);
  assert.ok(h.calls.includes("rollback"));
});

test("missing client does not produce a write", async () => {
  const h = harness({ missing: true });

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.code, "NOT_FOUND");
  assert.equal(h.calls.includes("update"), false);
});

test("protected fields rejected before connection acquisition", async () => {
  const h = harness();

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ paymentTermCode: "NET30" })
  );

  assert.equal(result.code, "VALIDATION_ERROR");
  assert.deepEqual(h.calls, []);
});

test("update failure rolls back without audit", async () => {
  const h = harness({ updateFailure: true });

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.success, false);
  assert.ok(h.calls.includes("rollback"));
  assert.deepEqual(h.current(), original);
  assert.equal(h.audits.length, 0);
});

test("audit failure rolls back profile update", async () => {
  const h = harness({ auditFailure: true });

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.success, false);
  assert.ok(h.calls.includes("rollback"));
  assert.equal(h.calls.includes("commit"), false);
  assert.deepEqual(h.current(), original);
});

test("uncertain commit never returns confirmed success", async () => {
  const h = harness({ commitFailure: true });

  const result = await h.service.updateProfile(
    actor, original.id,
    input({ industry: "Engineering" })
  );

  assert.equal(result.code, "WRITE_OUTCOME_UNKNOWN");
  assert.equal(h.calls.filter(x => x === "commit").length, 1);
});