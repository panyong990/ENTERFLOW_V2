import {useEffect,useRef,useState} from "react";
import {
  FileText,TrendingUp,ShoppingCart,Factory,
  Boxes,Truck,Calculator,Download,Eye,
  ChevronLeft,ChevronRight,RefreshCw
} from "lucide-react";
import type {PDFDocumentProxy} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {api} from "../api/client";

const reports=[
  {
    id:"executive",title:"Executive Summary Report",
    description:"Consolidated performance across all departments.",
    icon:FileText,ready:true
  },
  {
    id:"revenue",title:"Revenue Report",
    description:"Invoiced sales and revenue trends.",
    icon:TrendingUp,ready:true
  },
  {
    id:"sales",title:"Sales Report",
    description:"Inquiries, quotations and confirmed orders.",
    icon:ShoppingCart,ready:true
  },
  {
    id:"production",title:"Production Report",
    description:"Job orders, schedules and stage performance.",
    icon:Factory,ready:true
  },
  {
    id:"inventory",title:"Inventory Report",
    description:"Stock levels, movements and material shortages.",
    icon:Boxes,ready:true
  },
  {
    id:"logistics",title:"Logistics Report",
    description:"Shipment records, delivery methods and timeliness.",
    icon:Truck,ready:true
  },
  {
    id:"payments",title:"Payments Report",
    description:"Collections and outstanding balances.",
    icon:Calculator,ready:true
  }
];

type ExportFile={
  filename:string;
  mimeType:string;
  base64:string;
};

type ReportBundle={
  title:string;
  month:string;
  generatedAt:string;
  generatedBy:string;
  pdf:ExportFile;
  csv:ExportFile;
};

const primary=
  "inline-flex items-center justify-center gap-2 rounded-lg "+
  "bg-[#1A2B4A] px-3.5 py-2.5 text-xs font-semibold text-white "+
  "hover:bg-[#263D60] disabled:cursor-not-allowed disabled:opacity-50 "+
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500";

const secondary=
  "inline-flex items-center justify-center gap-2 rounded-lg "+
  "border border-slate-200 bg-white px-3.5 py-2.5 text-xs "+
  "font-semibold text-slate-700 hover:bg-slate-50 "+
  "disabled:cursor-not-allowed disabled:opacity-50 "+
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500";

function decode(value:string){

  if(typeof value!=="string" || !value.length ||
     value.length>24*1024*1024)
    throw Error("Invalid report file");

  const binary=atob(value);
  const bytes=new Uint8Array(binary.length);

  for(let i=0;i<binary.length;i++)
    bytes[i]=binary.charCodeAt(i);

  return bytes;
}

function download(file:ExportFile){

  const bytes=decode(file.base64);
  const blob=new Blob([bytes],{type:file.mimeType});
  const url=URL.createObjectURL(blob);

  const link=document.createElement("a");

  link.href=url;
  link.download=file.filename;

  document.body.appendChild(link);
  link.click();
  link.remove();

  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function validateBundle(
  bundle:ReportBundle,month:string,id:string
){

  const name="EnterFlow_"+
    id.charAt(0).toUpperCase()+id.slice(1)+"_"+month;

  if(!bundle ||
     bundle.month!==month ||
     bundle.title!==reports.find(report=>report.id===id)?.title ||
     typeof bundle.generatedBy!=="string" ||
     !Number.isFinite(Date.parse(bundle.generatedAt)) ||
     bundle.pdf?.filename!==name+".pdf" ||
     bundle.csv?.filename!==name+".csv" ||
     bundle.pdf?.mimeType!=="application/pdf" ||
     bundle.csv?.mimeType!=="text/csv;charset=utf-8")
    throw Error("Invalid report response");

  const pdf=decode(bundle.pdf.base64);
  const csv=decode(bundle.csv.base64);

  if(String.fromCharCode(...pdf.slice(0,5))!=="%PDF-" ||
     csv[0]!==239 || csv[1]!==187 || csv[2]!==191)
    throw Error("Invalid export document");

  return bundle;
}

function PdfPreview({file}:{file:ExportFile}){

  const [document,setDocument]=
    useState<PDFDocumentProxy|null>(null);

  const [page,setPage]=useState(1);
  const [error,setError]=useState("");
  const [rendering,setRendering]=useState(true);

  const host=useRef<HTMLDivElement>(null);

  useEffect(()=>{

    let cancelled=false;
    let destroy:(()=>Promise<void>)|undefined;

    async function load(){

      try{

        const pdfjs=await import("pdfjs-dist");

        if(cancelled)return;

        pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;

        const task=pdfjs.getDocument({
          data:decode(file.base64),
          isEvalSupported:false
        });

        destroy=()=>task.destroy();

        const result=await task.promise;

        if(!cancelled)setDocument(result);

      }catch{
        if(!cancelled)
          setError("Unable to open the PDF preview.");
      }
    }

    void load();

    return ()=>{
      cancelled=true;
      void destroy?.().catch(()=>{});
    };

  },[file]);

  useEffect(()=>{

    if(!document)return;

    let cancelled=false;
    let cancelRender:(()=>void)|undefined;

    setRendering(true);
    setError("");

    async function render(){

      try{

        const selected=await document!.getPage(page);

        if(cancelled)return;

        const viewport=selected.getViewport({scale:1.5});

        const canvas=window.document.createElement("canvas");

        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        canvas.className=
          "block h-auto w-full bg-white shadow-sm";

        canvas.setAttribute(
          "aria-label","Report PDF page "+page
        );

        const context=canvas.getContext("2d");

        if(!context)throw Error("Canvas unavailable");

        const task=selected.render({
          canvasContext:context,
          viewport
        });

        cancelRender=()=>task.cancel();

        await task.promise;

        if(!cancelled){
          host.current?.replaceChildren(canvas);
          setRendering(false);
        }

      }catch{

        if(!cancelled){
          setError("Unable to render this PDF page.");
          setRendering(false);
        }
      }
    }

    void render();

    return ()=>{
      cancelled=true;
      cancelRender?.();
      host.current?.replaceChildren();
    };

  },[document,page]);

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">

      <div className="flex items-center justify-center gap-4 border-b border-slate-200 bg-white p-3">

        <button type="button"
          className={secondary}
          aria-label="Previous PDF page"
          disabled={!document || page<=1 || rendering}
          onClick={()=>setPage(value=>value-1)}>
          <ChevronLeft size={15}/>
        </button>

        <span className="text-xs font-semibold text-slate-600">
          Page {page} of {document?.numPages??"..."}
        </span>

        <button type="button"
          className={secondary}
          aria-label="Next PDF page"
          disabled={!document ||
            page>=document.numPages || rendering}
          onClick={()=>setPage(value=>value+1)}>
          <ChevronRight size={15}/>
        </button>

      </div>

      <div className="bg-slate-100 p-3 sm:p-6">

        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : rendering && (
          <p role="status" className="py-6 text-center text-sm text-slate-500">
            Rendering report preview...
          </p>
        )}

        <div ref={host}
          className="mx-auto max-w-[1000px]"
        />

      </div>
    </div>
  );
}

export function RealOwnerReports({month}:{month:string}){

  const [bundle,setBundle]=useState<ReportBundle|null>(null);
  const [busy,setBusy]=useState<string|null>(null);
  const [error,setError]=useState("");

  const request=useRef<AbortController|null>(null);
  const preview=useRef<HTMLDivElement>(null);
  const currentMonth=useRef(month);
  currentMonth.current=month;

  useEffect(()=>{
    request.current?.abort();
    request.current=null;
    setBundle(null);
    setBusy(null);
    setError("");
  },[month]);

  useEffect(()=>()=>{
    request.current?.abort();
    request.current=null;
  },[]);

  useEffect(()=>{
    if(bundle)
      preview.current?.scrollIntoView({
        behavior:"smooth",block:"start"
      });
  },[bundle]);

  async function generate(id:string){

    if(request.current)return;

    const controller=new AbortController();

    request.current=controller;

    setBusy(id);
    setBundle(null);
    setError("");

    try{

      const data=await api<ReportBundle>(
        "/api/owner/reports/"+id+
        "?month="+encodeURIComponent(month),
        {
          signal:controller.signal,
          timeoutMs:120000
        }
      );

      if(!controller.signal.aborted && currentMonth.current===month)
        setBundle(validateBundle(data,month,id));

    }catch(error){

      if(!controller.signal.aborted)
        setError(error instanceof Error
          ?error.message
          :"Unable to generate report.");

    }finally{

      if(request.current===controller){
        request.current=null;
        setBusy(null);
      }
    }
  }

  function save(file:ExportFile){

    try{
      if(!bundle || bundle.month!==currentMonth.current)
        throw Error("Report period changed");
      download(file);
    }catch{
      setError("Unable to download the report file.");
    }
  }

  function reportCard(report:typeof reports[number]){

    const Icon=report.icon;

    return (
      <article key={report.id}
        className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-5">

        <div className="flex items-start gap-3">

          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]">
            <Icon size={19}/>
          </div>

          <div className="min-w-0 flex-1">

            <h3 className="font-syne text-sm font-bold text-[#1A2B4A]">
              {report.title}
            </h3>

            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              {report.description}
            </p>

          </div>

        </div>

        <div className="mt-auto flex items-center justify-between gap-3 pt-5">

          <span className="text-xs text-slate-500">
            {report.ready
              ?"PDF / CSV"
              :"Not available yet"}
          </span>

          <button type="button"
            className={primary}
            disabled={!report.ready || busy!==null}
            aria-label={"Generate "+report.title}
            onClick={()=>void generate(report.id)}>

            <Eye size={14}/>

            {busy===report.id
              ?"Generating..."
              :"Preview Report"}

          </button>

        </div>
      </article>
    );
  }

  const generated=bundle?
    new Intl.DateTimeFormat("en-PH",{
      dateStyle:"medium",timeStyle:"medium",
      timeZone:"Asia/Manila"
    }).format(new Date(bundle.generatedAt)):null;

  return (
    <section className="flex flex-col gap-5 font-dm">

      <div>
        <h2 className="font-syne text-xl font-bold text-[#1A2B4A]">
          Executive Reports
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          Generate and export business performance reports.
        </p>
      </div>

      {reportCard(reports[0])}

      <h3 className="font-syne text-base font-bold text-[#1A2B4A]">
        Departmental Reports
      </h3>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {reports.slice(1).map(reportCard)}
      </div>

      {busy && (
        <p role="status" className="text-sm text-slate-600">
          Preparing the complete report document...
        </p>
      )}

      {error && (
        <div role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {bundle && bundle.month===month && (
        <div ref={preview}
          className="scroll-mt-6 rounded-xl border border-slate-200 bg-white p-5">

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">

            <div>

              <h3 className="font-syne text-lg font-bold text-[#1A2B4A]">
                {bundle.title}
              </h3>

              <p className="mt-1 text-xs text-slate-500">
                Generated {generated} PHT
              </p>

              <p className="mt-1 text-xs text-slate-500">
                {bundle.generatedBy}
              </p>

            </div>

            <div className="flex flex-wrap gap-2">

              <button type="button"
                className={secondary}
                disabled={busy!==null}
                onClick={()=>void generate(
                  reports.find(report=>
                    report.title===bundle.title
                  )!.id
                )}>
                <RefreshCw size={14}/> Regenerate
              </button>

              <button type="button"
                className={secondary}
                onClick={()=>save(bundle.csv)}>
                <Download size={14}/> Download CSV
              </button>

              <button type="button"
                className={primary}
                onClick={()=>save(bundle.pdf)}>
                <Download size={14}/> Download PDF
              </button>

            </div>
          </div>

          <PdfPreview key={bundle.generatedAt+bundle.pdf.filename} file={bundle.pdf}/>

          <p className="mt-3 text-xs text-slate-500">
            Preview and downloads use the same report snapshot.
            Regenerate to retrieve updated records.
          </p>

        </div>
      )}

    </section>
  );
}
