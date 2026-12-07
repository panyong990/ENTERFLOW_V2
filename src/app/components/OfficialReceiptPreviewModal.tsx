import { Download, Printer } from "lucide-react";
import type { OfficialReceipt } from "../store/orders";
import { DocumentDialog, DocumentViewer } from "./DocumentViewer";

type StoredOfficialReceipt = Pick<OfficialReceipt, "orNumber" | "invoiceId" | "invoiceNo" | "clientName" | "documentDataUrl"> & { secure: true };

export function OfficialReceiptPreviewModal({ receipt, onClose }: { receipt: OfficialReceipt | StoredOfficialReceipt; onClose: () => void }) {
  if ("secure" in receipt) {
    return <DocumentViewer
      file={{ source: receipt.documentDataUrl, filename: `${receipt.orNumber}.pdf`, title: "Official Receipt", printable: true }}
      onClose={onClose}
    />;
  }
  return <DemoOfficialReceipt receipt={receipt} onClose={onClose} />;
}

// Demo receipts are generated from a structured record. Render its fields
// as React text and keep the original HTML solely as a download.
function DemoOfficialReceipt({ receipt, onClose }: { receipt: OfficialReceipt; onClose: () => void }) {
  const filename = `${receipt.orNumber}.html`;
  const download = /^data:text\/html(?:;charset=utf-8)?,/i.test(receipt.documentDataUrl) ? receipt.documentDataUrl : undefined;
  const fields = [
    ["OR Number", receipt.orNumber],
    ["Issue Date", new Date(receipt.issueDate).toLocaleDateString("en-US")],
    ["Client", receipt.clientName],
    ["Invoice", receipt.invoiceNo],
    ["Amount Covered", `₱${receipt.amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })}`],
    ["Issued By", receipt.issuedBy],
  ];
  const action = "inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-200 px-3 text-xs font-bold text-[#1A2B4A] hover:bg-slate-50";
  return <DocumentDialog title="Official Receipt" onClose={onClose}>
    {header => <>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
        <div>
          <h2 className="font-syne text-sm font-bold text-slate-900">Official Receipt</h2>
          <p className="break-all font-dm text-xs text-slate-600">{filename}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {download && <a className={action} href={download} download={filename}><Download aria-hidden="true" size={14} /> Download</a>}
          <button className={action} type="button" onClick={() => window.print()}><Printer aria-hidden="true" size={14} /> Print</button>
          {header}
        </div>
      </header>
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #demo-official-receipt, #demo-official-receipt * { visibility: visible !important; }
        [role="dialog"]:has(#demo-official-receipt) { position: static !important; transform: none !important; translate: none !important; width: auto !important; height: auto !important; overflow: visible !important; box-shadow: none !important; }
        [role="dialog"]:has(#demo-official-receipt) > header { display: none !important; }
      }`}</style>
      <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-4">
        <article id="demo-official-receipt" className="mx-auto max-w-3xl bg-white p-5 font-dm text-slate-900 sm:p-9">
          <h3 className="font-syne text-2xl font-bold text-[#1A2B4A]">Official Receipt</h3>
          <p className="my-4 text-sm">Prototype-generated receipt. Not a BIR-compliant document.</p>
          <dl>{fields.map(([label, value]) => <div key={label} className="grid grid-cols-[1fr_2fr] gap-3 border-b p-2.5">
            <dt className="text-xs uppercase text-slate-500">{label}</dt>
            <dd className="break-words text-sm">{value}</dd>
          </div>)}</dl>
        </article>
      </div>
    </>}
  </DocumentDialog>;
}
