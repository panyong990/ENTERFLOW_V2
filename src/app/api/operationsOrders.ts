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
  jobOrders?: Array<{ id: string; reference: string }>;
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

export interface OrderPage {
  items: OperationsOrderRow[];
  total: number;
  page: number;
  pageSize: number;
}

const base = "/api/phase2/operations/orders";


export type OperationsOrderSection =
  "inquiry" | "quotation" | "ready" | "jobs";

export interface OperationsOrderNavigationQuery {
  section: OperationsOrderSection;
  page: number;
  pageSize?: number;
  q?: string;
  dateRange?: "all" | "today" | "last7Days" | "last30Days" | "custom";
  fromDate?: string;
  toDate?: string;
  followUpStatus?: "all" | "revisionRequested" |
    "awaitingQuotation" | "poPending" | "poRejected" | "poReceived";
}

export async function listOperationsOrderPage(
  query: OperationsOrderNavigationQuery,
  signal?: AbortSignal
): Promise<OrderPage> {
  const pageSize = query.pageSize ?? 10;

  if (
    !["inquiry", "quotation", "ready", "jobs"].includes(query.section) ||
    !Number.isSafeInteger(query.page) ||
    query.page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new Error("Invalid Operations navigation parameters.");
  }

  const params = new URLSearchParams({
    section: query.section,
    page: String(query.page),
    pageSize: String(pageSize)
  });

  if (query.q?.trim()) params.set("q", query.q.trim());

  if (query.dateRange && query.dateRange !== "all") {
    params.set("dateRange", query.dateRange);
  }

  if (query.dateRange === "custom") {
    if (query.fromDate) params.set("fromDate", query.fromDate);
    if (query.toDate) params.set("toDate", query.toDate);
  }

  if (query.followUpStatus && query.followUpStatus !== "all") {
    params.set("followUpStatus", query.followUpStatus);
  }

  const result = await api<OrderPage>(
    base + "?" + params.toString(),
    { signal }
  );

  if (
    !result ||
    !Array.isArray(result.items) ||
    !Number.isSafeInteger(result.total) ||
    result.total < 0 ||
    !Number.isSafeInteger(result.page) ||
    result.pageSize !== pageSize ||
    result.page !== Math.min(
      query.page,
      Math.max(1, Math.ceil(result.total / pageSize))
    ) ||
    result.items.length !== Math.min(
      pageSize,
      Math.max(0, result.total - (result.page - 1) * pageSize)
    )
  ) {
    throw new Error("Invalid Operations page response.");
  }

  const identities = new Set<string>();

  for (const row of result.items) {
    if (
      typeof row.id !== "string" ||
      !row.id ||
      identities.has(row.id) ||
      ["rejected", "archived", "cancelled"].includes(row.stageCode) ||
      typeof row.readyForJobOrder !== "boolean" ||
      typeof row.hasJobOrder !== "boolean" ||
      !["inquiry", "quotation", "ready", "other"].includes(row.pipelineColumn)
    ) {
      throw new Error("Invalid Operations navigation record.");
    }

    identities.add(row.id);

    if (query.section === "jobs") {
      if (
        !row.hasJobOrder ||
        !Array.isArray(row.jobOrders) ||
        !row.jobOrders.length ||
        row.jobOrders.some(job =>
          !job || typeof job.id !== "string" ||
          !job.id || typeof job.reference !== "string" ||
          !job.reference
        ) ||
        new Set(row.jobOrders.map(job => job.id)).size !== row.jobOrders.length
      ) {
        throw new Error("Invalid associated Job Order references.");
      }
    } else if (
      row.hasJobOrder ||
      row.pipelineColumn !== query.section
    ) {
      throw new Error("Unexpected Operations pipeline classification.");
    }
  }

  return result;
}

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