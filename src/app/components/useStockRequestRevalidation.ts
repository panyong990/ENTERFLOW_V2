import { synchronizeStockRequests } from "../lib/stockRequestSynchronization.mjs";
import { useCallback, useEffect, useRef } from "react";
import { listStockRequests } from "../api/stockRequests.js";
import { createRevalidationController } from "../lib/revalidationController.mjs";
import { createRevalidationProtection } from "../lib/revalidationProtection.mjs";
import type { ApiRequest } from "./stockRequestPresentation";

type Options = {
  apply: (rows: ApiRequest[]) => void;
  setLoading: (value: boolean) => void;
  setError: (value: string) => void;
};

export function useStockRequestRevalidation(options: Options) {
  const latest = useRef(options);
  latest.current = options;

  const protection = useRef(createRevalidationProtection()).current;
  const controller = useRef<ReturnType<typeof createRevalidationController> | null>(null);

  useEffect(() => {
    let active = true;
    let hasSnapshot = false;

    const visible = () => document.visibilityState === "visible";

    const instance = createRevalidationController({
      protection,
      isVisible: visible,
      minIntervalMs: 3000,

      refresh: async (signal, context) => {
        if (!hasSnapshot) latest.current.setLoading(true);

        try {
          const rows = await listStockRequests(signal);

          return context.commit(() => {
            latest.current.apply(rows as ApiRequest[]);
            latest.current.setError("");
            hasSnapshot = true;
          });
        } catch (cause) {
          context.commit(() => {
            latest.current.setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load Stock Requests."
            );
          });

          return false;
        } finally {
          if (active && !signal.aborted) {
            latest.current.setLoading(false);
          }
        }
      },
    });

    controller.current = instance;

    const update = () => {
      if (!visible()) return;

      if (instance.pending) {
        void instance.resume();
      } else {
        void instance.request();
      }
    };

    const timer = window.setInterval(update, 60000);

    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);

    update();

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
      instance.dispose();

      if (controller.current === instance) {
        controller.current = null;
      }
    };
  }, [protection]);

  const load = useCallback(async () => {
    return controller.current?.request({ force: true }) ?? false;
  }, []);

  const acquire = useCallback((reason: string) => {
    return protection.acquire(reason);
  }, [protection]);

  const synchronize = useCallback(async (): Promise<boolean> => {
    const instance = controller.current;

    const result = await synchronizeStockRequests(
      instance, protection
    );

    return controller.current === instance && result;
  }, [protection]);

  return { load, acquire, synchronize };
}
