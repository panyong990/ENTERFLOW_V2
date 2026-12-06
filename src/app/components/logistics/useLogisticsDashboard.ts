import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '../../store/session';
import { getLogisticsDashboard, getLogisticsJobs } from '../../api/logisticsDashboard';
import { createRevalidationController } from '../../lib/revalidationController.mjs';

type LogisticsReadState<T> = {
  key: string;
  data: T | null;
  loading: boolean;
  error: boolean;
};

function useLogisticsRead<T>(
  enabled: boolean,
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  delay = 0,
) {
  const { mode, userId, role } = useSession();
  const active = enabled && mode === 'real' && role === 'logistics';
  const requestKey = JSON.stringify([active, userId, role, key]);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const [state, setState] = useState<LogisticsReadState<T>>({
    key: '',
    data: null,
    loading: true,
    error: false,
  });
  const controllerRef = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const refresh = useCallback(
    () => controllerRef.current?.request({ force: true }) ?? Promise.resolve(false),
    [],
  );

  useEffect(() => {
    if (!active) return;

    const controller = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: () => document.visibilityState !== 'hidden',
      refresh: async (signal, context) => {
        setState(current => ({
          key: requestKey,
          data: current.key === requestKey ? current.data : null,
          loading: true,
          error: false,
        }));
        const data = await latestLoad.current(signal);
        return context.commit(() => setState({
          key: requestKey,
          data,
          loading: false,
          error: false,
        }));
      },
      onError: () => setState(current => ({
        key: requestKey,
        data: current.key === requestKey ? current.data : null,
        loading: false,
        error: true,
      })),
    });
    controllerRef.current = controller;

    const initial = window.setTimeout(
      () => void controller.request({ force: true }),
      delay,
    );
    const revalidate = () => {
      window.clearTimeout(initial);
      if (document.visibilityState === 'hidden') {
        controller.defer();
        return;
      }
      if (controller.pending) void controller.resume();
      else void controller.request();
    };
    const changed = () => {
      window.clearTimeout(initial);
      if (document.visibilityState === 'hidden') {
        controller.defer();
        return;
      }
      void controller.request({ force: true });
    };
    const timer = window.setInterval(revalidate, 60_000);

    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('enterflow:logistics-changed', changed);

    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('enterflow:logistics-changed', changed);
    };
  }, [active, requestKey, delay]);

  const current = active && state.key === requestKey;
  return {
    data: current ? state.data : null,
    loading: active && (!current || state.loading && state.data === null),
    refreshing: active && current && state.loading && state.data !== null,
    error: active && current && state.error,
    refresh,
  };
}

export function useLogisticsDashboard(enabled: boolean) {
  return useLogisticsRead(enabled, 'dashboard', signal => getLogisticsDashboard(signal));
}

export function useLogisticsActiveJobs(q: string, page: number) {
  const { mode, role } = useSession();
  return useLogisticsRead(
    mode === 'real' && role === 'logistics',
    JSON.stringify([q, page]),
    signal => getLogisticsJobs({ q, page, pageSize: 20 }, signal),
    200,
  );
}

export type LogisticsDashboardState = ReturnType<typeof useLogisticsDashboard>;
