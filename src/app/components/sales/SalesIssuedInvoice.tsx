import type { ClientInvoice, ClientProfile, ClientQuotation, ClientPurchaseOrder } from "../../api/clientPortal";
import type { SalesOrderDetail } from "../useSalesOrders";
import { project, type OrderBundle } from "../client/adapters";
import { InvoicePreviewModal } from "../client/InvoicePreviewModal";

// Sales and Client use the same existing invoice document and linked quotation snapshot.
export function SalesIssuedInvoice({ detail, invoiceId, confirmedInvoice, onClose }: { detail: SalesOrderDetail; invoiceId?: string; confirmedInvoice?: ClientInvoice; onClose: () => void }) {
  const records = (detail.invoices?.filter(Boolean) ?? []) as ClientInvoice[];
  const useConfirmation = confirmedInvoice?.id === invoiceId && confirmedInvoice?.orderId === detail.id &&
    !records.some(record => record.id === invoiceId);
  const bundle = { order: { ...detail, items: detail.items?.filter(Boolean) ?? [] },
    quotations: detail.quotations?.filter(Boolean) ?? [], purchaseOrder: detail.purchaseOrders?.[0] ?? null,
    jobOrders: detail.jobOrders ?? [], shipments: [], invoices: useConfirmation ? [...records, confirmedInvoice] : records,
    payments: detail.payments?.filter(Boolean) ?? [], errors: [] } as unknown as OrderBundle;
  const invoices = project(bundle, { companyName: detail.companyName, contactPerson: detail.contactPerson } as ClientProfile, "invoices");
  const invoice = invoiceId === undefined ? invoices[0] : invoices.find(view => view.sourceInvoice?.id === invoiceId);
  return invoice ? <InvoicePreviewModal inquiry={invoice} onClose={onClose} /> : <p role="alert">Invoice details unavailable.</p>;
}


export function SalesInvoicePreparation({
  detail, onClose, onSend, busy, error, unconfirmed
}: {
  detail: SalesOrderDetail;
  onClose: () => void;
  onSend: () => void;
  busy: boolean;
  error: string;
  unconfirmed: boolean;
}) {
  const po = (detail.purchaseOrders as unknown as ClientPurchaseOrder[])
    .find(record => record.id === detail.purchaseOrderId);

  const quotation = (detail.quotations as unknown as ClientQuotation[])
    .find(record => record.id === po?.acceptedQuotationId &&
      record.status === "accepted");

  if (!po || po.status !== "validated" || !quotation) {
    return <p role="alert">The approved PO and accepted quotation could not be matched.</p>;
  }

  const total = Number(quotation.totalAmount);
  const required = Number(quotation.downpaymentAmount);
  const percent = Number(quotation.downpaymentPercent);

  if (!Number.isFinite(total) || total <= 0 ||
      !Number.isFinite(required) || required <= 0 ||
      required > total || ![20, 50].includes(percent) ||
      !quotation.lines?.length) {
    return <p role="alert">The accepted quotation contains incomplete invoice data.</p>;
  }

  const preview: ClientInvoice = {
    id: "preview-only",
    orderId: detail.id,
    quotationId: quotation.id,
    purchaseOrderId: po.id,
    purchaseOrderReference: po.businessReference ?? po.reference,
    reference: "DRAFT",
    issuedOn: "",
    dueOn: null,
    paymentTermLabel: quotation.paymentTermLabel ?? "",
    amount: quotation.totalAmount,
    requiredDownpayment: quotation.downpaymentAmount,
    paymentCycleStartedAt: null,
    verifiedAmount: "0.00",
    verifiedDownpaymentAmount: "0.00"
  };

  const bundle = {
    order: { ...detail, items: detail.items?.filter(Boolean) ?? [] },
    quotations: [quotation],
    purchaseOrder: po,
    jobOrders: [],
    shipments: [],
    invoices: [preview],
    payments: [],
    errors: []
  } as unknown as OrderBundle;

  const invoice = project(bundle, {
    companyName: detail.companyName,
    contactPerson: detail.contactPerson
  } as ClientProfile, "invoices")[0];

  return invoice
    ? <InvoicePreviewModal
        inquiry={invoice}
        onClose={onClose}
        onSend={onSend}
        canSend
        busy={busy}
        error={error}
        unconfirmed={unconfirmed}
      />
    : <p role="alert">Invoice preparation is unavailable.</p>;
}
