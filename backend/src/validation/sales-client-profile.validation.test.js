import test from "node:test";
import assert from "node:assert/strict";
import {
  validateSalesClientProfileUpdate as validate
} from "./sales-client-profile.validation.js";

const revision = "a".repeat(64);
const request = changes => ({ revision, changes });

test("accepts permitted structured company profile changes", () => {
  const result = validate(request({
    industry: " Manufacturing ",
    addressLine1: " 123 Industrial Road ",
    cityProvince: "Caloocan",
    postalCode: "1400"
  }));

  assert.equal(result.success, true);
  assert.equal(result.data.changes.industry, "Manufacturing");
  assert.equal(result.data.changes.postalCode, "1400");
});

test("supports explicit clearing of optional profile fields", () => {
  const result = validate(request({
    industry: "",
    addressLine2: null
  }));

  assert.equal(result.success, true);
  assert.deepEqual(result.data.changes, {
    industry: null,
    addressLine2: null
  });
});

test("protects identity, account, financial and preference fields", () => {
  for (const field of [
    "id", "clientId", "companyName", "contactPerson",
    "email", "phone", "username", "password", "role",
    "status", "paymentTerms", "preferredDeliveryMethodId",
    "notes"
  ]) {
    assert.equal(
      validate(request({ [field]: "changed" })).success,
      false,
      field
    );
  }
});

test("rejects missing and malformed concurrency revisions", () => {
  for (const value of [null, "", "invalid", 123]) {
    assert.equal(validate({
      revision: value,
      changes: { industry: "Manufacturing" }
    }).success, false);
  }
});

test("rejects invalid lengths and non-text values", () => {
  for (const changes of [
    { industry: "x".repeat(121) },
    { postalCode: "x".repeat(21) },
    { addressLine1: 123 },
    { cityProvince: {} }
  ]) {
    assert.equal(validate(request(changes)).success, false);
  }
});

test("rejects empty and unexpected request structures", () => {
  for (const input of [
    null, [], {}, request({}),
    { ...request({ industry: "New" }), actor: "admin" },
    request({ industry: "New", status: "active" })
  ]) {
    assert.equal(validate(input).success, false);
  }
});