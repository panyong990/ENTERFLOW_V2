import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";

test("Production and Operations mount the authorized Calendar and navigate to their respective floors", async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React, { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { Sidebar } from "./src/app/components/Sidebar.tsx";
        import { RealRoleWorkspace } from "./src/app/components/RealRoleWorkspace.tsx";
        import { isAllowedWorkspaceRoute } from "./src/app/role-access.js";
        import { enableRealRequests } from "./src/app/api/client.ts";

        enableRealRequests(true);

        const role = new URLSearchParams(location.search).get("role");

        function App() {
          const [route, setRoute] = useState("dashboard");
          const navigate = next => {
            if (isAllowedWorkspaceRoute(role, next)) setRoute(next);
          };

          return <>
            <Sidebar
              role={role}
              active={route}
              onNavigate={navigate}
              onLogout={() => {}}
              userName="Offline fixture"
            />
            <RealRoleWorkspace
              role={role}
              route={route}
              onNavigate={navigate}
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
    jsx: "automatic",
    loader: {
      ".css": "empty",
      ".png": "dataurl",
      ".svg": "dataurl",
      ".jpg": "dataurl"
    },
    define: { "import.meta.env.DEV": "true" },
    plugins: [{
      name: "calendar-isolation",
      setup(b) {
        b.onResolve({ filter: /\?url$/ }, args => ({
          path: args.path,
          namespace: "fixture-url"
        }));

        b.onLoad({ filter: /.*/, namespace: "fixture-url" }, () => ({
          loader: "js",
          contents: 'export default "/unused-worker.mjs";'
        }));
        b.onResolve({ filter: /\/store\/session$/ }, args => ({
          path: args.path, namespace: "session-fixture"
        }));

        b.onLoad({ filter: /.*/, namespace: "session-fixture" }, () => ({
          loader: "js",
          contents: `
            export const useSession = () => ({
              mode: "real",
              role: new URLSearchParams(location.search).get("role"),
              userId: "9"
            });
          `
        }));

        b.onResolve({ filter: /^\.\// }, args => {
          const importer = args.importer.split(String.fromCharCode(92)).join("/");

          if (!importer.endsWith("/RealRoleWorkspace.tsx")) return;

          const name = args.path.slice(2);

          if (["ProductionCalendar", "WorkspaceLoading"].includes(name)) return;

          return { path: name, namespace: "workspace-fixture" };
        });

        b.onLoad({ filter: /.*/, namespace: "workspace-fixture" }, args => ({
          loader: "js",
          contents: (args.path === "Logistics"
            ? ["Logistics", "LogisticsActiveJobs", "OperationsLogistics"]
            : [args.path]
          ).map(name =>
            `export const ${name} = () => "Destination: ${name}";`
          ).join("\n")
        }));
      }
    }]
  });

  const server = createServer((req, res) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:"
    );

    if (req.url === "/fixture.js") {
      res.setHeader("Content-Type", "application/javascript");
      return res.end(bundle.outputFiles[0].text);
    }

    res.setHeader("Content-Type", "text/html");
    res.end('<div id="root"></div><script src="/fixture.js"></script>');
  });

  let browser;

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true });

    const today = new Date(Date.now() + 8 * 3600000)
      .toISOString().slice(0, 10);

    const job = {
      id: "1",
      reference: "JO-OPS004",
      clientName: "Synthetic test client",
      productSummary: "Recorded filter",
      firstItemName: "Recorded filter",
      itemCount: 1,
      quantity: "6",
      productionDueDate: today,
      completedAt: null,
      status: "prepared",
      paused: false,
      manualHold: false,
      rush: false,
      currentStageLabel: "Molding"
    };

    for (const role of ["production", "operations"]) {
      const context = await browser.newContext({
        serviceWorkers: "block",
        viewport: { width: 1440, height: 1000 }
      });

      const calls = [];
      const blocked = [];
      const errors = [];

      try {
        await context.route("**/*", async route => {
          const request = route.request();
          const url = new URL(request.url());

          if (url.origin !== base || request.method() !== "GET") {
            blocked.push(request.method() + " " + url.pathname);
            return route.abort();
          }

          if (url.pathname === "/api/production/job-orders") {
            calls.push(url.pathname);

            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                success: true,
                data: {
                  items: [job],
                  total: 1,
                  page: 1,
                  pageSize: Number(url.searchParams.get("pageSize") || 100)
                }
              })
            });
          }

          if (["/", "/fixture.js", "/favicon.ico"].includes(url.pathname)) {
            return route.continue();
          }

          blocked.push(url.pathname);
          return route.abort();
        });

        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));

        await page.goto(base + "?role=" + role);

        await page.getByText("Calendar", { exact: true }).click();

        await page.getByRole("heading", {
          name: "Production Calendar",
          exact: true
        }).waitFor();

        await page.getByRole("button", {
          name: /JO-OPS004/
        }).first().click();

        const dialog = page.getByRole("dialog");
        await dialog.waitFor();

        await dialog.getByRole("button", {
          name: "Open Production Floor"
        }).click();

        const destination = role === "operations"
          ? "OperationsProductionFloor"
          : "ProductionFloor";

        await page.getByText(
          "Destination: " + destination,
          { exact: true }
        ).waitFor();

        assert.ok(calls.length > 0);
        assert.deepEqual(blocked, []);
        assert.deepEqual(errors, []);

        console.log("PASS: " + role + " mounted Calendar and correct floor navigation");
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});