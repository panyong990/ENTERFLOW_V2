import type { LogisticsDashboardState } from './useLogisticsDashboard';
import type { LogisticsJobSummary } from '../../api/logisticsDashboard';

export function logisticsStateMessage(state: LogisticsDashboardState, empty: string) {
  return state.loading ? 'Loading Logistics records...' : state.error || !state.data ? 'Logistics data is unavailable.' : empty;
}
export function LogisticsDashboardStatus({ state }: { state: LogisticsDashboardState }) {
  if (!state.loading && !state.error) return null;
  return <div className="mb-3 font-dm text-xs text-slate-500">
    {state.loading ? <p role="status">Loading Logistics dashboard...</p> : state.error ? <p role="alert">Logistics dashboard is unavailable.</p> : null}
    {state.error && !state.loading && <button type="button" onClick={state.refresh} className="mt-2 rounded border px-2 py-1">Retry</button>}
  </div>;
}
export function LogisticsJobRows({ items }: { items: LogisticsJobSummary[] }) {
  return <>{items.map(j => <tr key={j.id} className="border-t border-slate-200/70 hover:bg-slate-50 transition-colors">
    <td className="px-4 py-3 font-mono-jb" style={{ fontSize: 13, fontWeight: 500, color: '#1A2B4A' }}>{j.reference}</td>
    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: '#0F172A', fontWeight: 600 }}>{j.client}</td>
    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: '#475569' }}>{j.itemSummary ?? 'Unavailable'}</td>
    <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: '#1D4ED8' }}><span className="rounded-full bg-blue-50 px-2 py-0.5">{j.currentStage ?? 'Status unavailable'}</span></td>
    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: '#475569' }}>{j.dueOn ? new Date(`${j.dueOn}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' }) : 'Not recorded'}</td>
  </tr>)}</>;
}
