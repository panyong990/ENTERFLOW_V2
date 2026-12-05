// Same layout and page-window behavior as ShipmentPagination. Configurable for
// other modules without changing the existing Logistics component or contract.
export function RecordPagination({page,total,pageSize,label,onPage,disabled=false}: {
  page:number;total:number;pageSize:number;label:string;onPage:(page:number)=>void;disabled?:boolean;
}) {
  const pages=Math.max(1,Math.ceil(total/pageSize));
  const numbers=[...new Set([1,pages,page-1,page,page+1].filter(n=>n>=1&&n<=pages))].sort((a,b)=>a-b);
  const button='rounded-md border border-slate-200 px-3 py-2 font-dm text-xs font-bold disabled:opacity-40';
  return <nav aria-label={`${label} pages`} className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
    <p className="font-dm text-xs text-slate-600">Showing {total?(page-1)*pageSize+1:0}–{Math.min(page*pageSize,total)} of {total} {label}.</p>
    <div className="flex items-center gap-1">
      <button className={button} disabled={disabled||page<=1} onClick={()=>onPage(page-1)}>Previous</button>
      {numbers.map((n,index)=><span key={n} className="contents">
        {index>0&&n-numbers[index-1]>1&&<span className="px-1">…</span>}
        <button className={button+(n===page?' bg-[#1A2B4A] text-white':' bg-white text-[#1A2B4A]')} aria-label={`Page ${n}`} aria-current={n===page?'page':undefined} disabled={disabled||n===page} onClick={()=>onPage(n)}>{n}</button>
      </span>)}
      <button className={button} disabled={disabled||page>=pages} onClick={()=>onPage(page+1)}>Next</button>
    </div>
  </nav>;
}
