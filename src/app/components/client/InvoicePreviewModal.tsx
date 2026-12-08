import { X, Printer } from "lucide-react";
import { quotationMoney, quotationVatLabel } from "../../../../shared/quotationPricing.mjs";
import { formatWorkflowDate } from "../../workflowTimestamps.mjs";
import { CompanyDocumentIdentity } from "../CompanyDocumentIdentity";
import type { ClientView } from "./adapters";
import type { Inquiry } from "./model";
import { useSettings } from "./data";
import { formatInvoiceCents, invoicePaymentSummary } from "./invoicePresentation.mjs";

export function InvoicePreviewModal({ inquiry, onClose }: { inquiry: Inquiry; onClose: () => void }) {
  const { settings } = useSettings(true);
  const invoice = (inquiry as ClientView).sourceInvoice;
  const quote = inquiry.quotationDoc;
  const items = quote?.lineItems ?? [];
  const summary = invoicePaymentSummary(invoice ?? {});
  const quotationReference = invoice?.quotationDisplayReference ?? quote?.revisionDisplayReference ??
    (invoice?.quotationReference && !/^QT-[a-f0-9-]{36}$/i.test(invoice.quotationReference) ? invoice.quotationReference : undefined);

  const packaging = quote?.packaging;
  const shipping = quote?.shipping;
  const vat = quote?.pricingSummary;
  const totals = [
    { label: "Product subtotal", amount: quotationMoney(quote?.recordedSubtotal ?? quote?.subtotal) },
    ...(packaging && !packaging.includeInUnit ? [{ label: "Separate packaging", amount: quotationMoney(packaging.recordedTotal ?? (packaging.qty * packaging.unitPrice).toFixed(2)) }] : []),
    ...(shipping && !shipping.includeInUnit ? [{ label: "Separate freight", amount: quotationMoney(shipping.recordedTotal ?? shipping.amount) }] : []),
  ];

  const included = [
    packaging?.includeInUnit && "Packaging",
    shipping?.includeInUnit && "Freight",
    vat?.applyVat && ["Exclusive", "Inclusive"].includes(vat.vatType) && "Applicable VAT",
  ].filter(Boolean);

  return <div className="invoice-print-root fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 sm:p-4" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label={`Invoice ${inquiry.invoiceNo ?? ""}`} className="invoice-dialog flex max-h-[95vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl" onClick={event => event.stopPropagation()}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 print:hidden">
        <h3 className="font-syne font-bold">Invoice {inquiry.invoiceNo}</h3>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => window.print()} className="rounded border border-slate-300 px-3 py-1.5 text-sm font-semibold"><Printer size={14} className="mr-1 inline" /> Print / Save PDF</button>
          <button type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
      </div>
      <div className="invoice-scroll min-h-0 overflow-auto bg-slate-100 p-2 sm:p-6 print:p-0">
        <div className="invoice-paper mx-auto max-w-[820px] border border-slate-200 bg-white p-4 sm:p-8">
          <header className="flex flex-wrap justify-between gap-4 border-b-2 border-slate-900 pb-4">
            <CompanyDocumentIdentity />
            <div className="text-right">
              <h4 className="font-syne text-xl font-extrabold">INVOICE</h4>
              <b>{inquiry.invoiceNo}</b>
              <p className="text-xs">{formatWorkflowDate(inquiry.invoiceDate)}</p>
            </div>
          </header>
          <div className="grid gap-3 border-b border-slate-200 py-4 text-sm sm:grid-cols-2">
            <div><b>Client</b><p>{inquiry.clientName}</p>{inquiry.contactPerson && <p>Attn: {inquiry.contactPerson}</p>}</div>
            <div>
              <p><b>Purchase Order</b> {invoice?.purchaseOrderReference ?? "Reference unavailable"}</p>
              {quotationReference && <p><b>Quotation</b> {quotationReference}</p>}
              <p><b>Payment Terms</b> {invoice?.paymentTermLabel || inquiry.paymentTerms}</p>
              {quote?.placeOfDelivery && <p><b>Place of Delivery</b> {quote.placeOfDelivery}</p>}
            </div>
          </div>
          <table className="mt-4 w-full border-collapse text-left text-xs">
            <thead className="bg-[#1A2B4A] text-white"><tr>
              {["Product", "Qty", "Unit price", "Amount"].map(label => <th key={label} className="p-2">{label}</th>)}
            </tr></thead>
            <tbody>
              {!items.length && <tr><td colSpan={4} className="p-3 text-slate-600">Invoice line allocation is unavailable.</td></tr>}
              {items.map(item => <tr key={item.no} className="border-b border-slate-200 align-top">
                <td className="break-words p-2"><b>{item.description}</b>{item.subDescription && <div className="text-slate-600">{item.subDescription}</div>}</td>
                <td className="p-2">{item.qty}</td>
                <td className="p-2">{quotationMoney(item.recordedUnitPrice ?? item.unitPrice, 4)}</td>
                <td className="p-2 font-semibold">{quotationMoney(item.recordedLineTotal ?? item.lineTotal)}</td>
              </tr>)}
            </tbody>
          </table>
          <div className="ml-auto mt-4 max-w-sm text-sm">
            {totals.map(row => <div key={row.label} className="flex justify-between gap-2 py-1"><span>{row.label}</span><b>{row.amount}</b></div>)}
            {included.length > 0 && <p className="py-1 text-xs text-slate-600">Already included in the product subtotal: {included.join(", ")}.</p>}
            {vat && <p className="py-1 text-xs text-slate-600">{quotationVatLabel(vat)}</p>}
            <div className="mt-2 flex justify-between rounded bg-[#1A2B4A] p-2 font-bold text-white"><span>Total</span><span>{formatInvoiceCents(summary.total)}</span></div>
          </div>
          <section className="mt-5 rounded border border-slate-200 p-3 text-sm" aria-label="Payment summary">
            <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1">
              <dt>Invoice total</dt><dd>{formatInvoiceCents(summary.total)}</dd>
              <dt>Required downpayment{quote?.downpaymentPercent ? ` · ${quote.downpaymentPercent}%` : ""}</dt><dd>{formatInvoiceCents(summary.required)}</dd>
              <dt>Verified payments</dt><dd>{formatInvoiceCents(summary.verified)}</dd>
              <dt className="font-bold">Outstanding balance</dt><dd className="font-bold">{formatInvoiceCents(summary.outstandingBalance)}</dd>
              <dt>Projected balance after downpayment verification</dt><dd>{formatInvoiceCents(summary.afterDeposit)}</dd>
              <dt>Balance due date</dt>
              <dd>{invoice?.paymentCycleStartedAt ? formatWorkflowDate(invoice.dueOn, "Due date unavailable") : "Pending signed delivery receipt"}</dd>
            </dl>
          </section>
          <section className="mt-4 rounded border border-slate-200 p-3 text-sm" aria-label="Payment instructions">
            <h5 className="mb-2 font-semibold">Payment instructions{settings.paymentMethods.length > 0 && settings.paymentMethods.every(method => /^TEST ONLY\s*-\s*/i.test(method.details)) && <span className="ml-2 text-xs font-normal text-slate-500">Sample details - do not use for payment</span>}</h5>
            {settings.paymentMethods.length > 0
              ? settings.paymentMethods.map(method => <div key={method.id} className="mb-2">
                <b>{method.label}</b>{/^TEST ONLY\s*-\s*/i.test(method.details) && !settings.paymentMethods.every(item => /^TEST ONLY\s*-\s*/i.test(item.details)) && <span className="ml-2 text-xs text-slate-500">Sample - do not use for payment</span>}<p className="whitespace-pre-line break-words">{method.details.replace(/^TEST ONLY\s*-\s*/i, "")}</p>
              </div>)
              : <p>Confirmed payment instructions are unavailable. Contact Accounting.</p>}
          </section>
        </div>
      </div>
    </div>
    <style>{`@media print {
      body * { visibility: hidden; }
      .invoice-print-root, .invoice-print-root * { visibility: visible; }
      .invoice-print-root { display: block !important; position: absolute !important; inset: 0 auto auto 0 !important; width: 100%; padding: 0 !important; background: white !important; }
      .invoice-dialog, .invoice-scroll { display: block !important; overflow: visible !important; max-height: none !important; box-shadow: none !important; background: white !important; }
      .invoice-paper { border: 0 !important; }
      .invoice-paper tr { break-inside: avoid; }
    }`}</style>
  </div>;
}
