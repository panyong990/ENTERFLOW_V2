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

export interface AccountingDeliveryPage {
  items: AccountingDeliveryReceipt[]; total:number; page:number; pageSize:6;
  summary:{ready:number;generated:number;signed:number;fulfilled:number};
}
export async function getAccountingDeliveryPage(query:{page:number;q:string;filter:string;sort:string;deliveryId?:string},signal?:AbortSignal){
  const {deliveryId,...pageQuery}=query;
  const data=await api<AccountingDeliveryPage>("/api/phase2/accounting/delivery-receipts?"+queryString({...pageQuery,...(deliveryId?{deliveryId}:{}),view:"page",pageSize:6}),{signal});
  if(!data || !Array.isArray(data.items) || data.pageSize!==6 || !Number.isSafeInteger(data.total) || data.total<0 ||
    !Number.isSafeInteger(data.page) || data.page<1 || data.page>Math.max(1,Math.ceil(data.total/6)) ||
    data.items.length!==Math.min(6,Math.max(0,data.total-(data.page-1)*6)) ||
    new Set(data.items.map(r=>r.id)).size!==data.items.length ||
    data.items.some(r=>typeof r.id!=='string'||! /^[1-9]\d*$/.test(r.id)) ||
    !data.summary || ['ready','generated','signed','fulfilled'].some(k=>!Number.isSafeInteger(data.summary[k as keyof typeof data.summary])||data.summary[k as keyof typeof data.summary]<0)){
    throw new Error('Invalid delivery receipts page. Please retry.');
  }
  return data;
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
