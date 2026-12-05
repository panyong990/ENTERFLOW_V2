import {useEffect,useState,useRef} from "react";
import {X,ClipboardList,Clock} from "lucide-react";
import {api} from "../api/client";
import {startProductionAutoRefresh} from "./productionAutoRefresh.js";
import {productionMonth} from "./productionCalendarModel.mjs";

type Status="pending"|"supplied"|"resolved";

type Shortage={
  id:string;
  jobOrderId:string;
  jobOrderReference:string;
  material:string;
  quantityNeeded:string;
  unit:string;
  description:string;
  status:Status;
  reportedAt:string;
  suppliedAt:string|null;
  resolvedAt:string|null;
  supplyDurationMs:number|null;
  resolutionDurationMs:number|null;
  elapsedMs:number;
};

type Report={
  month:string;
  generatedAt:string;
  counts:Record<Status,number>;
  affectedActiveJobOrders:number;
  averageResolutionMs:number|null;
  records:Record<Status,Shortage[]>;
};

const statuses=[
  {
    key:"pending",
    label:"Pending",
    detail:"Awaiting supply - Live",
    color:"#B45309",
    background:"#FFFBEB"
  },
  {
    key:"supplied",
    label:"Supplied",
    detail:"Awaiting receipt - Live",
    color:"#2563EB",
    background:"#EFF6FF"
  },
  {
    key:"resolved",
    label:"Resolved",
    detail:"Selected month",
    color:"#15803D",
    background:"#F0FDF4"
  }
] as const;

function duration(value:number|null){
  if(value==null || !Number.isFinite(value) || value<0)
    return "\u2014";

  let seconds=Math.round(value/1000);
  const days=Math.floor(seconds/86400);
  seconds%=86400;

  const hours=Math.floor(seconds/3600);
  seconds%=3600;

  const minutes=Math.floor(seconds/60);
  seconds%=60;

  return [
    days?days+"d":"",
    hours?hours+"h":"",
    minutes?minutes+"m":"",
    seconds?seconds+"s":""
  ].filter(Boolean).join(" ") || "0s";
}

const dateFormatter=new Intl.DateTimeFormat("en-PH",{
  timeZone:"Asia/Manila",
  month:"short",
  day:"numeric",
  year:"numeric",
  hour:"numeric",
  minute:"2-digit",
  hour12:true
});

const quantityFormatter=new Intl.NumberFormat("en-PH",{
  maximumFractionDigits:4
});

function dateLabel(value:string|null){
  if(value==null)return "\u2014";

  const date=new Date(value);

  return Number.isFinite(date.getTime())
    ?dateFormatter.format(date)
    :"\u2014";
}

function validate(report:Report,month:string){
  if(!report || report.month!==month ||
     !Number.isFinite(Date.parse(report.generatedAt)))
    throw Error("Invalid shortage report");

  const ids=new Set<string>();
  const affected=new Set<string>();
  let totalDuration=0;

  for(const {key} of statuses){
    const rows=report.records?.[key];

    if(!Array.isArray(rows) ||
       rows.length!==report.counts?.[key])
      throw Error("Shortage totals do not reconcile");

    for(const row of rows){
      if(row.status!==key ||
         typeof row.id!=="string" ||
         ids.has(row.id))
        throw Error("Invalid shortage record");

      ids.add(row.id);

      if(key==="resolved"){
        if(row.resolutionDurationMs==null ||
           !Number.isFinite(row.resolutionDurationMs) ||
           row.resolutionDurationMs<0)
          throw Error("Invalid resolution duration");

        totalDuration+=row.resolutionDurationMs;
      }else{
        affected.add(row.jobOrderId);
      }
    }
  }

  if(affected.size!==report.affectedActiveJobOrders)
    throw Error("Affected Job Orders do not reconcile");

  const average=report.counts.resolved
    ?totalDuration/report.counts.resolved
    :null;

  if(average!==report.averageResolutionMs)
    throw Error("Resolution average does not reconcile");

  return report;
}

export function RealOwnerInventoryShortages({
  month
}:{month:string}){
  const [report,setReport]=useState<Report|null>(null);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [selection,setSelection]=useState<Status|null>(null);
  const recordsRef=useRef<HTMLElement|null>(null);

  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;

    async function load(){
      if(pending || controller.signal.aborted)return;
      pending=true;

      try{
        const result=await api<Report>(
          "/api/owner/analytics/inventory/shortages?"+
          new URLSearchParams({month}).toString(),
          {signal:controller.signal}
        );

        const next=validate(result,month);

        if(!controller.signal.aborted){
          setReport(next);
          setError(false);
        }
      }catch{
        if(!controller.signal.aborted)setError(true);
      }finally{
        pending=false;
      }
    }

    void load();

    const stop=startProductionAutoRefresh(load);

    return ()=>{
      stop();
      controller.abort();
    };
  },[month,attempt]);

  useEffect(()=>{
    if(selection){
      recordsRef.current?.scrollIntoView({
        behavior:"smooth",
        block:"nearest"
      });
    }
  },[selection]);

  const current=report?.month===month?report:null;

  const rows=current && selection
    ?current.records[selection]
    :[];

  const selectedStatus=statuses.find(
    status=>status.key===selection
  );

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Material Shortage Monitoring
        </h3>

        <p className="mt-1 font-dm text-sm font-medium text-slate-500">
          {productionMonth(month).label}
        </p>

        {error && (
          <div role="alert"
            className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-sm text-amber-900">

            {current
              ?"Showing last available shortage records. Refresh failed."
              :"Material shortages could not be loaded."}

            <button type="button"
              className="ml-3 font-semibold underline"
              onClick={()=>setAttempt(v=>v+1)}>
              Retry
            </button>
          </div>
        )}

        {!current && !error && (
          <p className="py-12 text-center font-dm text-sm text-slate-500">
            Loading material shortages...
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">

          {statuses.map(status=>(
            <button key={status.key}
              type="button"
              disabled={!current}
              aria-pressed={selection===status.key}
              onClick={()=>setSelection(status.key)}
              className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-400 disabled:cursor-default focus-visible:ring-2 focus-visible:ring-slate-400"
              style={{
                background:selection===status.key
                  ?status.background:"#FFFFFF",
                borderColor:selection===status.key
                  ?status.color:undefined
              }}>

              <p className="font-dm text-sm font-semibold text-slate-700">
                {status.label}
              </p>

              <p className="mt-2 font-syne text-3xl font-bold tabular-nums"
                style={{color:status.color}}>
                {current?.counts[status.key]??"\u2014"}
              </p>

              <p className="mt-2 font-dm text-xs text-slate-500">
                {status.detail}
              </p>

            </button>
          ))}

        </div>


        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">

          <div className="flex min-w-0 items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">

            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E8EDF4] text-[#1A2B4A]">
              <ClipboardList size={24} strokeWidth={1.8}/>
            </div>

            <div className="min-w-0 flex-1">
              <p className="font-dm text-sm font-semibold text-slate-600">
                Affected Active Job Orders
              </p>

              <p className="mt-1 font-syne text-3xl font-bold tabular-nums text-[#1A2B4A]">
                {current?.affectedActiveJobOrders??"\u2014"}
              </p>

              <p className="mt-1 font-dm text-xs text-slate-500">
                Current status
              </p>
            </div>

          </div>

          <div className="flex min-w-0 items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">

            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#E8EDF4] text-[#1A2B4A]">
              <Clock size={24} strokeWidth={1.8}/>
            </div>

            <div className="min-w-0 flex-1">
              <p className="font-dm text-sm font-semibold text-slate-600">
                Average Resolution Time
              </p>

              <p className="mt-1 font-syne text-3xl font-bold tabular-nums text-[#1A2B4A]">
                {duration(current?.averageResolutionMs??null)}
              </p>

              <p className="mt-1 font-dm text-xs text-slate-500">
                Selected month
              </p>
            </div>

          </div>

        </div>

      </section>

      {current && selection && selectedStatus && (
        <section ref={recordsRef}
          className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

          <div className="flex items-start justify-between gap-3">

            <div>
              <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                Material Shortage Records
              </h3>

              <p className="mt-1 font-dm text-sm text-slate-500">
                {selectedStatus.label} {"\u00b7"} {rows.length} records
                {" \u00b7 "}
                {selection==="resolved"
                  ?productionMonth(month).label
                  :"Current active Job Orders"}
              </p>
            </div>

            <button type="button"
              onClick={()=>setSelection(null)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 font-dm text-sm font-semibold text-slate-600 hover:bg-slate-100">
              <X size={16}/> Close
            </button>

          </div>

          <div className="mt-5 max-h-[480px] overflow-auto">

            <table className="w-full min-w-[1150px] text-left font-dm text-[13px]">

              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {[
                    "Job Order",
                    "Material",
                    "Quantity Needed",
                    "Reported At",
                    "Supplied At",
                    "Resolved At",
                    selection==="resolved"
                      ?"Resolution Time":"Elapsed Time",
                    "Status"
                  ].map(label=>(
                    <th key={label} scope="col"
                      className="whitespace-nowrap px-4 py-4 text-xs font-bold uppercase tracking-wide text-slate-600">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">

                {rows.map(row=>(
                  <tr key={row.id} className="hover:bg-slate-50">

                    <td className="whitespace-nowrap px-4 py-4 font-semibold text-[#1A2B4A]">
                      {row.jobOrderReference || "\u2014"}
                    </td>

                    <td className="min-w-[220px] px-4 py-4">
                      <p className="font-semibold text-[#1A2B4A]">
                        {row.material}
                      </p>

                      {row.description && (
                        <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-500">
                          {row.description}
                        </p>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {quantityFormatter.format(
                        Number(row.quantityNeeded)
                      )} {row.unit}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {dateLabel(row.reportedAt)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {dateLabel(row.suppliedAt)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {dateLabel(row.resolvedAt)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 font-semibold">
                      {duration(selection==="resolved"
                        ?row.resolutionDurationMs
                        :row.elapsedMs)}
                    </td>

                    <td className="px-4 py-4">
                      <span className="rounded-full px-3 py-1 text-xs font-semibold"
                        style={{
                          color:selectedStatus.color,
                          background:selectedStatus.background
                        }}>
                        {selectedStatus.label}
                      </span>
                    </td>

                  </tr>
                ))}

                {!rows.length && (
                  <tr>
                    <td colSpan={8}
                      className="py-10 text-center text-slate-500">
                      No {selection} material shortages.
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
