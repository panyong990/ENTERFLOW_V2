import test from "node:test";
import assert from "node:assert/strict";
import {
  salesProfileRevision as revision,
  planSalesProfileChanges as plan
} from "./sales-client-profile-revision.js";

const row = {
  id: "9007199254740993",
  industry: "Manufacturing",
  addressLine1: "Industrial Road",
  addressLine2: null,
  cityProvince: "Caloocan",
  postalCode: "1400"
};

test("revision is deterministic and bound to exact client identity", () => {
  assert.match(revision(row), /^[a-f0-9]{64}$/);
  assert.equal(revision(row), revision({ ...row }));
  assert.notEqual(revision(row), revision({ ...row, id: "9007199254740994" }));
});

test("stale edits cannot overwrite newer profile values", () => {
  const changed = { ...row, cityProvince: "Manila" };

  assert.equal(plan(changed, {
    revision: revision(row),
    changes: { industry: "Engineering" }
  }), null);
});

test("only changed fields are included in the update plan", () => {
  assert.deepEqual(plan(row, {
    revision: revision(row),
    changes: {
      industry: "Manufacturing",
      addressLine1: "New Road"
    }
  }), {
    fields: ["addressLine1"],
    changes: { addressLine1: "New Road" }
  });
});

test("unchanged profile does not require a write", () => {
  assert.deepEqual(plan(row, {
    revision: revision(row),
    changes: { industry: row.industry }
  }), { fields: [], changes: {} });
});

test("explicit clearing preserves null semantics", () => {
  assert.deepEqual(plan(row, {
    revision: revision(row),
    changes: { industry: null }
  }).changes, { industry: null });
});

test("unexpected fields cannot enter the SQL update plan", () => {
  assert.throws(() => plan(row, {
    revision: revision(row),
    changes: { status: "active" }
  }), /Unexpected profile field/);
});

test("unrelated dashboard counts do not invalidate profile edits", () => {
  assert.equal(
    revision(row),
    revision({ ...row, totalOrders: 500, activeJobs: 25 })
  );
});