import { createRevalidationController } from "../lib/revalidationController.mjs";

export const PRODUCTION_REFRESH_MS = 60000;
export const PRODUCTION_MIN_INTERVAL_MS = 15000;
const LEGACY_REFRESH_MS = 10000;

export const PRODUCTION_AUTO_REFRESH_OPTIONS = Object.freeze({
  intervalMs: PRODUCTION_REFRESH_MS,
  minIntervalMs: PRODUCTION_MIN_INTERVAL_MS,
  retainSnapshot: true
});

export function startProductionAutoRefresh(
  refresh,
  browser = window,
  page = document,
  options
) {
  const {
    intervalMs = LEGACY_REFRESH_MS,
    minIntervalMs = 0,
    now = Date.now,
    isProtected = () => false,
    onError
  } = options ?? {};
  let lastStarted = now();
  const isVisible = () => page.visibilityState === "visible";
  const controller = options ? createRevalidationController({
    refresh,
    isVisible,
    isProtected,
    minIntervalMs,
    now,
    onError
  }) : null;
  const tick = () => {
    if (!isVisible()) return;
    const currentTime = now();
    if (currentTime - lastStarted < minIntervalMs) return;
    lastStarted = currentTime;
    if (!controller) {
      refresh();
      return;
    }
    if (controller.pending) void controller.resume();
    else void controller.request();
  };

  const timer = browser.setInterval(tick, intervalMs);
  browser.addEventListener("focus", tick);
  page.addEventListener("visibilitychange", tick);

  return () => {
    browser.clearInterval(timer);
    browser.removeEventListener("focus", tick);
    page.removeEventListener("visibilitychange", tick);
    controller?.dispose();
  };
}
