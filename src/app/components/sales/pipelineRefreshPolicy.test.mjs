import test from "node:test";
import assert from "node:assert/strict";

import {
  pipelineRowSignature,
  shouldRefreshPipelineDetail,
  selectPipelineRefreshRows
} from "./pipelineRefreshPolicy.mjs";

const row = {
  id: "19",
  stageCode: "po",
  revision: "original",
  verifiedPaymentAmount: "30.0000",
  latestQuotationRevision: 1
};

const cached = {
  signature: pipelineRowSignature(row),
  fetchedAt: 1000
};

test("new order requires detail retrieval", () => {
  assert.equal(
    shouldRefreshPipelineDetail(row, undefined),
    true
  );
});

test("unchanged fresh order avoids redundant retrieval", () => {
  assert.equal(
    shouldRefreshPipelineDetail(row, cached, {now: 2000}),
    false
  );
});

test("changed payment amount triggers immediate retrieval", () => {
  assert.equal(
    shouldRefreshPipelineDetail(
      {...row, verifiedPaymentAmount: "50.0000"},
      cached,
      {now: 2000}
    ),
    true
  );
});

test("changed quotation revision triggers retrieval", () => {
  assert.equal(
    shouldRefreshPipelineDetail(
      {...row, latestQuotationRevision: 2},
      cached,
      {now: 2000}
    ),
    true
  );
});

test("changed order stage triggers retrieval", () => {
  assert.equal(
    shouldRefreshPipelineDetail(
      {...row, stageCode: "jo"},
      cached,
      {now: 2000}
    ),
    true
  );
});

test("unchanged active order eventually revalidates", () => {
  assert.equal(
    shouldRefreshPipelineDetail(row, cached, {now: 61000}),
    true
  );
});

test("archived orders use longer revalidation interval", () => {
  const archived = {...row, archived: true};

  const entry = {
    signature: pipelineRowSignature(archived),
    fetchedAt: 1000
  };

  assert.equal(
    shouldRefreshPipelineDetail(
      archived, entry, {now: 61000}
    ),
    false
  );

  assert.equal(
    shouldRefreshPipelineDetail(
      archived, entry, {now: 301000}
    ),
    true
  );
});

test("failed detail retrieval remains eligible for retry", () => {
  assert.equal(
    shouldRefreshPipelineDetail(
      row, cached, {now: 2000, failed: true}
    ),
    true
  );
});

test("explicit refresh bypasses cache age", () => {
  assert.equal(
    shouldRefreshPipelineDetail(
      row, cached, {now: 2000, force: true}
    ),
    true
  );
});

test("property ordering does not cause unnecessary refresh", () => {
  const reordered = Object.fromEntries(
    Object.entries(row).reverse()
  );

  assert.equal(
    pipelineRowSignature(row),
    pipelineRowSignature(reordered)
  );
});

test("batch selection retrieves only eligible orders", () => {
  const second = {...row, id: "20"};

  const selected = selectPipelineRefreshRows(
    [row, second],
    new Map([["19", cached]]),
    {},
    2000
  );

  assert.deepEqual(
    selected.map(value => value.id),
    ["20"]
  );
});

test("invalid cache timestamps cannot suppress retrieval", () => {
  for (const fetchedAt of [NaN, Infinity, undefined, 3000]) {
    assert.equal(
      shouldRefreshPipelineDetail(
        row,
        {...cached, fetchedAt},
        {now: 2000}
      ),
      true
    );
  }
});
