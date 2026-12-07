import test from "node:test";
import assert from "node:assert/strict";
import { createAdminService } from "./admin.js";
import { revision } from "./core.js";

test("Admin client directory returns real linked account information", async () => {
  const base = {
    id: "1",
    companyName: "Synthetic Client",
    contactPerson: "Test Contact",
    email: "client@example.invalid",
    username: "synthetic-client",
    phone: "00000000000",
    accountId: "10",
    active: 1,
    companyActive: 1,
    joinedOn: "2026-11-29",
    createdAt: "2026-11-29 00:00:00"
  };

  const active = {...base};

  const inactive = {
    ...base, id: "2", accountId: "11", active: 0,
    companyActive: 0
  };

  const unlinked = {
    ...base, id: "3", accountId: null,
    active: null, username: null
  };

  const records = [
    {...active, status: "active"},
    {...inactive, status: "inactive"},
    {...unlinked, status: "active"}
  ];

  const queries = [];
  let committed = false;
  let released = false;

  const connection = {
    async beginTransaction() {},
    async commit() { committed = true; },
    async rollback() {},
    release() { released = true; },

    async execute(sql, params) {
      queries.push(sql);

      assert.match(sql.trim(), /^SELECT\b/i);
      assert.doesNotMatch(sql, /password_hash/i);

      if (sql.includes("mustChangePassword") &&
          sql.includes("FOR SHARE")) {
        return [[{
          userId: "99",
          roleCode: "admin",
          status: "active",
          mustChangePassword: 0,
          clientId: null
        }]];
      }

      if (sql.includes("ORDER BY cl.company_name ASC, cl.client_id ASC")) {
        assert.match(sql, /LEFT JOIN client_user cu/);
        assert.match(sql, /cu.client_id=cl.client_id/);
        assert.match(sql, /LEFT JOIN user_account u/);
        assert.match(sql, /u.user_id=cu.client_user_id/);
        assert.match(sql, /CAST\(u.user_id AS CHAR\) accountId/);
        assert.match(sql, /u.status='active'/);
        assert.match(sql, /joinedOn/);
        assert.deepEqual(params, ["10", "0"]);
        return [records];
      }

      if (sql === "SELECT COUNT(*) n FROM client") {
        return [[{n: 3}]];
      }

      if (sql.includes("WHERE u.status = 'active'") && sql.includes('LOCATE(?, COALESCE(cl.contact_person')) {
        assert.doesNotMatch(sql, /Synthetic Representative/);
        assert.deepEqual(params.slice(0, 4), Array(4).fill("Synthetic Representative"));
        if (sql.startsWith("SELECT COUNT(*)")) return [[{ n: 1 }]];
        assert.match(sql, /ORDER BY cl.client_id DESC LIMIT \? OFFSET \?/);
        assert.deepEqual(params.slice(4), ["10", "0"]);
        return [[records[0]]];
      }

      throw new Error("Unexpected query: " + sql);
    }
  };

  const service = createAdminService({
    db: {
      async getConnection() { return connection; }
    }
  });

  const result = await service.execute("clients", {
    actor: {
      userId: "99",
      roleCode: "admin",
      accountType: "employee"
    },
    params: {},
    query: {
      q: "",
      status: "all",
      sort: "name-asc",
      page: "1",
      pageSize: "10"
    },
    body: {}
  });

  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.data.total, 3);
  assert.equal(result.data.page, 1);

  const [a, b, c] = result.data.items;

  assert.equal(a.accountId, "10");
  assert.equal(a.active, true);
  assert.equal(a.email, base.email);
  assert.equal(a.username, base.username);
  assert.equal(a.contactPerson, base.contactPerson);
  assert.equal(a.phone, base.phone);
  assert.equal(a.joinedOn, base.joinedOn);
  assert.equal(a.revision, revision(active));

  assert.equal(b.accountId, "11");
  assert.equal(b.active, false);
  assert.equal(b.revision, revision(inactive));

  assert.equal(c.accountId, null);
  assert.equal(c.active, null);
  assert.equal(c.revision, revision(unlinked));

  assert.equal(queries.length, 3);
  assert.equal(committed, true);
  assert.equal(released, true);

  const filtered = await service.execute("clients", {
    actor: { userId: "99", roleCode: "admin", accountType: "employee" },
    query: { q: "Synthetic Representative", status: "active", sort: "id-desc", page: "4" },
  });
  assert.equal(filtered.success, true);
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.page, 1);
  assert.deepEqual(filtered.data.items.map(client => client.id), ["1"]);
});
