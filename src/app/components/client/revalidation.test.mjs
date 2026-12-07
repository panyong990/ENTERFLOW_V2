import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRevalidationController } from "../../lib/revalidationController.mjs";

const provider = readFileSync(new URL("./data.tsx", import.meta.url), "utf8");
const portal = readFileSync(new URL("../ClientPortal.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../../App.tsx", import.meta.url), "utf8");

test("Client reads use visible-only scheduled revalidation and preserve successful snapshots", () => {
  assert.match(provider, /minIntervalMs:\s*15_000/);
  assert.match(provider, /setInterval\(update,\s*60_000\)/);
  assert.match(provider, /isVisible:\s*visible/);
  assert.match(provider, /setLoading\(!hasSnapshot\.current\)/);
  assert.match(provider, /const visible = \(\) => document\.visibilityState === 'visible'/);
  assert.match(provider, /protection: notificationProtection/);
});

test("Client automatic list refresh is read-only and leaves local drafts and selected files untouched", () => {
  const loadList = provider.slice(provider.indexOf("const loadList"), provider.indexOf("const refresh ="));
  const settings = provider.slice(provider.indexOf("export function useSettings"), provider.indexOf("export async function loadProductSketchAttachment"));
  assert.match(loadList, /clientPortalApi\.profile/);
  assert.match(loadList, /clientPortalApi\.orders/);
  assert.match(loadList, /readOrder/);
  assert.doesNotMatch(loadList, /createInquiry|decideQuotation|uploadPurchaseOrder|uploadPaymentProof|markNotificationRead/);
  assert.doesNotMatch(loadList, /setReceiptForm|set.*File|set.*Draft/);
  assert.match(portal, /sourceFile\?: File/);
  assert.match(portal, /receiptForm, setReceiptForm/);
  assert.match(provider, /await refreshOrder\(orderId\)/);
  assert.match(settings, /minIntervalMs:\s*15_000/);
  assert.match(settings, /getReferenceData\(signal\)/);
  assert.match(settings, /setPaymentMethodsError/);
  assert.match(portal, /Payment methods could not be refreshed[\s\S]*Retry/);
  assert.match(app, /identity\.accountType==='client'.*<RealClientPortal/s);
});

test("shared revalidation coalesces visible requests and suppresses hidden-tab work", async () => {
  let visible = true;
  let requests = 0;
  const resolvers = [];
  const controller = createRevalidationController({
    minIntervalMs: 15_000,
    isVisible: () => visible,
    refresh: () => {
      requests += 1;
      return new Promise(resolve => resolvers.push(resolve));
    },
  });

  const first = controller.request({ force: true });
  const duplicate = controller.request();
  await Promise.resolve();
  assert.equal(requests, 1);
  assert.equal(first, duplicate);

  visible = false;
  assert.equal(await controller.request({ force: true }), false);
  resolvers[0](true);
  await first;
  assert.equal(requests, 1);

  visible = true;
  const resumed = controller.resume();
  await Promise.resolve();
  assert.equal(requests, 2);
  resolvers[1](true);
  await resumed;
  controller.dispose();
});
