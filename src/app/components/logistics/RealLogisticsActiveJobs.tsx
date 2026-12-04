import { useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { useLogisticsActiveJobs } from './useLogisticsDashboard';
import { LogisticsJobRows } from './LogisticsDashboardSections';

export function RealLogisticsActiveJobs({ onBack }: { onBack: () => void }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const state = useLogisticsActiveJobs(q.trim(), page);
  const data = state.data;
  return <div className="flex-1 h-full overflow-auto" style={{ backgroundColor: '#F4F6F9' }}>
    <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white px-4 py-4 sm:px-8">
      <button type="button" onClick={onBack} className="font-dm mb-2 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:underline"><ArrowLeft size={14} />Back to Logistics Dashboard</button>
      <h1 className="font-syne" style={{ fontSize: 26, fontWeight: 650, color: '#0F172A' }}>Upcoming Fulfillment</h1>
      <p className="font-dm mt-1 text-sm text-slate-500">Read-only view of orders in Production and Warehouse</p>
    </header>
    <div className="flex flex-col gap-4 px-4 py-5 sm:px-8 sm:py-6">
      <div className="relative w-full max-w-md"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input aria-label="Search upcoming fulfillment" placeholder="Search JO, client, or product..." value={q} onChange={e => { setQ(e.target.value); setPage(1); }} maxLength={200} className="font-dm w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-sm outline-none focus:border-slate-400" />
      </div>
      {state.error && <div role="alert" className="text-sm text-slate-600">Upcoming fulfillment records are unavailable. <button onClick={state.refresh} className="ml-2 rounded border px-3 py-1">Retry</button></div>}
      <div className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white"><table className="w-full min-w-[640px]">
        <thead style={{ backgroundColor: '#F4F6F9' }}><tr>{['JO Code','Client','Item','Status','Due'].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500">{h}</th>)}</tr></thead>
        <tbody><LogisticsJobRows items={data?.items ?? []} />
          {!data?.items.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500" role="status">{state.loading ? 'Loading upcoming fulfillment...' : state.error ? 'Upcoming fulfillment records are unavailable.' : 'No upcoming fulfillment records match your search.'}</td></tr>}
        </tbody>
      </table></div>
      <div className="flex items-center justify-between text-sm text-slate-500">
        <span>{data ? `${data.total} upcoming job orders · Page ${page}` : 'Totals unavailable'}</span>
        <div className="flex gap-2"><button disabled={state.loading || page === 1} onClick={() => setPage(p => p - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button>
          <button disabled={state.loading || !data || BigInt(page * 20) >= BigInt(data.total)} onClick={() => setPage(p => p + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div>
      </div>
    </div>
  </div>;
}
