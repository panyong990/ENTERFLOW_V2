import type { ClientInvoice, ClientProfile } from "../../api/clientPortal";
import type { SalesOrderDetail } from "../useSalesOrders";
import { project, type OrderBundle } from "../client/adapters";
import { InvoicePreviewModal } from "../client/InvoicePreviewModal";

// Sales and Client use the same existing invoice document and linked quotation snapshot.
export type SalesInvoicePreviewDetail = Pick<SalesOrderDetail, 'id' | 'reference' | 'companyName' | 'items' | 'jobOrders' | 'payments' | 'invoices' | 'quotations'> & {
  contactPerson?: string | null;
  purchaseOrders?: SalesOrderDetail['purchaseOrders'];
};
export function SalesIssuedInvoice({ detail, invoiceId, confirmedInvoice, onClose }: { detail: SalesInvoicePreviewDetail; invoiceId?: string; confirmedInvoice?: ClientInvoice; onClose: () => void }) {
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
