import { api } from "./client";

export interface OperationsOrderRow {
  id: string;
  reference: string;
  companyName: string;
  contactPerson?: string | null;
  stageCode: string;
  submittedAt?: string | null;
  requestedDeliveryDate?: string | null;
  itemCount: number;
  totalQuantity: number;
  productNames: string;
  purchaseOrderReferences: string;
  jobOrderReferences: string;
  pendingRevision: boolean;
  latestPOStatus: string | null;
  latestQuotationStatus?: string | null;
  pendingCancellation: boolean;
  hasJobOrder: boolean;
  readyForJobOrder: boolean;
  pipelineColumn: "inquiry" | "quotation" | "ready" | "other";
}

export interface OperationsOrdersSummary {
  activeInquiries: number;
  awaitingQuotation: number;
  quotationSent: number;
  readyForJobOrder: number;
  jobOrders: number;
}

export interface OperationsOrderDetail {
  id: string;
  reference: string;
  companyName: string;
  contactPerson?: string | null;
  stageCode: string;
  requestedDeliveryDate?: string | null;
  items: Array<{
    id: string;
    filterName?: string;
    filterTypeCode?: string;
    quantity: number;
    od1?: string | number | null;
    od2?: string | number | null;
    id1?: string | number | null;
    id2?: string | number | null;
    height?: string | number | null;
    overallHeight?: string | number | null;
    media?: string | null;
    innerCore?: string | null;
    outerCore?: string | null;
    oring?: string | null;
    gasket?: string | null;
    filtrationRating?: string | null;
  }>;
  quotations: Array<{
    id: string;
    reference: string;
    status: string;
    revisionNumber: number;
    isCurrent: boolean;
  }>;
  purchaseOrders: Array<{
    documentId: string | null;
    id: string;
    reference: string;
    status: string;
    receivedAt?: string | null;
    clearedAt?: string | null;
  }>;
  jobOrders: Array<{
    reference: string;
    id: string;
    status: string;
    createdOn?: string | null;
    dueDate?: string | null;
  }>;
}

interface OrderPage {
  items: OperationsOrderRow[];
  total: number;
  page: number;
  pageSize: number;
}

const base = "/api/phase2/operations/orders";

export async function listOperationsOrders(
  signal?: AbortSignal
): Promise<OperationsOrderRow[]> {
  const records = new Map<string, OperationsOrderRow>();

  let page = 1;

  while (true) {
    const result = await api<OrderPage>(
      `${base}?page=${page}&pageSize=25`,
      { signal }
    );

    if (
      !Array.isArray(result.items) ||
      !Number.isSafeInteger(result.total) ||
      result.total < 0 ||
      result.page !== page ||
      result.pageSize <= 0
    ) {
      throw new Error("Invalid Operations order response.");
    }

    for (const row of result.items) {
      if (
        !row.id ||
        ["rejected", "archived"].includes(row.stageCode) ||
        !["inquiry", "quotation", "ready", "other"]
          .includes(row.pipelineColumn) ||
        typeof row.readyForJobOrder !== "boolean" ||
        typeof row.hasJobOrder !== "boolean"
      ) {
        throw new Error("Invalid operational record.");
      }

      records.set(row.id, row);
    }

    if (page * result.pageSize >= result.total) break;

    if (!result.items.length) {
      throw new Error("Incomplete Operations order response.");
    }

    page++;
  }

  return [...records.values()];
}

export async function getOperationsOrdersSummary(
  signal?: AbortSignal
): Promise<OperationsOrdersSummary> {
  const result = await api<OperationsOrdersSummary>(
    `${base}/summary`,
    { signal }
  );

  for (const key of [
    "activeInquiries",
    "awaitingQuotation",
    "quotationSent",
    "readyForJobOrder",
    "jobOrders"
  ] as const) {
    if (
      !Number.isSafeInteger(result[key]) ||
      result[key] < 0
    ) {
      throw new Error("Invalid Operations summary response.");
    }
  }

  return result;
}

export async function getOperationsOrderDetail(
  id: string,
  signal?: AbortSignal
): Promise<OperationsOrderDetail> {
  const result = await api<OperationsOrderDetail>(
    `${base}/${encodeURIComponent(id)}`,
    { signal }
  );

  if (
    result.id !== id ||
    !Array.isArray(result.items) ||
    !Array.isArray(result.quotations) ||
    !Array.isArray(result.purchaseOrders) ||
    !Array.isArray(result.jobOrders)
  ) {
    throw new Error("Invalid Operations detail response.");
  }

  return result;
}

export function operationsPurchaseOrderDocumentPath(
  inquiryId: string,
  purchaseOrderId: string,
  documentId: string
): string {
  const ids = [inquiryId, purchaseOrderId, documentId];

  if (!ids.every(value =>
    typeof value === "string" &&
    /^[1-9]\d*$/.test(value)
  )) {
    throw new Error("Invalid document identifiers.");
  }

  return `/api/documents/operations/orders/${encodeURIComponent(inquiryId)}/purchase-orders/${encodeURIComponent(purchaseOrderId)}/files/${encodeURIComponent(documentId)}`;
}