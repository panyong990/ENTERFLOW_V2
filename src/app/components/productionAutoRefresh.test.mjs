import test from "node:test";
import assert from "node:assert/strict";
import {
  startProductionAutoRefresh,
  PRODUCTION_REFRESH_MS,
  PRODUCTION_MIN_INTERVAL_MS,
  PRODUCTION_AUTO_REFRESH_OPTIONS
} from "./productionAutoRefresh.js";

test("Production refresh runs visibly every 60 seconds with a 15-second event minimum", async () => {
  const browser = new EventTarget();
  const page = new EventTarget();
  page.visibilityState = "visible";

  let tick;
  let cleared = false;
  let calls = 0;
  let currentTime = 1000;

  browser.setInterval = (callback, delay) => {
    assert.equal(delay, 60000);
    tick = callback;
    return 1;
  };

  browser.clearInterval = id => {
    assert.equal(id, 1);
    cleared = true;
  };

  assert.equal(PRODUCTION_REFRESH_MS, 60000);
  assert.equal(PRODUCTION_MIN_INTERVAL_MS, 15000);

  const stop = startProductionAutoRefresh(
    () => calls++, browser, page,
    { ...PRODUCTION_AUTO_REFRESH_OPTIONS, now: () => currentTime }
  );

  browser.dispatchEvent(new Event("focus"));
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 0);

  currentTime += 14999;
  browser.dispatchEvent(new Event("focus"));
  assert.equal(calls, 0);

  currentTime += 1;
  page.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("focus"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);

  currentTime += 45000;
  tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);

  page.visibilityState = "hidden";
  currentTime += 60000;
  tick();
  assert.equal(calls, 2);

  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 3);

  stop();
  assert.equal(cleared, true);

  browser.dispatchEvent(new Event("focus"));
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 3);
});

test("Operations keeps the existing ten-second refresh policy", () => {
  const browser = new EventTarget();
  const page = new EventTarget();
  page.visibilityState = "visible";
  let interval;
  let calls = 0;

  browser.setInterval = (_callback, delay) => {
    interval = delay;
    return 1;
  };
  browser.clearInterval = () => {};

  const stop = startProductionAutoRefresh(() => calls++, browser, page);
  assert.equal(interval, 10000);
  browser.dispatchEvent(new Event("focus"));
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 2);
  stop();
});

test("Production defers automatic reads while an active form or confirmation is protected", async () => {
  const browser = new EventTarget();
  const page = new EventTarget();
  page.visibilityState = "visible";
  let tick;
  let currentTime = 5000;
  let protectedView = true;
  let calls = 0;

  browser.setInterval = callback => {
    tick = callback;
    return 1;
  };
  browser.clearInterval = () => {};

  const stop = startProductionAutoRefresh(
    () => calls++,
    browser,
    page,
    {
      ...PRODUCTION_AUTO_REFRESH_OPTIONS,
      now: () => currentTime,
      isProtected: () => protectedView
    }
  );

  currentTime += PRODUCTION_MIN_INTERVAL_MS;
  tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);

  protectedView = false;
  currentTime += PRODUCTION_MIN_INTERVAL_MS;
  browser.dispatchEvent(new Event("focus"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  stop();
});
