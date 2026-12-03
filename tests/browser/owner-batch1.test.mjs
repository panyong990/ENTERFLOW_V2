import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import test from "node:test";
import { chromium, expect } from "@playwright/test";

const buildDirectory = process.env.ENTERFLOW_OWNER_TEST_BUILD;
const origin = "http://enterflow.fixture";
const contentTypes = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2",
};

test("Owner workspace renders the production build with isolated API fixtures", { skip: !buildDirectory }, async () => {
  const assets = resolve(buildDirectory);
  const browser = await chromium.launch({ channel: process.env.ENTERFLOW_OWNER_TEST_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
    page.setDefaultTimeout(8000);
    const requests = [];
    let roleCode = "owner";
    let clientError = 403;
    let employeesAvailable = true;
    const companyId = "9007199254740993";
    const companyFixture = {
      id: companyId, companyName: "Example Company", industry: "Manufacturing", contactPerson: "Example Contact",
      email: "contact@example.invalid", createdAt: "2026-12-01", status: "active", totalOrders: 5, activeJobs: 2,
    };
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const { pathname, searchParams } = url;
      if (!pathname.startsWith("/api/")) {
        const name = pathname === "/" ? "/index.html" : pathname;
        const body = await readFile(resolve(assets, name.slice(1)));
        return route.fulfill({ contentType: contentTypes[extname(name)], body });
      }

      requests.push({ path: pathname, method: request.method(), params: Object.fromEntries(searchParams) });
      const ok = data => route.fulfill({ json: { success: true, data } });
      const failure = (status, message) => route.fulfill({ status, json: { success: false, message } });
      if (request.method() !== "GET") return failure(405, "Read-only fixture");
      if (pathname === "/api/auth/me") return ok({
        userId: "1", roleCode, accountType: "employee", displayName: "Synthetic Employee", mustChangePassword: false,
      });
      if (pathname === "/api/owner/dashboard") return ok({
        pendingInquiries: 2, quotationsSent: 3, purchaseOrdersReceived: 4, verifiedRevenue: "215228.56",
        monthlyVerifiedRevenue: [{ month: "2026-12", amount: "215228.56" }],
      });
      if (pathname === "/api/owner/employees") {
        if (!employeesAvailable) return failure(503, "Employee directory is temporarily unavailable.");
        const page = Number(searchParams.get("page"));
        const q = searchParams.get("q");
        const total = q ? 0 : 12;
        return ok({
          total, page, pageSize: 5, summary: { total: 42, active: 38, departments: ["Production"] },
          items: Array.from({ length: Math.max(0, Math.min(5, total - (page - 1) * 5)) }, (_, index) => {
            const number = (page - 1) * 5 + index + 1;
            return {
              id: String(number), employeeId: `EMP-${number}`, name: `Example Employee ${number}`,
              department: "Production", jobTitle: "Production Manager", roleCode: "production",
              active: true, email: "employee@example.invalid", phone: null,
            };
          }),
        });
      }
      if (pathname === "/api/owner/clients") {
        if (clientError) return failure(clientError, clientError === 403
          ? "You do not have permission to perform this action."
          : "Owner client records are temporarily unavailable.");
        const empty = searchParams.get("q") === "no match";
        const page = empty ? 1 : Number(searchParams.get("page"));
        const items = empty ? [] : page === 1 ? [companyFixture] : [{
          ...companyFixture, id: "2", companyName: "Second Company", totalOrders: 0, activeJobs: 0
        }];
        return ok({ items, total: empty ? 0 : 2, page, pageSize: 1,
          summary: { total: 42, active: 33, inactive: 9, activeJobs: 24 } });
      }
      if (pathname === `/api/owner/clients/${companyId}`) {
        return ok({ ...companyFixture, industry: null, phone: null, addressLine1: null, joinedOn: null,
          lastOrderAt: "2026-12-02T18:00:00Z", paymentTermLabel: "30-Day Terms" });
      }
      const inquiryPath = `/api/owner/clients/${companyId}/inquiries`;
      if (pathname === inquiryPath) {
        const q = searchParams.get("q");
        if (q === "temporary error") return failure(503, "Owner client records are temporarily unavailable.");
        const page = Number(searchParams.get("page"));
        const inquiries = [
          { id: "42", reference: "INQ-042", status: "ready_for_dispatch", submittedAt: "2026-12-02T18:00:00Z",
            productCount: 2, businessPurchaseOrderReference: "PO-071", purchaseOrderCount: 2 },
          { id: "41", reference: "INQ-041", status: "delivered", submittedAt: "2026-12-02T15:59:59Z",
            productCount: 1, businessPurchaseOrderReference: "PO-070", purchaseOrderCount: 1 },
        ];
        const matched = q === "no match" ? [] : q === "PO-070" ? [inquiries[1]] : inquiries;
        return ok({ items: matched.slice(page - 1, page), total: matched.length, page, pageSize: 1 });
      }
      if (pathname.startsWith(`${inquiryPath}/42/records/`)) {
        const records = {
          products: [{ id: "1", name: "Air Filter", type: "Panel", quantity: "2", od1: "115", media: "Microglass" },
            { id: "2", name: "Oil Filter", quantity: "1" }],
          quotations: [{ id: "2", reference: "QT-029-R02", revisionNumber: 2, isCurrent: true, status: "accepted", issuedOn: "2026-12-03" },
            { id: "1", reference: "QT-029-R01", revisionNumber: 1, isCurrent: false, status: "sent", sentAt: "2026-12-02T18:00:00Z" }],
          "purchase-orders": [{ id: "72", reference: "PO-072", quotationReference: "QT-029-R02", receivedOn: "2026-12-03", reviewStatus: "validated" },
            { id: "71", reference: "PO-071", quotationReference: "QT-029-R01", receivedOn: "2026-12-02", reviewStatus: "rejected" }],
          "job-orders": [{ id: "5001", reference: "JO-2026-5001", purchaseOrderId: "72", purchaseOrderReference: "PO-072" },
            { id: "5002", reference: "JO-2026-5002", purchaseOrderId: "71", purchaseOrderReference: "PO-071" }],
        };
        const items = records[pathname.split("/").at(-1)];
        return ok({ items, total: items.length, page: 1, pageSize: 10 });
      }
      if (pathname === "/api/sales/clients" && roleCode === "sales") {
        return ok({ items: [companyFixture], total: 1, page: 1, pageSize: 25 });
      }
      if (pathname === `/api/sales/clients/${companyId}` && roleCode === "sales") return ok(companyFixture);
      if (pathname === "/api/phase2/notifications") return ok({ items: [], total: 0, page: 1, pageSize: 100 });
      if (pathname === "/api/inventory") return ok({ materials: [], finishedGoods: [] });
      if (pathname === "/api/sales/inquiry-rejections") return ok({ items: [], total: 0, page: 1, pageSize: 25 });
      return failure(404, "Fixture route unavailable");
    });

    async function openPage(name, mobile = false) {
      if (mobile) await page.getByRole("button", { name: "Open navigation" }).click();
      await page.getByRole("button", { name, exact: true }).click();
    }

    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "CEO Analytics", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Rejected Inquiries" })).toHaveCount(0);
    await expect(page.getByText("₱215,228.56", { exact: true })).toBeVisible();
    await expect(page.getByText("Verified Collections", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Reporting Period: Unavailable/ })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(8);
    await page.getByRole("tab", { name: "Revenue", exact: true }).click();
    await expect(page.getByText("Live reporting data is unavailable from the authenticated APIs.").first()).toBeVisible();

    await openPage("Employee Directory");
    const summary = page.getByRole("region", { name: "Workforce summary" });
    await expect(summary.getByText("42", { exact: true })).toBeVisible();
    await expect(summary.getByText("38", { exact: true })).toBeVisible();
    await expect(page.getByText("12 matching employees", { exact: true })).toBeVisible();
    await expect(page.getByText("Showing 1–5 of 12 employees")).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Showing 6–10 of 12 employees")).toBeVisible();
    await page.getByText("Example Employee 6", { exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Employee details" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button")).toHaveCount(1);
    await drawer.getByRole("button", { name: "Close employee details" }).click();
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByLabel("Filter by department").selectOption("Production");
    await page.getByLabel("Filter by role").selectOption("production");
    await page.getByLabel("Filter by employment status").selectOption("active");
    await page.getByRole("button", { name: "Apply Filters" }).click();
    await page.getByRole("textbox", { name: "Search employees" }).fill("no match");
    await expect(page.getByText("No employees match the current search and filters.")).toBeVisible();
    await expect(summary.getByText("42", { exact: true })).toBeVisible();
    assert.ok(requests.some(({ path, params }) => path === "/api/owner/employees" &&
      params.q === "no match" && params.department === "Production" && params.role === "production" &&
      params.status === "active" && params.page === "1"));
    employeesAvailable = false;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Employee directory is temporarily unavailable.");
    await expect(page.getByText("Showing 0 employees")).toHaveCount(0);
    await expect(summary.getByText("0", { exact: true })).toHaveCount(0);

    await openPage("Client Management");
    await expect(page.getByRole("alert")).toContainText("You do not have permission to perform this action.");
    await expect(page.getByText("Showing 0 results")).toHaveCount(0);
    const clientSummary = page.getByRole("region", { name: "Client directory summary" });
    await expect(clientSummary.getByText("—", { exact: true })).toHaveCount(4);
    clientError = null;
    await page.getByRole("button", { name: "Refresh records" }).click();
    const company = page.getByRole("row", { name: "View Example Company details" });
    for (const value of ["42", "33", "9", "24"]) await expect(clientSummary.getByText(value, { exact: true })).toBeVisible();
    for (const value of ["5", "2"]) await expect(company.getByRole("cell", { name: value, exact: true })).toBeVisible();
    await expect(company.getByText(`Client ID ${companyId}`)).toBeVisible();
    await company.click();
    const profile = page.getByRole("dialog", { name: "Example Company details" });
    await expect(profile.getByText("Not specified").first()).toBeVisible();
    await expect(profile.getByText("30-Day Terms")).toBeVisible();
    await expect(profile.getByText("Default Payment Terms")).toBeVisible();
    await expect(profile.getByText("Latest Inquiry")).toBeVisible();
    await expect(profile.getByText(/Dec 3, 2026.*2:00 AM/)).toBeVisible();
    await expect(profile.getByText(/Client since/)).toHaveCount(0);
    await expect(profile.getByRole("button", { name: /edit|save|deactivate|delete/i })).toHaveCount(0);
    await profile.getByRole("button", { name: "Transactions & Orders", exact: true }).click();
    const history = profile.getByRole("region", { name: "Client order history" });
    const transaction = history.locator("details").filter({ has: page.getByText("INQ-042", { exact: true }) }).first();
    const header = transaction.locator(":scope > summary");
    await expect(header).toContainText("INQ-042");
    await expect(header).toContainText("2 product lines");
    await expect(header).toContainText(/Dec 3, 2026.*2:00 AM/);
    await expect(header).not.toContainText("PO-071");
    assert.ok(!requests.some(({ path }) => path.includes("/records/")));
    await header.click();
    await expect(transaction.getByText("Business PO PO-071")).toBeVisible();
    for (const section of ["Products", "Quotation revisions", "PO submissions", "Job Orders"]) {
      await transaction.locator("summary").filter({ hasText: new RegExp(`^${section}$`) }).click();
    }
    await expect(transaction.getByText("Air Filter", { exact: true })).toBeVisible();
    await expect(transaction.getByText("Oil Filter", { exact: true })).toBeVisible();
    await expect(transaction.getByText("Revision 1 · Past revision")).toBeVisible();
    await expect(transaction.getByText("Revision 2 · Current revision")).toBeVisible();
    await expect(transaction.getByText("QT-029-R01", { exact: true })).toBeVisible();
    await expect(transaction.getByText("PO-072", { exact: true })).toBeVisible();
    await expect(transaction.locator("li").filter({ hasText: "JO-2026-5001" }).getByText("Source PO submission PO-072")).toBeVisible();
    await expect(transaction.locator("li").filter({ hasText: "JO-2026-5002" }).getByText("Source PO submission PO-071")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(transaction.getByText("JO-2026-5002")).toBeVisible();
    assert.ok(await profile.evaluate(drawer => drawer.scrollWidth <= drawer.clientWidth), "Narrow drawer has no horizontal overflow");
    await page.setViewportSize({ width: 1600, height: 950 });
    await history.getByRole("button", { name: "Next", exact: true }).click();
    await expect(history.getByText("Showing 2–2 of 2 inquiries")).toBeVisible();
    await expect(history.getByText(/Dec 2, 2026.*11:59 PM/)).toBeVisible();
    await history.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(header).toBeVisible();
    const search = history.getByRole("searchbox", { name: "Search transactions or orders" });
    await search.fill("PO-070");
    await history.getByRole("button", { name: "Search", exact: true }).click();
    await expect(history.getByText("INQ-041", { exact: true })).toBeVisible();
    await expect(history.getByText("Showing 1–1 of 1 inquiries")).toBeVisible();
    await search.fill("no match");
    await search.press("Enter");
    await expect(history.getByText("No inquiries match your search.")).toBeVisible();
    await search.fill("temporary error");
    await search.press("Enter");
    await expect(history.getByRole("alert")).toContainText("temporarily unavailable");
    await profile.getByRole("button", { name: "Close", exact: true }).click();
    await expect(profile).toHaveCount(0);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const secondCompany = page.getByRole("row", { name: "View Second Company details" });
    await expect(secondCompany.getByRole("cell", { name: "0", exact: true })).toHaveCount(2);
    await page.getByLabel(/^Status/).selectOption("active");
    await page.getByLabel(/^Sort/).selectOption("id-desc");
    await page.getByPlaceholder(/Search by client name/).fill("no match");
    await expect(page.getByText("Showing 0 results")).toBeVisible();
    await expect(page.getByText("No clients match the current search and filters.")).toBeVisible();
    await expect(clientSummary.getByText("42", { exact: true })).toBeVisible();
    await expect.poll(() => requests.some(({ path, params }) => path === "/api/owner/clients" &&
      params.q === "no match" && params.status === "active" && params.sort === "id-desc" && params.page === "1")).toBe(true);
    clientError = 503;
    await page.getByPlaceholder(/Search by client name/).fill("updated");
    await expect(page.getByRole("alert")).toContainText("Owner client records are temporarily unavailable.");
    await expect(clientSummary.getByText("—", { exact: true })).toHaveCount(4);
    await expect(page.getByText("Showing 0 results")).toHaveCount(0);
    clientError = null;
    assert.ok(!requests.some(({ path }) => path.startsWith("/api/sales/clients")));

    await openPage("Settings");
    const saveButtons = page.getByRole("button", { name: "Save unavailable" });
    await expect(saveButtons).toHaveCount(2);
    for (const button of await saveButtons.all()) await expect(button).toBeDisabled();
    await expect(page.getByRole("switch", { name: "Email Alerts" })).toBeDisabled();
    for (const checkbox of await page.getByRole("checkbox").all()) await expect(checkbox).toBeDisabled();
    await page.getByRole("button", { name: /Notifications/ }).click();
    await expect(page.getByText("In-app Notifications", { exact: false }).or(page.getByText("No notifications", { exact: false })).first()).toBeVisible();
    await page.getByRole("button", { name: /View all/ }).click();
    await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();

    for (const width of [1600, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const headings = {
        Analytics: "CEO Analytics", "Client Management": "Client Management",
        "Employee Directory": "Employee Directory", Settings: "Company Settings",
      };
      const offsets = [];
      for (const [destination, heading] of Object.entries(headings)) {
        await openPage(destination, width < 768);
        const title = page.getByRole("heading", { name: heading, exact: true });
        await expect(title).toBeVisible();
        offsets.push((await title.boundingBox()).x);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${destination} at ${width}px`);
        if (width < 768 && (destination === "Employee Directory" || destination === "Client Management")) {
          const scrolls = await page.getByRole("table").evaluate(table => {
            const container = table.parentElement;
            return getComputedStyle(container).overflowX === "auto" && container.scrollWidth > container.clientWidth;
          });
          assert.ok(scrolls, `${destination} table scrolls within the workspace`);
        }
      }
      assert.ok(offsets.every(offset => offset === offsets[0]), `Owner headings align at ${width}px: ${offsets}`);
    }
    assert.ok(!requests.some(({ path }) => path === "/api/sales/inquiry-rejections"));
    roleCode = "operations";
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Operations Dashboard", exact: true })).toBeVisible();
    await openPage("Rejected Inquiries");
    await expect(page.getByRole("heading", { name: "Rejected Inquiries", exact: true })).toBeVisible();
    await expect(page.getByText("No rejected inquiries.", { exact: true })).toBeVisible();
    const beforeSales = requests.length;
    roleCode = "sales";
    await page.reload();
    await openPage("Client Management");
    await company.click();
    await expect.poll(() => requests.slice(beforeSales).some(({ path }) => path === `/api/sales/clients/${companyId}`)).toBe(true);
    assert.ok(requests.slice(beforeSales).some(({ path }) => path === "/api/sales/clients"));
    assert.ok(!requests.slice(beforeSales).some(({ path }) => path.startsWith("/api/owner/clients")));
    assert.ok(requests.some(({ path }) => path === "/api/phase2/notifications"));
    assert.ok(requests.every(({ method }) => method === "GET"));
  } finally {
    await browser.close();
  }
});
