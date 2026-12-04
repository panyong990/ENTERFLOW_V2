import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '../../store/session';
import {
  getOperationsDashboard,
  type OperationsDashboardData
} from '../../api/operationsDashboard';

export function useOperationsDashboard(enabled: boolean) {
  const { userId, role } = useSession();
  const key = JSON.stringify([enabled, userId, role]);

  const [state, setState] = useState<{
    key: string;
    data: OperationsDashboardData | null;
    loading: boolean;
    error: boolean;
  }>({
    key: '',
    data: null,
    loading: true,
    error: false
  });

  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    if (!enabled || request.current) return;

    const controller = new AbortController();
    request.current = controller;

    setState(previous => ({
      key,
      data: previous.key === key ? previous.data : null,
      loading: true,
      error: false
    }));

    getOperationsDashboard(controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setState({
            key,
            data,
            loading: false,
            error: false
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({
            key,
            data: null,
            loading: false,
            error: true
          });
        }
      })
      .finally(() => {
        if (request.current === controller) {
          request.current = null;
        }
      });
  }, [enabled, key]);

  useEffect(() => {
    if (!enabled) return;

    refresh();

    const revalidate = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };

    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);

    return () => {
      request.current?.abort();
      request.current = null;

      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [enabled, refresh]);

  return {
    data: enabled && state.key === key ? state.data : null,
    loading: enabled && (state.key !== key || state.loading),
    error: enabled && state.key === key && state.error,
    refresh
  };
}