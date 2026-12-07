import { useRef, useState } from "react";
import type { ClientInvoice } from "../../api/clientPortal";
import { generateSalesInvoice } from "../../api/salesOrderDocuments.js";
import { getSalesOrder, mapSalesOrder } from "../../api/salesOrders.js";
import type { SalesOrderDetail } from "../useSalesOrders";
import { uncertainWrite } from "./cancellationModel.mjs";
import { canGenerateInvoiceForPurchaseOrder, currentSalesPurchaseOrder } from "./pipelineModel.mjs";

type InvoiceAction = { busy?: boolean; error?: string; unconfirmed?: boolean; invoice?: ClientInvoice };

export function useSalesInvoiceGeneration() {
  const [invoiceActions, setInvoiceActions] = useState<Record<string, InvoiceAction>>({});
  // The ref blocks repeat clicks synchronously and outlives a pipeline card refresh.
  const current = useRef<Record<string, InvoiceAction>>({});
  const setAction = (id: string, action: InvoiceAction) => {
    current.current = { ...current.current, [id]: action };
    setInvoiceActions(current.current);
  };

  const issueInvoice = async (orderId: string, purchaseOrderId: string, checkOnly = false) => {
    const previous = current.current[orderId];
    if (previous?.busy || previous?.invoice || Boolean(previous?.unconfirmed) !== checkOnly) return;
    setAction(orderId, { busy: true, unconfirmed: checkOnly });
    let requested = false;
    try {
      const detail = mapSalesOrder(await getSalesOrder(orderId)) as SalesOrderDetail;
      const existing = (detail.invoices as ClientInvoice[]).find(invoice =>
        invoice.purchaseOrderId === purchaseOrderId && ['issued', 'partially_paid', 'paid'].includes(invoice.status ?? ''));
      if (existing) {
        setAction(orderId, { invoice: existing });
        return existing;
      }
      if (checkOnly) {
        setAction(orderId, { unconfirmed: true, error: "Issuance is still unconfirmed. Check invoice status again before retrying." });
        return;
      }
      const po = currentSalesPurchaseOrder(detail, purchaseOrderId);
      if (!po || detail.stageCode !== "po" || detail.archivedAt || detail.invoices.length ||
        detail.requests.some((request: any) => request.kind === "cancellation" && request.status === "pending") ||
        !canGenerateInvoiceForPurchaseOrder(detail, po)) {
        throw new Error("Invoice requirements changed. Refresh the Sales order and review the approved PO.");
      }
      requested = true;
      const invoice = await generateSalesInvoice(orderId) as ClientInvoice;
      if (!invoice?.id || invoice.orderId !== orderId || invoice.purchaseOrderId !== purchaseOrderId ||
        invoice.quotationId !== po.acceptedQuotationId || !['issued', 'partially_paid', 'paid'].includes(invoice.status ?? '')) {
        setAction(orderId, { unconfirmed: true, error: "The invoice response could not be confirmed. Check invoice status before retrying." });
        return;
      }
      setAction(orderId, { invoice });
      return invoice;
    } catch (cause) {
      const unconfirmed = checkOnly || requested && uncertainWrite(cause);
      const message = cause instanceof Error ? cause.message : "Unable to generate the invoice.";
      setAction(orderId, { unconfirmed, error: unconfirmed ? `${message} Check invoice status before retrying.` : message });
    }
  };

  return { invoiceActions, issueInvoice };
}
