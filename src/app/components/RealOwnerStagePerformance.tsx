import {useEffect,useRef,useState} from "react";
import {AlertCircle,X} from "lucide-react";
import {api} from "../api/client";
import {productionMonth} from "./productionCalendarModel.mjs";

type StageRecord={
  stageId:string;
  jobOrderId:string;
  reference:string|null;
  startedAt:string|null;
  completedAt:string|null;
  eligible:boolean;
  elapsedMs:number|null;
  holdMs:number|null;
  netMs:number|null;
  reason:string|null;
  reworked?:boolean;
};

type Stage={
  stageTypeId:string;
  stageName:string;
  stageOrder:number;
  completedStages:number;
  measuredStages:number;
  unavailableStages:number;
  averageNetMs:number|null;
  records:StageRecord[];
};

type Report={
  month:string;
  generatedAt:string;
  jobOrdersCovered:number;
  completedStages:number;
  measuredStages:number;
  unavailableStages:number;
  unassignedCompletionDates:number;
  totalHoldMs:number|null;
  longestAverageStages:{
    stageTypeId:string;
    stageName:string;
    averageNetMs:number;
  }[];
  stages:Stage[];
};

const panel="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";
const control="rounded-lg border border-slate-200 px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const cell="whitespace-nowrap px-5 py-4 font-dm text-[13px] text-slate-700";

function duration(ms:number|null){
  if(ms===null || !Number.isFinite(ms)) return "No data";
  if(ms===0) return "0 ms";
  if(ms<1000) return Number(ms.toFixed(2))+" ms";
  if(ms<60000) return Number((ms/1000).toFixed(2))+" sec";
  if(ms<3600000) return Number((ms/60000).toFixed(2))+" min";
  return Number((ms/3600000).toFixed(2))+" hrs";
}

function dateLabel(value:string|null){
  if(!value) return "Not recorded";
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())) return "Not available";

  return date.toLocaleString("en-PH",{
    timeZone:"Asia/Manila",
    month:"short",day:"numeric",year:"numeric",
    hour:"numeric",minute:"2-digit",second:"2-digit"
  });
}

export function RealOwnerStagePerformance({month}:{month:string}){
  const [report,setReport]=useState<Report|null>(null);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(true);
  const [revision,setRevision]=useState(0);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [page,setPage]=useState(1);
  const [scrollRequest,setScrollRequest]=useState(0);
  const recordsRef=useRef<HTMLDivElement|null>(null);

  useEffect(()=>{
    if(!selectedId || !recordsRef.current) return;

    recordsRef.current.focus({preventScroll:true});
    recordsRef.current.scrollIntoView({
      behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ?"auto":"smooth",
      block:"start"
    });
  },[selectedId,scrollRequest]);

  function closeRecords(){
    const target=document.getElementById(
      "stage-performance-"+selectedId
    );

    setSelectedId(null);

    requestAnimationFrame(()=>{
      target?.focus({preventScroll:true});
      target?.scrollIntoView({
        behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ?"auto":"smooth",
        block:"center"
      });
    });
  }

  useEffect(()=>{
    const controller=new AbortController();

    setBusy(true);
    setError(false);

    async function load(){
      try{
        const data=await api<Report>(
          "/api/owner/analytics/production/stage-performance?"+
          new URLSearchParams({month}).toString(),
          {signal:controller.signal}
        );

        if(controller.signal.aborted) return;

        if(data.month!==month ||
           !Array.isArray(data.stages) ||
           data.stages.length!==9 ||
           !data.stages.every(s=>Array.isArray(s.records)) ||
           !Array.isArray(data.longestAverageStages)){
          throw new Error("Stage report scope mismatch");
        }

        const records=data.stages.flatMap(s=>s.records);

        if(records.length!==data.completedStages ||
           records.filter(r=>r.eligible).length!==data.measuredStages ||
           new Set(records.map(r=>r.stageId)).size!==records.length ||
           new Set(records.map(r=>r.jobOrderId)).size!==data.jobOrdersCovered){
          throw new Error("Stage report totals mismatch");
        }

        setReport(data);
      }catch{
        if(!controller.signal.aborted) setError(true);
      }finally{
        if(!controller.signal.aborted) setBusy(false);
      }
    }

    void load();
    return ()=>controller.abort();
  },[month,revision]);

  useEffect(()=>{
    if(busy) return;

    const timer=window.setInterval(()=>{
      if(document.visibilityState==="visible"){
        setRevision(n=>n+1);
      }
    },30000);

    return ()=>window.clearInterval(timer);
  },[busy]);

  const current=report?.month===month?report:null;
  const selected=current?.stages.find(
    s=>s.stageTypeId===selectedId
  );

  const shortRecords=current?.stages.flatMap(s=>s.records)
    .filter(r=>r.eligible && r.elapsedMs!==null &&
      r.elapsedMs<=1000).length ?? 0;

  const maximum=Math.max(
    0,...(current?.stages.map(s=>s.averageNetMs??0)??[])
  );

  const pageCount=Math.max(
    1,Math.ceil((selected?.records.length??0)/15)
  );

  const currentPage=Math.min(page,pageCount);

  const cards=current?[
    {
      label:"Job Orders Covered",
      value:String(current.jobOrdersCovered),
      detail:"Distinct JOs with completed stages"
    },
    {
      label:"Total Hold Duration",
      value:current.totalHoldMs===0?"0 hrs":duration(current.totalHoldMs),
      detail:"Recorded holds of measured completed stages"
    },
    {
      label:"Completed Stages",
      value:String(current.completedStages),
      detail:current.measuredStages+" with measured duration"
    },
    {
      label:"Longest Average Stage",
      value:current.longestAverageStages
        .map(s=>s.stageName).join(", ") || "No data",
      detail:current.longestAverageStages.length ? "Average: "+duration(current.longestAverageStages[0].averageNetMs) : "No measured stages"
    }
  ]:[];

  return (
    <section className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">
      <section className={panel}
    aria-label="Production Stage Performance">

    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Production Stage Performance
        </h3>

        <p className="mt-1 font-dm text-sm font-medium text-slate-500">
          {productionMonth(month).label}
        </p>
      </div>

      
    </div>

    {error && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-sm text-amber-900">
          Stage performance could not be refreshed.
          {current?" Showing the last verified snapshot.":""}
          <button type="button" className="ml-2 underline"
            onClick={()=>setRevision(n=>n+1)}>Retry</button>
        </div>
      )}

      {!current && busy && (
        <div role="status" className="flex min-h-[240px] items-center justify-center font-dm text-sm text-slate-500">Loading stage performance...</div>
      )}

      {current && (
        <>
          
<section
  aria-label="Production stage performance summary"
  className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">

  {cards.map((card,index)=>(
    <article key={card.label}
      className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-dm text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
            {card.label}
          </p>

          <p className="mt-3 break-words font-syne text-2xl font-bold tabular-nums text-slate-900">
            {card.value}
          </p>
        </div>

        <span
          aria-hidden="true"
          className={
            "inline-flex size-8 shrink-0 items-center justify-center rounded-full font-dm text-xs font-bold "+
            [
              "bg-slate-100 text-slate-700",
              "bg-amber-50 text-amber-700",
              "bg-emerald-50 text-emerald-700",
              "bg-blue-50 text-blue-700"
            ][index]
          }>
          {["JO","H","C","S"][index]}
        </span>
      </div>

      <p className="mt-3 font-dm text-[13px] text-slate-500">
        {index===0
          ?"With completed stages"
          :index===1
            ?"Recorded hold time"
            :index===2
              ?"Across all stages"
              :card.detail}
      </p>

    </article>
  ))}
</section>

  <div className="mt-6 border-t border-slate-200 pt-5">
            <h3 className="font-syne text-2xl font-bold tracking-tight text-[#1A2B4A]">
              Average Net Duration by Stage
    {shortRecords>0 && (
      <span
        className="ml-2 inline-flex cursor-help align-middle text-slate-400"
        tabIndex={0}
        title={shortRecords+" of "+current.measuredStages+
          " measured stages have durations of one second or less. Historical instant completions may not represent actual manufacturing time."}
      >
        <AlertCircle size={15}/>
      </span>
    )}
  </h3>
            

            

            {(current.unavailableStages>0 ||
              current.unassignedCompletionDates>0) && (
              <p className="mt-3 font-dm text-xs text-amber-700">
                {current.unavailableStages} records excluded from duration
                averages; {current.unassignedCompletionDates} records
                without an assignable completion month.
              </p>
            )}

            

  <div className="mt-6 overflow-x-auto">
    <div className="min-w-[700px]">

      <div className="grid grid-cols-[minmax(220px,28%)_minmax(0,1fr)_100px] items-center gap-4 px-3 pb-3">
        <span className="font-dm text-sm font-bold tracking-wide text-slate-700">
          MANUFACTURING STAGE
        </span>
        <span className="font-dm text-sm font-bold tracking-wide text-slate-700">
          NET DURATION
        </span>
        <span className="text-right font-dm text-sm font-bold tracking-wide text-slate-700">
          AVERAGE
        </span>
      </div>

      {current.stages.map(stage=>(
        <button
          key={stage.stageTypeId}
          id={"stage-performance-"+stage.stageTypeId}
          type="button"
          disabled={stage.completedStages===0}
          aria-pressed={selectedId===stage.stageTypeId}
          onClick={()=>{
            setSelectedId(stage.stageTypeId);
            setPage(1);
            setScrollRequest(n=>n+1);
          }}
          className={
            "grid w-full min-h-[66px] grid-cols-[minmax(220px,28%)_minmax(0,1fr)_100px] items-center gap-4 rounded-md px-3 text-left transition-colors focus-visible:ring-2 disabled:cursor-default "+
            (selectedId===stage.stageTypeId
              ?"bg-slate-100"
              :"hover:bg-slate-50")
          }
        >
          <div className="min-w-0">
            <span className="block font-dm text-base font-semibold leading-snug text-[#1E293B]">
              {stage.stageName}
            </span>

            <span className="mt-1 block font-dm text-[13px] font-medium text-slate-500">
              {stage.completedStages} {stage.completedStages===1?"Job Order":"Job Orders"}
            </span>
          </div>

          <div className="relative flex h-[66px] items-center border-l border-[#B8C4D4]">
            {maximum>0 && [25,50,75,100].map(tick=>(
              <span key={tick}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 border-l border-dashed border-[#B8C4D4]"
                style={{left:tick+"%"}}/>
            ))}

            <div className="relative h-6 rounded-r-md bg-[#1A2B4A] transition-colors hover:bg-[#334B70]"
              style={{
                width:(maximum>0
                  ?(stage.averageNetMs??0)/maximum*100
                  :0)+"%"
              }}/>
          </div>

          <span className="text-right font-dm text-[15px] font-semibold tabular-nums text-[#1E293B]">
            {duration(stage.averageNetMs)}
          </span>
        </button>
      ))}

      <div className="grid grid-cols-[minmax(220px,28%)_minmax(0,1fr)_100px] gap-4 px-3">
        <div/>
        <div className="relative border-t border-[#B8C4D4] pt-3">
          {maximum>0 && [0,1,2,3,4].map(tick=>(
            <span key={tick}
              className="absolute -translate-x-1/2 whitespace-nowrap font-dm text-[13px] font-semibold tabular-nums text-[#1E293B]"
              style={{left:tick*25+"%"}}>
              {duration(maximum*tick/4)}
            </span>
          ))}
        </div>
        <div/>
      </div>

      <div className="h-6"/>
    </div>
  </div>

  {current.measuredStages===0 && (
    <p className="mt-3 text-center font-dm text-xs text-slate-500">
      No measured stage durations in this reporting period.
    </p>
  )}

            
          </div>

              
        </>
      )}
    </section>

    {current && (
      <>
        {selected && (
            <div ref={recordsRef} tabIndex={-1} className={panel+" scroll-mt-24 outline-none"}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                    {selected.stageName} - Stage Records
                  </h3>
                  <p className="mt-1 font-dm text-xs text-slate-500">
                    {selected.completedStages} completed stages
                    {" | Average: "+duration(selected.averageNetMs)}
                  </p>
                </div>

                <button type="button"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 font-dm text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#1A2B4A] focus-visible:ring-2"
                  aria-label="Close stage records"
                  onClick={closeRecords}>
                  <X size={16} aria-hidden="true"/>
                  Close
                </button>
              </div>

              

  <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left">
                  <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50">
                    <tr>
                      {["Job Order","Started (PHT)","Completed (PHT)",
                        "Elapsed","Hold","Net Duration","Record Status"]
                        .map(label=>(
                          <th key={label}
    title={
      label==="Elapsed"
        ?"Total time from recorded start to completion, including holds."
        :label==="Hold"
          ?"Combined recorded manual and material-shortage hold time."
          :label==="Net Duration"
            ?"Elapsed duration minus recorded hold duration."
            :undefined
    }
                            className="whitespace-nowrap px-5 py-4 font-dm text-xs font-bold uppercase tracking-wide text-slate-600">
                            {label}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selected.records.slice(
                      (currentPage-1)*15,currentPage*15
                    ).map(record=>(
                      <tr key={record.stageId} className="transition-colors hover:bg-slate-50">
                        <td className={cell+" font-bold text-[#1A2B4A]"}>
                          {record.reference||"JO ID "+record.jobOrderId}
                        </td>
                        <td className={cell}>{dateLabel(record.startedAt)}</td>
                        <td className={cell}>{dateLabel(record.completedAt)}</td>
                        <td className={cell}>{duration(record.elapsedMs)}</td>
                        <td className={cell}>{duration(record.holdMs)}</td>
                        <td className={cell+" font-semibold"}>
                          {duration(record.netMs)}
                        </td>
                        <td className={cell}>
                          {!record.eligible
                            ? "Unavailable: "+(record.reason??"Unknown")
                            : record.elapsedMs!==null && record.elapsedMs<=1000
                              ? "Very short duration"
                              : record.reworked?"Reworked":"Recorded"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div hidden={pageCount<=1} className={pageCount<=1?"hidden":"mt-4 flex items-center justify-end gap-3"}>
                <button type="button" className={control}
                  disabled={currentPage<=1}
                  onClick={()=>setPage(currentPage-1)}>
                  Previous
                </button>
                <span className="font-dm text-xs text-slate-500">
                  {currentPage} / {pageCount}
                </span>
                <button type="button" className={control}
                  disabled={currentPage>=pageCount}
                  onClick={()=>setPage(currentPage+1)}>
                  Next
                </button>
              </div>
            </div>
          )}

          
        </>
      )}
    </section>
  );
}
