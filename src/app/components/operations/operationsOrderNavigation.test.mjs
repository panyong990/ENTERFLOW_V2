import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { transformSync } from "esbuild";

const source = fs.readFileSync(
  new URL("./useOperationsOrderSection.ts", import.meta.url),
  "utf8"
);

const compiled = transformSync(source, {
  loader: "ts",
  format: "cjs"
}).code;

function harness(initialQuery, append = true) {
  const slots = [];
  const effects = [];
  const requests = [];
  const listeners = new Map();

  let cursor = 0;
  let dirty = true;
  let output;
  let query = initialQuery;
  let session = "operations-1";
  let enabled = true;
  let failPage = null;

  let dataset = Array.from(
    { length: 135 },
    (_, i) => ({ id: String(i + 1) })
  );

  const same = (a, b) =>
    a && b &&
    a.length === b.length &&
    a.every((value, i) => Object.is(value, b[i]));

  const react = {
    useState(initial) {
      const index = cursor++;

      if (!slots[index]) {
        slots[index] = {
          value: typeof initial === "function"
            ? initial()
            : initial
        };
      }

      return [
        slots[index].value,
        value => {
          slots[index].value =
            typeof value === "function"
              ? value(slots[index].value)
              : value;

          dirty = true;
        }
      ];
    },

    useRef(value) {
      const index = cursor++;

      return slots[index] ??=
        { current: value };
    },

    useCallback(fn, deps) {
      const index = cursor++;

      if (!same(slots[index]?.deps, deps)) {
        slots[index] = { fn, deps };
      }

      return slots[index].fn;
    },

    useEffect(fn, deps) {
      const index = cursor++;
      const previous = slots[index];

      if (!same(previous?.deps, deps)) {
        slots[index] = { deps };

        effects.push(() => {
          previous?.cleanup?.();
          slots[index].cleanup = fn();
        });
      }
    }
  };

  const eventTarget = {
    addEventListener(name, fn) {
      if (!listeners.has(name)) {
        listeners.set(name, new Set());
      }

      listeners.get(name).add(fn);
    },

    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    }
  };
  const documentTarget = { ...eventTarget, visibilityState: "visible" };

  const api = {
    async listOperationsOrderPage(params, signal) {
      requests.push({ ...params, signal });

      await Promise.resolve();

      if (signal.aborted) {
        throw new Error("Aborted");
      }

      if (params.page === failPage) {
        throw new Error("Simulated failure");
      }

      const filtered = params.q
        ? dataset.filter(row =>
            row.id.includes(params.q))
        : dataset;

      const size = params.pageSize ?? 10;

      const page = Math.min(
        params.page,
        Math.max(1, Math.ceil(filtered.length / size))
      );

      return {
        items: filtered.slice(
          (page - 1) * size,
          page * size
        ),
        total: filtered.length,
        page,
        pageSize: size
      };
    }
  };

  const module = { exports: {} };

  const loadModule = new Function(
    "require",
    "module",
    "exports",
    "window",
    "document",
    compiled
  );

  loadModule(
    name => {
      if (name === "react") return react;

      if (name === "../../api/operationsOrders") {
        return api;
      }

      if (name === "../useWarehouseRevalidation") {
        return {
          useWarehouseRevalidation(options) {
            const latest = react.useRef(options);
            latest.current = options;

            react.useEffect(() => {
              if (!options.enabled) return;

              const refresh = () => {
                if (documentTarget.visibilityState !== "visible") return;
                void latest.current.refresh(
                  new AbortController().signal,
                  {
                    canApply: () => documentTarget.visibilityState === "visible",
                    commit: apply => {
                      if (documentTarget.visibilityState !== "visible") return false;
                      apply();
                      return true;
                    }
                  }
                );
              };

              eventTarget.addEventListener("focus", refresh);
              eventTarget.addEventListener("visibilitychange", refresh);

              return () => {
                eventTarget.removeEventListener("focus", refresh);
                eventTarget.removeEventListener("visibilitychange", refresh);
              };
            }, [options.enabled, options.scopeKey]);

            return { request: () => Promise.resolve(false) };
          }
        };
      }

      throw new Error("Unexpected import: " + name);
    },
    module,
    module.exports,
    eventTarget,
    documentTarget
  );

  const hook = module.exports.useOperationsOrderSection;

  function render() {
    cursor = 0;
    dirty = false;

    output = hook(session, query, append, enabled);

    while (effects.length) {
      effects.shift()();
    }
  }

  async function settle() {
    let quiet = 0;

    for (let i = 0; i < 200; i++) {
      if (dirty) {
        render();
        quiet = 0;
      } else {
        quiet++;
      }

      await Promise.resolve();

      if (quiet >= 20 && !dirty) return output;
    }

    throw new Error("Hook did not settle");
  }

  return {
    requests,
    settle,

    get state() {
      return output;
    },

    focus() {
      for (const fn of listeners.get("focus") ?? []) {
        fn();
      }
    },

    visibility() {
      for (
        const fn of listeners.get("visibilitychange") ?? []
      ) {
        fn();
      }
    },

    fail(page) {
      failPage = page;
    },

    setQuery(next) {
      query = next;
      dirty = true;
    },

    setSession(next) {
      session = next;
      dirty = true;
    },

    setDataset(rows) {
      dataset = rows;
    },

    disable() {
      enabled = false;
      dirty = true;
    },

    cleanup() {
      for (const slot of slots) {
        slot?.cleanup?.();
      }
    }
  };
}

const pipeline = {
  section: "inquiry",
  pageSize: 10,
  q: ""
};

test("Initial pipeline loads ten records with full server total", async () => {
  const h = harness(pipeline);
  await h.settle();

  assert.equal(h.state.rows.length, 10);
  assert.equal(h.state.total, 135);
  assert.equal(h.state.hasMore, true);
  assert.equal(h.requests.length, 1);

  h.cleanup();
});

test("Load more appends records and blocks duplicate requests", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  h.state.loadMore();

  await h.settle();

  assert.equal(h.state.rows.length, 20);
  assert.equal(h.state.page, 2);
  assert.equal(h.requests.length, 2);

  assert.equal(
    new Set(h.state.rows.map(row => row.id)).size,
    20
  );

  h.cleanup();
});

test("Focus revalidates all loaded pages and coalesces simultaneous events", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  await h.settle();

  const before = h.requests.length;

  h.focus();
  h.visibility();

  await h.settle();

  assert.equal(h.state.rows.length, 20);
  assert.equal(h.state.page, 2);

  assert.deepEqual(
    h.requests.slice(before).map(r => r.page),
    [1, 2]
  );

  h.cleanup();
});

test("Revalidation removes records no longer belonging to the section", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  await h.settle();

  h.setDataset(
    Array.from(
      { length: 134 },
      (_, i) => ({ id: String(i + 2) })
    )
  );

  h.focus();
  await h.settle();

  assert.equal(h.state.total, 134);
  assert.equal(h.state.rows.length, 20);

  assert.ok(
    h.state.rows.every(row => row.id !== "1")
  );

  h.cleanup();
});

test("Automatic refresh preserves the page and failed append still has contextual Retry", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.fail(2);
  h.state.loadMore();

  await h.settle();

  assert.ok(h.state.error);
  assert.equal(h.state.rows.length, 10);
  assert.equal(h.state.page, 1);

  const before = h.requests.length;

  h.focus();
  await h.settle();

  assert.equal(h.requests.length, before + 1);
  assert.equal(h.requests.at(-1).page, 1);
  assert.equal(h.state.rows.length, 10);
  assert.equal(h.state.error, undefined);

  h.fail(2);
  h.state.loadMore();
  await h.settle();

  assert.ok(h.state.error);
  assert.equal(h.state.rows.length, 10);

  h.fail(null);
  h.state.retry();

  await h.settle();

  assert.equal(h.requests.at(-1).page, 2);
  assert.equal(h.state.rows.length, 20);
  assert.equal(h.state.error, undefined);

  h.cleanup();
});

test("Failed revalidation retains loaded records and retries all loaded pages", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  await h.settle();

  h.fail(2);
  h.focus();

  await h.settle();

  assert.ok(h.state.error);
  assert.equal(h.state.rows.length, 20);

  h.fail(null);

  const before = h.requests.length;

  h.state.retry();
  await h.settle();

  assert.deepEqual(
    h.requests.slice(before).map(r => r.page),
    [1, 2]
  );

  assert.equal(h.state.rows.length, 20);
  assert.equal(h.state.error, undefined);

  h.cleanup();
});

test("Job Orders retain selected page on focus", async () => {
  const h = harness(
    { ...pipeline, section: "jobs" },
    false
  );

  await h.settle();

  h.state.goToPage(5);
  await h.settle();

  assert.equal(h.state.page, 5);
  assert.equal(h.state.rows[0].id, "41");

  h.focus();
  await h.settle();

  assert.equal(h.requests.at(-1).page, 5);
  assert.equal(h.state.page, 5);
  assert.equal(h.state.rows[0].id, "41");

  h.cleanup();
});

test("Job Orders clamp page when server total decreases", async () => {
  const h = harness(
    { ...pipeline, section: "jobs" },
    false
  );

  await h.settle();

  h.state.goToPage(10);
  await h.settle();

  h.setDataset(
    Array.from(
      { length: 23 },
      (_, i) => ({ id: String(i + 1) })
    )
  );

  h.focus();
  await h.settle();

  assert.equal(h.state.page, 3);
  assert.equal(h.state.total, 23);
  assert.equal(h.state.rows.length, 3);

  h.cleanup();
});

test("Search changes reset pagination and use filtered server totals", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  await h.settle();

  h.setQuery({ ...pipeline, q: "135" });
  await h.settle();

  assert.equal(h.state.page, 1);
  assert.equal(h.state.total, 1);

  assert.deepEqual(
    h.state.rows.map(row => row.id),
    ["135"]
  );

  h.cleanup();
});

test("Session changes reset previously loaded records", async () => {
  const h = harness(pipeline);
  await h.settle();

  h.state.loadMore();
  await h.settle();

  h.setSession("operations-2");
  await h.settle();

  assert.equal(h.state.page, 1);
  assert.equal(h.state.rows.length, 10);

  h.cleanup();
});

test("Independent sections do not reset one another", async () => {
  const a = harness(pipeline);

  const b = harness(
    { ...pipeline, section: "quotation" }
  );

  const jobs = harness(
    { ...pipeline, section: "jobs" },
    false
  );

  await Promise.all([
    a.settle(), b.settle(), jobs.settle()
  ]);

  a.state.loadMore();
  await a.settle();

  jobs.state.goToPage(4);
  await jobs.settle();

  assert.equal(a.state.page, 2);
  assert.equal(b.state.page, 1);
  assert.equal(jobs.state.page, 4);
  assert.equal(b.requests.length, 1);

  a.cleanup();
  b.cleanup();
  jobs.cleanup();
});

test("Disabled section makes no additional requests", async () => {
  const h = harness(pipeline);
  await h.settle();

  const before = h.requests.length;

  h.disable();
  await h.settle();

  h.focus();
  await h.settle();

  assert.equal(h.requests.length, before);
  assert.equal(h.state.rows.length, 0);

  h.cleanup();
});

test("Pipeline can retrieve more than one hundred records", async () => {
  const h = harness(pipeline);
  await h.settle();

  while (h.state.hasMore) {
    h.state.loadMore();
    await h.settle();
  }

  assert.equal(h.state.rows.length, 135);
  assert.equal(h.state.page, 14);
  assert.equal(h.requests.length, 14);

  assert.equal(
    new Set(h.state.rows.map(row => row.id)).size,
    135
  );

  h.state.loadMore();
  await h.settle();

  assert.equal(h.requests.length, 14);

  h.cleanup();
});
