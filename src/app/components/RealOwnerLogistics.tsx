import {useEffect,useRef,useState} from "react";
import {Package,Truck,CheckCircle2} from "lucide-react";
import {api} from "../api/client";
import {startProductionAutoRefresh} from "./productionAutoRefresh.js";
import {productionMonth} from "./productionCalendarModel.mjs";

type Category="pending"|"inTransit"|"completed";

type Shipment={
  id:string;
  jobOrderId:string;
  jobOrderReference:string;
  client:string;
  method:string;
  status:"pending"|"in_transit"|"delivered"|"picked_up";
  estimatedDate:string|null;
  dispatchDate:string|null;
  completedDate:string|null;
  timeliness:"on_time"|"late"|"unavailable"|null;
};

type Method={
  method:string;
  count:number;
  records:Shipment[];
};

type Report={
  month:string;
  generatedAt:string;
  metrics:Record<Category,number>;
  records:Record<Category,Shipment[]>;
  deliveryMethods:Method[];
  undatedCompleted:number;
};

type Selection=
  |{kind:"status";key:Category}
  |{kind:"method";key:string};

const cards=[
  {
    key:"pending",
    label:"Pending Shipments",
    detail:"Handed off - Live",
    icon:Package,
    color:"#B45309",
    background:"#FFFBEB"
  },
  {
    key:"inTransit",
    label:"In Transit",
    detail:"Current status - Live",
    icon:Truck,
    color:"#2563EB",
    background:"#EFF6FF"
  },
  {
    key:"completed",
    label:"Completed Shipments",
    detail:"Selected month",
    icon:CheckCircle2,
    color:"#15803D",
    background:"#F0FDF4"
  }
] as const;

const methods=[
  "Company Vehicle",
  "Lalamove",
  "AP Cargo",
  "Fast Cargo",
  "Client Pick-up"
];

const methodColors:Record<string,string>={
  "Company Vehicle":"#15803D",
  "Lalamove":"#1A2B4A",
  "AP Cargo":"#6487B0",
  "Fast Cargo":"#C49B59",
  "Client Pick-up":"#CBD5E1"
};

function percentage(value:number){
  return new Intl.NumberFormat("en-PH",{
    maximumFractionDigits:1
  }).format(value)+"%";
}

const formatter=new Intl.DateTimeFormat("en-PH",{
  month:"short",
  day:"numeric",
  year:"numeric",
  timeZone:"UTC"
});

function dateLabel(value:string|null){
  if(!value)return "\u2014";
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.getTime())
    ?formatter.format(date):"\u2014";
}

function validate(report:Report,month:string){
  if(!report || report.month!==month ||
     !Number.isFinite(Date.parse(report.generatedAt)))
    throw Error("Invalid logistics report");

  const ids=new Set<string>();

  for(const {key} of cards){
    const rows=report.records?.[key];

    if(!Array.isArray(rows) ||
       rows.length!==report.metrics?.[key])
      throw Error("Shipment totals do not reconcile");

    for(const row of rows){
      const validStatus=key==="completed"
        ?["delivered","picked_up"].includes(row.status)
        :row.status===(key==="pending"?"pending":"in_transit");

      if(!validStatus || typeof row.id!=="string" ||
         ids.has(row.id) || !methods.includes(row.method))
        throw Error("Invalid shipment record");

      ids.add(row.id);
    }
  }

  if(!Array.isArray(report.deliveryMethods) ||
     report.deliveryMethods.length!==methods.length)
    throw Error("Invalid delivery method distribution");

  const completed=report.records.completed;
  const methodIds=new Set<string>();

  for(const method of methods){
    const group=report.deliveryMethods.find(m=>m.method===method);
    const expected=completed.filter(row=>row.method===method);

    if(!group || !Array.isArray(group.records) ||
       group.count!==expected.length ||
       group.records.length!==expected.length)
      throw Error("Delivery method totals do not reconcile");

    const expectedIds=new Set(expected.map(row=>row.id));

    for(const row of group.records){
      if(!expectedIds.has(row.id)||methodIds.has(row.id))
        throw Error("Invalid delivery method record");

      methodIds.add(row.id);
    }
  }

  if(!Number.isSafeInteger(report.undatedCompleted) ||
     report.undatedCompleted<0)
    throw Error("Invalid undated shipment count");

  return report;
}

function StatusBadge({status}:{status:Shipment["status"]}){
  const styles={
    pending:["Pending","#B45309","#FFFBEB"],
    in_transit:["In Transit","#2563EB","#EFF6FF"],
    delivered:["Delivered","#15803D","#F0FDF4"],
    picked_up:["Picked Up","#15803D","#F0FDF4"]
  };

  const [label,color,background]=styles[status];

  return (
    <span className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold"
      style={{color,background}}>
      {label}
    </span>
  );
}

function Timeliness({row}:{row:Shipment}){
  if(row.timeliness==null)return <span>{"\u2014"}</span>;

  const onTime=row.timeliness==="on_time";
  const late=row.timeliness==="late";

  return (
    <span className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold"
      title={onTime||late
        ?"Based on recorded estimated and completion dates"
        :"Estimated or completion date unavailable"}
      style={{
        color:onTime?"#15803D":late?"#B91C1C":"#64748B",
        background:onTime?"#F0FDF4":late?"#FEF2F2":"#F1F5F9"
      }}>
      {onTime?"On Time":late?"Late":"N/A"}
    </span>
  );
}

export function RealOwnerLogistics({month}:{month:string}){
  const [report,setReport]=useState<Report|null>(null);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [selection,setSelection]=useState<Selection|null>({kind:"status",key:"completed"});
  const recordsRef=useRef<HTMLElement|null>(null);

  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;

    async function load(){
      if(pending||controller.signal.aborted)return;
      pending=true;

      try{
        const result=await api<Report>(
          "/api/owner/analytics/logistics?"+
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

  const rows=current&&selection
    ?selection.kind==="status"
      ?current.records[selection.key]
      :current.records.completed.filter(
        row=>row.method===selection.key
      )
    :[];

  const total=current?.metrics.completed??0;

  let offset=0;

  const distribution=methods.map(method=>{
    const count=current?.deliveryMethods.find(
      group=>group.method===method
    )?.count??0;

    const share=total?count/total*100:0;
    const start=offset;
    offset+=share;

    return {
      method,count,share,start,
      color:methodColors[method]
    };
  });

  const highest=Math.max(
    0,...distribution.map(item=>item.count)
  );

  const leaders=highest>0
    ?distribution.filter(item=>item.count===highest)
    :[];

  const leadingShare=total?highest/total*100:0;

  const centerLabel=leaders.length===1
    ?leaders[0].method
    :leaders.length===2
      ?leaders.map(item=>item.method).join(" / ")
      :leaders.length>2
        ?leaders.length+"-way tie"
        :"No shipments";

  const selectionLabel=selection?.kind==="method"
    ?selection.key
    :cards.find(card=>card.key===selection?.key)?.label;

  const liveSelection=selection?.kind==="status" &&
    selection.key!=="completed";

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Logistics Overview
        </h3>

        <p className="mt-1 font-dm text-sm text-slate-500">
          {productionMonth(month).label}
        </p>

        {error&&(
          <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-sm text-amber-900">
            {current
              ?"Showing last available shipment records. Refresh failed."
              :"Logistics records could not be loaded."}
            <button type="button"
              className="ml-3 font-semibold underline"
              onClick={()=>setAttempt(v=>v+1)}>
              Retry
            </button>
          </div>
        )}

        {!current&&!error&&(
          <p className="py-8 text-center font-dm text-sm text-slate-500">
            Loading logistics records...
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {cards.map(card=>{
            const Icon=card.icon;
            const selected=selection?.kind==="status" &&
              selection.key===card.key;

            return (
              <button key={card.key} type="button"
                disabled={!current}
                aria-pressed={selected}
                onClick={()=>setSelection({
                  kind:"status",key:card.key
                })}
                className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-slate-400 disabled:cursor-default focus-visible:ring-2 focus-visible:ring-slate-400"
                style={{
                  background:selected?card.background:"#FFFFFF",
                  borderColor:selected?card.color:undefined
                }}>

                <div className="flex items-center justify-between gap-2">
                  <p className="font-dm text-sm font-semibold text-slate-700">
                    {card.label}
                  </p>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                    style={{color:card.color,background:card.background}}>
                    <Icon size={21} strokeWidth={1.8}/>
                  </span>
                </div>

                <p className="mt-2 font-syne text-3xl font-bold tabular-nums"
                  style={{color:card.color}}>
                  {current?.metrics[card.key]??"\u2014"}
                </p>

                <p className="mt-2 font-dm text-xs text-slate-500">
                  {card.detail}
                </p>

              </button>
            );
          })}
        </div>

      </section>

      <div className="grid min-w-0 items-stretch gap-5 xl:grid-cols-[minmax(0,35fr)_minmax(0,65fr)]">

      <section className="w-full min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

        <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Delivery Method Distribution
        </h3>

        <p className="mt-1 font-dm text-sm text-slate-500">
          Completed shipments
        </p>


        <div className="mt-6 grid min-w-0 items-center gap-3">

          <div className="flex justify-center">

            <div className="relative aspect-square w-full max-w-[250px]">

              <svg viewBox="0 0 240 240"
                className="h-full w-full overflow-visible"
                role="group"
                aria-label="Delivery method distribution">

                <circle cx="120" cy="120" r="99"
                  fill="none"
                  stroke="#F1F5F9"
                  strokeWidth="26"/>

                {current&&distribution.filter(
                  item=>item.count>0
                ).map(item=>(
                  <circle
                    key={item.method}
                    cx="120"
                    cy="120"
                    r="99"
                    fill="none"
                    stroke={item.color}
                    strokeWidth="26"
                    pathLength="100"
                    strokeDasharray={item.share>=100
                      ?undefined
                      :item.share+" "+(100-item.share)}
                    strokeDashoffset={-item.start}
                    transform="rotate(-90 120 120)"
                    role="button"
                    tabIndex={0}
                    aria-label={
                      item.method+": "+item.count+
                      " shipments, "+percentage(item.share)
                    }
                    onClick={()=>setSelection({
                      kind:"method",key:item.method
                    })}
                    onKeyDown={event=>{
                      if(event.key==="Enter"||event.key===" "){
                        event.preventDefault();
                        setSelection({
                          kind:"method",key:item.method
                        });
                      }
                    }}
                    className="cursor-pointer transition-opacity hover:opacity-80 focus-visible:opacity-70"
                  >
                    <title>
                      {item.method+" - "+item.count+
                        " shipments ("+percentage(item.share)+")"}
                    </title>
                  </circle>
                ))}

              </svg>

              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-12 text-center">

                <p className="font-syne text-4xl font-bold tracking-tight tabular-nums text-[#1A2B4A]">
                  {current
                    ?percentage(leadingShare)
                    :"\u2014"}
                </p>

                {current&&(
                  <p className="mt-1 font-dm text-sm font-medium leading-tight text-slate-500"
                    title={leaders.map(item=>item.method).join(", ")}>
                    {centerLabel}
                  </p>
                )}

              </div>

            </div>

          </div>

          <div className="flex min-w-0 flex-col gap-1">

            {distribution.map(item=>{
              const selected=selection?.kind==="method"&&
                selection.key===item.method;

              return (
                <button
                  key={item.method}
                  type="button"
                  disabled={!current}
                  aria-pressed={selected}
                  aria-label={
                    item.method+": "+
                    (current?item.count:"Unavailable")+
                    " completed shipments"
                  }
                  title={current
                    ?percentage(item.share)+" of completed shipments"
                    :undefined}
                  onClick={()=>setSelection({
                    kind:"method",key:item.method
                  })}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left font-dm text-sm transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-400 disabled:cursor-default"
                  style={{
                    background:selected?"#F1F5F9":undefined
                  }}>

                  <span className="h-3 w-3 shrink-0 rounded-full"
                    style={{background:item.color}}/>

                  <span className="min-w-0 flex-1 font-medium text-slate-700">
                    {item.method}
                  </span>

                  <span className="font-bold tabular-nums text-[#1A2B4A]">
                    {current?item.count:"\u2014"}
                  </span>

                </button>
              );
            })}

            <div className="mt-3 flex items-center justify-between border-t border-slate-200 px-3 pt-4 font-dm text-sm">

              <span className="font-medium text-slate-500">
                Total Shipments
              </span>

              <span className="font-bold tabular-nums text-[#1A2B4A]">
                {current?total:"\u2014"}
              </span>

            </div>

          </div>

        </div>

        {current&&current.undatedCompleted>0&&(
          <p className="mt-4 font-dm text-xs text-amber-800">
            {current.undatedCompleted} completed shipment(s) lack
            verified completion dates and are excluded from monthly totals.
          </p>
        )}

      </section>

      {current&&selection&&(
        <section ref={recordsRef}
          className="min-h-[420px] min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6">

          <div className="flex items-start justify-between gap-3">

            <div>
              <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                Delivery Records
              </h3>
              <p className="mt-1 font-dm text-sm text-slate-500">
                {selectionLabel} {"\u00b7"} {rows.length} records
                {" \u00b7 "}
                {liveSelection
                  ?"Current shipments"
                  :productionMonth(month).label}
              </p>
            </div>

            

          </div>

          <div className="mt-5 max-h-[480px] overflow-auto">
            <table className="w-full min-w-[1080px] text-left font-dm text-[13px]">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {[
                    "JO Reference","Client","Method",
                    "Dispatch Date","Estimated Delivery",
                    "Completion Date","Status","Timeliness"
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
                      {row.jobOrderReference||"\u2014"}
                    </td>

                    <td className="px-4 py-4">{row.client}</td>

                    <td className="whitespace-nowrap px-4 py-4">
                      {row.method}
                    </td>

                    {[row.dispatchDate,row.estimatedDate,row.completedDate].map((date,index)=>(
                      <td key={index} className="whitespace-nowrap px-4 py-4">
                        {dateLabel(date)}
                      </td>
                    ))}

                    <td className="px-4 py-4">
                      <StatusBadge status={row.status}/>
                    </td>

                    <td className="px-4 py-4">
                      <Timeliness row={row}/>
                    </td>

                  </tr>
                ))}

                {!rows.length&&(
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No matching shipment records.
                    </td>
                  </tr>
                )}

              </tbody>
            </table>
          </div>

        </section>
      )}

      {!current&&(
        <section className="min-h-[420px] rounded-xl border border-slate-200 bg-white p-5 xl:p-6">
          <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">Delivery Records</h3>
          <p className="py-16 text-center font-dm text-sm text-slate-500">
            {error?"Delivery records unavailable.":"Loading delivery records..."}
          </p>
        </section>
      )}

      </div>

    </div>
  );
}
