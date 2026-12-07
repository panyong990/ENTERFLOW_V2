import { useCallback, useEffect, useRef } from "react";
import { createRevalidationController } from "../lib/revalidationController.mjs";
import { createRevalidationProtection } from "../lib/revalidationProtection.mjs";

type RefreshContext = {
  canApply: () => boolean;
  commit: (apply: () => void) => boolean;
};

type Options = {
  enabled: boolean;
  scopeKey?: string | number | null;
  initialRequest?: boolean | (() => boolean);
  minIntervalMs?: number;
  refresh: (signal: AbortSignal, context: RefreshContext) => Promise<boolean | void> | boolean | void;
  onError?: (error: unknown) => void;
};

export function useWarehouseRevalidation({
  enabled,
  scopeKey,
  initialRequest = true,
  minIntervalMs = 15_000,
  refresh,
  onError
}: Options) {
  const latest = useRef({ refresh, onError });
  latest.current = { refresh, onError };

  const protection = useRef(createRevalidationProtection()).current;
  const controller = useRef<ReturnType<typeof createRevalidationController> | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const visible = () => document.visibilityState === "visible";
    const instance = createRevalidationController({
      protection,
      isVisible: visible,
      minIntervalMs,
      refresh: (signal: AbortSignal, context: RefreshContext) =>
        latest.current.refresh(signal, context),
      onError: error => latest.current.onError?.(error)
    });

    controller.current = instance;

    const update = () => {
      if (!visible()) return;
      if (instance.pending) void instance.resume();
      else void instance.request();
    };

    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);

    const requestInitially = typeof initialRequest === "function" ? initialRequest() : initialRequest;
    if (requestInitially) void instance.request({ force: true });

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
      instance.dispose();
      if (controller.current === instance) controller.current = null;
    };
  }, [enabled, scopeKey, initialRequest, minIntervalMs, protection]);

  const request = useCallback((force = false) => {
    return controller.current?.request({ force }) ?? Promise.resolve(false);
  }, []);

  return { request, protection };
}
