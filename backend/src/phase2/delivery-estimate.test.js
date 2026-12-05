import test from "node:test";
import assert from "node:assert/strict";
import {resolveDispatchEstimate as resolve} from "./delivery-estimate.js";

const today="2026-12-05";

test("Company Vehicle requires an estimate",()=>{
  assert.throws(()=>resolve("Company Vehicle",null,undefined,today));
});

test("Company Vehicle accepts a valid estimate",()=>{
  assert.equal(resolve("Company Vehicle",null,"2026-12-07",today),"2026-12-07");
});

test("Invalid calendar dates are rejected",()=>{
  assert.throws(()=>resolve("Company Vehicle",null,"2026-02-30",today));
});

test("New past estimates are rejected",()=>{
  assert.throws(()=>resolve("Company Vehicle",null,"2026-12-04",today));
});

test("An existing overdue estimate is preserved",()=>{
  assert.equal(resolve("Company Vehicle","2026-12-04",undefined,today),"2026-12-04");
});

test("Third-party estimate is optional",()=>{
  assert.equal(resolve("Lalamove",null,undefined,today),null);
});

test("Third-party accepts a valid estimate",()=>{
  assert.equal(resolve("AP Cargo",null,"2026-12-07",today),"2026-12-07");
});

test("Client pickup does not accept an estimate",()=>{
  assert.throws(()=>resolve("Client Pick-up",null,"2026-12-07",today));
  assert.equal(resolve("Client Pick-up",null,undefined,today),null);
});

test("Unknown delivery method is rejected",()=>{
  assert.throws(()=>resolve("Unknown",null,undefined,today));
});
