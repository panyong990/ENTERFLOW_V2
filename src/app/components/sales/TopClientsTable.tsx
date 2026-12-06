import { useEffect, useState } from 'react';
import { listSalesTopClients, formatSalesRevenue, type SalesTopClientsResponse } from '../../api/salesTopClients';

export function TopClientsTable() {
  const [result, setResult] = useState<SalesTopClientsResponse | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    listSalesTopClients(controller.signal).then(data => {
      if (!controller.signal.aborted) { setResult(data); setState('ready'); }
    }).catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, [retry]);
  return <div className="overflow-x-auto"><table className="w-full min-w-[540px]">
    <thead style={{ backgroundColor: '#F4F6F9' }}><tr>
      {['Rank', 'Client', 'Total Orders', 'Collections', 'Last Order', 'Status'].map(heading =>
        <th key={heading} className="font-dm text-left px-4 py-2.5" style={{ fontSize: 11, fontWeight: 600, color: '#64748B', letterSpacing: 0.4, textTransform: 'uppercase' }}>{heading}</th>)}
    </tr></thead>
    <tbody>
      {state === 'ready' && result?.items.map(r => <tr key={r.clientId} className="border-t border-slate-200/70 hover:bg-slate-50">
        <td className="px-4 py-3 font-syne" style={{ fontSize: 14, fontWeight: 800, color: r.rank === 1 ? '#C9A84C' : '#0F172A' }}>#{r.rank}</td>
        <td className="px-4 py-3 font-dm" style={{ fontSize: 13, fontWeight: 600, color: '#0F172A' }}>{r.client}</td>
        <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: '#475569' }}>{r.totalOrders}</td>
        <td className="px-4 py-3 font-syne" style={{ fontSize: 13, fontWeight: 700, color: '#16A34A' }}>₱{formatSalesRevenue(r.revenue)}</td>
        <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: '#475569' }}>{new Date(`${r.lastOrder}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' })}</td>
        <td className="px-4 py-3"><span className="font-dm px-2 py-0.5 rounded-full capitalize" style={{ fontSize: 11, fontWeight: 600, backgroundColor: r.status === 'active' ? '#DCFCE7' : '#E2E8F0', color: r.status === 'active' ? '#15803D' : '#64748B' }}>{r.status}</span></td>
      </tr>)}
      {(state !== 'ready' || !result?.items.length) && <tr><td colSpan={6} className="border-t border-slate-200/70 px-4 py-8 text-center text-sm text-slate-500">
        <p role={state === 'error' ? 'alert' : 'status'}>{state === 'loading' ? 'Loading client ranking...' : state === 'error' ? 'Client ranking is unavailable.' : 'No purchase orders received in the last 12 months.'}</p>
        {state === 'error' && <button type="button" onClick={() => setRetry(value => value + 1)} className="mt-3 rounded border border-slate-300 px-3 py-1.5 font-semibold">Retry</button>}
      </td></tr>}
    </tbody>
  </table></div>;
}
