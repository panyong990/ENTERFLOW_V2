import { useCallback, useEffect, useState } from 'react';
import { useSession } from '../../store/session';
import { getLogisticsDashboard, getLogisticsJobs } from '../../api/logisticsDashboard';

function useLogisticsRead<T>(enabled: boolean, key: string, load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const { userId, role } = useSession();
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  const requestKey = JSON.stringify([enabled, userId, role, key, version]);
  const [state, setState] = useState<{ key: string; data: T | null; loading: boolean; error: boolean }>({ key: '', data: null, loading: true, error: false });
  useEffect(() => {
    if (!enabled) return;
    const c = new AbortController();
    setState({ key: requestKey, data: null, loading: true, error: false });
    const timer = window.setTimeout(() => {
      load(c.signal).then(data => { if (!c.signal.aborted) setState({ key: requestKey, data, loading: false, error: false }); })
        .catch(() => { if (!c.signal.aborted) setState({ key: requestKey, data: null, loading: false, error: true }); });
    }, delay);
    return () => { c.abort(); window.clearTimeout(timer); };
  }, [requestKey]);
  return { data: enabled && state.key === requestKey ? state.data : null,
    loading: enabled && (state.key !== requestKey || state.loading), error: enabled && state.key === requestKey && state.error, refresh };
}
export function useLogisticsDashboard(enabled: boolean) {
  const state = useLogisticsRead(enabled, 'dashboard', signal => getLogisticsDashboard(signal));

  useEffect(() => {
    if (!enabled) return;

    const refresh = () => {
      if (document.visibilityState === 'visible') {
        state.refresh();
      }
    };

    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, state.refresh]);

  return state;
}
export function useLogisticsActiveJobs(q: string, page: number) {
  const { mode, role } = useSession();
  return useLogisticsRead(mode === 'real' && role === 'logistics', JSON.stringify([q, page]),
    signal => getLogisticsJobs({ q, page, pageSize: 20 }, signal), 200);
}
export type LogisticsDashboardState = ReturnType<typeof useLogisticsDashboard>;
