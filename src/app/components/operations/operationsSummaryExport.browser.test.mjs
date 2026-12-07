import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";

test("Operations report downloads the authorized CSV and blocks unavailable snapshots", async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React, { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { OperationsSummaryExport } from "./src/app/components/operations/OperationsSummaryExport.tsx";

        const data = {
          metrics: {
            activeOrders: 12,
            productionJobs: 5,
            inventoryAlerts: 3,
            activeDeliveries: 2,
            revenue: 999999
          },
          inventory: {
            complete: false,
            unverifiedItems: 4
          },
          issues: {
            openComplete: true,
            resolvedComplete: false
          }
        };

        function App() {
          const [state, setState] = useState("ready");

          return <>
            <button onClick={() => setState("loading")}>Simulate loading</button>
            <button onClick={() => setState("error")}>Simulate error</button>
            <button onClick={() => setState("missing")}>Simulate missing</button>
            <button onClick={() => setState("ready")}>Restore data</button>

            <OperationsSummaryExport
              data={state === "missing" ? undefined : data}
              disabled={state === "loading" || state === "error"}
            />
          </>;
        }

        createRoot(document.getElementById("root")).render(<App />);
      `,
      resolveDir: process.cwd(),
      loader: "tsx"
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic"
  });

  const server = createServer((req, res) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; connect-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"
    );

    if (req.method !== "GET") {
      res.writeHead(405);
      return res.end();
    }

    if (req.url === "/fixture.js") {
      res.setHeader("Content-Type", "application/javascript");
      return res.end(bundle.outputFiles[0].text);
    }

    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      return res.end('<div id="root"></div><script src="/fixture.js"></script>');
    }

    res.writeHead(404);
    res.end();
  });

  let browser;

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const base = `http://127.0.0.1:${server.address().port}`;

    browser = await chromium.launch({ headless: true });

    const context = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: "block"
    });

    const blocked = [];
    const errors = [];

    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());

      if (
        url.origin === base &&
        request.method() === "GET" &&
        ["/", "/fixture.js", "/favicon.ico"].includes(url.pathname)
      ) {
        return route.continue();
      }

      blocked.push(request.method() + " " + url.pathname);
      return route.abort();
    });

    const page = await context.newPage();

    page.on("pageerror", error => errors.push(error.message));

    await page.goto(base);

    const button = page.getByRole("button", {
      name: "Export Operational Summary (CSV)",
      exact: true
    });

    await button.waitFor();

    assert.equal(await button.isEnabled(), true);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button.click()
    ]);

    assert.match(
      download.suggestedFilename(),
      /^operations-summary-\d{4}-\d{2}-\d{2}\.csv$/
    );

    assert.equal(await download.failure(), null);

    const csv = await readFile(await download.path(), "utf8");

    for (const row of [
      '"Active orders","12"',
      '"Production job orders","5"',
      '"Inventory alerts","3"',
      '"Active deliveries","2"',
      '"Inventory coverage","Partial"',
      '"Unverified inventory items","4"',
      '"Open issue coverage","Complete"',
      '"Recently resolved issue coverage","Partial"'
    ]) {
      assert.ok(csv.includes(row), row);
    }

    assert.ok(!csv.includes("999999"));

    console.log("PASS: actual CSV file downloaded");
    console.log("PASS: operational values and coverage verified");
    console.log("PASS: unrelated financial data excluded");

    for (const state of ["loading", "error", "missing"]) {
      await page.getByRole("button", {
        name: "Simulate " + state
      }).click();

      assert.equal(await button.isDisabled(), true);

      console.log("PASS: export disabled during " + state);
    }

    await page.getByRole("button", {
      name: "Restore data"
    }).click();

    assert.equal(await button.isEnabled(), true);

    console.log("PASS: export recovers when data becomes available");

    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);

    console.log("PASS: no external or API requests");

    await context.close();
  } finally {
    await browser?.close();
    if (server.listening) {
      await new Promise(resolve => server.close(resolve));
    }
  }
});