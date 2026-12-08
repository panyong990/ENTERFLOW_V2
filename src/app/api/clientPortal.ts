import { api, queryString } from "./client";
import type { CompanyAddress, CompanyAddressProfile } from "../components/CompanyAddressFields";

export interface ClientProfile extends CompanyAddressProfile {
  preferredDeliveryMethodId?: string | null;
  id: string; companyName: string; industry: string | null; contactPerson: string | null;
  representativeFirstName?: string | null; representativeMiddleName?: string | null; representativeLastName?: string | null;
  email: string | null; phone: string | null; addressLine1: string | null; addressLine2: string | null;
  cityProvince: string | null; postalCode: string | null; paymentTermCode: string | null;
  paymentTermLabel: string | null; active: boolean; joinedOn: string | null;
}
export type ClientProfileUpdate = Partial<Pick<ClientProfile, 'industry' | 'phone' | 'addressLine1' | 'addressLine2' | 'cityProvince' | 'postalCode' | 'preferredDeliveryMethodId'>> & {
  addressComponents?: CompanyAddress;
};

export interface ClientOrder {
  contactPerson?: string | null;
  legacyReference?: string;
  archiveReason?: "rejected" | "cancelled" | null; archiveNote?: string | null; archivedAt?: string | null;
  pendingCancellation?: { reason: string; requestedAt: string; requestedBy: "client" | "management" } | null;
  id: string; reference: string; stageLabel: string | null; paymentTermLabel: string | null;
  deliveryMethodLabel: string | null; submittedAt: string | null; requestedDeliveryDate: string | null;
  fulfillmentCompletedAt: string | null; updatedAt: string | null; itemCount: number;
}

export interface ClientOrderItem { id: string; lineNumber: number; quantity: string | number; specificationId: string; [key: string]: unknown }
export interface ClientOrderDetail extends ClientOrder {
  latestQuotationStatus?: string | null;
  items: ClientOrderItem[];
  quotations?: ClientQuotation[];
  purchaseOrder?: ClientPurchaseOrder | null;
  jobOrders?: ClientJobOrder[];
  deliveries?: ClientShipment[];
  invoices?: ClientInvoice[];
  payments?: ClientPayment[];
  unavailableSections?: string[];
  revisionRequests?: { id: string; quotationReference?: string; quotationDisplayReference?: string; reason: string; status: "pending" | "approved" | "rejected" | "completed"; quotationId?: string; revisionNumber?: number; reviewNote?: string | null; fulfilled?: boolean | number; requestedAt: string; decidedAt: string | null }[];
  cancellationHistory?: { reason: string; resolution: "pending" | "approved" | "declined" | "completed"; requestedAt: string; requestedBy: "client" | "management"; response?: string; resolvedAt?: string | null }[];
}
export interface ClientQuotationLine { id: string; quotationId: string; lineNumber: number; description: string; subDescription: string | null; quantity: string | number; unitLabel: string | null; unitPrice: string; lineTotal?: string }
export interface ClientQuotation {
  deliveryMethodId?: string | null;
  deliveryMethodLabel?: string | null;
  subtotal?: string;
  addonsTotal?: string;
  discountPercent?: string | number | null;
  pricingSummary?: {discountAmount:string;vatType:string;vatRate:string;applyVat:boolean;vatAmount:string} | null;
}
export interface ClientQuotation { id: string; reference: string; displayReference?: string; revisionDisplayReference?: string; revisionNumber: number; status: "sent" | "superseded" | "accepted" | "rejected" | "expired"; isLatestRevision?: boolean; createdAt?: string | null; downpaymentValid?: boolean; decision?: "accepted" | "rejected" | null; decisionReason?: string | null; decidedAt?: string | null; issuedOn: string | null; validUntil: string | null; paymentTermLabel: string | null; timeOfDelivery: string | null; placeOfDelivery: string | null; note?: string | null; noteHighlighted?: boolean; totalAmount: string; downpaymentPercent: string | number; downpaymentAmount: string; sentAt: string | null; addons?: { id: string; quotationId: string; kind: "packaging" | "shipping"; materialId: string | null; label: string; quantity: string | number; unitPrice: string | number; lineTotal?: string; includeInUnitPrice: boolean }[]; lines: ClientQuotationLine[] }
export interface ClientQuotationDecision { decision: "accepted" | "rejected"; reason?: string }
export interface ClientQuotationRevisionRequest { reason: string; quotationId?: string }
export interface ClientCancellationRequest { reason: string; termsAcknowledged: true }
export interface ClientDocumentMetadata { id: string; purchaseOrderId?: string | null; proofFileId?: string | null; originalFilename?: string | null; mimeType?: string | null; sizeBytes?: string | number | null; state?: string | null; uploadedAt?: string | null }
export interface ClientPurchaseOrder { businessReference?: string; submissionNumber?: number; submissions?: ClientPurchaseOrder[]; decisions?: {status:string;reason:string|null;decidedAt:string|null}[]; decidedAt?: string | null; legacyReference?: string; id: string; acceptedQuotationId: string | null; acceptedQuotationReference: string | null; acceptedQuotationDisplayReference?: string; reference: string; clientReference: string | null; fileId?: string | null; uploadedAt: string | null; submittedAt?: string | null; receivedAt: string | null; clearedAt: string | null; files?: ClientDocumentMetadata[]; status?: "received" | "validated" | "rejected" | "pending"; decisionReason?: string | null }
export interface ClientPurchaseOrderSubmission { legacyReference?: string; reference: string; quotationId: string; documentId: string; deliveryMethodId: string }
export interface ClientJobOrder { purchaseOrderId?: string; itemNames?: string | null; statusCode?: string; id: string; reference: string; quantity: number; productionDueDate: string; status?: string; productionStageLabel: string | null; completedAt: string | null; completed: boolean }
export interface ClientShipment {
  itemNames?: string | null;
  totalQuantity?: string | null;
  clientReceiptReference?: string | null;
  clientReceiptDocumentId?: string | null;
  clientReceiptSentAt?: string | null;
  clientSignedReceiptDocumentId?: string | null;
  clientSignedReceiptReceivedAt?: string | null;
  clientSignedReceiptFilename?: string | null;
  trackingLink?: string | null;
   statusCode?: string; id: string; orderId: string; jobOrderId: string; deliveryMethodLabel: string; status?: string; trackingReference: string | null; estimatedDeliveryDate: string | null; expectedPickupDate: string | null; dispatchedAt?: string | null; deliveredAt?: string | null }
export interface ClientInvoice {
      ledgerSection?: 'downpayment' | 'active-cycle' | 'history';
      officialReceiptDocumentId?: string | null;
      officialReceiptReference?: string | null;
      officialReceiptIssuedAt?: string | null;
      officialReceiptStatus?: "issued" | "not_issued" | "conflict" | "unavailable";
     orderId?: string; quotationId?: string; quotationReference?: string; quotationDisplayReference?: string; issuedAt?: string | null; purchaseOrderId?: string; purchaseOrderReference?: string; status?: string; verifiedDownpaymentAmount?: string; verifiedAmount?: string; outstandingAmount?: string; id: string; reference: string; issuedOn: string; dueOn: string | null; paymentTermLabel: string; amount: string; requiredDownpayment: string; paymentCycleStartedAt: string | null; sentAt?: string | null }
export interface ClientPayment { id: string; invoiceId: string | null; paymentType: string | null; submittedAmount: string; verifiedAmount: string | null; method: string | null; referenceNumber: string | null; rejectionReason?: string | null; proofFileId?: string | null; proofFilename?: string | null; paidOn: string | null; verificationStatus: string; submittedAt: string | null; reviewedAt?: string | null; files?: { fileId: string; uploadedAt?: string | null }[] }
export interface ClientNotification { id: string; category: string; title: string; message: string; searchText?: string; type: string | null; orderId: string | null; invoiceId?: string | null; clientId: string | null; createdAt: string; readAt: string | null; isRead: boolean }
export interface ClientDashboard { activeOrders: number; pendingInquiries: number; sentQuotations: number; openInvoices: number; recentOrderActivity: Pick<ClientOrder, "id" | "reference" | "stageLabel" | "updatedAt" | "submittedAt">[]; upcomingDeliveries: ClientShipment[] }
export interface ClientInquiryProductInput {
  type: string; filterName: string; quantity: number;
  specifications: Record<string, string | null | undefined>;
}
export interface ClientInquiryInput {
  contactPerson: string; paymentTermCode: "NET15" | "NET30";
  requestedDeliveryDate?: string | null; generalNotes?: string | null;
  products: ClientInquiryProductInput[];
}
export interface ClientInquiryCreated { id: string; reference: string; legacyReference?: string; stageCode: "inquiry"; submittedAt: string; itemCount: number }
export interface InquirySketchInput { lineNumber: number; file: File }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }

function withQuery(path: string, values: Record<string, string | number | undefined>) {
  const present = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Record<string, string | number>;
  const suffix = queryString(present);
  return suffix ? `${path}?${suffix}` : path;
}

export const clientPortalApi = {
  orderVersions: (ids: string[],signal?:AbortSignal)=>api<{contract:string;items:{id:string;version:string}[]}>(withQuery('/api/client/orders/versions',{ids:ids.join(',')}),{signal}),
  profile: (signal?: AbortSignal) => api<ClientProfile>("/api/client/profile", { signal }),
  updateProfile: (input: ClientProfileUpdate, signal?: AbortSignal) => api<ClientProfile>("/api/client/profile", { method: "PATCH", body: input, signal }),
  dashboard: (signal?: AbortSignal) => api<ClientDashboard>("/api/client/dashboard", { signal }),
  orders: (params: { page?: number; pageSize?: number; q?: string; status?: string; stage?: string; sort?: string } = {}, signal?: AbortSignal) => api<Page<ClientOrder>>(withQuery("/api/client/orders", params), { signal }),
  createInquiry: (input: ClientInquiryInput, signal?: AbortSignal, idempotencyKey?: string) => api<ClientInquiryCreated>("/api/client/orders", { method: "POST", body: input, signal, idempotencyKey }),
  createInquiryWithSketches: (input: ClientInquiryInput, sketches: InquirySketchInput[], idempotencyKey: string, signal?: AbortSignal) => {
    const body = new FormData();
    body.append('inquiry', JSON.stringify({ payload: input, sketchLines: sketches.map(sketch => sketch.lineNumber) }));
    for (const sketch of sketches) body.append(`sketch:${sketch.lineNumber}`, sketch.file, sketch.file.name);
    return api<ClientInquiryCreated>('/api/documents/client/inquiries', { method: 'POST', body, idempotencyKey, signal, timeoutMs: 120000 });
  },
  inquirySubmission: (key: string, signal?: AbortSignal) => api<ClientInquiryCreated | null>(`/api/documents/client/inquiry-submissions/${encodeURIComponent(key)}`, { signal }),
  order: (id: string, signal?: AbortSignal) => api<ClientOrderDetail>(`/api/client/orders/${encodeURIComponent(id)}`, { signal }),
  quotations: (id: string, signal?: AbortSignal) => api<ClientQuotation[]>(`/api/client/orders/${encodeURIComponent(id)}/quotations`, { signal }),
  decideQuotation: (orderId: string, quotationId: string, input: ClientQuotationDecision, signal?: AbortSignal) => api<{ quotationId: string; orderId: string; decision: ClientQuotationDecision["decision"] }>(`/api/client/orders/${encodeURIComponent(orderId)}/quotations/${encodeURIComponent(quotationId)}/decision`, { method: "POST", body: input, signal }),
  submitPurchaseOrder: (orderId: string, input: ClientPurchaseOrderSubmission, signal?: AbortSignal) => api<{ id: string; orderId: string; reference: string; acceptedQuotationId: string; status: string }>(`/api/client/orders/${encodeURIComponent(orderId)}/purchase-order`, { method: "POST", body: input, signal }),
  uploadPurchaseOrderDocument: (orderId: string, input: { file: File; quotationId: string }, signal?: AbortSignal) => { const body = new FormData(); body.append('quotationId', input.quotationId); body.append('document', input.file, input.file.name); return api<{ id: string; reference: string; fileId: string }>(`/api/documents/client/orders/${encodeURIComponent(orderId)}/purchase-order`, { method: 'POST', body, signal }); },
  uploadPaymentProof: (orderId: string, input: { invoiceId: string; amount: string | number; method?: string; paymentMethodId?: string; referenceNumber?: string; file: File }, signal?: AbortSignal) => { const body = new FormData(); body.append('invoiceId', input.invoiceId); body.append('amount', String(input.amount)); if (input.paymentMethodId) body.append('paymentMethodId', input.paymentMethodId); else if (input.method) body.append('method', input.method); if (input.referenceNumber) body.append('referenceNumber', input.referenceNumber); body.append('document', input.file, input.file.name); return api<{ paymentId: string; invoiceId: string; orderId: string; verificationStatus: string }>(`/api/documents/client/orders/${encodeURIComponent(orderId)}/payment-proof`, { method: 'POST', body, signal }); },
  requestQuotationRevision: (orderId: string, input: ClientQuotationRevisionRequest, signal?: AbortSignal) => api<{ id: string; orderId: string; quotationId: string; quotationReference: string; revisionNumber: number; status: "pending"; reason: string }>(`/api/client/orders/${encodeURIComponent(orderId)}/quotation-revision`, { method: "POST", body: input, signal }),
  requestCancellation: (orderId: string, input: ClientCancellationRequest, signal?: AbortSignal) => api<{ id: string; orderId: string; status: "pending"; reason: string; requestedAt: string; requestedBy: "client" }>(`/api/client/orders/${encodeURIComponent(orderId)}/cancellation`, { method: "POST", body: input, signal }),
  purchaseOrder: (id: string, signal?: AbortSignal) => api<ClientPurchaseOrder | null>(`/api/client/orders/${encodeURIComponent(id)}/purchase-order`, { signal }),
  jobOrders: (id: string, signal?: AbortSignal) => api<{ orderId: string; jobOrders: ClientJobOrder[] }>(`/api/client/orders/${encodeURIComponent(id)}/job-orders`, { signal }),
  delivery: (id: string, signal?: AbortSignal) => api<{ orderId: string; shipments: ClientShipment[] }>(`/api/client/orders/${encodeURIComponent(id)}/delivery`, { signal }),
  invoices: (id: string, signal?: AbortSignal) => api<ClientInvoice[]>(`/api/client/orders/${encodeURIComponent(id)}/invoices`, { signal }),
  payments: (id: string, signal?: AbortSignal) => api<ClientPayment[]>(`/api/client/orders/${encodeURIComponent(id)}/payments`, { signal }),
  notifications: (params: { page?: number; pageSize?: number; q?: string; status?: "all" | "read" | "unread"; sort?: "created-asc" | "created-desc" } = {}, signal?: AbortSignal) => api<Page<ClientNotification>>(withQuery("/api/client/notifications", params), { signal }),
  markNotificationRead: (id: string, signal?: AbortSignal) => api<{ notificationId: string; isRead: true }>(`/api/client/notifications/${encodeURIComponent(id)}/read`, { method: "PATCH", body: {}, signal }),
};
