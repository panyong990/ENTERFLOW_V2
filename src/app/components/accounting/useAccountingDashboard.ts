import { useCallback, useEffect, useState } from 'react';
import { getAccountingDashboard, type AccountingDashboardData } from '../../api/accountingDashboard';

export function useAccountingDashboard(enabled: boolean) {
  const [data, setData] = useState<AccountingDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => {
    if (!enabled) { setData(null); setLoading(false); setError(false); return; }
    const controller = new AbortController();
    setData(null); setLoading(true); setError(false);
    getAccountingDashboard(controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, version]);
  return { data: enabled && !loading && !error ? data : null, loading: enabled && loading, error: enabled && error, refresh };
}
export type AccountingDashboardState = ReturnType<typeof useAccountingDashboard>;
