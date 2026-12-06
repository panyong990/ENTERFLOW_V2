import {useCallback,useState} from 'react';
import {Search,SlidersHorizontal} from 'lucide-react';
import {NotificationBell} from '../NotificationBell';
import {useOperationsWaybills} from './useOperationsWaybills';
import {OperationsWaybillDrawer,monitoringDate} from './OperationsWaybillDrawer';
import {operationsShipmentQuantity,type OperationsWaybillFilters} from '../../api/operationsWaybills';

export function RealWaybillMonitoring() {
  const[tab,setTab]=useState<'ready'|'history'>('ready'),[q,setQ]=useState(''),[page,setPage]=useState(1);
  const[dateFilter,setDate]=useState('all'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[method,setMethod]=useState('');
  const[open,setOpen]=useState(false),[draft,setDraft]=useState({dateFilter:'all',from:'',to:'',method:''});
  const[selected,setSelected]=useState<string|null>(null);const closeDrawer=useCallback(()=>setSelected(null),[]);
  const filters:OperationsWaybillFilters={tab,q:q.trim(),dateFilter,method,page,pageSize:25,...(dateFilter==='custom'?{...(from?{from}:{}),...(to?{to}:{})}:{})};
  const state=useOperationsWaybills(filters);const data=state.data;
  const changeTab=(next:'ready'|'history')=>{setTab(next);setPage(1);setSelected(null);};
  const readyHead=['JO No.','Waybill No.','Client','Item','Qty','Delivery Method','Stage'];
  const historyHead=['Date','Waybill No.','JO No.','Client','Item','Qty','Delivery Method'];
  return <div className="flex-1 h-full overflow-auto" style={{backgroundColor:'#F4F6F9'}}>
    <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200/70 bg-white px-8 py-5"><div><h1 className="font-syne" style={{fontSize:28,fontWeight:800,color:'#0F172A'}}>Waybill Monitoring</h1><p className="font-dm mt-1 text-sm text-slate-500">Read-only view of dispatch-ready orders and processed waybills</p></div><NotificationBell/></header>
    <main className="px-6 md:px-8 py-6 md:py-8"><section className="overflow-hidden rounded-xl border border-slate-200/70 bg-white">
      <div className="border-b border-slate-200/70 px-5 pt-4"><div role="tablist" aria-label="Waybill monitoring records" className="flex gap-2">
        {(['ready','history'] as const).map(t=><button key={t} role="tab" aria-selected={tab===t} onClick={()=>changeTab(t)} className="font-dm inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm" style={{borderColor:tab===t?'#C8102E':'transparent',color:tab===t?'#1A2B4A':'#64748B',fontWeight:tab===t?700:500}}>{t==='ready'?'Ready for Packing':'Waybill History'}<span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs" data-testid={`${t}-count`}>{data?data.counts[t]:'—'}</span></button>)}
      </div></div>
      <div role="tabpanel" className="p-5"><div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div><h2 className="font-syne text-base font-bold text-slate-900">{tab==='ready'?'Ready for Packing':'Waybill History'}</h2><p className="mt-0.5 text-xs text-slate-500">{state.loading?'Loading current records...':state.error&&data?'Refresh failed; showing the last confirmed records.':state.error?'Records unavailable':`${data?.total??'—'} matching records`}</p></div>
        <div className="flex flex-wrap items-center gap-2"><div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input type="search" aria-label="Search by Waybill number, JO number, client, or item" placeholder="Search waybill, JO, client, item..." value={q} maxLength={200} onChange={e=>{setQ(e.target.value);setPage(1);}} className="w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs md:w-72"/></div>
          <div className="relative"><button aria-label="Filter dates and delivery method" aria-expanded={open} onClick={()=>{setDraft({dateFilter,from,to,method});setOpen(v=>!v);}} className="flex h-9 w-9 items-center justify-center rounded-md border text-slate-600"><SlidersHorizontal size={16}/></button>
            {open&&<div role="group" aria-label="Waybill filters" className="absolute right-0 top-11 z-30 w-72 space-y-3 rounded-xl border bg-white p-4 shadow-xl"><h3 className="font-syne font-bold">Date Filters</h3>
              <label className="block text-xs font-semibold text-slate-500">Date Range<select aria-label="Date Range" value={draft.dateFilter} onChange={e=>setDraft({...draft,dateFilter:e.target.value})} className="mt-1 w-full rounded border p-2">{[['all','All Dates'],['today','Today'],['7days','Last 7 Days'],['30days','Last 30 Days'],['custom','Custom Date Range']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
              {draft.dateFilter==='custom'&&<><label className="block text-xs">From<input type="date" aria-label="From" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})} className="ml-2 rounded border p-2"/></label><label className="block text-xs">To<input type="date" aria-label="To" value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})} className="ml-2 rounded border p-2"/></label></>}
              <label className="block text-xs font-semibold text-slate-500">Delivery Method<select aria-label="Delivery Method" value={draft.method} onChange={e=>setDraft({...draft,method:e.target.value})} className="mt-1 w-full rounded border p-2"><option value="">All Methods</option>{data?.methods.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
              <div className="flex justify-end gap-2"><button onClick={()=>{setDate('all');setFrom('');setTo('');setMethod('');setPage(1);setOpen(false);}} className="rounded border px-3 py-2 text-xs">Reset</button><button disabled={draft.dateFilter==='custom'&&(!draft.from&&!draft.to||Boolean(draft.from&&draft.to&&draft.from>draft.to))} onClick={()=>{setDate(draft.dateFilter);setFrom(draft.from);setTo(draft.to);setMethod(draft.method);setPage(1);setOpen(false);}} className="rounded bg-slate-800 px-3 py-2 text-xs text-white disabled:opacity-40">Apply Filters</button></div>
            </div>}
          </div>
        </div></div>
        {state.error&&<div role="alert" className="mb-4 text-sm text-slate-600">{data?'Refresh failed; showing the last confirmed waybill monitoring records.':'Waybill monitoring records are unavailable.'} <button className="ml-2 rounded border px-3 py-1" onClick={state.refresh}>Retry</button></div>}
        <div className="overflow-x-auto rounded-lg border border-slate-200/70"><table className="w-full min-w-[820px]"><thead style={{backgroundColor:'#F4F6F9'}}><tr>{(tab==='ready'?readyHead:historyHead).map(h=><th key={h} className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500">{h}</th>)}</tr></thead><tbody>
          {data?.items.map(r=>{const item=r.items.length?`${r.items[0].name}${r.items.length>1?` +${r.items.length-1} more`:''}`:'Not recorded';const values=tab==='ready'?[r.jo,r.waybill??'Not created',r.client,item,`${operationsShipmentQuantity(r.items)} pcs`,r.method,'Ready for Dispatch']:[monitoringDate(r.processedAt),r.waybill??'Not recorded',r.jo,r.client,item,operationsShipmentQuantity(r.items),r.method];return <tr key={r.id} tabIndex={0} aria-label={`View ${r.jo} details`} onClick={()=>setSelected(r.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(r.id);}}} className="cursor-pointer border-t border-slate-200/70 hover:bg-slate-50">{values.map((v,i)=><td key={i} className="px-4 py-3 text-xs text-slate-600">{v}</td>)}</tr>;})}
          {!data?.items.length&&<tr><td colSpan={7} role="status" className="px-4 py-7 text-center text-xs text-slate-400">{state.loading?'Loading waybill monitoring records...':state.error?'Data unavailable':tab==='ready'?'No dispatch-ready records match your filters.':'No processed waybills match your filters.'}</td></tr>}
        </tbody></table></div>
        <div className="mt-4 flex items-center justify-between text-xs text-slate-500"><span>{data?`Page ${page} · ${data.total} records`:'Totals unavailable'}</span><div className="flex gap-2"><button disabled={state.loading||page===1} onClick={()=>setPage(p=>p-1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button><button disabled={state.loading||!data||BigInt(page*25)>=BigInt(data.total)} onClick={()=>setPage(p=>p+1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div></div>
      </div>
    </section></main>
    {selected&&<OperationsWaybillDrawer key={selected} id={selected} onClose={closeDrawer}/>}
  </div>;
}
