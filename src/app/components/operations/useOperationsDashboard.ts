import { useCallback, useState } from 'react';
import { useSession } from '../../store/session';
import {
  getOperationsDashboard,
  type OperationsDashboardData
} from '../../api/operationsDashboard';
import { useWarehouseRevalidation } from '../useWarehouseRevalidation';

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

  const revalidation = useWarehouseRevalidation({
    enabled,
    scopeKey: key,
    refresh: async (signal, { commit }) => {
      const data = await getOperationsDashboard(signal);
      return commit(() => setState({
        key,
        data,
        loading: false,
        error: false
      }));
    },
    onError: () => setState(previous => ({
      key,
      data: previous.key === key ? previous.data : null,
      loading: false,
      error: true
    }))
  });

  const refresh = useCallback(() => {
    if (!enabled) return;
    setState(previous => ({
      key,
      data: previous.key === key ? previous.data : null,
      loading: previous.key !== key || previous.data === null,
      error: false
    }));
    void revalidation.request(true);
  }, [enabled, key, revalidation.request]);

  return {
    data: enabled && state.key === key ? state.data : null,
    loading: enabled && (state.key !== key || state.loading),
    error: enabled && state.key === key && state.error,
    refresh
  };
}