import { useEffect, useState } from "react";
import { AlertCircle, Info } from "lucide-react";
import { api } from "../api/client";

type ComparisonMode =
  | "recorded_totals"
  | "same_elapsed_period";

type Period = {
  month: string;
  startAt: string;
  endExclusiveAt: string;
  monthToDate: boolean;
  partial: boolean;
  invoicedSales: string;
  invoiceCount: number;
};

type Comparison = {
  mode: ComparisonMode;
  cutoffType: "automatic" | "custom";
  cutoffDay: number | null;
  maxCutoffDay: number;
  base: Period;
  target: Period;
  equalDuration: boolean;
  salesDifference: string;
  percentageChange: number | null;
};

type Response = {
  customComparison: Comparison | null;
  generatedAt: string;
};

const controlClass =
  "rounded-lg border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-500";

function money(value: string) {
  const negative = value.startsWith("-");

  const [whole,fraction=""] =
    (negative ? value.slice(1) : value).split(".");

  return (negative ? "-" : "") +
    "\u20B1" +
    whole.replace(/\B(?=(\d{3})+(?!\d))/g,",") +
    "." + fraction.padEnd(2,"0");
}

function monthLabel(month: string) {
  return new Date(month+"-01T00:00:00Z")
    .toLocaleDateString("en-PH",{
      month:"long",
      year:"numeric",
      timeZone:"UTC"
    });
}

function latestMonth() {
  return new Date(Date.now()+8*3600000)
    .toISOString().slice(0,7);
}

function validMonth(month: string) {
  return /^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month)
    && month<=latestMonth();
}

function previousMonth(month: string) {
  const date = new Date(month+"-01T00:00:00Z");

  date.setUTCMonth(date.getUTCMonth()-1);

  const result=date.toISOString().slice(0,7);

  return result<"2000-01" ? month : result;
}

function periodLabel(period: Period) {
  const format=(date:number)=>
    new Date(date).toLocaleDateString("en-PH",{
      month:"short",
      day:"numeric",
      timeZone:"Asia/Manila"
    });

  return format(Date.parse(period.startAt)) +
    " \u2013 " +
    format(Date.parse(period.endExclusiveAt)-1);
}

function validPeriod(period: Period) {
  return Boolean(
    period &&
    validMonth(period.month) &&
    /^\d+\.\d{2}$/.test(period.invoicedSales) &&
    Number.isSafeInteger(period.invoiceCount) &&
    period.invoiceCount>=0 &&
    Number.isFinite(Date.parse(period.startAt)) &&
    Number.isFinite(Date.parse(period.endExclusiveAt)) &&
    Date.parse(period.endExclusiveAt)>
      Date.parse(period.startAt) &&
    typeof period.partial==="boolean"
  );
}

export function OwnerRevenueComparison({
  month
}: {
  month:string;
}) {
  const [base,setBase]=useState(
    ()=>previousMonth(month)
  );

  const [target,setTarget]=useState(month);

  const [mode,setMode]=useState<ComparisonMode>(
    "recorded_totals"
  );

  const [cutoffDraft,setCutoffDraft]=
    useState<string|null>(null);

  const [dayLimit,setDayLimit]=useState<{
    pair:string;
    maximum:number;
  }|null>(null);

  const [result,setResult]=useState<{
    key:string;
    value:Comparison;
    generatedAt:string;
  }|null>(null);

  const [failure,setFailure]=useState<{
    key:string;
    message:string;
  }|null>(null);

  const [busy,setBusy]=useState(true);

  const pair=JSON.stringify([base,target]);

  const maximumDay=
    dayLimit?.pair===pair
      ? dayLimit.maximum
      : null;

  const customDay=
    mode==="same_elapsed_period"
      ? cutoffDraft
      : null;

  const invalidCutoff=
    customDay!==null &&
    (
      !/^(?:[1-9]|[12][0-9]|3[01])$/.test(customDay) ||
      maximumDay===null ||
      Number(customDay)>maximumDay
    );

  const key=JSON.stringify([
    base,target,mode,customDay
  ]);

  const current=!invalidCutoff && result?.key===key
    ? result.value
    : null;

  const error=failure?.key===key
    ? failure.message
    : "";

  useEffect(()=>{
    if (invalidCutoff) {
      setBusy(false);
      return;
    }

    const controller=new AbortController();

    let inFlight=false;

    async function load() {
      if (inFlight || controller.signal.aborted) return;

      inFlight=true;
      setBusy(true);

      try {
        const query=new URLSearchParams({
          month:target,
          months:"3",
          page:"1",
          pageSize:"1",
          compareBase:base,
          compareTarget:target,
          comparisonMode:mode
        });

        if (
          mode==="same_elapsed_period" &&
          customDay!==null
        ) {
          query.set("cutoffDay",customDay);
        }

        const response=await api<Response>(
          "/api/owner/analytics/revenue?"+query.toString(),
          {signal:controller.signal}
        );

        if (controller.signal.aborted) return;

        const value=response.customComparison;

        if (
          !value ||
          value.mode!==mode ||
          !Number.isInteger(value.maxCutoffDay) ||
          value.maxCutoffDay<1 ||
          value.maxCutoffDay>31 ||
          value.cutoffType!==
            (customDay===null ? "automatic" : "custom") ||
          value.cutoffDay!==
            (customDay===null ? null : Number(customDay)) ||
          (
            customDay!==null &&
            Number(customDay)>value.maxCutoffDay
          ) ||
          !validPeriod(value.base) ||
          !validPeriod(value.target) ||
          value.base.month!==base ||
          value.target.month!==target ||
          !/^-?\d+\.\d{2}$/.test(value.salesDifference) ||
          typeof value.equalDuration!=="boolean" ||
          (
            value.percentageChange!==null &&
            !Number.isFinite(value.percentageChange)
          ) ||
          (
            mode==="same_elapsed_period" &&
            !value.equalDuration
          )
        ) {
          throw new Error(
            "Unexpected comparison response"
          );
        }

        setDayLimit({
          pair,
          maximum:value.maxCutoffDay
        });

        setResult({
          key,
          value,
          generatedAt:response.generatedAt
        });

        setFailure(null);

      } catch {
        if (controller.signal.aborted) return;

        // Do not retain sensitive results when a
        // request can no longer be verified.

        setResult(null);

        setFailure({
          key,
          message:
            "Revenue comparison could not be loaded. Retrying automatically."
        });

      } finally {
        inFlight=false;

        if (!controller.signal.aborted) {
          setBusy(false);
        }
      }
    }

    const initialTimer=window.setTimeout(
      ()=>void load(),
      customDay===null ? 0 : 250
    );

    const refresh=()=>{
      if (document.visibilityState==="visible") {
        void load();
      }
    };

    const timer=window.setInterval(refresh,30000);

    document.addEventListener(
      "visibilitychange",refresh
    );

    return ()=>{
      controller.abort();

      window.clearTimeout(initialTimer);
      window.clearInterval(timer);

      document.removeEventListener(
        "visibilitychange",refresh
      );
    };

  },[base,target,mode,key,pair,customDay,invalidCutoff]);

  const maximum=current
    ? Math.max(
        Number(current.base.invoicedSales),
        Number(current.target.invoicedSales),
        1
      )
    : 1;

  const difference=current
    ? Number(current.salesDifference)
    : 0;

  const color=difference>0
    ? "text-emerald-700"
    : difference<0
      ? "text-red-700"
      : "text-slate-900";

  return (
    <section
      className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6"
      aria-label="Revenue Comparison"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">

        <div className="flex items-center gap-2">
          <h3 className="font-syne text-lg font-bold text-slate-900">
            Revenue Comparison
          </h3>

          <details className="relative">
            <summary
              aria-label="Comparison calculation basis"
              className="cursor-pointer list-none text-slate-400 hover:text-slate-700 [&::-webkit-details-marker]:hidden"
            >
              <Info size={15}/>
            </summary>

            <div className="absolute left-0 top-full z-20 mt-2 w-[min(24rem,80vw)] rounded-xl border border-slate-200 bg-white p-4 font-dm text-xs leading-relaxed text-slate-600 shadow-lg">
              Total Sales compares all available
              invoiced sales in each selected month.
              Equal Period compares sales over the
              same amount of time in both months.
              All periods follow Philippine time.
              Percentage change is unavailable when the
              base period has zero invoiced sales.
            </div>
          </details>
        </div>

        {current && result && (
          <time
            dateTime={result.generatedAt}
            className="font-dm text-xs text-slate-500"
          >
            Updated {new Date(
              result.generatedAt
            ).toLocaleTimeString("en-PH",{
              hour:"numeric",
              minute:"2-digit",
              timeZone:"Asia/Manila"
            })}
          </time>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">

        <label className="flex min-w-0 flex-col gap-2">
          <span className="font-dm text-xs font-semibold text-slate-600">
            Base Period
          </span>

          <input
            type="month"
            aria-label="Base comparison period"
            min="2000-01"
            max={latestMonth()}
            value={base}
            className={controlClass+" w-full min-w-0"}
            onChange={event=>{
              if (validMonth(event.target.value)) {
                setCutoffDraft(null);
                setBase(event.target.value);
              }
            }}
          />
        </label>

        <label className="flex min-w-0 flex-col gap-2">
          <span className="font-dm text-xs font-semibold text-slate-600">
            Comparison Period
          </span>

          <input
            type="month"
            aria-label="Target comparison period"
            min="2000-01"
            max={latestMonth()}
            value={target}
            className={controlClass+" w-full min-w-0"}
            onChange={event=>{
              if (validMonth(event.target.value)) {
                setCutoffDraft(null);
                setTarget(event.target.value);
              }
            }}
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">

        {([
          ["recorded_totals","Total Sales"],
          ["same_elapsed_period","Equal Period"]
        ] as const).map(([value,label])=>(
          <button
            key={value}
            type="button"
            aria-pressed={mode===value}
            onClick={()=>{
              if (mode!==value) {
                setCutoffDraft(null);
                setMode(value);
              }
            }}
            className={
              "rounded-lg px-3 py-2 font-dm text-xs font-semibold focus-visible:ring-2 " +
              (
                mode===value
                  ? "bg-slate-800 text-white"
                  : "border border-slate-200 text-slate-600 hover:bg-slate-50"
              )
            }
          >
            {label}
          </button>
        ))}

        {mode==="same_elapsed_period" && (
          <label className="ml-auto inline-flex items-center gap-2">
            <span className="whitespace-nowrap font-dm text-xs font-medium text-slate-600">
              Day 1 to
            </span>

            <input
              type="number"
              aria-label="Equal period cutoff day"
              aria-invalid={invalidCutoff}
              min={1}
              max={maximumDay ?? undefined}
              step={1}
              disabled={maximumDay===null}
              value={
                cutoffDraft ??
                (maximumDay===null
                  ? ""
                  : String(maximumDay))
              }
              title={
                maximumDay===null
                  ? "Loading available reporting days"
                  : "Available days: 1 to "+maximumDay+
                    ". Clear the field to restore automatic cutoff."
              }
              onChange={event=>{
                setCutoffDraft(event.target.value);
              }}
              onBlur={()=>{
                if (cutoffDraft==="") {
                  setCutoffDraft(null);
                }
              }}
              className={
                controlClass+
                " w-[66px] min-w-0 tabular-nums disabled:opacity-50 "+
                (
                  invalidCutoff
                    ? "border-red-400 text-red-700"
                    : ""
                )
              }
            />
          </label>
        )}
      </div>

      {invalidCutoff && (
        <p
          role="alert"
          className="mt-2 font-dm text-xs text-red-600"
        >
          {maximumDay===null
            ? "Available reporting days are not yet verified."
            : "Enter a day from 1 to "+maximumDay+"."}
        </p>
      )}

      {error && !invalidCutoff && (
        <div
          role="alert"
          className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 font-dm text-xs text-red-700"
        >
          <AlertCircle size={16}/>
          {error}
        </div>
      )}

      {!current && !error && !invalidCutoff && (
        <p
          role="status"
          className="py-24 text-center font-dm text-sm text-slate-500"
        >
          Loading verified comparison...
        </p>
      )}

      {current && (
        <>
          <div
            aria-busy={busy}
            className="mt-5 grid grid-cols-2 gap-3 sm:gap-6"
          >
            {[
              {
                key:"base",
                label:"Base period",
                period:current.base,
                color:"#94A3B8"
              },
              {
                key:"target",
                label:"Comparison period",
                period:current.target,
                color:"#1A2B4A"
              }
            ].map(row=>(
              <div
                key={row.key}
                className="min-w-0 text-center"
              >
                <p className="font-dm text-xs font-semibold text-slate-600">
                  {monthLabel(row.period.month)}
                  {row.period.partial ? "*" : ""}
                </p>

                <p className="mt-2 break-words font-syne text-[clamp(16px,1.3vw,23px)] font-bold tabular-nums text-slate-900">
                  {money(row.period.invoicedSales)}
                </p>

                <div className="relative mt-4 flex h-44 items-end justify-center border-b border-slate-200 bg-slate-50/50">
                  <div
                    className="pointer-events-none absolute inset-0"
                    aria-hidden="true"
                  >
                    {[25,50,75].map(level=>(
                      <div
                        key={level}
                        className="absolute w-full border-t border-dashed border-slate-200"
                        style={{bottom:level+"%"}}
                      />
                    ))}
                  </div>

                  <div
                    role="img"
                    aria-label={
                      row.label+": "+
                      money(row.period.invoicedSales)
                    }
                    className="relative w-[42%] max-w-28 rounded-t-md"
                    style={{
                      height:
                        Number(row.period.invoicedSales)/
                        maximum*100+"%",
                      backgroundColor:row.color
                    }}
                  />
                </div>

                <p className="mt-3 font-dm text-xs font-medium text-slate-600">
                  {periodLabel(row.period)}
                </p>

                <p className="mt-1 font-dm text-xs text-slate-500">
                  {row.period.invoiceCount}
                  {" "}
                  {row.period.invoiceCount===1
                    ? "invoice"
                    : "invoices"}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-2">

            <div className="min-w-0">
              <p className="font-dm text-xs text-slate-500">
                Sales Difference
              </p>

              <p className={"mt-2 break-words font-syne text-2xl font-bold tabular-nums "+color}>
                {difference>0 ? "+" : ""}
                {money(current.salesDifference)}
              </p>
            </div>

            <div className="min-w-0">
              <p className="font-dm text-xs text-slate-500">
                Percentage Change
              </p>

              <p className={
                "mt-2 font-syne text-2xl font-bold tabular-nums "+
                (
                  current.percentageChange===null
                    ? "text-slate-500"
                    : color
                )
              }>
                {current.percentageChange===null
                  ? "N/A"
                  : (
                      current.percentageChange>0
                        ? "+"
                        : ""
                    )+
                    current.percentageChange.toFixed(1)+"%"}
              </p>

              {current.percentageChange===null && (
                <p className="mt-1 font-dm text-xs text-slate-500">
                  Base period has zero invoiced sales.
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-1 font-dm text-xs text-slate-500">

            {(current.base.partial ||
              current.target.partial) && (
              <p>
                * Partial reporting period.
              </p>
            )}

            {!current.equalDuration && (
              <p>
                The periods have different durations.
                Select Equal Period for a fairer comparison.
              </p>
            )}

            {mode==="same_elapsed_period" && (
              <p>
                Both months are compared over
                the same amount of time.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
