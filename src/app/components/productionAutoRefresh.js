export const PRODUCTION_REFRESH_MS = 10000;

export function startProductionAutoRefresh(
  refresh,
  browser = window,
  page = document
) {
  const tick = () => {
    if (page.visibilityState !== "hidden") refresh();
  };

  const timer = browser.setInterval(tick, PRODUCTION_REFRESH_MS);
  browser.addEventListener("focus", tick);
  page.addEventListener("visibilitychange", tick);

  return () => {
    browser.clearInterval(timer);
    browser.removeEventListener("focus", tick);
    page.removeEventListener("visibilitychange", tick);
  };
}
