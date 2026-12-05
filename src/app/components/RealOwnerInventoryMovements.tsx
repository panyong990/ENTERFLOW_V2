import {useEffect,useState,useRef} from "react";
import {X} from "lucide-react";
import {
  LineChart,Line,XAxis,YAxis,CartesianGrid,
  Tooltip,ResponsiveContainer
} from "recharts";
import {api} from "../api/client";
import {startProductionAutoRefresh} from "./productionAutoRefresh.js";
import {productionMonth,productionDateLabel,manilaToday} from "./productionCalendarModel.mjs";

type Category="stockIn"|"stockOut";

type Movement={
  id:string;
  material:string;
  reason:string;
  previousQty:string;
  newQty:string;
  quantityChange:string;
  unit:string;
  jobOrderId:string|null;
  jobOrderReference:string|null;
  reference:string|null;
  recordedAt:string;
  reportingDate:string;
  category:Category;
};

type Week={
  key:number;
  label:string;
  start:string;
  end:string;
  stockIn:number;
  stockOut:number;
  excluded:number;
  records:Movement[];
};

type Report={
  month:string;
  generatedAt:string;
  totalRecords:number;
  totals:{stockIn:number;stockOut:number;excluded:number};
  weeks:Week[];
};

const reasonLabels:Record<string,string>={
  "Job Order material consumption":"JO Consumption",
  "Production shortage supply":"Shortage Supply",
  "Restocked from supplier":"Supplier Restock"
};

const series=[
  {key:"stockIn",label:"Stock In",color:"#15803D"},
  {key:"stockOut",label:"Stock Out",color:"#1A2B4A"}
] as const;

const number=new Intl.NumberFormat("en-PH",{
  maximumFractionDigits:4
});

function range(week:Week){
  return productionDateLabel(week.start)+" - "+
    productionDateLabel(week.end);
}

function validate(report:Report,month:string){
  if(!report || report.month!==month ||
     !Array.isArray(report.weeks) ||
     report.weeks.length<4 || report.weeks.length>6 ||
     !Number.isFinite(Date.parse(report.generatedAt)))
    throw Error("Invalid movement report");

  for(const week of report.weeks){
    if(!Array.isArray(week.records) ||
       week.records.filter(r=>r.category==="stockIn").length!==week.stockIn ||
       week.records.filter(r=>r.category==="stockOut").length!==week.stockOut ||
       week.records.length!==week.stockIn+week.stockOut)
      throw Error("Invalid weekly movements");
  }

  for(const key of ["stockIn","stockOut","excluded"] as const){
    if(report.weeks.reduce((sum,w)=>sum+w[key],0)!==report.totals[key])
      throw Error("Movement totals do not reconcile");
  }

  return report;
}

export function RealOwnerInventoryMovements({month}:{month:string}){
  const [report,setReport]=useState<Report|null>(null);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);

  const [selection,setSelection]=useState<{
    week:number;category:Category|"all"
  }|null>(null);

  const recordsRef=useRef<HTMLElement|null>(null);

  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;

    async function load(){
      if(pending || controller.signal.aborted)return;
      pending=true;

      try{
        const result=await api<Report>(
          "/api/owner/analytics/inventory/movements?"+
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
        behavior:"smooth",block:"nearest"
      });
    }
  },[selection]);

  const current=report?.month===month?report:null;
  const today=current?manilaToday(new Date(current.generatedAt)):"";

  const chartData=current?.weeks.map(week=>({
    ...week,
    stockIn:week.start>today?null:week.stockIn,
    stockOut:week.start>today?null:week.stockOut
  })) ?? [];

  const highest=Math.max(0,...chartData.flatMap(
    w=>[w.stockIn??0,w.stockOut??0]
  ));

  const axisStep=Math.max(1,Math.ceil(highest/4));
  const axisMax=axisStep*4;
  const axisTicks=[0,1,2,3,4].map(n=>n*axisStep);

  const selectedWeek=current?.weeks.find(
    week=>week.key===selection?.week
  );

  const rows=selectedWeek?.records.filter(row=>
    selection?.category==="all" ||
    row.category===selection?.category
  ) ?? [];

  function open(week:Week,category:Category){
    setSelection({
      week:week.key,
      category:week.stockIn===week.stockOut?"all":category
    });
  }

  function renderDot(props:any,category:Category){
    const {cx,cy,payload,value}=props;

    if(value===null || value===undefined ||
       !Number.isFinite(cx) || !Number.isFinite(cy))
      return <g/>;

    const metric=series.find(s=>s.key===category)!;

    return (
      <g key={category+"-"+payload.key}
        role="button"
        tabIndex={0}
        aria-label={payload.label+", "+metric.label+": "+value}
        className="cursor-pointer"
        onClick={()=>open(payload,category)}
        onKeyDown={event=>{
          if(event.key==="Enter" || event.key===" "){
            event.preventDefault();
            open(payload,category);
          }
        }}>
        <circle cx={cx} cy={cy} r={12} fill="transparent"/>
        <circle cx={cx} cy={cy} r={4.5}
          fill="#FFFFFF" stroke={metric.color} strokeWidth={2.5}/>
      </g>
    );
  }

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">
        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Inventory Movement Trends
        </h3>

        <p className="mt-1 font-dm text-sm font-medium text-slate-500">
          {productionMonth(month).label}
        </p>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-sm text-amber-900">
            {current?"Showing last available movements. Refresh failed."
              :"Inventory movements could not be loaded."}
            <button type="button"
              className="ml-3 font-semibold underline"
              onClick={()=>setAttempt(v=>v+1)}>Retry</button>
          </div>
        )}

        <div className="mt-5 flex flex-wrap justify-end gap-5">
          {series.map(metric=>(
            <span key={metric.key}
              className="flex items-center gap-2 font-dm text-[13px] font-semibold text-slate-700">
              <span className="h-[3px] w-6 rounded-full"
                style={{background:metric.color}}/>
              {metric.label}
            </span>
          ))}
        </div>

        {!current && !error && (
          <p className="py-16 text-center font-dm text-sm text-slate-500">
            Loading inventory movements...
          </p>
        )}

        {current && (
          <>
            <div className="mt-5 overflow-x-auto">
              <div className="h-[310px] min-w-[540px] font-dm">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}
                    margin={{top:15,right:25,bottom:15,left:5}}>

                    <CartesianGrid
                      stroke="#B8C4D4"
                      strokeDasharray="4 4"
                      vertical={false}/>

                    <XAxis dataKey="label"
                      padding={{left:20,right:20}}
                      tick={{fontSize:13,fontWeight:600,fill:"#1E293B"}}
                      tickLine={false}
                      tickMargin={12}
                      axisLine={{stroke:"#CBD5E1"}}/>

                    <YAxis
                      allowDecimals={false}
                      domain={[0,axisMax]}
                      ticks={axisTicks}
                      tick={{fontSize:13,fontWeight:600,fill:"#1E293B"}}
                      tickLine={false}
                      axisLine={false}
                      width={40}/>

                    <Tooltip
                      cursor={{stroke:"#94A3B8",strokeDasharray:"4 4"}}
                      content={({active,payload}:any)=>{
                        const week=payload?.[0]?.payload;

                        if(!active || !week || week.stockIn===null)
                          return null;

                        return (
                          <div className="rounded-lg border border-slate-200 bg-white p-3 font-dm text-sm shadow-sm">
                            <p className="font-bold text-[#1A2B4A]">
                              {week.label}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {range(week)}
                            </p>

                            {series.map(metric=>(
                              <div key={metric.key}
                                className="mt-2 flex min-w-[150px] items-center justify-between gap-6">
                                <span style={{color:metric.color}}
                                  className="font-semibold">
                                  {metric.label}
                                </span>
                                <strong className="tabular-nums">
                                  {week[metric.key]}
                                </strong>
                              </div>
                            ))}
                          </div>
                        );
                      }}/>

                    {series.map(metric=>(
                      <Line key={metric.key}
                        name={metric.label}
                        type="linear"
                        dataKey={metric.key}
                        stroke={metric.color}
                        strokeWidth={3}
                        connectNulls={false}
                        isAnimationActive={false}
                        activeDot={false}
                        dot={props=>renderDot(props,metric.key)}/>
                    ))}

                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            

            {current.weeks.every(w=>w.start>today) && (
              <p className="mt-3 text-center font-dm text-sm text-slate-500">
                Reporting period has not started.
              </p>
            )}

            {current.totals.excluded>0 && (
              <p className="mt-3 font-dm text-xs text-slate-500"
                title="Corrections, returns, unverified changes and inconsistent movement records are not included.">
                {current.totals.excluded} other or unverified movements excluded
              </p>
            )}
          </>
        )}
      </section>

      {selection && selectedWeek && (
        <section ref={recordsRef}
          className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                Stock Movement Records
              </h3>
              <p className="mt-1 font-dm text-sm text-slate-500">
                {selectedWeek.label} {"\u00b7"} {
                  selection.category==="all"?"All movements":
                  series.find(s=>s.key===selection.category)?.label
                } {"\u00b7"} {rows.length} records
              </p>
            </div>

            <button type="button" onClick={()=>setSelection(null)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 font-dm text-sm font-semibold text-slate-600 hover:bg-slate-100">
              <X size={16}/> Close
            </button>
          </div>

          <div className="mt-5 max-h-[480px] overflow-auto">
            <table className="w-full min-w-[1050px] text-left font-dm text-[13px]">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {["Material","Date","Previous Stock","New Stock",
                    "Change","Reason","JO Reference"].map(label=>(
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
                      {row.material}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
                      {productionDateLabel(row.reportingDate)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
                      {number.format(Number(row.previousQty))} {row.unit}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
                      {number.format(Number(row.newQty))} {row.unit}
                    </td>
                    <td className={"whitespace-nowrap px-5 py-4 font-semibold "+
                      (row.category==="stockIn"?"text-emerald-700":"text-[#1A2B4A]")}>
                      {row.category==="stockIn"?"+":""}{
                        number.format(Number(row.quantityChange))
                      } {row.unit}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4"
                      title={row.reason}>
                      {reasonLabels[row.reason]??row.reason}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4"
                      title={row.reference??undefined}>
                      {row.jobOrderId
                        ?row.jobOrderReference || "JO ID "+row.jobOrderId
                        :"\u2014"}
                    </td>
                  </tr>
                ))}

                {!rows.length && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      No matching stock movements.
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
