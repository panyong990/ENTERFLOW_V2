import { api, queryString } from './client';

export interface LogisticsShipment {
  completedAt?: string | null;
  deliveryReceiptSentToClientAt?: string | null;
  paymentCycleStartedAt?: string | null;
  invoiceDueDate?: string | null;
  purchaseOrderReference?: string | null;
  salesInvoiceReference?: string | null;
  invoiceAmount?: string | number | null;
  itemNames?: string | null;
  totalQuantity?: string | number | null;
  receiptDocumentId?: string | null;
  signedReceiptDocumentId?: string | null;
  signedReceiptReceivedAt?: string | null;
  waybillItems?: { name: string; quantity: string }[];
  id: string;
  jobOrderId: string;
  orderId: string;
  orderReference: string;
  companyName: string;
  jobOrderReference: string;
  deliveryMethodLabel: string | null;
  status: string;
  trackingReference: string | null;
  trackingLink: string | null;
  estimatedDeliveryDate: string | null;
  expectedPickupDate: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  updatedAt: string | null;
  waybillReference: string | null;
  waybillPrintedAt: string | null;
  deliveryReceiptReference: string | null;
  deliveryReceiptGeneratedAt: string | null;
  deliveryReceiptSentToLogisticsAt: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  recipientEmail?: string | null;
  deliveryAddress?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  vehiclePlate?: string | null;
  pickupPerson?: string | null;
  pickupPhone?: string | null;
  pickupEmail?: string | null;
  pickupVehiclePlate?: string | null;
  fulfillmentCompletedAt?: string | null;
  waybills?: { id: string; reference: string | null; shipmentId: string; printedAt: string | null }[];
  deliveryReceipts?: { id: string; reference: string | null; documentId?: string | null; generatedAt: string | null; sentToLogisticsAt: string | null; sentToClientAt: string | null }[];
}

export interface ShipmentFilters { view: 'active' | 'history'; page: number; pageSize: number; q: string; status: string; dateFilter: string }
export interface ShipmentPage { items: LogisticsShipment[]; total: number; page: number; pageSize: number }
export async function pageLogisticsShipments(filters: ShipmentFilters, signal?: AbortSignal) {
  const result = await api<ShipmentPage>(`/api/logistics/shipments?${queryString({...filters})}`, {signal});
  if (!result || !Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0 ||
      !Number.isInteger(result.page) || result.page < 1 || result.pageSize !== filters.pageSize ||
      result.items.length > result.pageSize || result.items.length > result.total ||
      result.page > Math.max(1,Math.ceil(result.total/result.pageSize)) ||
      result.items.some(r=>!r || typeof r.id !== 'string' || !/^[1-9]\d{0,19}$/.test(r.id) ||
        !(filters.view==='active'?['pending','in_transit']:['delivered','picked_up']).includes(r.status)) ||
      new Set(result.items.map(r=>r.id)).size !== result.items.length) throw new Error('Invalid shipment page response.');
  return result;
}

export function listLogisticsShipments(options: { limit?: number; status?: string; signal?: AbortSignal } = {}) {
  const { signal, ...filters } = options;
  return api<LogisticsShipment[]>(`/api/logistics/shipments?${queryString({ limit: filters.limit ?? 100, ...(filters.status ? { status: filters.status } : {}) })}`, { signal });
}

export function getLogisticsShipment(id: string, signal?: AbortSignal) {
  return api<LogisticsShipment>(`/api/logistics/shipments/${encodeURIComponent(id)}`, { signal });
}
