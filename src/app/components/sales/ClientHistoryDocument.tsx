import { useState } from "react";
import { Eye } from "lucide-react";
import { DocumentPreviewButton } from "../DocumentViewer";
import { QuotationCard } from "./SalesDocumentSections";
import { SalesIssuedInvoice } from "./SalesIssuedInvoice";
import { mapSalesOrder } from "../../api/salesOrders.js";
import { mapSalesQuotation } from "../../api/salesOrderDocuments.js";
import type { SalesQuotation } from "../useSalesOrderDocuments";
import type { SalesOrderDetail } from "../useSalesOrders";

export interface ClientHistoryLinkedDoc {
  type: string; ref: string; id?: string; kind?: string; status?: string;
  source?: string; filename?: string; record?: SalesQuotation;
  detail?: SalesOrderDetail; invoiceId?: string;
}

const className = "font-dm flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200";
const style = { fontSize: 11, fontWeight: 600, color: "#1A2B4A" };

export function ClientHistoryDocument({ doc, client }: { doc: ClientHistoryLinkedDoc; client: { clientName: string; contactPerson: string } }) {
  const [previewInvoice, setPreviewInvoice] = useState(false);
  const label = <>{doc.type}: {doc.ref}{doc.status === "rejected" ? " (Rejected)" : ""}</>;
  const trigger = (open: () => void) => <button type="button" onClick={open} className={className + " hover:bg-white"} style={style}><Eye aria-hidden size={11} />{label}</button>;
  if (doc.kind === "quotation" && doc.record) return <QuotationCard quotation={mapSalesQuotation(doc.record)} client={client} previewOnly renderPreviewTrigger={trigger} />;
  if (doc.source) return <DocumentPreviewButton file={{ source: doc.source, filename: doc.filename, title: `${doc.type}: ${doc.ref}` }} className={className + " hover:bg-white"} style={style}><Eye aria-hidden size={11} />{label}</DocumentPreviewButton>;
  if (doc.kind === "invoice" && doc.detail && doc.invoiceId) return <>
    {trigger(() => setPreviewInvoice(true))}
    {previewInvoice && <SalesIssuedInvoice detail={mapSalesOrder(doc.detail)} invoiceId={doc.invoiceId} onClose={() => setPreviewInvoice(false)} />}
  </>;
  return <span className={className} style={style}>{label}</span>;
}
