import { SalesClientNotes } from "./sales/SalesClientNotes";
import { useSalesReadResource } from "./sales/useSalesReadResource";
import { useEffect, useRef, useState } from "react";
import {
  Search, Building2, Phone, Mail, MapPin, X, Pencil,
  ChevronDown, ChevronUp, Save,
} from "lucide-react";
import { useOrders } from "../store/orders";
import { NotificationBell } from "./NotificationBell";
import { toast, Toaster } from "sonner";
import { useSession } from "../store/session";
import { getSalesClient } from "../api/salesClients.js";
import {
  SalesClientProfileEditor,
  type SalesEditableProfile
} from "./sales/SalesClientProfileEditor";
import { getSalesOrder, listSalesOrders } from "../api/salesOrders.js";
import { filterClientOrderHistory, loadClientOrderHistory, paginateClientOrderHistory } from "../clientInfoHistory.mjs";
import { getOwnerClient, listOwnerClients, type ClientDirectoryProfile } from "../api/ownerClients";
import { formatWorkflowDate, formatWorkflowTimestamp } from "../workflowTimestamps.mjs";
import { useClientDirectory } from "./useClientDirectory";
import { OwnerClientHistory } from "./OwnerClientHistory";
import { ownerContent, ownerHeader } from "./ownerWorkspace";
import { AdminFeedback } from "./admin/AdminFeedback";
import { useOwnerReadResource } from "./owner/useOwnerReadResource";

import { getSalesDelivery } from "../api/salesDelivery.js";
import { ClientHistoryDocument, type ClientHistoryLinkedDoc as LinkedDoc } from "./sales/ClientHistoryDocument";
interface Transaction {
  id: string; reference?: string; date: string; po: string; item: string; amount: number | string | null;
  status: string;
  specs?: string; paymentInfo?: string; deliveryInfo?: string;
  docs?: LinkedDoc[];
}
interface JobSpecs {
  od1?: string; od2?: string; id1?: string; id2?: string; height?: string;
  media?: string; innerCore?: string; outerCore?: string; endCap?: string; oem?: string; brand?: string;
}
interface JobOrder {
  id: string; orderId?: string; jo: string; product: string; qty: number; stage: string;
  status: string; specs?: JobSpecs; progress?: number;
  docs?: LinkedDoc[];
}
interface Client {
  id: string; name: string; industry: string; contact: string;
  email: string; phone: string; address: string; since: string;
  totalOrders: number | null; totalRevenue: number; status: "active" | "inactive" | null;
  ownerCounts?: { totalOrders?: number | null; activeJobs?: number | null };
  paymentTerms?: string; lastOrder?: string; notes?: string;
  salesProfile?: SalesEditableProfile;
  transactions: Transaction[]; jobs: JobOrder[];
}

function readSalesEditableProfile(
  row: ClientDirectoryProfile
): SalesEditableProfile | undefined {
  const profile = row as ClientDirectoryProfile & {
    profileRevision?: unknown;
  };

  if (
    typeof profile.profileRevision !== "string" ||
    !/^[a-f0-9]{64}$/.test(profile.profileRevision)
  ) return undefined;

  const fields = [
    "industry", "addressLine1", "addressLine2",
    "cityProvince", "postalCode"
  ] as const;

  if (!fields.every(field =>
    Object.hasOwn(profile, field) &&
    (profile[field] === null ||
      typeof profile[field] === "string")
  )) return undefined;

  return {
    id: profile.id,
    profileRevision: profile.profileRevision,
    industry: profile.industry ?? null,
    addressLine1: profile.addressLine1 ?? null,
    addressLine2: profile.addressLine2 ?? null,
    cityProvince: profile.cityProvince ?? null,
    postalCode: profile.postalCode ?? null,
    province: profile.province,
    cityMunicipality: profile.cityMunicipality,
    barangay: profile.barangay,
    companyAddress: profile.companyAddress
  };
}

const CLIENTS_DATA: Client[] = import.meta.env.DEV ? [
  {
    id: "c1", name: "B.E. Aerospace", industry: "Aerospace", contact: "M. Rivera",
    email: "procurement@be-aerospace.ph", phone: "+63 917 555 1212",
    address: "Clark Freeport, Pampanga", since: "Mar 2023",
    totalOrders: 14, totalRevenue: 1248600, status: "active",
    paymentTerms: "30-Day Terms", lastOrder: "Apr 10, 2026",
    notes: "Prefers morning delivery. Primary contact is M. Rivera only. Large-volume client — priority lane.",
    transactions: [
      {
        id: "t1", date: "Mar 31, 2026", po: "PO-2026-9901", item: "Air Filter 115×103×500mm",
        amount: 78000, status: "Paid",
        specs: "Air Filter · OD 115mm · ID 103mm · H 500mm · Microglass Fiber · Qty 50",
        paymentInfo: "Bank Transfer · BDO · Cleared Apr 2, 2026",
        deliveryInfo: "Company Vehicle · Delivered Mar 31, 2026 · Received by M. Rivera",
        docs: [
          { type: "QT", ref: "QT-2026-9901" }, { type: "PO", ref: "PO-2026-9901" },
          { type: "JO", ref: "JO-2026-001" }, { type: "SI", ref: "SI-2026-9901" }, { type: "DR", ref: "DR-2026-9901" },
        ],
      },
      {
        id: "t2", date: "Apr 10, 2026", po: "PO-2026-0418", item: "Air Filter KF-OS.107.65.252",
        amount: 46800, status: "In Production",
        specs: "Air Filter · OD 107mm · ID 64.6mm · H 252mm · Microglass Fiber · Qty 30",
        paymentInfo: "30-Day Terms · Due Apr 27, 2026",
        deliveryInfo: "Lalamove · Awaiting production completion",
        docs: [
          { type: "QT", ref: "QT-2026-0418" }, { type: "PO", ref: "PO-2026-0418" },
          { type: "JO", ref: "JO-2026-008" },
        ],
      },
      {
        id: "t3", date: "Feb 14, 2026", po: "PO-2026-9805", item: "Oil Separator Filter",
        amount: 45000, status: "Paid",
        specs: "Oil Separator · OD 200mm · ID 108mm · H 160mm · Microglass Fiber · Qty 20",
        paymentInfo: "Cash · Cleared Feb 15, 2026",
        deliveryInfo: "Client Pick-up · Feb 15, 2026 · ID: 9845-AB",
        docs: [
          { type: "QT", ref: "QT-2026-9805" }, { type: "PO", ref: "PO-2026-9805" },
          { type: "JO", ref: "JO-2025-082" }, { type: "SI", ref: "SI-2026-9805" }, { type: "DR", ref: "DR-2026-9805" },
        ],
      },
    ],
    jobs: [
      {
        id: "j1", jo: "JO-2026-001", product: "Air Filter 115×103×500mm", qty: 50,
        stage: "Quality / Product Inspection", status: "active", progress: 90,
        specs: { od1: "115", od2: "103", id1: "64.6", height: "500", media: "Microglass Fiber / Inside", innerCore: "Expanded Metal Perfo 2mm", endCap: "E.G. (1.0mm)", oem: "KF-OS.107.65.252", brand: "Hitachi Comp." },
        docs: [{ type: "PO", ref: "PO-2026-9901" }, { type: "JO", ref: "JO-2026-001" }],
      },
      {
        id: "j2", jo: "JO-2025-082", product: "Oil Separator KF-OS.200", qty: 30,
        stage: "Completed", status: "completed", progress: 100,
        specs: { od1: "200", id1: "108", height: "160", media: "Microglass Fiber", innerCore: "Perfo Steel 2mm", endCap: "E.G. (1.2mm)", brand: "Generic" },
        docs: [{ type: "PO", ref: "PO-2026-9805" }, { type: "JO", ref: "JO-2025-082" }, { type: "DR", ref: "DR-2026-9805" }],
      },
    ],
  },
  {
    id: "c2", name: "Maynilad", industry: "Utilities / Water", contact: "J. Domingo",
    email: "supplies@maynilad.com.ph", phone: "+63 2 8888 5555",
    address: "MWSS Compound, Quezon City", since: "Jan 2022",
    totalOrders: 22, totalRevenue: 2108400, status: "active",
    paymentTerms: "30-Day Terms", lastOrder: "Mar 31, 2026",
    notes: "Government-linked utility. Requires official receipts for all transactions.",
    transactions: [
      { id: "t1", date: "Mar 31, 2026", po: "PO-2026-9531", item: "Pleated Filter ZS20 (100 pcs)", amount: 50040, status: "Paid", docs: [{ type: "PO", ref: "PO-2026-9531" }, { type: "SI", ref: "SI-2026-9531" }] },
      { id: "t2", date: "Mar 30, 2026", po: "PO-2026-9533", item: "Pleated Filter 5-Micron (100 pcs)", amount: 46800, status: "Pending", docs: [{ type: "PO", ref: "PO-2026-9533" }] },
    ],
    jobs: [
      { id: "j1", jo: "JO-2026-002", product: "Filter KF-OF.175.20.87", qty: 100, stage: "Assembling", status: "active", progress: 40, specs: { od1: "175", id1: "20", height: "87", media: "Pleated ZS20 w/ Double Alum Screen", oem: "KF-OF.175.20.87" } },
    ],
  },
  {
    id: "c3", name: "G.U. Engineering", industry: "Industrial", contact: "A. Tan",
    email: "ops@gu-eng.ph", phone: "+63 917 222 3344",
    address: "Cabuyao, Laguna", since: "Aug 2024",
    totalOrders: 6, totalRevenue: 368100, status: "active",
    paymentTerms: "15-Day Terms", lastOrder: "Apr 12, 2026",
    transactions: [
      { id: "t1", date: "Apr 12, 2026", po: "PO-2026-0421", item: "Oil Separator Filter (30 pcs)", amount: 67500, status: "In Production", docs: [{ type: "PO", ref: "PO-2026-0421" }, { type: "JO", ref: "JO-2026-003" }] },
    ],
    jobs: [
      { id: "j1", jo: "JO-2026-003", product: "Oil Separator KF-OS.200/167", qty: 30, stage: "Molding", status: "active", progress: 10, specs: { od1: "200", id1: "108", height: "160", media: "Microglass Fiber", outerCore: "Perfo 6mm", oem: "KF-OS.200/167.108.160" } },
    ],
  },
  {
    id: "c4", name: "Emerald Vinyl", industry: "Manufacturing", contact: "R. Lim",
    email: "purchasing@emeraldvinyl.ph", phone: "+63 2 8721 9000",
    address: "Marikina City", since: "Nov 2025",
    totalOrders: 2, totalRevenue: 85200, status: "active",
    paymentTerms: "15-Day Terms",
    transactions: [],
    jobs: [{ id: "j1", jo: "JO-2026-004", product: "Column Filter", qty: 20, stage: "Holding", status: "active", progress: 5 }],
  },
  {
    id: "c5", name: "Monaco", industry: "Automotive", contact: "P. Garcia",
    email: "sales@monaco-ph.com", phone: "+63 917 444 9090",
    address: "Cebu City", since: "Jul 2025",
    totalOrders: 1, totalRevenue: 4680, status: "inactive",
    transactions: [], jobs: [],
  },
] : [];

const txStyle: Record<string, { bg: string; fg: string }> = {
  Paid: { bg: "#DCFCE7", fg: "#15803D" },
  Pending: { bg: "#FEF3C7", fg: "#B45309" },
  "In Production": { bg: "#DBEAFE", fg: "#1D4ED8" },
};

export function Clients() {
  const { byClient } = useOrders();
  const { mode, role } = useSession();
  const ownerWorkspace = role === "owner";
  const realMode = mode === "real";
  const ownerReal = ownerWorkspace && realMode;
  const [rawClients, setClients] = useState<Client[]>(() => realMode ? [] : CLIENTS_DATA);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [sort, setSort] = useState<"name-asc" | "name-desc" | "id-asc" | "id-desc">("name-asc");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Client | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailSequence = useRef(0);
  const detailController = useRef<AbortController | null>(null);
  const pageSize = 25;
  const filters = { q: query, status, sort, page, pageSize };
  const salesRemote = useClientDirectory(realMode && !ownerWorkspace, filters, false);
  const ownerRemote = useOwnerReadResource(
    JSON.stringify(["owner-clients", filters]),
    ownerReal,
    signal => listOwnerClients(filters, signal),
    { fallbackError: "Client records could not be loaded." },
  );
  const ownerDetail = useOwnerReadResource(
    JSON.stringify(["owner-client-detail", selected?.id ?? null]),
    ownerReal && selected !== null,
    signal => {
      if (!selected) throw new Error("Select a client to load its details.");
      return getOwnerClient(selected.id, signal);
    },
    { fallbackError: "Client details could not be loaded." },
  );
  const remote = ownerReal ? ownerRemote : salesRemote;

  useEffect(() => () => detailController.current?.abort(), []);

  const fromRemote = (row: ClientDirectoryProfile): Client => ({
    id: row.id,
    salesProfile: realMode && role === "sales"
      ? readSalesEditableProfile(row)
      : undefined,
    name: row.companyName,
    industry: ownerReal ? row.industry?.trim() || "Not specified" : row.industry ?? "",
    contact: ownerReal ? row.contactPerson?.trim() ?? "" : row.contactPerson ?? "",
    email: row.email ?? "",
    phone: ownerReal ? row.phone?.trim() ?? "" : row.phone ?? "",
    address: row.companyAddress ?? [row.addressLine1, row.addressLine2, row.cityProvince, row.postalCode]
      .map(value => ownerReal ? value?.trim() : value).filter(Boolean).join(", "),
    since: ownerReal ? formatWorkflowDate(row.joinedOn, "—") : row.joinedOn ?? row.createdAt.slice(0, 10),
    totalOrders: row.totalOrders ?? null,
    totalRevenue: 0,
    status: row.status,
    paymentTerms: row.paymentTermLabel ?? (!ownerReal ? row.paymentTermCode ?? undefined : undefined),
    ...(realMode && {
      ownerCounts: { totalOrders: row.totalOrders, activeJobs: row.activeJobs },
      lastOrder: formatWorkflowTimestamp(row.lastOrderAt, "—"),
    }),
    transactions: [],
    jobs: [],
  });
  const drawerClient = ownerReal &&
    ownerDetail.data &&
    String(ownerDetail.data.id) === String(selected?.id)
      ? fromRemote(ownerDetail.data)
      : selected;

  /* DERIVED: override totalOrders + totalRevenue with live values from the orders store. The seed values are used only as a baseline for clients with historical orders that pre-date the store seed. */
  const demoClients = rawClients.map((c) => {
    const inqs = byClient(c.name).filter((i) => !i.archived);
    const liveOrders = inqs.length;
    const livePaidRevenue = inqs
      .filter((i) => i.stage === "paid")
      .reduce((s, i) => s + (i.invoiceAmount ?? i.quotedTotal ?? 0), 0);
    /* Use live count when this client has any orders in the store; otherwise keep historical seed */
    return liveOrders > 0
      ? { ...c, totalOrders: liveOrders, totalRevenue: livePaidRevenue || c.totalRevenue }
      : c;
  });

  const demoVisible = demoClients.filter((c) =>
    c.name.toLowerCase().includes(query.toLowerCase()) ||
    c.industry.toLowerCase().includes(query.toLowerCase())
  );
  const ready = ownerReal
    ? remote.data !== null
    : !remote.loading && !remote.error && remote.data !== null;
  const summary = ready ? remote.data?.summary : undefined;
  const filtered = Boolean(query.trim() || status !== "all");
  const clients = realMode ? (ownerWorkspace && !ready ? [] : remote.data?.items ?? []).map(fromRemote) : demoClients;
  const visible = realMode ? clients : demoVisible;
  const totalClients = realMode ? (remote.data?.total ?? 0) : demoClients.length;
  const resultPageSize = ownerWorkspace ? remote.data?.pageSize ?? pageSize : pageSize;
  const pageCount = Math.max(1, Math.ceil(totalClients / resultPageSize));
  const currentPage = realMode ? (remote.data?.page ?? page) : 1;

  const openClient = (client: Client) => {
    setSelected(client);
    setDetailError("");
    if (!realMode) return;
    detailController.current?.abort();
    if (ownerReal) return;
    const controller = new AbortController();
    detailController.current = controller;
    const token = ++detailSequence.current;
    setDetailLoading(true);
    const getClient = ownerReal ? getOwnerClient : getSalesClient;
    getClient(client.id, controller.signal)
      .then(row => {
        if (token === detailSequence.current) setSelected(fromRemote(row as ClientDirectoryProfile));
      })
      .catch(cause => {
        if (token === detailSequence.current && !controller.signal.aborted) {
          setDetailError(cause instanceof Error ? cause.message : "Unable to load client details.");
        }
      })
      .finally(() => {
        if (token === detailSequence.current && !controller.signal.aborted) setDetailLoading(false);
      });
  };

  function closeClient() {
    ++detailSequence.current;
    detailController.current?.abort();
    setSelected(null);
  }

  return (
    <div className="flex-1 h-full overflow-auto" style={{ backgroundColor: "#F4F6F9" }}>
      <Toaster position="bottom-right" richColors />

      <header className={`bg-white border-b border-slate-200/70 sticky top-0 z-10 flex items-start justify-between ${ownerWorkspace ? ownerHeader : "px-8 py-5"}`}>
        <div>
          <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>
            {role === "sales" ? "Client Info Management" : "Client Management"}
          </h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            Customer directory · transaction history · associated job orders
          </p>
        </div>
        <NotificationBell />
      </header>

      <div className={`flex flex-col gap-6 ${ownerWorkspace ? ownerContent : "px-8 py-8"}`}>
        {realMode && <AdminFeedback loading={ownerReal ? remote.loading && !remote.data : remote.loading} error={remote.error} retry={remote.refresh} />}
        {/* Stats */}
        <div aria-label={ownerReal ? "Client directory summary" : undefined} role={ownerReal ? "region" : undefined} className={ownerWorkspace ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" : "grid grid-cols-4 gap-6"}>
          {[
            { label: "Total Clients", value: ownerReal ? summary?.total ?? "—" : realMode ? totalClients : clients.length },
            { label: ownerReal || role === "sales" ? "Active Clients" : "Active", value: ownerReal || role === "sales" && realMode ? summary?.active ?? "—" : realMode ? "—" : clients.filter((c) => c.status === "active").length, color: "#16A34A" },
            { label: "Active Job Orders", value: ownerReal || role === "sales" && realMode ? summary?.activeJobs ?? "—" : "—", color: "#2563EB" },
            { label: ownerReal || role === "sales" ? "Inactive Clients" : "Inactive", value: ownerReal || role === "sales" && realMode ? summary?.inactive ?? "—" : realMode ? "—" : clients.filter((c) => c.status === "inactive").length, color: "#94A3B8" },
          ].map((k) => (
            <div key={k.label} className="bg-white rounded-xl border border-slate-200/70 p-5" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
              <div className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>{k.label}</div>
              <div className="font-syne mt-2" style={{ fontSize: 28, fontWeight: 800, color: k.color ?? "#0F172A", lineHeight: 1.1 }}>{k.value}</div>
            </div>
          ))}
        </div>

        {/* Search */}
        <div className="relative max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} aria-hidden />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            placeholder={ownerReal ? "Search by client name, industry, ID, contact, or email..." : realMode ? "Search by client name, ID, contact, or email..." : "Search by client name or industry..."}
            className="font-dm w-full pl-9 pr-4 py-2.5 rounded-lg border border-slate-200 outline-none focus:border-slate-400 bg-white"
            style={{ fontSize: 13 }}
          />
        </div>
        {realMode && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="font-dm text-xs text-slate-600">Status
              <select value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setPage(1); }} className="ml-2 rounded-md border border-slate-200 bg-white px-2 py-1.5">
                <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </label>
            <label className="font-dm text-xs text-slate-600">Sort
              <select value={sort} onChange={(event) => { setSort(event.target.value as typeof sort); setPage(1); }} className="ml-2 rounded-md border border-slate-200 bg-white px-2 py-1.5">
                <option value="name-asc">Name A–Z</option><option value="name-desc">Name Z–A</option><option value="id-asc">ID ascending</option><option value="id-desc">ID descending</option>
              </select>
            </label>
          </div>
        )}

        {/* Table */}
        <div className={`bg-white rounded-xl border border-slate-200/70 ${ownerWorkspace ? "overflow-x-auto" : "overflow-hidden"}`} style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
          <table className={ownerWorkspace ? "w-full min-w-[640px]" : "w-full"}>
            <thead style={{ backgroundColor: "#F4F6F9" }}>
              <tr>
                {["Client", "Industry", "Contact", ownerReal ? "Total Inquiries & Orders" : "Total Orders", "Active Jobs", "Status"].map((h) => (
                  <th key={h} className="font-dm text-left px-4 py-3" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {realMode && remote.loading && <tr><td colSpan={6} className="px-4 py-8 text-center font-dm text-sm text-slate-500">Loading client records…</td></tr>}
              {realMode && !remote.data && !remote.loading && remote.error && <tr><td colSpan={6} className="px-4 py-8 text-center font-dm text-sm text-red-700">Client records could not be loaded.</td></tr>}
              {ownerReal && ready && totalClients === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center font-dm text-sm text-slate-500">{filtered ? "No clients match the current search and filters." : "No client companies are available."}</td></tr>}
              {visible.map((c) => (
                <tr
                  key={c.id}
                  className="border-t border-slate-200/70 transition-colors hover:bg-slate-50 cursor-pointer focus-visible:outline-none focus-visible:bg-slate-50"
                  tabIndex={0}
                  aria-label={`View ${c.name} details`}
                  onClick={() => openClient(c)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openClient(c);
                    }
                  }}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-9 h-9 rounded-lg flex items-center justify-center font-syne text-white shrink-0"
                        style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 700 }}
                        aria-hidden
                      >
                        {c.name.split(" ").map((s) => s[0]).slice(0, 2).join("")}
                      </div>
                      <div>
                        <div className="font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{c.name}</div>
                        <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{ownerReal ? `Client ID ${c.id}` : `Since ${c.since}`}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#475569" }}>{c.industry}</td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#475569" }}>{ownerReal ? c.contact || "—" : c.contact}</td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#0F172A", fontWeight: 600 }}>{realMode ? c.ownerCounts?.totalOrders ?? "—" : c.totalOrders}</td>
                  <td className="px-4 py-3">
                    <span
                      className="font-dm px-2.5 py-1 rounded-full"
                      style={{ fontSize: 11, fontWeight: 600, backgroundColor: realMode ? "#E2E8F0" : (c.jobs.filter((j) => j.status === "active").length > 0 ? "#DBEAFE" : "#E2E8F0"), color: realMode ? "#475569" : (c.jobs.filter((j) => j.status === "active").length > 0 ? "#1D4ED8" : "#475569") }}
                    >
                      {realMode ? c.ownerCounts?.activeJobs ?? "—" : `${c.jobs.filter((j) => j.status === "active").length} active`}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className="font-dm px-2.5 py-1 rounded-full"
                      style={{ fontSize: 11, fontWeight: 600, backgroundColor: c.status === "active" ? "#DCFCE7" : "#E2E8F0", color: c.status === "active" ? "#15803D" : "#475569" }}
                    >
                      {c.status === "active" ? "Active" : c.status === "inactive" ? "Inactive" : "Unavailable"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {realMode && (!ownerWorkspace || ready) && (
          <div className={`flex items-center justify-between font-dm text-xs text-slate-500 ${ownerWorkspace ? "flex-wrap gap-3" : ""}`}>
            <span>{totalClients === 0 ? "Showing 0 results" : `Showing ${(currentPage - 1) * resultPageSize + 1}–${Math.min(currentPage * resultPageSize, totalClients)} of ${totalClients}`}</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={currentPage <= 1 || remote.loading} onClick={() => setPage(value => Math.max(1, (ownerReal ? currentPage : value) - 1))} className="rounded border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-50">Previous</button>
              <span>Page {currentPage} of {pageCount}</span>
              <button type="button" disabled={currentPage >= pageCount || remote.loading} onClick={() => setPage(value => Math.min(pageCount, (ownerReal ? currentPage : value) + 1))} className="rounded border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-50">Next</button>
            </div>
          </div>
        )}
      </div>

      {/* Client Detail Drawer */}
      {drawerClient && (
        <ClientDetailDrawer
          key={realMode && role === "sales" ? drawerClient.id : undefined}
          client={drawerClient}
          onSalesProfileSaved={profile => {
            setSelected(previous => previous?.id === profile.id ? {
              ...previous,
              industry: profile.industry ?? "",
              address: profile.companyAddress ?? [
                profile.addressLine1,
                profile.addressLine2,
                profile.cityProvince,
                profile.postalCode
              ].filter(Boolean).join(", "),
              salesProfile: profile
            } : previous);

            void salesRemote.refresh();
          }}
          ownerReal={ownerReal}
          readOnly={realMode}
          loading={ownerReal ? ownerDetail.loading : detailLoading}
          loadError={ownerReal ? ownerDetail.error : detailError}
          retry={() => {
            if (ownerReal) void ownerDetail.refresh();
            else if (selected) openClient(selected);
          }}
          onClose={closeClient}
          onUpdate={(updated) => {
            setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
            setSelected(updated);
          }}
        />
      )}

    </div>
  );
}

/* ─── Client Detail Drawer (580px) ─── */
function ClientDetailDrawer({
  client, onClose, onUpdate, readOnly = false, ownerReal = false, loading = false, loadError = "", retry, onSalesProfileSaved,
}: {
  client: Client; onClose: () => void; onUpdate: (c: Client) => void; readOnly?: boolean; ownerReal?: boolean; loading?: boolean; loadError?: string; retry?: () => void; onSalesProfileSaved?: (profile: SalesEditableProfile) => void;
}) {
  const { role } = useSession();
  const [tab, setTab] = useState<"overview" | "transactionsOrders">("overview");
  const [draft, setDraft] = useState({ ...client });
  const salesEditorLocked = useRef(false);
  const notesEditorLocked = useRef(false);
  const [expandedTx, setExpandedTx] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [transactionQuery, setTransactionQuery] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingTab, setPendingTab] = useState<"overview" | "transactionsOrders" | null>(null);
  const [formError, setFormError] = useState("");
  const salesHistoryResource = useSalesReadResource(
    JSON.stringify(["sales-client-history", client.id]),
    role === "sales" && readOnly && !ownerReal && tab === "transactionsOrders" && !editing,
    signal => loadClientOrderHistory(client.id, listSalesOrders, getSalesOrder, signal, getSalesDelivery)
  );
  const salesHistoryLoading = salesHistoryResource.loading;
  const salesHistoryError = salesHistoryResource.error;
  const [transactionPage, setTransactionPage] = useState(1);
  const currentSalesHistory = salesHistoryResource.data;
  const transactionSource: Transaction[] = readOnly ? currentSalesHistory?.transactions ?? [] : client.transactions;
  const filteredTransactions = filterClientOrderHistory(transactionSource, transactionQuery);
  const transactionPageData = paginateClientOrderHistory(filteredTransactions, transactionPage, 5);
  const hasUnsavedChanges = clientInfoChanged(client, draft);

  useEffect(() => {
    setTransactionPage(1);
    setTransactionQuery("");
    setExpandedTx(null);
  }, [client.id]);

  useEffect(() => {
    setTransactionPage(current => Math.min(current, transactionPageData.pageCount));
  }, [transactionPageData.pageCount]);

  const requestClose = () => {
    if (notesEditorLocked.current) {
      toast.info("Save or discard your internal notes first.");
      return;
    }
    if (salesEditorLocked.current) {
      toast.info("Finish or cancel the company profile edit first.");
      return;
    }
    if (editing && hasUnsavedChanges) {
      setPendingTab(null);
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const requestTabChange = (nextTab: "overview" | "transactionsOrders") => {
    if (notesEditorLocked.current) {
      toast.info("Save or discard your internal notes first.");
      return;
    }
    if (nextTab === tab) return;

    if (salesEditorLocked.current) {
      toast.info("Finish or cancel the company profile edit first.");
      return;
    }
    if (editing && hasUnsavedChanges) {
      setPendingTab(nextTab);
      setConfirmDiscard(true);
      return;
    }
    if (editing) {
      setDraft({ ...client });
      setEditing(false);
      setFormError("");
    }
    setTab(nextTab);
  };

  const startEditing = () => {
    setDraft({ ...client });
    setFormError("");
    setEditing(true);
  };

  const cancelEditing = () => {
    setDraft({ ...client });
    setFormError("");
    setEditing(false);
  };

  const discardAndClose = () => {
    setDraft({ ...client });
    setConfirmDiscard(false);
    if (pendingTab) {
      setTab(pendingTab);
      setEditing(false);
      setFormError("");
      setPendingTab(null);
    } else {
      onClose();
    }
  };

  const cancelDiscard = () => {
    setConfirmDiscard(false);
    setPendingTab(null);
  };

  const saveOverview = () => {
    const name = draft.name.trim();
    const email = draft.email.trim();
    if (!name) {
      setFormError("Company name is required.");
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFormError("Enter a valid email address.");
      return;
    }

    const updated = {
      ...draft,
      name,
      industry: draft.industry.trim(),
      contact: draft.contact.trim(),
      email,
      phone: draft.phone.trim(),
      address: draft.address.trim(),
      notes: draft.notes?.trim() ?? "",
    };
    onUpdate(updated);
    setDraft(updated);
    setEditing(false);
    setFormError("");
    toast.success("Client updated", { description: updated.name });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-end"
      style={{ backgroundColor: "rgba(15,23,42,0.5)" }}
      onClick={requestClose}
    >
      <div
        className={`bg-white h-full overflow-auto flex flex-col ${role === "owner" ? "max-w-full" : ""}`}
        style={{ width: 580, boxShadow: "-20px 0 40px rgba(0,0,0,0.2)" }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            requestClose();
          }
        }}
        role="dialog"
        aria-label={`${client.name} details`}
        aria-modal="true"
      >
        {/* Drawer Header */}
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className="w-12 h-12 rounded-lg flex items-center justify-center font-syne text-white"
              style={{ backgroundColor: "#1A2B4A", fontSize: 16, fontWeight: 700 }}
              aria-hidden
            >
              {client.name.split(" ").map((s) => s[0]).slice(0, 2).join("")}
            </div>
            <div>
              <h2 className="font-syne" style={{ fontSize: 20, fontWeight: 700, color: "#0F172A" }}>{readOnly ? client.name : draft.name}</h2>
              <p className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>
                {(readOnly ? client.industry : draft.industry) || "Industry not specified"}
                {(!ownerReal || client.since !== "—") && ` · Client since ${client.since}`}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!readOnly && editing ? (
              <>
                <button
                  type="button"
                  onClick={saveOverview}
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-white font-dm hover:opacity-90"
                  style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700 }}
                >
                  <Save size={14} /> Save Changes
                </button>
                <button
                  type="button"
                  onClick={cancelEditing}
                  className="rounded-md border border-slate-200 px-3 py-2 font-dm hover:bg-slate-50"
                  style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}
                >
                  Cancel
                </button>
              </>
            ) : !readOnly && tab === "overview" ? (
              <button
                type="button"
                onClick={startEditing}
                aria-label="Edit client"
                title="Edit client"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
            ) : null}
            <button onClick={requestClose} aria-label="Close" className="w-8 h-8 rounded-md hover:bg-slate-100 flex items-center justify-center">
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <nav className="px-6 border-b border-slate-200 flex gap-1 shrink-0">
          {([["overview", "Overview"], ["transactionsOrders", "Transactions & Orders"]] as const).map(([id, label]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => requestTabChange(id)}
                className="font-dm px-4 py-3 transition-colors"
                style={{
                  fontSize: 13, fontWeight: 600,
                  color: active ? "#C8102E" : "#64748B",
                  borderBottom: active ? "3px solid #C8102E" : "3px solid transparent",
                  marginBottom: -1,
                }}
              >
                {label}
              </button>
            );
          })}
        </nav>
        {loading && <div role="status" className="mx-6 mt-4 rounded-lg bg-slate-100 p-3 text-sm text-slate-600">Loading current client details…</div>}
        {loadError && <div role="alert" className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{loadError}{retry && <button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-2 py-1">Retry</button>}</div>}
        {formError && <p role="alert" className="mx-6 mt-4 font-dm text-sm text-red-700">{formError}</p>}

        {/* Content */}
        <div className="flex-1 overflow-auto p-6 flex flex-col gap-5">
          {/* ─── OVERVIEW TAB ─── */}


          {tab === "overview" && (
            <>
              {readOnly && role === "sales" &&
                !ownerReal && !loading && !loadError &&
                client.salesProfile && onSalesProfileSaved && retry ? (
                <SalesClientProfileEditor
                  profile={client.salesProfile}
                  onSaved={onSalesProfileSaved}
                  onReload={retry}
                  onNavigationLockChange={locked => {
                    salesEditorLocked.current = locked;
                  }}
                  renderInformation={salesEditing => (
                    <div className="grid grid-cols-2 gap-3">
                      <ReadOnlyField label="Company Name" value={client.name} />
                      {!salesEditing && (
                        <ReadOnlyField label="Industry" value={client.industry} />
                      )}
                      <ReadOnlyField label="Contact Person" value={client.contact} />
                      <ReadOnlyField label="Phone" value={client.phone} />
                      <ReadOnlyField label="Email" value={client.email} fullWidth />
                      {!salesEditing && (
                        <ReadOnlyField label="Address" value={client.address} fullWidth />
                      )}
                    </div>
                  )}
                />
              ) : (
              <section>
                <div className="font-syne mb-3" style={{ fontSize: 13, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>Company Information</div>
                <div className="grid grid-cols-2 gap-3">
                  {!readOnly && editing ? (
                    <>
                      <EditField label="Company Name" value={draft.name} onChange={(v) => setDraft((p) => ({ ...p, name: v }))} />
                      <EditField label="Industry" value={draft.industry} onChange={(v) => setDraft((p) => ({ ...p, industry: v }))} />
                      <EditField label="Contact Person" value={draft.contact} onChange={(v) => setDraft((p) => ({ ...p, contact: v }))} />
                      <EditField label="Phone" value={draft.phone} onChange={(v) => setDraft((p) => ({ ...p, phone: v }))} />
                      <EditField label="Email" value={draft.email} onChange={(v) => setDraft((p) => ({ ...p, email: v }))} fullWidth type="email" />
                      <EditField label="Address" value={draft.address} onChange={(v) => setDraft((p) => ({ ...p, address: v }))} fullWidth />
                    </>
                  ) : (
                    <>
                      <ReadOnlyField label="Company Name" value={client.name} />
                      <ReadOnlyField label="Industry" value={client.industry} />
                      <ReadOnlyField label="Contact Person" value={client.contact} />
                      <ReadOnlyField label="Phone" value={client.phone} />
                      <ReadOnlyField label="Email" value={client.email} fullWidth />
                      <ReadOnlyField label="Address" value={client.address} fullWidth />
                      {ownerReal && <>
                        <ReadOnlyField label="Client ID" value={client.id} />
                        <ReadOnlyField label="Company Status" value={client.status === "active" ? "Active" : client.status === "inactive" ? "Inactive" : "Unavailable"} />
                      </>}
                    </>
                  )}
                </div>
              </section>
              )}

              <section>
                <div className="font-syne mb-3" style={{ fontSize: 13, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>Quick Stats</div>
                <div className={ownerReal ? "grid grid-cols-2 gap-3" : "grid grid-cols-3 gap-3"}>
                  <StatCard label={ownerReal ? "Total Inquiries & Orders" : "Total Orders"} value={readOnly ? String(client.ownerCounts?.totalOrders ?? "—") : String(client.totalOrders ?? "—")} />
                  {ownerReal && <StatCard label="Active Job Orders" value={String(client.ownerCounts?.activeJobs ?? "—")} />}
                  <StatCard label={ownerReal ? "Latest Inquiry" : "Last Order"} value={client.lastOrder ?? "—"} />
                  {role === "sales" ? <StatCard label="Active Job Orders" value={String(readOnly ? client.ownerCounts?.activeJobs ?? "—" : client.jobs.filter(job => job.status === "active").length)} /> : <StatCard label={ownerReal ? "Default Payment Terms" : "Payment Terms"} value={client.paymentTerms ?? "—"} />}
                </div>
              </section>

              {readOnly && role === "sales" && !ownerReal && (
                <SalesClientNotes
                  key={client.id}
                  clientId={client.id}
                  onNavigationLockChange={locked => {
                    notesEditorLocked.current = locked;
                  }}
                />
              )}

              {!ownerReal && !readOnly && <section>
                <div className="font-syne mb-2" style={{ fontSize: 13, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>Internal Notes</div>
                {!readOnly && editing ? (
                  <textarea
                    aria-label="Internal Notes"
                    value={draft.notes ?? ""}
                    onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="Add internal notes about this client..."
                    rows={4}
                    className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 resize-none"
                    style={{ fontSize: 13 }}
                  />
                ) : (
                  <p className="whitespace-pre-wrap font-dm" style={{ fontSize: 13, lineHeight: 1.6, color: client.notes ? "#334155" : "#64748B" }}>
                    {client.notes || "No internal notes."}
                  </p>
                )}
              </section>}
            </>
          )}

          {/* ─── TRANSACTIONS & ORDERS TAB ─── */}
          {tab === "transactionsOrders" && (() => {
            if (ownerReal) return <OwnerClientHistory clientId={client.id} />;
            if (readOnly && role !== "sales") return <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 font-dm text-sm text-slate-600">Transaction and job-order summaries are provided by separate Sales order APIs and are not included in this client-directory response.</section>;
            if (readOnly && salesHistoryLoading) return <div role="status" className="p-8 text-center font-dm text-sm text-slate-500">Loading client transactions and job orders…</div>;
            if (readOnly && salesHistoryError && !currentSalesHistory) return <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 font-dm text-sm text-red-800">Client transactions could not be loaded. {salesHistoryError}<button type="button" onClick={() => void salesHistoryResource.refresh()} className="ml-2 underline">Retry</button></div>;
            const displayTransactions = transactionSource;
            const displayJobs: JobOrder[] = readOnly ? currentSalesHistory?.jobs ?? [] : client.jobs;
            const transactions = filteredTransactions;
            return (
              <section className="flex flex-col gap-0">
                <div className="relative mb-4 max-w-md">
                  <Search size={15} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    aria-label="Search transactions or orders"
                    placeholder="Search transactions or orders..."
                    value={transactionQuery}
                    onChange={(event) => { setTransactionQuery(event.target.value); setTransactionPage(1); }}
                    className="w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 font-dm outline-none focus:border-slate-400"
                    style={{ fontSize: 12 }}
                  />
                </div>
                {readOnly && salesHistoryError && currentSalesHistory && <div role="alert" className="p-3 text-sm text-red-800">Refresh unavailable. Last verified client history is shown. <button type="button" className="underline" onClick={() => void salesHistoryResource.refresh()}>Retry client history</button></div>}
                {readOnly && !currentSalesHistory && !salesHistoryLoading && <div role="status" className="p-8 text-center font-dm rounded-lg border border-slate-200 text-slate-500">No order history has been returned.</div>}
                {displayTransactions.length === 0 && (!readOnly || currentSalesHistory) && (
                  <div className="p-8 text-center font-dm rounded-lg border border-slate-200" style={{ fontSize: 13, color: "#64748B" }}>
                    No transactions available.
                  </div>
                )}
                {displayTransactions.length > 0 && transactions.length === 0 && (
                  <div className="p-8 text-center font-dm rounded-lg border border-slate-200" style={{ fontSize: 13, color: "#64748B" }}>
                    No transactions found.
                  </div>
                )}
                {transactionPageData.items.map((t) => {
                  const relatedJobs = displayJobs.filter(job => job.orderId === t.id);
                  const linkedDocs = t.docs ?? [];
                  const isOpen = expandedTx === t.id;
                  return (
                    <div key={t.id} className="border border-slate-200 rounded-lg overflow-hidden mb-3">
                      <button
                        onClick={() => setExpandedTx(isOpen ? null : t.id)}
                        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-50 text-left"
                      >
                        <div className="flex-1 grid grid-cols-5 gap-2 items-center">
                          <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{t.date}</div>
                          <div className="font-mono-jb" style={{ fontSize: 11, fontWeight: 600, color: "#1A2B4A" }}>{t.reference || t.po}</div>
                          <div className="font-dm" style={{ fontSize: 12, color: "#0F172A", fontWeight: 500 }}>{t.item}</div>
                          <div className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>{formatPesoAmount(t.amount)}</div>
                          <span className="font-dm px-2 py-0.5 rounded-full justify-self-start" style={{ fontSize: 10, fontWeight: 700, backgroundColor: transactionStatusStyle(t.status).bg, color: transactionStatusStyle(t.status).fg }}>{t.status}</span>
                        </div>
                        {isOpen ? <ChevronUp size={14} style={{ color: "#64748B" }} /> : <ChevronDown size={14} style={{ color: "#64748B" }} />}
                      </button>
                      {isOpen && (
                        <div className="px-4 pb-4 border-t border-slate-200" style={{ backgroundColor: "#FAFBFC" }}>
                          <div className="grid grid-cols-3 gap-4 pt-3">
                            {relatedJobs.map((job) => (
                              <div key={job.id} className="col-span-3">
                                <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Job Order · {job.jo}</div>
                                <div className="font-dm" style={{ fontSize: 12, color: "#475569", lineHeight: 1.6 }}>{job.product} · Qty {job.qty} · {job.status === "active" ? "Active" : job.status === "completed" ? "Completed" : job.status} · {job.stage}{job.progress !== undefined ? ` · ${job.progress}%` : ""}</div>
                                {job.specs && <div className="rounded-md p-3 mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5" style={{ backgroundColor: "#F4F6F9" }}>
                                  {job.specs.od1 && <SpecRow k="OD 1" v={`${job.specs.od1}mm`} />}
                                  {job.specs.od2 && <SpecRow k="OD 2" v={`${job.specs.od2}mm`} />}
                                  {job.specs.id1 && <SpecRow k="ID 1" v={`${job.specs.id1}mm`} />}
                                  {job.specs.id2 && <SpecRow k="ID 2" v={`${job.specs.id2}mm`} />}
                                  {job.specs.height && <SpecRow k="Height" v={`${job.specs.height}mm`} />}
                                  {job.specs.media && <SpecRow k="Filter Media" v={job.specs.media} />}
                                  {job.specs.innerCore && <SpecRow k="Inner Core" v={job.specs.innerCore} />}
                                  {job.specs.outerCore && <SpecRow k="Outer Core" v={job.specs.outerCore} />}
                                  {job.specs.endCap && <SpecRow k="End Cap" v={job.specs.endCap} />}
                                  {job.specs.oem && <SpecRow k="OEM PN" v={job.specs.oem} />}
                                  {job.specs.brand && <SpecRow k="Brand" v={job.specs.brand} />}
                                </div>}
                              </div>
                            ))}
                            {t.specs && (
                              <div>
                                <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Product Specs</div>
                                <div className="font-dm" style={{ fontSize: 12, color: "#475569", lineHeight: 1.6 }}>{t.specs}</div>
                              </div>
                            )}
                            {t.paymentInfo && (
                              <div>
                                <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Payment Terms</div>
                                <div className="font-dm" style={{ fontSize: 12, color: "#475569", lineHeight: 1.6 }}>{t.paymentInfo}</div>
                              </div>
                            )}
                            {t.deliveryInfo && (
                              <div>
                                <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Delivery</div>
                                <div className="font-dm" style={{ fontSize: 12, color: "#475569", lineHeight: 1.6 }}>{t.deliveryInfo}</div>
                              </div>
                            )}
                            {linkedDocs.length > 0 && (
                              <div className="col-span-3">
                                <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Linked Documents</div>
                                <div className="flex flex-wrap gap-2">
                                  {linkedDocs.map((doc) => (
                                    <ClientHistoryDocument key={`${doc.type}:${doc.id ?? doc.ref}`} doc={doc} client={{ clientName: client.name, contactPerson: client.contact }} />
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {transactionPageData.total > 5 && (
                  <div aria-label="Transactions pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 font-dm text-xs text-slate-500">
                    <span>Showing {transactionPageData.start}–{transactionPageData.end} of {transactionPageData.total}</span>
                    <div className="flex items-center gap-1">
                      <button type="button" aria-label="Previous transaction page" disabled={transactionPageData.page <= 1} onClick={() => setTransactionPage(page => Math.max(1, page - 1))} className="rounded border border-slate-200 px-2.5 py-1.5 disabled:opacity-50" style={{fontFamily:"inherit",fontSize:12,fontWeight:600,lineHeight:"18px"}}>Previous</button>
                      {Array.from({ length: transactionPageData.pageCount }, (_, index) => index + 1).map(page => (
                        <button key={page} type="button" aria-label={`Transaction page ${page}`} aria-current={page === transactionPageData.page ? "page" : undefined} onClick={() => setTransactionPage(page)} className={`rounded border px-2.5 py-1.5 ${page === transactionPageData.page ? "border-slate-700 bg-slate-100 text-slate-900" : "border-slate-200"}`} style={{fontFamily:"inherit",fontSize:12,fontWeight:600,lineHeight:"18px"}}>{page}</button>
                      ))}
                      <button type="button" aria-label="Next transaction page" disabled={transactionPageData.page >= transactionPageData.pageCount} onClick={() => setTransactionPage(page => Math.min(transactionPageData.pageCount, page + 1))} className="rounded border border-slate-200 px-2.5 py-1.5 disabled:opacity-50" style={{fontFamily:"inherit",fontSize:12,fontWeight:600,lineHeight:"18px"}}>Next</button>
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

        </div>
      </div>
      {confirmDiscard && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(15,23,42,0.35)" }}
          onClick={cancelDiscard}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="discard-client-changes-title"
            aria-describedby="discard-client-changes-description"
            className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="discard-client-changes-title" className="font-syne" style={{ fontSize: 16, fontWeight: 700, color: "#0F172A" }}>
              Discard unsaved changes?
            </h3>
            <p id="discard-client-changes-description" className="mt-2 font-dm" style={{ fontSize: 13, color: "#64748B" }}>
              {pendingTab
                ? "Your changes to this client will be lost if you continue to the other tab."
                : "Your changes to this client will be lost."}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelDiscard}
                className="rounded-md border border-slate-200 px-3 py-2 font-dm hover:bg-slate-50"
                style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={discardAndClose}
                className="rounded-md px-3 py-2 font-dm text-white hover:opacity-90"
                style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700 }}
              >
                {pendingTab ? "Discard & Continue" : "Discard Changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Helpers ─── */
function clientInfoChanged(client: Client, draft: Client): boolean {
  return client.name !== draft.name
    || client.industry !== draft.industry
    || client.contact !== draft.contact
    || client.phone !== draft.phone
    || client.email !== draft.email
    || client.address !== draft.address
    || (client.notes ?? "") !== (draft.notes ?? "");
}

function formatPesoAmount(value: number | string | null): string {
  if (value == null || value === "") return "—";
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match) return "—";
  const whole = BigInt(match[1]).toLocaleString("en-PH");
  return `₱${whole}${match[2] ? `.${match[2]}` : ""}`;
}

function transactionStatusStyle(status: string) {
  const value = status.toLowerCase();
  if (value === "paid") return { bg: "#DCFCE7", fg: "#15803D" };
  if (value.includes("pending") || value === "inquiry" || value === "quotation") return { bg: "#FEF3C7", fg: "#B45309" };
  return { bg: "#DBEAFE", fg: "#1D4ED8" };
}

function ReadOnlyField({
  label, value, fullWidth,
}: {
  label: string; value: string; fullWidth?: boolean;
}) {
  return (
    <div className={`min-w-0 ${fullWidth ? "col-span-2" : ""}`}>
      <div className="font-dm" style={{ fontSize: 10, fontWeight: 600, color: "#64748B", textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div className="mt-1 break-words font-dm" style={{ fontSize: 13, color: value ? "#0F172A" : "#64748B" }}>{value || "—"}</div>
    </div>
  );
}

function EditField({
  label, value, onChange, fullWidth, type = "text",
}: {
  label: string; value: string; onChange: (v: string) => void; fullWidth?: boolean; type?: "text" | "email";
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${fullWidth ? "col-span-2" : ""}`}>
      <label className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</label>
      <input
        type={type}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full font-dm px-3 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400"
        style={{ fontSize: 13 }}
      />
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="font-dm" style={{ fontSize: 10, fontWeight: 600, color: "#64748B", textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div className="font-dm mt-1" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>{value}</div>
    </div>
  );
}

function SpecRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center gap-1 font-dm" style={{ fontSize: 11 }}>
      <span style={{ color: "#64748B", minWidth: 72 }}>{k}:</span>
      <span style={{ color: "#0F172A", fontWeight: 600 }}>{v}</span>
    </div>
  );
}
