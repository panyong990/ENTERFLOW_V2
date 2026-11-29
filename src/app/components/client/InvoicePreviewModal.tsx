import { formatWorkflowDate, formatWorkflowTimestamp } from "../../workflowTimestamps.mjs";
import { displayNumber } from "./adapters";
import { X, Printer, Download } from "lucide-react";
import type { Inquiry } from "./model";
import { invoiceAvailable, invoiceTotal, paymentState, poNumberForDisplay } from "./model";
import { useSettings } from "./data";

export function InvoicePreviewModal({ inquiry, onClose, onSend, canSend = false, busy = false, error = "", unconfirmed = false }: { inquiry: Inquiry; onClose: () => void; onSend?: () => void; canSend?: boolean; busy?: boolean; error?: string; unconfirmed?: boolean }) {
  const { settings } = useSettings();
  const draft = canSend && Boolean(onSend);
  const close = () => { if (!busy) onClose(); };
  const total = draft
    ? inquiry.invoiceAmount ?? 0
    : invoiceTotal(inquiry);
  const state = paymentState(inquiry);
  const percent = inquiry.quotationDoc?.downpaymentPercent ?? inquiry.downpaymentPercent ?? 0;
  const paymentType = state.currentPaymentType;
  const paymentAmount = draft
    ? inquiry.downpaymentAmount ?? 0
    : paymentType === "DOWNPAYMENT"
      ? state.remainingDownpayment
      : state.remainingInvoiceBalance;
  const paymentLabel = draft ? "DOWNPAYMENT REQUIRED - " + percent + "%" : state.state === "FULLY_PAID" ? "FULLY PAID"
    : paymentType === "DOWNPAYMENT" ? `DOWNPAYMENT REQUIRED — ${percent}%`
    : paymentType === "BALANCE_PAYMENT" ? "BALANCE DUE"
    : "FULL PAYMENT REQUIRED";
  // The invoice's exact PO/quotation association is resolved by the adapter.
  const items = inquiry.quotationDoc?.lineItems ?? [];

  const money = (n: number, maximumFractionDigits = 2) => Number.isFinite(n)
    ? `₱${displayNumber(n, { minimumFractionDigits: 2, maximumFractionDigits })}` : "Unavailable";

  return <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,.7)" }} onClick={close}>
    <div className="bg-white rounded-xl w-full max-w-4xl flex flex-col" style={{ maxHeight: "95vh", boxShadow: "0 24px 48px rgba(15,23,42,.35)" }} onClick={(e) => e.stopPropagation()}>
      <div className="px-6 py-3 border-b border-slate-200 flex items-center justify-between print:hidden">
        <div><h3 className="font-syne" style={{ fontSize: 15, fontWeight: 700 }}>{draft ? "Invoice Preview" : "Invoice " + inquiry.invoiceNo}</h3><p className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{draft ? "Review before sending to client" : "Shared invoice document"}{inquiry.quotationDoc?.revisionDisplayReference && ` · Quotation ${inquiry.quotationDoc.revisionDisplayReference}`}</p></div>
        <div className="flex items-center gap-2">{!draft && <><button onClick={() => window.print()} className="px-3 py-1.5 rounded-md border border-slate-300 font-dm" style={{ fontSize: 12, fontWeight: 700 }}><Printer size={13} className="inline mr-1" />Print</button><button onClick={() => window.print()} className="px-3 py-1.5 rounded-md text-white font-dm" style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 700 }}><Download size={13} className="inline mr-1" />Download PDF</button></>}<button disabled={busy} onClick={close} aria-label="Close"><X size={18} /></button></div>
      </div>
      <div className="overflow-auto p-8" style={{ backgroundColor: "#F4F6F9" }}>
        <div className="bg-white mx-auto p-8" style={{ maxWidth: 820, border: "1px solid #E2E8F0" }}>
          <div className="flex justify-between pb-5 border-b-2 border-slate-900"><div><div className="font-syne" style={{ fontSize: 18, fontWeight: 800 }}>ENTER-FIL INDUSTRIAL PRODUCTS</div><div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>Company address unavailable from the Client API</div></div><div className="text-right"><div className="font-syne" style={{ fontSize: 30, fontWeight: 800 }}>INVOICE</div><div className="font-dm mt-2" style={{ fontSize: 11 }}><b>{draft ? "DRAFT - Number assigned upon issuance" : inquiry.invoiceNo}</b><br />Date: {formatWorkflowDate(inquiry.invoiceDate)}<br />Issued: {formatWorkflowTimestamp(inquiry.invoiceIssuedAt)}</div></div></div>
          <div className="grid grid-cols-2 gap-4 py-5 border-b border-slate-200 font-dm" style={{ fontSize: 12 }}><div><b>Client</b><br />{inquiry.clientName}<br />Attn: {inquiry.contactPerson}</div><div><b>PO No.</b><br />{poNumberForDisplay(inquiry) ?? inquiry.code}<br />{inquiry.quotationDoc?.quotationNo && <><b>Quotation:</b> {inquiry.quotationDoc.quotationNo}<br /></>}<b>Payment Terms:</b> {inquiry.quotationDoc?.termsOfPayment ?? inquiry.paymentTerms}<br /><b>Place of Delivery:</b> {inquiry.quotationDoc?.placeOfDelivery ?? "—"}</div></div>
          <table className="w-full mt-5" style={{ borderCollapse: "collapse" }}><thead><tr style={{ backgroundColor: "#1A2B4A" }}>{["ITEM / PRODUCT", "DESCRIPTION / SPECIFICATION", "QTY", "UNIT PRICE", "AMOUNT"].map((h) => <th key={h} className="text-white font-dm px-3 py-2 text-left" style={{ fontSize: 10 }}>{h}</th>)}</tr></thead><tbody>{!items.length && <tr><td colSpan={5} className="px-3 py-4 text-sm text-slate-500">Invoice line allocation is unavailable.</td></tr>}{items.map((item, i) => <tr key={i} className="border-b border-slate-200"><td className="px-3 py-3 font-dm" style={{ fontSize: 12, fontWeight: 700 }}>{item.description}</td><td className="px-3 py-3 font-dm" style={{ fontSize: 11, color: "#475569" }}>{item.subDescription || "—"}</td><td className="px-3 py-3 font-mono-jb" style={{ fontSize: 12 }}>{item.qty}</td><td className="px-3 py-3 font-mono-jb" style={{ fontSize: 12 }}>{money(item.unitPrice, 4)}</td><td className="px-3 py-3 font-mono-jb" style={{ fontSize: 12, fontWeight: 700 }}>{money(item.lineTotal ?? item.unitPrice * item.qty)}</td></tr>)}</tbody></table>
          <div className="flex justify-end mt-5"><div className="w-64 font-dm" style={{ fontSize: 12 }}><div className="flex justify-between py-1"><span>SUBTOTAL</span><b>{money(inquiry.quotationDoc?.subtotal ?? total)}</b></div>{inquiry.quotationDoc?.packaging && (
    <div className="flex justify-between py-1 gap-2">
      <span>Packaging{inquiry.quotationDoc.packaging.includeInUnit ? " (included)" : ""}</span>
      <b>{money(inquiry.quotationDoc.packaging.qty * inquiry.quotationDoc.packaging.unitPrice)}</b>
    </div>
  )}
  {inquiry.quotationDoc?.shipping && (
    <div className="flex justify-between py-1 gap-2">
      <span>Shipping{inquiry.quotationDoc.shipping.includeInUnit ? " (included)" : ""}</span>
      <b>{money(inquiry.quotationDoc.shipping.amount)}</b>
    </div>
  )}
  {Number(inquiry.quotationDoc?.pricingSummary?.discountAmount ?? 0) > 0 && (
    <div className="flex justify-between py-1">
      <span>Discount</span>
      <b>-{money(Number(inquiry.quotationDoc?.pricingSummary?.discountAmount))}</b>
    </div>
  )}
  {Number(inquiry.quotationDoc?.pricingSummary?.vatAmount ?? 0) > 0 && (
    <div className="flex justify-between py-1">
      <span>VAT</span>
      <b>{money(Number(inquiry.quotationDoc?.pricingSummary?.vatAmount))}</b>
    </div>
  )}
  <div className="flex justify-between py-2 mt-1 text-white px-3 rounded" style={{ backgroundColor: "#1A2B4A", fontSize: 15 }}><span>TOTAL</span><b>{money(total)}</b></div></div></div>
          <div className="mt-6 rounded-lg p-4" style={{ backgroundColor: "#EFF6FF", border: "1.5px solid #BFDBFE" }}>
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#1E40AF" }}>PAYMENT REQUIRED</div>
            <div className="grid grid-cols-2 gap-1 mt-2 font-dm" style={{ fontSize: 12 }}>
              <b>{paymentLabel}</b><b>{money(paymentAmount)}</b>
  {draft && <>
    <span>OUTSTANDING BALANCE</span><b>{money(total)}</b>
    <span>PROJECTED AFTER VERIFIED DOWNPAYMENT</span>
    <b>{money(total - paymentAmount)}</b>
  </>}
              {percent > 0 && <><span>INVOICE TOTAL</span><b>{money(total)}</b></>}
              {!draft && paymentType === "DOWNPAYMENT" && <><span>OUTSTANDING BALANCE</span><b>{money(state.remainingInvoiceBalance)}</b><span>PROJECTED AFTER VERIFIED DOWNPAYMENT</span><b>{money(state.remainingInvoiceBalance - state.remainingDownpayment)}</b></>}
              {!draft && paymentType === "BALANCE_PAYMENT" && <><span>PREVIOUSLY VERIFIED</span><b>{money(state.totalVerifiedPayments)}</b></>}
              {!draft && state.state === "FULLY_PAID" && <><span>REMAINING BALANCE</span><b>{money(0)}</b></>}
            </div>
          </div>
          <div className="mt-4 rounded-lg p-4" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
            <div className="font-dm mb-3" style={{ fontSize: 11, fontWeight: 800, color: "#0F172A", letterSpacing: 0.4 }}>PAYMENT INFORMATION</div>
            {settings.paymentMethods.length > 0 ? (
              <div className="flex flex-col gap-3">
                {settings.paymentMethods.map((method) => (
                  <div key={method.id} className="rounded-md bg-white px-3 py-2" style={{ border: "1px solid #E2E8F0" }}>
                    <div className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A" }}>{method.label}</div>
                    <div className="font-dm mt-1" style={{ fontSize: 11, color: "#475569", whiteSpace: "pre-line" }}>{method.details}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="font-dm grid grid-cols-2 gap-2" style={{ fontSize: 12, color: "#475569" }}>
                <span>Bank</span><b>{settings.bankDetails.bankName}</b>
                <span>Account Name</span><b>{settings.bankDetails.accountName}</b>
                <span>Account Number</span><b>{settings.bankDetails.accountNumber}</b>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4 mt-5 font-dm" style={{ fontSize: 12 }}><span>Due date</span><b>{inquiry.paymentCycleStartedAt ? inquiry.invoiceDueDate ?? "—" : "—"}</b><span>Invoice status</span><b>{draft ? "Draft - Sales review" : invoiceAvailable(inquiry) ? "Issued — available to client" : "Unavailable"}</b></div>
        </div>
      </div>
      {draft && (
        <div className="px-6 py-4 border-t border-slate-200 print:hidden">
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button"
              disabled={busy}
              onClick={close}
              className="px-4 py-2 rounded-md font-dm text-sm text-slate-600">
              Cancel
            </button>
            <button type="button"
              disabled={busy}
              onClick={onSend}
              className="px-4 py-2 rounded-md text-white font-dm text-sm font-bold bg-[#C8102E] disabled:opacity-40">
              {busy ? "Processing..." : unconfirmed
                ? "CHECK INVOICE STATUS"
                : "SEND INVOICE TO CLIENT"}
            </button>
          </div>
        </div>
      )}
    </div>
  </div>;
}
