import { useCallback, useEffect, useRef, useState } from "react";
import { createRevalidationController } from "../../lib/revalidationController.mjs";

type Loader<T> = (signal: AbortSignal) => Promise<T>;

type Snapshot<T> = {
  scope: string;
  data: T;
};

type ScopedStatus = {
  scope: string;
  loading: boolean;
};

export function useOwnerReadResource<T>(
  scope: string,
  enabled: boolean,
  load: Loader<T>,
  {
    debounceMs = 0,
    fallbackError = "Owner records are unavailable.",
  }: {
    debounceMs?: number;
    fallbackError?: string;
  } = {},
) {
  const latest = useRef({ scope, load, fallbackError });
  latest.current = { scope, load, fallbackError };

  const [snapshot, setSnapshot] = useState<Snapshot<T> | null>(null);
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null);
  const [status, setStatus] = useState<ScopedStatus | null>(null);
  const controllerRef = useRef<ReturnType<typeof createRevalidationController> | null>(null);

  const refresh = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return Promise.resolve(false);
    return controller.running
      ? controller.request()
      : controller.request({ force: true });
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const controller = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: () => document.visibilityState === "visible",
      refresh: async (signal, context) => {
        const request = latest.current.scope === scope
          ? latest.current
          : null;
        if (!request) return false;

        context.commit(() => setStatus({ scope, loading: true }));

        try {
          const data = await request.load(signal);
          if (signal.aborted || latest.current.scope !== scope) return false;

          return context.commit(() => {
            setSnapshot({ scope, data });
            setFailure(current => current?.scope === scope ? null : current);
            setStatus({ scope, loading: false });
          });
        } catch (cause) {
          if (signal.aborted || latest.current.scope !== scope) return false;

          context.commit(() => {
            setFailure({
              scope,
              message: cause instanceof Error
                ? cause.message
                : request.fallbackError,
            });
            setStatus({ scope, loading: false });
          });
          return false;
        }
      },
    });

    controllerRef.current = controller;
    const initial = window.setTimeout(
      () => void controller.request({ force: !controller.running }),
      debounceMs,
    );

    const revalidate = () => void (controller.pending ? controller.resume() : controller.request());

    const onFocus = () => {
      if (document.visibilityState === "visible") revalidate();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") revalidate();
    };

    const timer = window.setInterval(revalidate, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [scope, enabled, debounceMs]);

  const current = enabled && snapshot?.scope === scope ? snapshot.data : null;
  const error = failure?.scope === scope ? failure.message : "";
  const loading = enabled && current === null &&
    (status?.scope !== scope || status.loading);
  const refreshing = enabled && status?.scope === scope &&
    status.loading && current !== null;

  return { data: current, error, loading, refreshing, refresh };
}
