import { AlertTriangle, DollarSign, ShoppingCart } from 'lucide-react';
import { KPICard } from '../KPICard';
import { accountingMoney } from '../../api/accountingDashboard';
import type { AccountingDashboardState } from './useAccountingDashboard';

export function AccountingDashboardStatus({ state }: { state: AccountingDashboardState }) {
  if (state.loading) return <p role="status" className="mb-6 text-sm text-slate-500">Loading Finance dashboard...</p>;
  if (state.error || !state.data) return <div role="alert" className="mb-6 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
    {state.data ? 'Finance dashboard could not be updated. Showing the last successful records.' : 'Finance dashboard is unavailable.'} <button type="button" className="ml-2 rounded border px-3 py-1 font-semibold" onClick={state.refresh}>Retry Finance dashboard</button>
  </div>;
  return state.refreshing ? <p role="status" className="mb-6 text-xs text-slate-500">Updating Finance dashboard...</p> : null;
}
export function AccountingDashboardMetrics({ state }: { state: AccountingDashboardState }) {
  const data = state.data;
  const fallback = state.loading ? 'Loading...' : 'Unavailable';
  return <>
    <KPICard label="Total Receivables" value="" liveValue={data ? accountingMoney(data.totalReceivables) : fallback} delta={data ? 'open balance' : undefined} trend="down" icon={DollarSign} accent="#C8102E" />
    <KPICard label="Collected This Month" value="" liveValue={data ? accountingMoney(data.collectedThisMonth) : fallback} delta={data ? `${data.collectedPaymentCount} approved payments` : undefined} trend="up" icon={DollarSign} accent="#16A34A" />
    <KPICard label="Overdue Amount" value="" liveValue={data ? accountingMoney(data.overdueAmount) : fallback} delta={data ? `${data.overdueCount} invoices` : undefined} trend="down" icon={AlertTriangle} accent="#D97706" />
    <KPICard label="Partial Payments" value="" liveValue={data ? String(data.partialPaymentsCount) : fallback} delta={data ? 'active' : undefined} trend="up" icon={ShoppingCart} accent="#1A2B4A" />
  </>;
}
function ListState({ state, empty }: { state: AccountingDashboardState; empty: string }) {
  return <p className="py-4 text-center text-sm text-slate-500">{state.loading ? 'Loading invoice records...' : state.error || !state.data ? 'Invoice data is unavailable.' : empty}</p>;
}
const dueDate = (value: string) => new Date(`${value}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
export function AccountingUpcomingDueDates({ state }: { state: AccountingDashboardState }) {
  if (!state.data?.upcomingDueDates.length) return <ListState state={state} empty="No unsettled invoices due in the next 7 days." />;
  return <div className="flex flex-col gap-2">{state.data.upcomingDueDates.map(r => <div key={r.id} className="flex items-center gap-3 px-3 py-2.5 rounded-md border border-slate-200">
    <div className="flex-1">
      <div className="font-mono-jb" style={{ fontSize: 12, fontWeight: 700, color: '#1A2B4A' }}>{r.reference}</div>
      <div className="font-dm" style={{ fontSize: 12, color: '#475569' }}>{r.client} · {accountingMoney(r.outstandingAmount)}</div>
    </div>
    <div className="text-right">
      <div className="font-dm" style={{ fontSize: 11, color: '#64748B' }}>{r.dueOn ? dueDate(r.dueOn) : 'Not recorded'}</div>
      <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 700, backgroundColor: r.daysUntilDue! <= 3 ? '#FEE2E2' : '#FEF3C7', color: r.daysUntilDue! <= 3 ? '#C8102E' : '#B45309' }}>{r.isOverdue ? 'Overdue' : r.daysUntilDue === 0 ? 'Due today' : r.daysUntilDue === 1 ? 'Due tomorrow' : `Due in ${r.daysUntilDue}d`}</span>
    </div>
  </div>)}</div>;
}
export function AccountingPartialPayments({ state }: { state: AccountingDashboardState }) {
  if (!state.data?.partialPayments.length) return <ListState state={state} empty="No partial payments in progress." />;
  return <div className="flex flex-col gap-3">{state.data.partialPayments.map(p => <div key={p.id} className="rounded-lg border border-slate-200 p-3">
    <div className="flex items-center justify-between mb-1">
      <span className="font-mono-jb" style={{ fontSize: 12, fontWeight: 700, color: '#1A2B4A' }}>{p.reference}</span>
      <span className="font-dm" style={{ fontSize: 11, color: '#64748B' }}>{p.client}</span>
    </div>
    <div className="flex items-center justify-between mb-2">
      <span className="font-syne" style={{ fontSize: 14, fontWeight: 700, color: '#16A34A' }}>{accountingMoney(p.verifiedAmount)}</span>
      <span className="font-dm" style={{ fontSize: 11, color: '#64748B' }}>of {accountingMoney(p.amount)}</span>
    </div>
    <div role="progressbar" aria-label={`Payment progress for ${p.reference}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.progressPercent} className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: '#E2E8F0' }}>
      <div className="h-full rounded-full" style={{ width: `${p.progressPercent}%`, backgroundColor: '#16A34A' }} />
    </div>
    <div className="font-dm mt-2" style={{ fontSize: 11, color: '#C8102E', fontWeight: 600 }}>Balance: {accountingMoney(p.outstandingAmount)}{p.isOverdue ? ' · Overdue' : ''}</div>
  </div>)}</div>;
}
