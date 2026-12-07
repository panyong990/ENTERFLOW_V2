import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { build, createServer, preview } from "vite";
import PDFDocument from "pdfkit";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=", "base64");
let server, browser, base, fixturePath, closeServer, pdf;
before(async () => {
  pdf = await new Promise(resolve => {
    const document = new PDFDocument();
    const chunks = [];
    document.on("data", bytes => chunks.push(bytes));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.text("ENTER-FLOW viewer fixture, first page");
    document.addPage().text("Second page");
    document.end();
  });
  await mkdir(".vite", { recursive: true });
  const work = (await mkdtemp(".vite/document-viewer-test-")).replaceAll("\\", "/");
  const index = work + "/index.html";
  await writeFile(index, '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/src/app/components/documentViewer.fixture.tsx"></script>');
  fixturePath = "/" + index;
  if (process.env.ENTERFLOW_VIEWER_TEST_DEV === "1") {
    server = await createServer({
      configLoader: "runner",
      cacheDir: ".vite/document-viewer-dev-deps",
      optimizeDeps: { entries: [index], include: ["pdfjs-dist"] },
      server: { host: "127.0.0.1", port: 5187, strictPort: false, hmr: false },
    });
    await server.listen();
    closeServer = () => server.close();
  } else {
    const buildOptions = { outDir: work + "/output", rollupOptions: { input: index } };
    await build({ configLoader: "runner", build: buildOptions, logLevel: "warn" });
    server = await preview({ configLoader: "runner", build: buildOptions, preview: { host: "127.0.0.1", port: 5188, strictPort: false } });
    closeServer = () => new Promise(resolve => server.httpServer.close(resolve));
  }
  base = "http://127.0.0.1:" + server.httpServer.address().port;
  const executablePath = [
    process.env.ENTERFLOW_TEST_CHROMIUM, chromium.executablePath(),
    process.env.ProgramFiles && process.env.ProgramFiles + "/Google/Chrome/Application/chrome.exe",
  ].find(path => path && existsSync(path));
  browser = await chromium.launch({ executablePath });
});
after(async () => {
  await browser?.close();
  await closeServer?.();
});

async function open(t, handler, query = "") {
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
  t.after(() => page.close());
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const failedRequests = [];
  page.on("requestfailed", request => failedRequests.push(request.url() + " " + request.failure()?.errorText));
  await page.route(/^https:\/\/fonts\./, route => route.fulfill({ contentType: "text/css", body: "" }));
  await page.route(url => url.pathname.startsWith("/api/"), route => {
    assert.equal(route.request().method(), "GET");
    return handler(route, new URL(route.request().url()));
  });
  await page.addInitScript(() => {
    const evidence = window.viewerEvents = { expired: 0, recheck: 0, created: [], revoked: [], aborted: [], prints: [] };
    window.addEventListener("enterflow:session-expired", () => evidence.expired++);
    window.addEventListener("enterflow:session-recheck", () => evidence.recheck++);
    const fetch = window.fetch.bind(window);
    window.fetch = (path, init) => {
      if (typeof path === "string" && path.startsWith("/api/")) {
        init.signal?.addEventListener("abort", () => evidence.aborted.push(path));
      }
      return fetch(path, init);
    };
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      evidence.created.push(url);
      return url;
    };
    URL.revokeObjectURL = url => {
      evidence.revoked.push(url);
      revoke(url);
    };
    window.print = () => evidence.prints.push(document.querySelectorAll("#document-viewer-print canvas").length);
  });
  await page.context().addCookies([{ url: base, name: "viewer_fixture", value: "authorized", httpOnly: true }]);
  try {
    await page.goto(base + fixturePath + query, { waitUntil: "commit", timeout: 30000 });
    await page.locator("main").waitFor({ state: "attached", timeout: 120000 });
  } catch (error) {
    throw new Error("Viewer fixture could not start: " + [...errors, ...failedRequests].join("\n"), { cause: error });
  }
  return { page, errors };
}

function send(route, contentType, body, filename) {
  return route.fulfill({
    contentType, body, headers: filename ? { "Content-Disposition": 'inline; filename="' + filename + '"' } : undefined,
  });
}

test("PDF worker, navigation, print, original download and file cleanup", async t => {
  let gets = 0;
  const { page, errors } = await open(t, async route => {
    gets++;
    assert.match(await route.request().headerValue("cookie"), /viewer_fixture=authorized/);
    return send(route, "application/pdf", pdf, "original.pdf");
  });
  const worker = page.waitForResponse(response => response.url().includes("pdf.worker") && response.ok());
  const trigger = page.getByRole("button", { name: "View PDF", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "View PDF" });
  await expect(dialog.getByRole("img", { name: "PDF page 1" })).toBeVisible();
  assert.equal(new URL((await worker).url()).origin, base);
  await dialog.getByLabel("Next PDF page").click();
  await expect(dialog.getByRole("img", { name: "PDF page 2" })).toBeVisible();
  await expect(dialog.getByText("Page 2 of 2")).toBeVisible();
  await dialog.getByLabel("Previous PDF page").click();
  await expect(dialog.getByRole("img", { name: "PDF page 1" })).toBeVisible();
  await dialog.getByLabel("Zoom in").click();
  await expect(dialog.getByText("125%")).toBeVisible();
  await dialog.getByRole("button", { name: "Fit width" }).click();
  await expect(dialog.getByText("100%")).toBeVisible();
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.viewerEvents.prints)).toEqual([2]);
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Download" }).click()]);
  assert.equal(download.suggestedFilename(), "original.pdf");
  assert.deepEqual(await readFile(await download.path()), pdf);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  assert.equal(gets, 1);
  const events = await page.evaluate(() => window.viewerEvents);
  assert.ok(events.created.length >= 1);
  assert.ok(events.created.every(url => events.revoked.includes(url)));
  assert.deepEqual(errors, []);
});

test("Mobile image, expanded view, keyboard trap and parent state", async t => {
  let gets = 0;
  const { page, errors } = await open(t, route => { gets++; return route.abort(); });
  await page.setViewportSize({ width: 390, height: 660 });
  await page.getByRole("textbox", { name: "Search records" }).fill("Edited search");
  await page.getByRole("button", { name: "Open parent details" }).click();
  const parent = page.getByRole("dialog", { name: "Parent details" });
  const nested = parent.getByRole("button", { name: "Nested image" });
  await nested.click();
  const dialog = page.getByRole("dialog", { name: "Nested image" });
  const renderedImage = dialog.getByRole("img", { name: "Nested image" });
  await expect(renderedImage).toBeVisible();
  await expect(dialog.getByLabel("Close preview")).toBeFocused();
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press("Tab");
    assert.ok(await dialog.evaluate(node => node.contains(document.activeElement)));
  }
  await dialog.getByLabel("Expand viewer").click();
  const bounds = await dialog.boundingBox();
  assert.ok(bounds.width >= 389 && bounds.height >= 659);
  await dialog.getByLabel("Zoom in").click();
  await expect(dialog.getByText("125%")).toBeVisible();
  const image = await renderedImage.boundingBox();
  assert.ok(Math.abs(image.width - image.height) < 1);
  await page.keyboard.press("Escape");
  await expect(parent).toBeVisible();
  await expect(nested).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Search records" })).toHaveValue("Edited search");
  assert.equal(await page.locator("details").evaluate(node => node.open), true);
  await page.getByRole("button", { name: "View image", exact: true }).click();
  await expect(page.getByText("100%", { exact: true })).toBeVisible();
  assert.equal(gets, 0);
  assert.deepEqual(errors, []);
});

test("Denied, expired, corrupt, missing and unsupported files", async t => {
  const { page } = await open(t, (route, url) => {
    if (url.pathname.endsWith("html")) return send(route, "text/html", "<script>window.executed = true</script>", "unsafe.html");
    if (url.pathname.endsWith("invalid")) return send(route, "image/png", "different content");
    if (url.pathname.endsWith("corrupt")) return send(route, "application/pdf", "%PDF-1.7\n-invalid content-");
    const status = url.pathname.endsWith("forbidden") ? 403 : url.pathname.endsWith("expired") ? 401 : 404;
    return route.fulfill({ status, json: { message: "private server details" } });
  });
  for (const [name, message] of [
    ["Missing", /not found in file storage/], ["Forbidden", /do not have permission/],
    ["Expired", /Your session expired/], ["Mismatch", /does not match its declared file type/],
    ["Corrupt", /PDF could not be read/],
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.getByRole("alert")).toContainText(message);
    await expect(dialog.locator("img,canvas")).toHaveCount(0);
    await dialog.getByLabel("Close preview").click();
  }
  const { expired, recheck } = await page.evaluate(() => window.viewerEvents);
  assert.equal(expired, 1);
  assert.equal(recheck, 1);
  await page.getByRole("button", { name: "Unsupported" }).click();
  const dialog = page.getByRole("dialog", { name: "Unsupported" });
  await expect(dialog.getByRole("status")).toContainText("unsafe.html");
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Download" }).click()]);
  assert.equal(download.suggestedFilename(), "unsafe.html");
  assert.equal(await page.evaluate(() => window.executed), undefined);
});

test("Closing while loading aborts the request and allows a separate preview", async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { page, errors } = await open(t, async route => {
    await gate;
    return send(route, "image/png", png, "delayed.png").catch(() => {});
  });
  try {
    await page.getByRole("button", { name: "Delayed" }).click();
    const dialog = page.getByRole("dialog", { name: "Delayed" });
    await expect(dialog.getByRole("status")).toContainText("Loading document");
    await dialog.getByLabel("Close preview").click();
    await expect.poll(() => page.evaluate(() => window.viewerEvents.aborted)).toContain("/api/fixture/delayed");
    release();
    await page.getByRole("button", { name: "View image", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("img", { name: "View image" })).toBeVisible();
    await expect(page.getByText("delayed.png")).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally {
    release();
  }
});

test("Client, Sales, Accounting, Warehouse and Production actions use the existing scoped routes in the viewer", async t => {
  const files = [];
  const { page, errors } = await open(t, (route, url) => {
    if (url.pathname.endsWith("/sketches")) return route.fulfill({ json: { success: true, data: [{
      id: "3", itemId: "2", productName: "Filter", status: "available", fileId: "3",
      originalFilename: "drawing.png", mimeType: "image/png",
    }] } });
    if (url.pathname.endsWith("/payment-proof-queue")) return route.fulfill({ json: { success: true, data: [{
      id: "5", companyName: "Client", verificationStatus: "verified", fileId: "3", submittedAmount: "100",
    }] } });
    files.push(url.pathname + url.search);
    return send(route, "image/png", png, "document.png");
  }, "?roles");
  let popups = 0;
  page.on("popup", () => popups++);
  for (const [section, name] of [
    ["Sales history", /View \/ Download archive/], ["Client history", /View \/ Download archive/],
    ["Client sketch", /View engineer sketch/], ["Sales sketch", /View engineer sketch/],
    ["Downpayment verification queue", /View payment proof/],
    ["Warehouse shipment", /View Drawing/], ["Production Job Order", /View Drawing/],
  ]) {
    const trigger = page.getByRole("region", { name: section }).getByRole("button", { name });
    await trigger.click();
    await expect(page.getByRole("dialog").locator("img")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
  assert.deepEqual(files, [
    "/api/documents/sales/purchase-order-files/3?purchaseOrderId=2",
    "/api/documents/client/purchase-order-files/3?purchaseOrderId=2",
    "/api/documents/client/orders/1/items/2/sketches/3",
    "/api/documents/sales/orders/1/items/2/sketches/3",
    "/api/documents/accounting/payment-files/3?paymentId=5",
    "/api/warehouse/shipments/1/items/2/sketches/3",
    "/api/production/job-orders/1/items/2/sketches/3",
  ]);
  assert.equal(popups, 0);
  assert.deepEqual(errors, []);
});

test("Operations receipt retries the same file without closing the drawer", async t => {
  const calls = [];
  const { page, errors } = await open(t, (route, url) => {
    if (!url.pathname.includes("/files/")) return route.fulfill({ json: { success: true, data: {
      id: "1", jobOrderId: "2", jo: "JO-1", client: "Fixture client", po: "PO-1",
      waybillId: null, waybill: null, methodId: "1", method: "Pickup", status: "pending",
      handedOffAt: null, dispatchDate: null, completionDate: null, completedAt: null, completedBy: null,
      itemSummary: null, quantity: null, receivedBy: null, driverName: null, driverPhone: null,
      vehiclePlate: null, trackingLink: null, deliveryAddress: null, dispatchedBy: null,
      invoiceReferences: [], events: [], items: [],
      documents: [{ id: "3", kind: "receipt", reference: "DR-1", filename: "receipt.png", mimeType: "image/png", available: true }],
    } } });
    calls.push(url.pathname);
    if (calls.length === 1) return route.fulfill({ status: 503, json: {} });
    return send(route, "image/png", png);
  }, "?operations");
  const drawer = page.getByRole("dialog", { name: "Delivery details" });
  const trigger = drawer.getByRole("button", { name: "View Delivery Receipt" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Delivery Receipt document" });
  await dialog.getByRole("button", { name: "Retry document" }).click();
  await expect(dialog.getByRole("img", { name: "receipt.png" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();
  await expect(trigger).toBeFocused();
  assert.deepEqual(calls, ["/api/operations/logistics/1/files/3", "/api/operations/logistics/1/files/3"]);
  assert.deepEqual(errors, []);
});
