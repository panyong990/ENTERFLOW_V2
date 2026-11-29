import test from "node:test";
import assert from "node:assert/strict";
import {
  startProductionAutoRefresh,
  PRODUCTION_REFRESH_MS
} from "./productionAutoRefresh.js";

test("Production refresh runs every ten seconds and on tab return", () => {
  const browser = new EventTarget();
  const page = new EventTarget();
  page.visibilityState = "visible";

  let tick;
  let cleared = false;
  let calls = 0;

  browser.setInterval = (callback, delay) => {
    assert.equal(delay, 10000);
    tick = callback;
    return 1;
  };

  browser.clearInterval = id => {
    assert.equal(id, 1);
    cleared = true;
  };

  assert.equal(PRODUCTION_REFRESH_MS, 10000);

  const stop = startProductionAutoRefresh(
    () => calls++, browser, page
  );

  tick();
  assert.equal(calls, 1);

  page.visibilityState = "hidden";
  tick();
  assert.equal(calls, 1);

  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("focus"));
  assert.equal(calls, 3);

  stop();
  assert.equal(cleared, true);

  browser.dispatchEvent(new Event("focus"));
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 3);
});
