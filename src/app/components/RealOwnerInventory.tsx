import {useEffect,useState,useRef} from "react";
import {Boxes,CheckCircle2,AlertTriangle,AlertCircle,X} from "lucide-react";
import {getInventory} from "../api/inventory.js";
import {startProductionAutoRefresh} from "./productionAutoRefresh.js";
import {buildInventoryOverview} from "./ownerInventoryOverview.mjs";

const statuses=[
  {key:"healthy",label:"In Stock",color:"#15803D"},
  {key:"low",label:"Low Stock",color:"#D97706"},
  {key:"out",label:"Out of Stock",color:"#DC2626"},
  {key:"unknown",label:"Not Recorded",color:"#94A3B8"}
] as const;

const number=new Intl.NumberFormat("en-PH",{
  maximumFractionDigits:8
});

type Filter={
  kind:"status"|"category";
  value:string;
  label:string;
};

export function RealOwnerInventory(){
  const [report,setReport]=useState<ReturnType<
    typeof buildInventoryOverview
  >|null>(null);

  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [selection,setSelection]=useState<Filter|null>(null);
  const records=useRef<HTMLElement|null>(null);

  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;

    async function load(){
      if(pending || controller.signal.aborted) return;
      pending=true;

      try{
        const payload=await getInventory(controller.signal);
        const next=buildInventoryOverview(payload);

        if(!controller.signal.aborted){
          setReport(next);
          setError(false);
        }
      }catch{
        if(!controller.signal.aborted) setError(true);
      }finally{
        pending=false;
      }
    }

    void load();
    const stop=startProductionAutoRefresh(load);

    return ()=>{
      controller.abort();
      stop();
    };
  },[attempt]);

  useEffect(()=>{
    if(selection)
      records.current?.scrollIntoView({
        behavior:"smooth",block:"nearest"
      });
  },[selection]);

  const open=(kind:Filter["kind"],value:string,label:string)=>{
    setSelection({kind,value,label});
  };

  const cards=[
    {key:"all",label:"Total Materials",value:report?.total,
      note:"Active raw materials",icon:Boxes,
      tone:"bg-slate-100 text-slate-600"},
    {key:"healthy",label:"In Stock",value:report?.counts.healthy,
      note:"Above reorder threshold",icon:CheckCircle2,
      tone:"bg-emerald-50 text-emerald-700"},
    {key:"low",label:"Low Stock",value:report?.counts.low,
      note:"At or below threshold",icon:AlertTriangle,
      tone:"bg-amber-50 text-amber-700"},
    {key:"out",label:"Out of Stock",value:report?.counts.out,
      note:"Verified zero stock",icon:AlertCircle,
      tone:"bg-red-50 text-red-700"}
  ];

  const rows=report?.materials.filter(row=>
    selection?.kind==="category"
      ?row.categoryKey===selection.value
      :selection?.value==="all" || row.status===selection?.value
  ) ?? [];

  const largest=Math.max(1,...(report?.categories.map(
    group=>group.total
  ) ?? []));
  const step=Math.max(1,Math.ceil(largest/4));
  const maximum=step*4;
  const ticks=[0,1,2,3,4].map(i=>i*step);

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <h2 className="font-syne text-2xl font-bold text-slate-900 xl:text-3xl">
        Inventory Analytics
      </h2>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 font-dm text-sm text-amber-900">
          {report?"Showing last available inventory. Refresh failed."
            :"Inventory could not be loaded."}
          <button type="button" className="ml-3 font-bold underline"
            onClick={()=>setAttempt(v=>v+1)}>Retry</button>
        </div>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(card=>(
          <button key={card.key} type="button"
            disabled={!report}
            onClick={()=>open("status",card.key,card.label)}
            className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-400 focus-visible:ring-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-dm text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  {card.label}
                </p>
                <p className="mt-3 font-syne text-2xl font-bold text-slate-900">
                  {card.value ?? "\u2014"}
                </p>
              </div>
              <span className={"flex size-8 shrink-0 items-center justify-center rounded-full "+card.tone}>
                <card.icon size={16}/>
              </span>
            </div>
            <p className="mt-3 font-dm text-xs text-slate-500">
              {card.note}
            </p>
          </button>
        ))}
      </section>

      {!!report?.counts.unknown && (
        <button type="button"
          className="w-fit font-dm text-sm text-slate-600 underline"
          onClick={()=>open("status","unknown","Not Recorded")}>
          {report.counts.unknown} materials with unverified stock conditions
        </button>
      )}

      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">
        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Stock Condition by Category
        </h3>
        <p className="mt-1 font-dm text-sm font-medium text-slate-500">
          Current Inventory
        </p>

        <div className="mt-5 flex flex-wrap gap-5">
          {statuses.map(status=>(
            <span key={status.key} className="flex items-center gap-2 font-dm text-[13px] font-semibold text-slate-700">
              <span className="size-3 rounded-sm"
                style={{background:status.color}}/>
              {status.label}
            </span>
          ))}
        </div>

        {!report && !error && (
          <p role="status" className="py-12 text-center font-dm text-sm text-slate-500">
            Loading inventory...
          </p>
        )}

        {report && (
          <div className="mt-6 overflow-x-auto">
            <div className="min-w-[600px]">
              <div className="grid grid-cols-[minmax(200px,28%)_1fr_90px] gap-4 px-3 pb-3 font-dm text-sm font-bold tracking-wide text-slate-700">
                <span>MATERIAL CATEGORY</span>
                <span>STOCK CONDITION</span>
                <span className="text-right">MATERIALS</span>
              </div>

              {report.categories.map(group=>(
                <button key={group.key} type="button"
                  onClick={()=>open("category",group.key,group.label)}
                  className="grid min-h-[58px] w-full grid-cols-[minmax(200px,28%)_1fr_90px] items-center gap-4 rounded-lg px-3 text-left hover:bg-slate-50 focus-visible:ring-2">
                  <span className="font-dm text-base font-semibold text-slate-800">
                    {group.label}
                  </span>

                  <span className="relative flex h-full min-h-[58px] items-center">
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {ticks.map((tick,i)=>(
        <span key={tick}
          className={"absolute inset-y-0 border-l "+
            (i===0?"border-slate-300":"border-dashed border-slate-300")}
          style={{left:i*25+"%"}}/>
      ))}
    </span>
    <span className="relative flex h-6 max-w-full overflow-hidden rounded-md"
      style={{width:group.total/maximum*100+"%"}}>
                    {statuses.map(status=>(
                      <span key={status.key}
                        title={status.label+": "+group[status.key]}
                        style={{
                          width:group[status.key]/group.total*100+"%",
                          background:status.color
                        }}/>
                    ))}
                    </span>
                  </span>

                  <span className="text-right font-dm text-base font-semibold tabular-nums text-slate-800">
                    {group.total}
                  </span>
                </button>
              ))}

              {report.total>0 && (
    <div className="grid grid-cols-[minmax(200px,28%)_1fr_90px] gap-4 px-3">
      <span/>
      <div className="relative h-9 border-t border-slate-300">
        {ticks.map((tick,i)=>(
          <span key={tick}
            className="absolute top-2 -translate-x-1/2 font-dm text-[13px] font-semibold tabular-nums text-slate-700"
            style={{left:i*25+"%"}}>
            {tick}
          </span>
        ))}
      </div>
      <span/>
    </div>
  )}

  {!report.total && (
                <p className="py-8 text-center font-dm text-sm text-slate-500">
                  No active raw materials recorded.
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {selection && report && (
        <section ref={records}
          className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                Material Records
              </h3>
              <p className="mt-1 font-dm text-sm text-slate-500">
                {selection.label} {"\u00b7"} {rows.length} materials
              </p>
            </div>
            <button type="button" onClick={()=>setSelection(null)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 font-dm text-sm font-semibold text-slate-600 hover:bg-slate-100">
              <X size={16}/> Close
            </button>
          </div>

          <div className="mt-5 max-h-[480px] overflow-auto">
            <table className="w-full min-w-[850px] text-left font-dm text-[13px]">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {["Material","Category","Stock on Hand","Threshold","Status"].map(label=>(
                    <th key={label} scope="col"
                      className="whitespace-nowrap px-5 py-4 text-xs font-bold uppercase tracking-wide text-slate-600">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {rows.map(row=>(
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-5 py-4 font-semibold text-[#1A2B4A]">
                      {row.name}
                    </td>
                    <td className="px-5 py-4 text-slate-600">
                      {row.categoryLabel}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 tabular-nums">
                      {row.quantity===null?"Not recorded":
                        number.format(row.quantity)+" "+row.unit}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 tabular-nums">
                      {row.verifiedThreshold===null?"Not recorded":
                        number.format(row.verifiedThreshold)+" "+row.unit}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 font-semibold"
                      style={{color:statuses.find(s=>s.key===row.status)?.color}}>
                      {statuses.find(s=>s.key===row.status)?.label}
                    </td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No matching materials.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

    </div>
  );
}
