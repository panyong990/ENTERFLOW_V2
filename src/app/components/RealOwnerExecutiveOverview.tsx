import {useEffect,useState} from "react";
import {
  TrendingUp,Wallet,Calculator,ShoppingCart,
  FileCheck,Truck,ChevronRight
} from "lucide-react";
import {
  AreaChart,Area,ResponsiveContainer,
  CartesianGrid,XAxis,YAxis,Tooltip
} from "recharts";
import {api} from "../api/client";
import {OwnerSalesConversion,isOwnerSalesPipeline} from "./RealOwnerSales";
import {getInventory} from "../api/inventory.js";
import {listProductionJobOrders} from "../api/productionJobOrders.js";
import {buildInventoryOverview} from "./ownerInventoryOverview.mjs";
import {loadOwnerProductionSchedule} from "./ownerProductionSchedule.mjs";
import {startProductionAutoRefresh} from "./productionAutoRefresh.js";

type Department=
  "revenue"|"sales"|"payments"|
  "production"|"inventory"|"logistics";

type Props={
  month:string;
  onNavigate:(department:Department)=>void;
};

const navy="#1A2B4A";
const green="#15803D";
const amber="#B45309";
const red="#DC2626";

const panel="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";

const departments:Department[]=[
  "revenue","sales","payments",
  "production","inventory","logistics"
];

const methodColors:Record<string,string>={
  "Company Vehicle":"#15803D",
  "Lalamove":"#1A2B4A",
  "AP Cargo":"#6487B0",
  "Fast Cargo":"#C49B59",
  "Client Pick-up":"#CBD5E1"
};

function check(condition:unknown){
  if(!condition)throw Error("Invalid departmental report");
}

function count(value:unknown):number{
  check(typeof value==="number" &&
    Number.isSafeInteger(value) &&
    Number(value)>=0);
  return value as number;
}

function decimal(value:unknown):string{
  check(typeof value==="string" &&
    /^[0-9]+(\.[0-9]{1,2})?$/.test(value) &&
    Number.isFinite(Number(value)));
  return value as string;
}

function money(value?:string|null){
  if(value==null)return "\u2014";

  const [whole,fraction=""]=value.split(".");

  return "\u20B1"+
    whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+
    "."+fraction.padEnd(2,"0");
}

function monthLabel(month:string){
  return new Date(month+"-01T00:00:00Z")
    .toLocaleDateString("en-PH",{
      month:"long",year:"numeric",timeZone:"UTC"
    });
}

function percent(value:number){
  return new Intl.NumberFormat("en-PH",{
    maximumFractionDigits:1
  }).format(value)+"%";
}

async function loadRevenue(month:string,signal:AbortSignal){
  const query=new URLSearchParams({
    month,months:"12",page:"1",pageSize:"15"
  });

  const data=await api<any>(
    "/api/owner/analytics/revenue?"+query,{signal}
  );

  check(data.period.month===month);
  check(data.months===12);
  check(Array.isArray(data.series));

  const rows=data.series.filter(
    (row:any)=>row.month.startsWith(month.slice(0,4)+"-")
  );

  check(rows.length===Number(month.slice(5)));

  const trend=rows.map((row:any,index:number)=>{
    check(row.month===month.slice(0,4)+"-"+
      String(index+1).padStart(2,"0"));

    const amount=decimal(row.invoicedSales);

    return {
      month:row.month,
      label:new Date(row.month+"-01T00:00:00Z")
        .toLocaleDateString("en-PH",{
          month:"short",timeZone:"UTC"
        })+(row.monthToDate?"*":""),
      amount,
      value:Number(amount)
    };
  });

  const invoicedSales=decimal(data.summary.invoicedSales);

  check(Number(trend.at(-1)?.amount)===Number(invoicedSales));

  return {invoicedSales,trend};
}

async function loadSales(month:string,signal:AbortSignal){
  const query=new URLSearchParams({
    month,months:"6",section:"inquiries",
    page:"1",pageSize:"15"
  });

  const data=await api<any>(
    "/api/owner/analytics/sales/records?"+query,
    {signal}
  );

  check(data.period.month===month);
  check(data.period.timezone==="Asia/Manila");
  check(data.pipeline.basis==="inquiry_creation_cohort");

  check(isOwnerSalesPipeline(data.pipeline));

  return {
    confirmedOrders:count(data.summary.confirmedOrders),
    confirmedOrderValue:decimal(data.summary.confirmedOrderValue),
    pipeline:data.pipeline as Parameters<typeof OwnerSalesConversion>[0]["pipeline"]
  };
}

async function loadPayments(month:string,signal:AbortSignal){
  const query=new URLSearchParams({
    month,section:"clients",page:"1",pageSize:"15"
  });

  const data=await api<any>(
    "/api/owner/analytics/payments?"+query,{signal}
  );

  check(data.period.month===month);

  return {
    collections:decimal(data.monthlySummary.paymentsApplied),
    outstanding:decimal(data.overallPosition.remainingBalance),
    asOfDate:data.period.asOfDate
  };
}

async function loadProduction(month:string,signal:AbortSignal){
  const report=await loadOwnerProductionSchedule(
    listProductionJobOrders,month,"month",signal
  );

  check(report.month===month);
  check(Array.isArray(report.buckets));

  return {
    scheduled:count(report.scheduled),
    completed:report.buckets.reduce(
      (sum:number,row:any)=>sum+count(row.completed),0
    ),
    inProgress:report.buckets.reduce(
      (sum:number,row:any)=>sum+count(row.inProgress),0
    ),
    overdue:report.buckets.reduce(
      (sum:number,row:any)=>sum+count(row.overdue),0
    )
  };
}

async function loadInventory(signal:AbortSignal){
  const report=buildInventoryOverview(
    await getInventory(signal)
  );

  return {
    total:count(report.total),
    low:count(report.counts.low),
    out:count(report.counts.out)
  };
}

async function loadLogistics(month:string,signal:AbortSignal){
  const data=await api<any>(
    "/api/owner/analytics/logistics?"+
    new URLSearchParams({month}),{signal}
  );

  check(data.month===month);
  check(Array.isArray(data.deliveryMethods));
  check(data.deliveryMethods.length===5);

  const completed=count(data.metrics.completed);
  let offset=0;

  const distribution=Object.entries(methodColors).map(
    ([method,color])=>{
      const matches=data.deliveryMethods.filter(
        (row:any)=>row.method===method
      );

      check(matches.length===1);

      const value=count(matches[0].count);
      const share=completed?value/completed*100:0;
      const start=offset;
      offset+=share;

      return {method,color,value,share,start};
    }
  );

  check(distribution.reduce(
    (sum,row)=>sum+row.value,0
  )===completed);

  return {
    pending:count(data.metrics.pending),
    inTransit:count(data.metrics.inTransit),
    completed,
    distribution
  };
}

type Reports={
  revenue:Awaited<ReturnType<typeof loadRevenue>>;
  sales:Awaited<ReturnType<typeof loadSales>>;
  payments:Awaited<ReturnType<typeof loadPayments>>;
  production:Awaited<ReturnType<typeof loadProduction>>;
  inventory:Awaited<ReturnType<typeof loadInventory>>;
  logistics:Awaited<ReturnType<typeof loadLogistics>>;
};

function SectionTitle({title,onClick}:{
  title:string;
  onClick:()=>void;
}){
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-syne text-lg font-bold text-[#1A2B4A]">
        {title}
      </h3>
      <button type="button"
        aria-label={"Open "+title+" details"}
        onClick={onClick}
        className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-[#1A2B4A]">
        <ChevronRight size={18}/>
      </button>
    </div>
  );
}

function Metric({label,value,color=navy,icon:Icon,note,onClick}:{
  label:string;
  value:string|number|null|undefined;
  color?:string;
  icon?:typeof Truck;
  note?:string;
  onClick?:()=>void;
}){
  const content=(
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="font-dm text-sm font-semibold text-slate-600">
          {label}
        </p>
        {Icon&&(
          <Icon size={20} style={{color}} className="shrink-0"/>
        )}
      </div>
      <p className="mt-3 break-words font-syne text-2xl font-bold tabular-nums"
        style={{color}}>
        {value??"\u2014"}
      </p>
      {note&&(
        <p className="mt-2 font-dm text-xs text-slate-500">
          {note}
        </p>
      )}
    </>
  );

  const style="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-left";

  return onClick?(
    <button type="button" onClick={onClick}
      className={style+" hover:border-slate-400 focus-visible:ring-2"}>
      {content}
    </button>
  ):(
    <div className={style}>{content}</div>
  );
}

export function RealOwnerExecutiveOverview({
  month,onNavigate
}:Props){
  const [data,setData]=useState<Partial<Reports>>({});
  const [failures,setFailures]=useState<Department[]>([]);
  const [loading,setLoading]=useState(true);
  const [revision,setRevision]=useState(0);

  useEffect(()=>{
    const controller=new AbortController();
    const signal=controller.signal;
    let pending=false;

    const loaders={
      revenue:()=>loadRevenue(month,signal),
      sales:()=>loadSales(month,signal),
      payments:()=>loadPayments(month,signal),
      production:()=>loadProduction(month,signal),
      inventory:()=>loadInventory(signal),
      logistics:()=>loadLogistics(month,signal)
    };

    async function load(){
      if(pending||signal.aborted)return;
      pending=true;

      try{
        // Limit simultaneous requests to two.
        for(let index=0;index<departments.length;index+=2){
          if(signal.aborted)return;

          await Promise.all(
            departments.slice(index,index+2).map(async key=>{
              try{
                const result=await loaders[key]();

                if(signal.aborted)return;

                setData(previous=>({...previous,[key]:result}));
                setFailures(previous=>previous.filter(
                  item=>item!==key
                ));
              }catch{
                if(!signal.aborted)
                  setFailures(previous=>
                    previous.includes(key)?previous:[...previous,key]
                  );
              }
            })
          );
        }
      }finally{
        pending=false;
        if(!signal.aborted)setLoading(false);
      }
    }

    void load();

    const stop=startProductionAutoRefresh(load);

    return ()=>{
      controller.abort();
      stop();
    };
  },[month,revision]);

  const {revenue,sales,payments,production,inventory,logistics}=data;

  const highest=logistics
    ?Math.max(0,...logistics.distribution.map(row=>row.value))
    :0;

  const leaders=logistics?.distribution.filter(
    row=>highest>0&&row.value===highest
  )??[];

  const leaderLabel=leaders.length===1
    ?leaders[0].method
    :leaders.length>1
      ?leaders.length+"-way tie"
      :"No shipments";

  const topShare=logistics?.completed
    ?highest/logistics.completed*100:0;

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <div>
        <h2 className="font-syne text-2xl font-bold text-[#1A2B4A] xl:text-3xl">
          Executive Overview
        </h2>
        <p className="mt-1 font-dm text-sm text-slate-500">
          {monthLabel(month)}
        </p>
      </div>

      {loading&&(
        <p role="status" className="font-dm text-sm text-slate-500">
          Loading departmental analytics...
        </p>
      )}

      {!!failures.length&&(
        <div role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-sm text-amber-900">
          Refresh unavailable for {failures.join(", ")}.
          Showing last available values, if any.
          <button type="button" className="ml-3 font-bold underline"
            onClick={()=>setRevision(v=>v+1)}>Retry</button>
        </div>
      )}

      <section aria-label="Executive summary"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">

        <Metric label="Monthly Invoiced Sales"
          value={money(revenue?.invoicedSales)}
          color={green} icon={TrendingUp}
          note="Selected month"
          onClick={()=>onNavigate("revenue")}/>

        <Metric label="Collections"
          value={money(payments?.collections)}
          color={green} icon={Wallet}
          note="Selected month"
          onClick={()=>onNavigate("payments")}/>

        <Metric label="Outstanding"
          value={money(payments?.outstanding)}
          color={amber} icon={Calculator}
          note={payments?"As of "+payments.asOfDate:undefined}
          onClick={()=>onNavigate("payments")}/>

        <Metric label="Confirmed Orders"
          value={sales?.confirmedOrders}
          icon={ShoppingCart} note="Selected month"
          onClick={()=>onNavigate("sales")}/>

        <Metric label="Confirmed Order Value"
          value={money(sales?.confirmedOrderValue)}
          icon={FileCheck} note="Selected month"
          onClick={()=>onNavigate("sales")}/>

        <Metric label="Completed Shipments"
          value={logistics?.completed}
          color={green} icon={Truck}
          note="Selected month"
          onClick={()=>onNavigate("logistics")}/>

      </section>

      <section className={panel} aria-label="Revenue Trend">

        <SectionTitle title="Revenue Trend"
          onClick={()=>onNavigate("revenue")}/>

        <p className="mt-1 font-dm text-xs text-slate-500">
          Monthly invoiced sales - {month.slice(0,4)}
        </p>

        {revenue?(
          <div className="mt-5 h-[290px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={revenue.trend}
                margin={{top:15,right:15,bottom:5,left:10}}>
                <CartesianGrid vertical={false}
                  stroke="#E2E8F0" strokeDasharray="3 3"/>
                <XAxis dataKey="label"
                  tick={{fontSize:11,fill:"#64748B"}}
                  axisLine={false} tickLine={false}/>
                <YAxis
                  tick={{fontSize:11,fill:"#64748B"}}
                  axisLine={false} tickLine={false}
                  tickFormatter={value=>"\u20B1"+
                    new Intl.NumberFormat("en-PH",{
                      notation:"compact",maximumFractionDigits:1
                    }).format(value)}/>
                <Tooltip formatter={(value:any,name:any,item:any)=>
                  [money(item.payload.amount),"Invoiced Sales"]
                }/>
                <Area type="linear" dataKey="value"
                  stroke={navy} strokeWidth={2.5}
                  fill={navy} fillOpacity={0.08}
                  isAnimationActive={false}/>
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ):(
          <p className="py-20 text-center text-sm text-slate-500">
            Revenue data unavailable.
          </p>
        )}

        {revenue?.trend.some(row=>row.label.endsWith("*"))&&(
          <p className="font-dm text-xs text-slate-500">
            * Month to date
          </p>
        )}

      </section>

      <div className="grid min-w-0 gap-5 xl:grid-cols-2">

        
<div className="flex min-w-0 flex-col [&>section]:flex-1">
  {sales?(
    <OwnerSalesConversion pipeline={sales.pipeline}/>
  ):(
    <section className={panel} aria-label="Sales Conversion">
      <SectionTitle title="Sales Conversion"
        onClick={()=>onNavigate("sales")}/>
      <p className="py-16 text-center font-dm text-sm text-slate-500">
        Sales data unavailable.
      </p>
    </section>
  )}
</div>


        <section className={panel} aria-label="Production">

          <SectionTitle title="Production"
            onClick={()=>onNavigate("production")}/>

          <p className="mt-1 font-dm text-xs text-slate-500">
            Selected production schedule
          </p>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <Metric label="Scheduled JOs" value={production?.scheduled}
              onClick={()=>onNavigate("production")}/>
            <Metric label="Completed" value={production?.completed}
              color={green} onClick={()=>onNavigate("production")}/>
            <Metric label="In Progress" value={production?.inProgress}
              onClick={()=>onNavigate("production")}/>
            <Metric label="Overdue" value={production?.overdue}
              color={red} onClick={()=>onNavigate("production")}/>
          </div>

        </section>

        <section className={panel} aria-label="Inventory">

          <SectionTitle title="Inventory"
            onClick={()=>onNavigate("inventory")}/>

          <p className="mt-1 font-dm text-xs text-slate-500">
            Current stock condition - Live
          </p>

          <div className="mt-4 divide-y divide-slate-100">
            {[
              {label:"Total Materials",value:inventory?.total,color:navy},
              {label:"Low Stock",value:inventory?.low,color:amber},
              {label:"Out of Stock",value:inventory?.out,color:red}
            ].map(row=>(
              <button type="button" key={row.label}
                onClick={()=>onNavigate("inventory")}
                className="flex w-full items-center justify-between rounded-md px-2 py-5 text-left hover:bg-slate-50">
                <span className="font-dm text-sm text-slate-600">
                  {row.label}
                </span>
                <strong className="font-syne text-2xl tabular-nums"
                  style={{color:row.color}}>
                  {row.value??"\u2014"}
                </strong>
              </button>
            ))}
          </div>

        </section>

        
<section className={panel} aria-label="Logistics">

  <SectionTitle title="Logistics"
    onClick={()=>onNavigate("logistics")}/>

  <div className="mt-5 grid min-w-0 items-center gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.2fr)]">

    <div className="flex flex-col justify-center gap-5">

      <button type="button"
        onClick={()=>onNavigate("logistics")}
        className="rounded-lg p-2 text-left hover:bg-slate-50">

        <p className="font-dm text-xs font-medium text-slate-500">
          Pending Shipments
        </p>

        <p className="mt-2 font-syne text-3xl font-bold text-amber-700">
          {logistics?.pending??"\u2014"}
        </p>

      </button>

      <div className="border-t border-slate-100"/>

      <button type="button"
        onClick={()=>onNavigate("logistics")}
        className="rounded-lg p-2 text-left hover:bg-slate-50">

        <p className="font-dm text-xs font-medium text-slate-500">
          In Transit
        </p>

        <p className="mt-2 font-syne text-3xl font-bold text-blue-600">
          {logistics?.inTransit??"\u2014"}
        </p>

      </button>

      <p className="px-2 font-dm text-xs text-slate-400">
        Live status
      </p>

    </div>

    <div className="flex min-w-0 flex-col items-center justify-center">

      <button type="button"
        aria-label="Open delivery method distribution"
        onClick={()=>onNavigate("logistics")}
        className="relative aspect-square w-full max-w-[240px]">

        <svg viewBox="0 0 240 240" className="h-full w-full">

          <circle cx="120" cy="120" r="99"
            fill="none" stroke="#F1F5F9" strokeWidth="26"/>

          {logistics?.distribution.filter(
            row=>row.value>0
          ).map(row=>(
            <circle key={row.method}
              cx="120" cy="120" r="99"
              fill="none" stroke={row.color}
              strokeWidth="26" pathLength="100"
              strokeDasharray={row.share>=100
                ?undefined
                :row.share+" "+(100-row.share)}
              strokeDashoffset={-row.start}
              transform="rotate(-90 120 120)">

              <title>
                {row.method+": "+row.value+
                  " shipments ("+percent(row.share)+")"}
              </title>

            </circle>
          ))}

        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-7">

          <strong className="font-syne text-3xl tracking-tight text-[#1A2B4A]">
            {logistics?percent(topShare):"\u2014"}
          </strong>

          <span className="mt-1 text-center font-dm text-xs text-slate-500"
            title={leaders.map(row=>row.method).join(", ")}>
            {logistics?leaderLabel:"Unavailable"}
          </span>

        </div>

      </button>

      <p className="mt-2 text-center font-dm text-xs font-medium text-slate-600">
        Delivery Method Distribution
      </p>

      <p className="mt-1 text-center font-dm text-[11px] text-slate-400">
        Completed shipments
      </p>

    </div>

    <div className="flex min-w-0 flex-col justify-center gap-3">

      {Object.entries(methodColors).map(([method,color])=>(
        <button key={method} type="button"
          onClick={()=>onNavigate("logistics")}
          className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left hover:bg-slate-50">

          <span className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{background:color}}/>

          <span className="min-w-0 flex-1 font-dm text-xs text-slate-600">
            {method}
          </span>

          <strong className="font-dm text-xs tabular-nums text-[#1A2B4A]">
            {logistics?.distribution.find(
              row=>row.method===method
            )?.value??"\u2014"}
          </strong>

        </button>
      ))}

    </div>

  </div>

</section>

      </div>

    </div>
  );
}
