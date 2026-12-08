import { api, queryString } from "./client";
import type { CompanyAddressProfile } from "../components/CompanyAddressFields";

export interface ClientDirectoryProfile extends CompanyAddressProfile {
  id: string;
  companyName: string;
  industry: string | null;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  cityProvince: string | null;
  postalCode: string | null;
  paymentTermCode?: string | null;
  paymentTermLabel: string | null;
  status: "active" | "inactive" | null;
  joinedOn: string | null;
  createdAt: string;
  totalOrders?: number | null;
  activeJobs?: number | null;
  lastOrderAt?: string | null;
}

export interface ClientDirectoryResult {
  items: ClientDirectoryProfile[];
  total: number;
  page: number;
  pageSize: number;
  summary?: { total: number | null; active: number | null; inactive: number | null; activeJobs: number | null };
}

export interface ClientDirectoryFilters {
  q: string;
  status: "all" | "active" | "inactive";
  sort: "name-asc" | "name-desc" | "id-asc" | "id-desc";
  page: number;
  pageSize: number;
}

export interface OwnerHistoryPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface OwnerInquiry {
  id: string;
  reference: string;
  status: string | null;
  submittedAt: string | null;
  productCount: number | string | null;
  businessPurchaseOrderReference: string | null;
  purchaseOrderCount: number | string;
}

export interface OwnerInquiryRecords {
  products: {
    id: string; name: string | null; type: string | null; quantity: string | null;
    od1: string | null; od2: string | null; id1: string | null; id2: string | null;
    height: string | null; overallHeight: string | null; media: string | null;
    filtrationRating: string | null; innerCore: string | null; outerCore: string | null;
    oRing: string | null; gasket: string | null;
  };
  quotations: {
    id: string; reference: string; revisionNumber: number | null; isCurrent: boolean | null;
    status: string | null; sentAt: string | null; issuedOn: string | null;
  };
  "purchase-orders": {
    id: string; reference: string; quotationId: string; quotationReference: string | null;
    receivedOn: string | null; reviewStatus: string | null;
  };
  "job-orders": {
    id: string; reference: string; status: string | null; purchaseOrderId: string;
    purchaseOrderReference: string; issuedOn: string | null; productCount: string | number | null;
  };
}

export function listOwnerClients(filters: ClientDirectoryFilters, signal: AbortSignal) {
  return api<ClientDirectoryResult>(`/api/owner/clients?${queryString({ ...filters })}`, { signal });
}

export function getOwnerClient(id: string, signal: AbortSignal) {
  return api<ClientDirectoryProfile>(`/api/owner/clients/${encodeURIComponent(id)}`, { signal });
}

export function ownerClientInquiriesPath(id: string, page: number, q: string) {
  return `/api/owner/clients/${encodeURIComponent(id)}/inquiries?${queryString({ q, page, pageSize: 15 })}`;
}

export function ownerInquiryRecordsPath(clientId: string, inquiryId: string, kind: keyof OwnerInquiryRecords, page: number) {
  return `/api/owner/clients/${encodeURIComponent(clientId)}/inquiries/${encodeURIComponent(inquiryId)}/records/${kind}?${queryString({ page, pageSize: 10 })}`;
}
