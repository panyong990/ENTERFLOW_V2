import { api, queryString } from "./client";
import type { LogisticsShipment } from "./logisticsShipments";

export interface AccountingDeliveryReceipt extends LogisticsShipment {
  purchaseOrderReference?: string | null;
  salesInvoiceReference?: string | null;
  contactPerson?: string | null;
  clientAddress?: string | null;
  placeOfDelivery?: string | null;
  paymentTermCode?: string | null;
  receiptDocumentId?: string | null;
  deliveryReceipts?: { id: string; reference: string | null; generatedAt: string | null; sentToLogisticsAt: string | null; sentToClientAt: string | null; documentId?: string }[];
  signedReceiptDocumentId?: string | null;
  signedReceiptReceivedAt?: string | null;
  waybillItems?: { name: string; quantity: string; unitPrice?: string | null; lineAmount?: string | null }[];
}

export function listAccountingDeliveryReceipts(signal?: AbortSignal) {
  return api<AccountingDeliveryReceipt[]>(
    "/api/phase2/accounting/delivery-receipts?" + queryString({ limit: 100 }),
    { signal }
  );
}

export function getAccountingDeliveryReceipt(id: string, signal?: AbortSignal) {
  return api<AccountingDeliveryReceipt>(
    "/api/phase2/accounting/delivery-receipts/" + encodeURIComponent(id),
    { signal }
  );
}

export function generateAccountingDeliveryReceipt(id: string) {
  return api<unknown>(
    "/api/phase2/accounting/deliveries/" + encodeURIComponent(id) + "/generate-receipt",
    { method: "POST", body: {} }
  );
}

export function sendAccountingDeliveryReceipt(id: string) {
  return api<unknown>(
    "/api/phase2/accounting/deliveries/" + encodeURIComponent(id) + "/handoff-receipt",
    { method: "POST", body: { confirmed: true } }
  );
}

export function accountingReceiptDocumentPath(deliveryId: string, documentId: string) {
  return "/api/phase2/documents/deliveries/" + encodeURIComponent(deliveryId)
    + "/files/" + encodeURIComponent(documentId);
}
