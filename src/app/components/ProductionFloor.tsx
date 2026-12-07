import {RecordPagination} from "./RecordPagination";
import { ProductionStageActivity, ProductionActivityDrawer, ProductionStageCompletionDialog, ProductionStageHoldDialog } from "./ProductionStageActivity";
import { ProductionShortageControls } from "./ProductionShortageControls";
import { ProductionProductSketches } from "./ProductionProductSketches";
import {
  updateProductionStage,
  completeProductionJobOrder,
  productionMutationReady,
  productionStageAction
} from "../api/productionJobOrders.js";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock, CheckCircle2, Circle, AlertTriangle, Pause, Eye, X, Search,
  User, Package, Calendar, Wrench, ArrowLeft, ClipboardList, Pencil, Filter, ChevronDown,
} from "lucide-react";
import { useNotifications } from "../store/notifications";
import { NotificationBell } from "./NotificationBell";
import { Toaster, toast } from "sonner";
import { JOTemplateModal, type JOTemplateData } from "./JOTemplateModal";
import { useProductionJobOrders, type ProductionJobOrder } from "./useProductionJobOrders";
import { PRODUCTION_AUTO_REFRESH_OPTIONS } from "./productionAutoRefresh.js";
import { formatProductionEventTime, latestProductionStageEvent, productionSpecifications, ProductionDetailStatus, ProductionJobOrderDocument } from "./productionJobOrderPresentation";
import { PRODUCTION_STAGES, poNumberForDisplay, useOrders, type Stage, type Inquiry } from "../store/orders";
import { useSession } from "../store/session";

const STAGES = [...PRODUCTION_STAGES];

const productionPolishStyles = "\n/* Production-only presentation refinements. Existing ENTER-FLOW brand values. */\n.ef-production-polish { --ef-navy:#1A2B4A; --ef-red:#C8102E; }\n.ef-production-polish .ef-job-card { align-self:start; height:auto; }\n.ef-production-polish .ef-job-card [data-card-ref] { overflow-wrap:anywhere; min-width:0; }\n.ef-production-polish .ef-card-collapse { display:grid; grid-template-rows:0fr; opacity:0; visibility:hidden; pointer-events:none; margin-top:-0.75rem; transition:grid-template-rows 240ms cubic-bezier(.2,.75,.25,1),opacity 180ms ease,margin-top 240ms ease,visibility 0s linear 240ms; }\n.ef-production-polish .ef-card-collapse[data-expanded=\"true\"] { grid-template-rows:1fr; opacity:1; visibility:visible; pointer-events:auto; margin-top:0; transition:grid-template-rows 240ms cubic-bezier(.2,.75,.25,1),opacity 180ms ease,margin-top 240ms ease,visibility 0s; }\n.ef-production-polish .ef-card-collapse-inner { min-height:0; overflow:hidden; }\n.ef-production-polish .ef-card-chevron { transition:transform 240ms ease; }\n.ef-production-polish .ef-card-chevron[data-expanded=\"true\"] { transform:rotate(180deg); }\n.ef-production-polish .ef-card-collapse button:focus-visible { outline:2px solid var(--ef-red); outline-offset:-3px; }\n.ef-production-polish .ef-details-overlay { animation:ef-overlay-in 210ms ease-out both; }\n.ef-production-polish .ef-details-panel { animation:ef-drawer-in 230ms cubic-bezier(.2,.75,.25,1) both; }\n.ef-production-polish .ef-details-overlay[data-closing=\"true\"] { animation:ef-overlay-out 240ms ease-in both; }\n.ef-production-polish .ef-details-overlay[data-closing=\"true\"] .ef-details-panel { animation:ef-drawer-out 230ms cubic-bezier(.4,0,.7,1) both; pointer-events:none; }\n.ef-activity-overlay[data-state=\"open\"] { animation:ef-overlay-in 210ms ease-out both; }\n.ef-activity-overlay[data-state=\"closed\"] { animation:ef-overlay-out 230ms ease-in both; }\n.ef-activity-panel[data-state=\"open\"] { animation:ef-drawer-in 230ms cubic-bezier(.2,.75,.25,1) both; }\n.ef-activity-panel[data-state=\"closed\"] { animation:ef-drawer-out 230ms cubic-bezier(.4,0,.7,1) both; }\n@keyframes ef-overlay-in { from { opacity:0; } to { opacity:1; } }\n@keyframes ef-overlay-out { from { opacity:1; } to { opacity:0; } }\n@keyframes ef-drawer-in { from { transform:translateX(100%); } to { transform:translateX(0); } }\n@keyframes ef-drawer-out { from { transform:translateX(0); } to { transform:translateX(100%); } }\n@media(prefers-reduced-motion:reduce) {\n .ef-production-polish .ef-card-collapse,.ef-production-polish .ef-card-collapse[data-expanded=\"true\"],.ef-production-polish .ef-card-chevron { transition:none; }\n .ef-production-polish .ef-details-overlay,.ef-production-polish .ef-details-panel,.ef-production-polish .ef-details-overlay[data-closing=\"true\"],.ef-production-polish .ef-details-overlay[data-closing=\"true\"] .ef-details-panel,.ef-activity-overlay[data-state],.ef-activity-panel[data-state] { animation-duration:1ms; }\n}\n";

type BadgeKind = "molding" | "spotting" | "assembling" | "quality" | "holding";

const badgeStyle: Record<BadgeKind, { bg: string; fg: string; label: string }> = {
  molding: { bg: "#E2E8F0", fg: "#334155", label: "Molding" },
  spotting: { bg: "#FEF3C7", fg: "#B45309", label: "Spotting" },
  assembling: { bg: "#FEF3C7", fg: "#B45309", label: "Assembling" },
  quality: { bg: "#DBEAFE", fg: "#1D4ED8", label: "Quality / P.I." },
  holding: { bg: "#F1F5F9", fg: "#64748B", label: "Holding" },
};

interface StageHistoryEntry {
  markedBy: string;
  date: string;
  status: "done" | "reverted";
  reason?: string;
}

interface ActivityEntry {
  id: string;
  timestamp: string;
  user: string;
  stageName: string;
  oldStatus: string;
  newStatus: string;
  reason: string;
}

interface Job {
  record?: ProductionJobOrder;
  id: string;
  jo: string;
  po: string;
  client: string;
  product: string;
  qty: number;
  due: string;
  clientDeliveryDate?: string;
  deliveryMethod?: string | null;
  badge: BadgeKind;
  stageIndex: number;
  joCompleted: boolean;
  paused?: boolean;
  urgent?: boolean;
  sketch?: string;
  specs: string[];
  stageHistory: (StageHistoryEntry | null)[];
  activityLog: ActivityEntry[];
  demoEvents?: NonNullable<ProductionJobOrder["productionEvents"]>;
}

/* Map a stage index to its visual badge bucket */
const badgeForStage = (idx: number, paused: boolean): BadgeKind => {
  if (paused) return "holding";
  if (idx >= 7) return "quality";
  if (idx >= 3) return "assembling";
  if (idx >= 1) return "spotting";
  return "molding";
};

function formatProductionDueDate(value?: string): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return value;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/* Build the visible Job shape from an Inquiry — single source of truth.
   Only inquiries whose stage is in the production pipeline appear on the floor. */
function inquiryToJob(inq: Inquiry): Job {
  const product = inq.products[0];
  const stageIdx = inq.currentStage ?? (inq.stage === "ready_for_dispatch" ? STAGES.length : inq.stage === "quality_inspection" ? 8 : inq.stage === "in_production" ? 1 : 0);
  const paused = !!inq.paused;
  /* synthesize specs lines for the existing UI */
  const specs: string[] = [];
  if (inq.joSpecs?.oem || product?.oem) specs.push(`Item: ${inq.joSpecs?.oem ?? product?.oem ?? ""}`);
  const dimParts = [
    (inq.joSpecs?.od1 ?? product?.od1) && `OD: ${inq.joSpecs?.od1 ?? product?.od1}mm`,
    (inq.joSpecs?.id1 ?? product?.id1) && `ID: ${inq.joSpecs?.id1 ?? product?.id1}mm`,
    (inq.joSpecs?.height ?? product?.height) && `Height: ${inq.joSpecs?.height ?? product?.height}mm`,
  ].filter(Boolean);
  if (dimParts.length) specs.push(dimParts.join(" · "));
  if (inq.joSpecs?.media ?? product?.media) specs.push(`Media: ${inq.joSpecs?.media ?? product?.media}`);
  if (inq.joSpecs?.innerCore ?? product?.innerCore) specs.push(`Inner Core: ${inq.joSpecs?.innerCore ?? product?.innerCore}`);
  if (inq.joSpecs?.endCap || inq.joSpecs?.brand) specs.push(`${inq.joSpecs?.endCap ? `End Cap: ${inq.joSpecs.endCap}` : ""}${inq.joSpecs?.endCap && inq.joSpecs?.brand ? " · " : ""}${inq.joSpecs?.brand ? `Brand: ${inq.joSpecs.brand}` : ""}`);
  if (specs.length === 0) specs.push("Specs to be confirmed · awaiting material delivery");

  /* Map persisted stageHistory (StageEntry from store) to the local UI shape */
  const persisted = inq.stageHistory ?? [];
  const stageHistory: (StageHistoryEntry | null)[] = Array.from({ length: STAGES.length }, (_, i) => {
    const e = persisted.find((h) => h.stage === i && h.status === "done");
    if (!e) return null;
    return {
      markedBy: e.completedBy,
      date: new Date(e.completedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      status: e.status,
      reason: e.reason,
    };
  });

  return {
    id: inq.id,
    jo: inq.joNumber ?? inq.code,
    po: poNumberForDisplay(inq) ?? inq.code,
    client: inq.clientName.toUpperCase(),
    product: (product?.type ?? "FILTER").toUpperCase(),
    qty: inq.products.reduce((s, p) => s + p.qty, 0),
    clientDeliveryDate: inq.dueDate,
    deliveryMethod: inq.deliveryMethod,
    due: formatProductionDueDate(inq.productionDueDate),
    badge: badgeForStage(stageIdx, paused),
    stageIndex: stageIdx,
    joCompleted: Boolean(inq.joCompletedAt) || ["ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(inq.stage),
    paused,
    urgent: inq.urgent,
    sketch: inq.joSketch,
    specs,
    stageHistory,
    activityLog: [],
    demoEvents: persisted.map((e, i) => ({
      id: String(i), stagePosition: e.stage, stageLabel: STAGES[e.stage] ?? null,
      action: e.status, reason: e.reason ?? null, performedBy: e.completedBy ?? null, occurredAt: e.completedAt ?? null,
    })).reverse(),
  };
}

function DetailStat({ icon: Icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3 flex items-start gap-2">
      <div className="w-8 h-8 rounded-md flex items-center justify-center shrink-0" style={{ backgroundColor: "#F1F5F9", color: "#475569" }} aria-hidden>
        <Icon size={14} />
      </div>
      <div className="min-w-0">
        <div className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{label}</div>
        <div className="font-syne break-words" style={{ fontSize: 15, fontWeight: 700, color: "#0F172A" }}>{value}</div>
      </div>
    </div>
  );
}

const stageFilters = [
  { id: "all", label: "All" },
  { id: "molding", label: "Molding" },
  { id: "spotting", label: "Spotting of Filter Core" },
  { id: "assembling", label: "Assembling" },
  { id: "quality", label: "Quality / P.I." },
];

const dateFilters = [
  { id: "all", label: "All" },
  { id: "today", label: "Today" },
  { id: "7days", label: "Last 7 days" },
  { id: "30days", label: "Last 30 days" },
] as const;

function jobMatches(j: Job, tab: string) {
  if (tab === "all") return true;
  if (tab === "molding") return j.stageIndex === 0;
  if (tab === "spotting") return j.stageIndex === 2;
  if (tab === "assembling") return j.stageIndex === 3;
  if (tab === "quality") return j.stageIndex >= 7;
  return true;
}

function getJOTemplateData(job: Job): JOTemplateData {
  const specLine = job.specs[1] ?? "";
  const odMatch = specLine.match(/OD:\s*([\d.]+)mm/);
  const idMatch = specLine.match(/ID:\s*([\d.]+)mm/);
  const hMatch = specLine.match(/Height:\s*([\d.]+)mm/);
  const mediaLine = job.specs[2] ?? "";
  const innerLine = job.specs[3] ?? "";
  const endCapLine = job.specs[4] ?? "";
  const itemPN = job.specs[0]?.replace("Item: ", "") ?? "";
  return {
    jo: job.jo,
    client: job.client,
    product: job.product,
    qty: job.qty,
    date: "Apr 26, 2026",
    itemCode: `${job.product.replace(" ", "").toUpperCase().slice(0, 6)}-00001`,
    enterFilPN: itemPN.split(" ")[0],
    specs: {
      od1: odMatch?.[1],
      id1: idMatch?.[1],
      height: hMatch?.[1],
      media: mediaLine.replace("Media: ", ""),
      innerCore: innerLine.replace("Inner Core: ", ""),
      endCap: endCapLine.split("·")[0]?.replace("End Cap: ", ""),
      brand: endCapLine.split("Brand: ")?.[1],
    },
    preparedBy: "Tricia (Management)",
    sketch: job.sketch,
    dueDate: job.clientDeliveryDate,
    deliveryMethod: job.deliveryMethod as Inquiry["deliveryMethod"],
    productionDueDate: job.due === "—" ? undefined : job.due,
  };
}

export function ProductionFloor({ readOnly: requestedReadOnly = false, targetJobOrderId, targetShortageId }: { readOnly?: boolean; targetJobOrderId?: string; targetShortageId?: string }) {
  const { mode, role } = useSession();
  const realMode = mode === "real";
  const readOnly = requestedReadOnly || realMode;
  const canRealWrite = realMode && !requestedReadOnly &&
    (role === "production" || role === "admin");
  const [stageFilter, setStageFilter] = useState("all");
  const [joStatusFilter, setJoStatusFilter] = useState<"active" | "completed">("active");
  const [dateFilter, setDateFilter] = useState<"today" | "7days" | "30days" | "all">("all");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [openFilterMenu, setOpenFilterMenu] = useState<"status" | "stage" | "date" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedJobIds, setExpandedJobIds] = useState<Set<string>>(() => new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [stageMonitorId, setStageMonitorId] = useState<string | null>(null);
  const [completeJoJob, setCompleteJoJob] = useState<Job | null>(null);
  const [joFileJob, setJoFileJob] = useState<Job | null>(null);
  const mutationLock = useRef(false);
  const backgroundProtection = useRef(false);
  const protectionReasons = useRef(new Set<string>());
  const [floorPage,setFloorPage]=useState(1);
  const floorScope=JSON.stringify([searchQuery,joStatusFilter,stageFilter,dateFilter]);
  const [floorPageScope,setFloorPageScope]=useState(floorScope);
  const requestedPage=floorPageScope===floorScope?floorPage:1;
  const dateRange=useMemo(()=>{
    if(dateFilter==='all')return {};
    const end=new Date();end.setHours(24,0,0,0);
    const start=new Date();start.setHours(0,0,0,0);start.setDate(start.getDate()-(dateFilter==='7days'?6:dateFilter==='30days'?29:0));
    return {createdFrom:start.toISOString(),createdTo:end.toISOString()};
  },[dateFilter]);
  const remote = useProductionJobOrders(
    { q: searchQuery, status: "all", view: "floor", page: requestedPage, pageSize: 12, stage: ({all:"all",molding:"0",spotting:"2",assembling:"3",quality:"quality"} as Record<string,string>)[stageFilter], jobStatus: joStatusFilter, ...dateRange },
    joFileJob?.id ?? stageMonitorId ?? detailId,
    realMode,
    mutationLock,
    PRODUCTION_AUTO_REFRESH_OPTIONS,
    backgroundProtection
  );
  useEffect(()=>{if(floorPageScope!==floorScope){setFloorPageScope(floorScope);setFloorPage(1);}else if(remote.hasSnapshot&&remote.page!==floorPage)setFloorPage(remote.page);},[floorScope,floorPageScope,remote.page,remote.hasSnapshot,floorPage]);
  const updateBackgroundProtection = useCallback((reason: string, active: boolean) => {
    if (active) protectionReasons.current.add(reason);
    else protectionReasons.current.delete(reason);
    backgroundProtection.current = protectionReasons.current.size > 0;
  }, []);
  const updateShortageProtection = useCallback((active: boolean) => {
    const id = remote.detail?.id ?? stageMonitorId;
    if (id) updateBackgroundProtection(`shortage-${id}`, active);
  }, [remote.detail?.id, stageMonitorId, updateBackgroundProtection]);
  useEffect(() => {
    updateBackgroundProtection("complete-jo", Boolean(completeJoJob));
    return () => updateBackgroundProtection("complete-jo", false);
  }, [completeJoJob, updateBackgroundProtection]);
  const { push: pushNotif } = useNotifications();
  const { completedJOs, updateInquiry } = useOrders();
  const [mutationBusy, setMutationBusy] = useState(false);
  const [detailTab, setDetailTab] = useState<"overview" | "activity">("overview");
  const [detailClosing, setDetailClosing] = useState(false);
  const closeDetail = () => setDetailClosing(true);
  const hasActiveFilters = joStatusFilter !== "active" || stageFilter !== "all" || dateFilter !== "all";

  useEffect(() => {
    if (!realMode || !targetJobOrderId) return;
    setSearchQuery("");
    setDetailClosing(false);
    setDetailTab("overview");
    if (targetShortageId) setStageMonitorId(targetJobOrderId);
    else setDetailId(targetJobOrderId);
  }, [realMode, targetJobOrderId, targetShortageId]);

  /* Include JO workflow records through Logistics so completed JOs remain viewable. */
  const productionInquiries = useMemo(
    () => realMode ? [] : completedJOs,
    [realMode, completedJOs]
  );
  const jobs: Job[] = useMemo(() => realMode ? (remote.hasSnapshot ? [...remote.items,...(remote.detail&&!remote.items.some(item=>item.id===remote.detail!.id)?[remote.detail]:[])] : []).map(item => {
    const record = remote.detail?.id === item.id && !remote.detailLoading && !remote.detailError ? remote.detail : item;
    return ({
    id: record.id, jo: record.reference, po: record.purchaseOrderReference ?? "Unavailable",
    client: record.clientName, product: record.productSummary ?? record.filterName ?? record.filterTypeCode ?? "Unavailable",
    qty: record.quantity, due: formatProductionDueDate(record.productionDueDate ?? undefined),
    deliveryMethod: record.deliveryMethodLabel,
    badge: badgeForStage(record.currentStageCursor ?? -1, record.paused === true), stageIndex: record.currentStageCursor ?? -1,
    joCompleted: ["ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(record.status),
    paused: record.paused === true, specs: [`Inquiry: ${record.inquiryReference}`, ...productionSpecifications(record)], stageHistory: [], activityLog: [], record,
  }); }) : productionInquiries.map(inquiryToJob), [realMode, remote.items, remote.hasSnapshot, remote.detail, remote.detailLoading, remote.detailError, productionInquiries]);

  /* Map a production stageIndex to an inquiry Stage enum */
  const stageForIndex = (idx: number): Stage => {
    if (idx >= STAGES.length) return "quality_inspection";
    if (idx >= 8) return "quality_inspection";
    if (idx >= 1) return "in_production";
    return "jo";
  };

  /* Find the inquiry behind a job — id is the inquiry id, so this is a direct lookup */
  const inqOf = (jobId: string) => productionInquiries.find((i) => i.id === jobId);

  const sortedJobs = useMemo(
    () => [...jobs].sort((a, b) => b.stageIndex - a.stageIndex),
    [jobs]
  );
  const visible = useMemo(() => {
    if(realMode)return sortedJobs.filter(job=>remote.items.some(item=>item.id===job.id));
    const query = searchQuery.trim().toLocaleLowerCase();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateCutoff = new Date(today);
    if (dateFilter === "7days") dateCutoff.setDate(dateCutoff.getDate() - 6);
    if (dateFilter === "30days") dateCutoff.setDate(dateCutoff.getDate() - 29);

    return sortedJobs.filter((job) => {
      if (joStatusFilter === "completed" ? !job.joCompleted : job.joCompleted) return false;
      if (realMode && !job.joCompleted &&
          !["prepared","in_production"].includes(job.record?.status ?? "")) return false;
      if (!jobMatches(job, stageFilter)) return false;
      const inquiry = productionInquiries.find((item) => item.id === job.id);
      const recordedCreatedAt = realMode ? remote.items.find(record => record.id === job.id)?.createdAt : inquiry?.submittedDate;
      const submittedDate = recordedCreatedAt ? new Date(recordedCreatedAt) : new Date(Number.NaN);
      const matchesDate = dateFilter === "all" ||
        (!Number.isNaN(submittedDate.getTime()) && submittedDate >= dateCutoff && submittedDate < tomorrow);
      if (!matchesDate) return false;
      if (!query) return true;
      const searchableFields = [
        job.jo,
        job.po,
        job.client,
        job.product,
        ...job.specs,
        ...(inquiry?.products.flatMap((product) => [product.type, product.filterName, product.oem]) ?? []),
      ];
      return searchableFields.some((field) => field?.toLocaleLowerCase().includes(query));
    });
  }, [sortedJobs, stageFilter, joStatusFilter, dateFilter, searchQuery, productionInquiries, realMode, remote.items]);
  const pausedJob = jobs.find((j) => j.paused);

  const advanceStage = (id: string, notes?: string) => {
    if (readOnly) return;
    const inq = inqOf(id);
    if (!inq) return;
    const currentIdx = inq.currentStage ?? 0;
    if (currentIdx >= STAGES.length) return;
    const newIdx = Math.min(currentIdx + 1, STAGES.length);
    const joNumber = inq.joNumber ?? inq.code;

    /* Append the just-completed stage to stageHistory */
    const newHistory = [
      ...(inq.stageHistory ?? []),
      { stage: currentIdx, completedAt: new Date().toISOString(), completedBy: "F. Santos · Warehouse", status: "done" as const, ...(notes ? { reason: notes } : {}) },
    ];

    /* Single store write — derived UI updates automatically */
    updateInquiry(id, { currentStage: newIdx, stage: stageForIndex(newIdx), stageHistory: newHistory });

    const allStagesComplete = newIdx >= STAGES.length;
    toast.success(
      allStagesComplete ? "All production stages completed" : `Stage complete: ${STAGES[currentIdx]}`,
      { description: allStagesComplete ? `${joNumber} is ready to complete and hand off to Warehouse.` : `${joNumber} → ${STAGES[newIdx]}` }
    );
    pushNotif({
      dept: "production",
      title: allStagesComplete ? `Production stages completed: ${joNumber}` : `${joNumber} → ${STAGES[newIdx]}`,
      body: `${inq.clientName} · ${inq.products[0]?.type ?? ""} · marked by F. Santos`,
      link: "production",
      recipients: ["owner", "operations", "production"],
    });
  };

  const completeJO = (job: Job): boolean => {
    if (readOnly) return false;
    const inq = inqOf(job.id);
    if (!inq || Math.max(inq.currentStage ?? 0, job.stageIndex) < STAGES.length || job.joCompleted) {
      toast.error("Complete all 9 production stages before completing this JO.");
      return false;
    }

    const completedAt = inq.joCompletedAt ?? new Date().toISOString();
    updateInquiry(job.id, { stage: "ready_for_dispatch", currentStage: STAGES.length, joCompletedAt: completedAt });
    setCompleteJoJob(null);
    toast.success(`${job.jo} completed`, { description: "Handed off to Warehouse", duration: 3500 });
    pushNotif({
      dept: "warehouse",
      title: `Completed JO ready for Warehouse: ${job.jo}`,
      body: `${inq.clientName} · ${inq.products.reduce((sum, product) => sum + product.qty, 0)} pcs`,
      link: "waybill",
      recipients: ["owner", "operations", "warehouse"],
    });
    return true;
  };

  const resumeJob = (id: string) => {
    if (readOnly) return;
    const inq = inqOf(id);
    updateInquiry(id, { paused: false, pauseReason: undefined });
    toast.success("Production resumed", { description: `${inq?.joNumber ?? inq?.code} is back in progress` });
  };

  const monitoringJob = jobs.find((j) => j.id === stageMonitorId);
  const shortageRecord = remote.detail?.id === stageMonitorId ? remote.detail : null;

  const recordReady = canRealWrite &&
    !remote.loading && !remote.error &&
    !remote.detailLoading && !remote.detailError &&
    remote.detail?.id === stageMonitorId;

  const mutationReady = recordReady &&
    productionMutationReady(remote.detail, role, requestedReadOnly);

  const resumeReady = recordReady &&
    Boolean(productionStageAction(
      remote.detail,
      remote.detail?.currentStageCursor,
      "resume",role,requestedReadOnly
    ));

  const runRealAction = async (
    jobId: string,
    action: "advance" | "revert" | "complete_jo" |
      "start" | "complete" | "hold" | "resume",
    position: number,
    reason?: string,
    holdReason?: string
  ): Promise<boolean> => {
    if (mutationLock.current || !recordReady ||
        remote.detail?.id !== jobId) return false;

    const command = productionStageAction(
      remote.detail, position, action, role, requestedReadOnly
    );

    if (!command) return false;
    if (action === "revert" && !reason?.trim()) return false;

    mutationLock.current = true;
    setMutationBusy(true);

    try {
      if (command.action === "complete_jo") {
        await completeProductionJobOrder(jobId);
        setCompleteJoJob(null);
        toast.success("Job Order completed. Handed off to Warehouse.");
      } else {
        const result = await updateProductionStage(
          jobId, command.stageId, command.action,
          reason?.trim(), holdReason
        );

        toast.success(
          result?.handover === true ? "Job Order completed. Handed off to Warehouse." :
          command.action === "revert" ? "Stage updated" :
          command.action === "start" ? "Stage started" :
          command.action === "hold" ? "Stage placed on hold" :
          command.action === "resume" ? "Stage resumed" :
          "Stage completed"
        );
      }

      return true;
    } catch (cause) {
      toast.error(cause instanceof Error
        ? cause.message : "Production update could not be confirmed.", {
          description: "Review the refreshed Job Order before retrying."
        });

      return false;
    } finally {
      remote.refresh();
      mutationLock.current = false;
      setMutationBusy(false);
    }
  };
  const runShortageAction = async (
    request: () => Promise<unknown>
  ): Promise<boolean> => {
    if (mutationLock.current || !canRealWrite ||
        remote.loading || remote.error ||
        remote.detailLoading || remote.detailError ||
        !remote.detail ||
        remote.detail.id !== stageMonitorId ||
        !["prepared","in_production"].includes(remote.detail.status) ||
        !Array.isArray(remote.detail.shortages)) return false;

    mutationLock.current = true;
    setMutationBusy(true);

    try {
      await request();

      toast.success("Shortage records updated", {
        description: "Refreshing the saved Production hold status."
      });

      return true;
    } catch (cause) {
      toast.error(cause instanceof Error
        ? cause.message : "Shortage update could not be confirmed.", {
        description: "Review the refreshed records before retrying."
      });

      return false;
    } finally {
      remote.refresh();
      mutationLock.current = false;
      setMutationBusy(false);
    }
  };

  const toggleJobDetails = (jobId: string) => {
    setExpandedJobIds((current) => {
      const next = new Set(current);
      if (next.has(jobId)) next.delete(jobId);
      else next.add(jobId);
      return next;
    });
  };

  return (
    <div className="production-floor flex-1 ef-production-polish h-full overflow-auto" style={{ backgroundColor: "#F4F6F9" }}>
      <style>{productionPolishStyles}</style>
      <Toaster position="bottom-right" richColors />

      <header className="bg-white border-b border-slate-200/70 px-4 py-5 sticky top-0 z-10 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-syne max-w-full" style={{ fontSize: 28, fontWeight: 700, color: "#0F172A", lineHeight: 1.1 }}>
              Production Floor
            </h1>
            <p className="font-dm mt-1 break-words" style={{ fontSize: 13, color: "#64748B" }}>
              {(realMode ? !canRealWrite : readOnly) ? "Read-only production monitoring · 9 production stages" : "Kiosk mode — tap to update job stages · 9 production stages"}
            </p>
          </div>
          <div className="flex items-center gap-3">
              <NotificationBell />
          </div>
        </div>

      </header>

      {realMode&&remote.hasSnapshot&&<div className="px-6"><RecordPagination label="Job Orders" page={remote.page} total={remote.total} pageSize={12} disabled={remote.loading||mutationBusy||backgroundProtection.current} onPage={setFloorPage}/></div>}

      <div className={`px-4 py-5 ${readOnly ? "pb-8" : "pb-28"} sm:px-6 lg:px-8 lg:py-8`}>
        <div className="relative mb-5 flex w-full max-w-[450px] flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full min-w-0 sm:flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search JO, client, or product..."
              aria-label="Search JO, client, product, or item code"
              className="font-dm w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 outline-none focus:border-slate-400"
              style={{ fontSize: 12, color: "#0F172A" }}
            />
          </div>
          <div className="relative shrink-0 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => {
                setIsFilterOpen((open) => !open);
                setOpenFilterMenu(null);
              }}
              aria-label="Filter production jobs"
              aria-expanded={isFilterOpen}
              aria-pressed={hasActiveFilters}
              className="font-dm flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              style={{ color: hasActiveFilters ? "#1A2B4A" : "#64748B", position: "relative" }}
            >
              <Filter size={15} />
              {hasActiveFilters && (
                <span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#C8102E" }} />
              )}
            </button>
            {isFilterOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100vh-2rem)] w-[min(16rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-slate-200 bg-white p-2.5 shadow-md">
                <div className="font-dm mb-1.5" style={{ fontSize: 10, fontWeight: 800, color: "#64748B", letterSpacing: 0.7 }}>FILTER BY</div>
                <div className="space-y-1.5">
                  <div className={`relative ${openFilterMenu === "status" ? "z-50" : ""}`}>
                    <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#64748B" }}>Job Order Status</div>
                    <button
                      type="button"
                      onClick={() => setOpenFilterMenu((open) => open === "status" ? null : "status")}
                      aria-label="Choose Job Order Status filter"
                      aria-expanded={openFilterMenu === "status"}
                      className="font-dm flex w-full cursor-pointer items-center justify-between rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}
                    >
                      <span>{joStatusFilter === "active" ? "Active / Current" : "Completed"}</span>
                      <ChevronDown size={13} className={`shrink-0 text-slate-400 transition-transform ${openFilterMenu === "status" ? "rotate-180" : ""}`} />
                    </button>
                    {openFilterMenu === "status" && (
                      <div className="absolute right-0 top-full z-50 mt-1 w-full rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
                        {[
                          { id: "active", label: "Active / Current" },
                          { id: "completed", label: "Completed" },
                        ].map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={joStatusFilter === option.id}
                            onClick={() => {
                              setJoStatusFilter(option.id as typeof joStatusFilter);
                              if (option.id === "completed") setStageFilter("all");
                              setOpenFilterMenu(null);
                            }}
                            className="font-dm block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-50"
                            style={{ fontSize: 12, color: joStatusFilter === option.id ? "#1A2B4A" : "#475569", fontWeight: joStatusFilter === option.id ? 700 : 500, backgroundColor: joStatusFilter === option.id ? "#F1F5F9" : "transparent" }}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className={`relative ${openFilterMenu === "stage" ? "z-50" : ""}`}>
                    <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#64748B" }}>Stage</div>
                    <button
                      type="button"
                      onClick={() => setOpenFilterMenu((open) => open === "stage" ? null : "stage")}
                      aria-label="Choose production stage filter"
                      aria-expanded={openFilterMenu === "stage"}
                      className="font-dm flex w-full cursor-pointer items-center justify-between rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}
                    >
                      <span className="truncate">{stageFilters.find((filter) => filter.id === stageFilter)?.label ?? "All"}</span>
                      <ChevronDown size={13} className={`shrink-0 text-slate-400 transition-transform ${openFilterMenu === "stage" ? "rotate-180" : ""}`} />
                    </button>
                    {openFilterMenu === "stage" && (
                      <div className="absolute right-0 top-full z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
                        {stageFilters.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={stageFilter === option.id}
                            onClick={() => {
                              setStageFilter(option.id);
                              if (option.id !== "all") setJoStatusFilter("active");
                              setOpenFilterMenu(null);
                            }}
                            className="font-dm block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-50"
                            style={{ fontSize: 12, color: stageFilter === option.id ? "#1A2B4A" : "#475569", fontWeight: stageFilter === option.id ? 700 : 500, backgroundColor: stageFilter === option.id ? "#F1F5F9" : "transparent" }}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className={`relative ${openFilterMenu === "date" ? "z-50" : ""}`}>
                    <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#64748B" }}>Date</div>
                    <button
                      type="button"
                      onClick={() => setOpenFilterMenu((open) => open === "date" ? null : "date")}
                      aria-label="Choose job order date filter"
                      aria-expanded={openFilterMenu === "date"}
                      className="font-dm flex w-full cursor-pointer items-center justify-between rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}
                    >
                      <span>{dateFilters.find((filter) => filter.id === dateFilter)?.label ?? "All"}</span>
                      <ChevronDown size={13} className={`shrink-0 text-slate-400 transition-transform ${openFilterMenu === "date" ? "rotate-180" : ""}`} />
                    </button>
                    {openFilterMenu === "date" && (
                      <div className="absolute right-0 top-full z-50 mt-1 w-full rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
                        {dateFilters.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={dateFilter === option.id}
                            onClick={() => {
                              setDateFilter(option.id);
                              setOpenFilterMenu(null);
                            }}
                            className="font-dm block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-50"
                            style={{ fontSize: 12, color: dateFilter === option.id ? "#1A2B4A" : "#475569", fontWeight: dateFilter === option.id ? 700 : 500, backgroundColor: dateFilter === option.id ? "#F1F5F9" : "transparent" }}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        {realMode && remote.error && remote.hasSnapshot && <div role="alert" className="mb-3 rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{remote.error} Showing the last successful Job Order snapshot.<button onClick={remote.refresh} className="ml-3 rounded border px-3 py-1">Retry</button></div>}
        {realMode && remote.loading && !remote.hasSnapshot ? <p role="status" className="p-4 text-sm text-slate-500">Loading Job Orders…</p> : realMode && remote.error && !remote.hasSnapshot ? <div role="alert" className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">{remote.error}<button onClick={remote.refresh} className="ml-3 rounded border px-3 py-1">Retry</button></div> : visible.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>
            No matching job orders found
          </div>
        ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
          {visible.map((job) => {
            const completed = job.joCompleted;
            const detailsExpanded = expandedJobIds.has(job.id);
            const allStagesCompleted = job.stageIndex >= STAGES.length;
            const pct = Math.round((Math.max(0, Math.min(job.stageIndex, STAGES.length)) / STAGES.length) * 100);
            const stageNum = Math.min(job.stageIndex + 1, STAGES.length);
            const b = badgeStyle[job.badge];
            const cardBadge = job.stageIndex < 0 && !completed ? { bg: "#F1F5F9", fg: "#64748B", label: "Stage unavailable" } : job.record?.status === "cancelled" ? { bg: "#F1F5F9", fg: "#64748B", label: "Cancelled" } : completed ? { bg: "#DCFCE7", fg: "#15803D", label: "Completed" } : job.record ? {
              ...b,
              label: allStagesCompleted ? "Stages complete" : job.record.currentStageLabel ?? "Stage unavailable"
            } : b;

            return (
              <article
                key={job.id}
                role="group"
                tabIndex={0}
                aria-label={`Job order ${job.jo}. Press Enter or Space to ${detailsExpanded ? "collapse" : "expand"} details.`}
                aria-expanded={detailsExpanded}
                aria-controls={`production-details-${job.id}`}
                onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [role='button'], [contenteditable='true']")) return;
                  toggleJobDetails(job.id);
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  toggleJobDetails(job.id);
                }}
                className="ef-job-card cursor-pointer rounded-xl bg-white overflow-hidden flex min-w-0 flex-col transition-[box-shadow,border-color] duration-200 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                style={{
                  boxShadow: detailsExpanded ? "0 4px 12px rgba(15,23,42,0.08)" : "0 1px 2px rgba(15,23,42,0.04)",
                  border: detailsExpanded ? "1px solid rgba(148,163,184,0.8)" : "1px solid rgba(226,232,240,0.7)",
                }}
              >
                {/* Card Header */}
                <div className="px-4 py-3 border-b border-slate-200/70 sm:px-5" style={{ backgroundColor: "#1A2B4A", color: "white" }}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span data-card-ref className="font-mono-jb tracking-wide flex-1" style={{ fontSize: 18, fontWeight: 600, color: "white" }}>{job.jo}</span>
                    <span className="font-dm max-w-full break-words px-2.5 py-1 rounded-full" style={{ fontSize: 13, fontWeight: 600, backgroundColor: cardBadge.bg, color: cardBadge.fg }}>{cardBadge.label}</span>
                  </div>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="font-syne min-w-0" style={{ fontSize: 15, fontWeight: 700, color: "white", letterSpacing: 0.5 }}>{job.client}</span>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                      {/* View JO File */}
                      <button
                        onClick={() => setJoFileJob(job)}
                        title={realMode ? "Preview generated from the saved Job Order. Product sketches can be viewed in Job Order details when available." : undefined}
                        aria-label={`View JO file for ${job.jo}`}
                        className="font-dm flex items-center gap-1 text-white/70 hover:text-white"
                        style={{ fontSize: 13, fontWeight: 600 }}
                      >
                        📄 View JO File
                      </button>
                      {/* View Full Details */}
                      <button
                        onClick={() => { setDetailClosing(false); setDetailTab("overview"); setDetailId(job.id); }}
                        aria-label={`View full details for ${job.jo}`}
                        className="font-dm flex items-center gap-1 text-white/80 hover:text-white"
                        style={{ fontSize: 13, fontWeight: 600 }}
                      >
                        <Eye size={12} aria-hidden /> View Full Details
                      </button>
                    </div>
                  </div>
                  <div className="font-dm mt-1 text-white/70" style={{ fontSize: 13, fontWeight: 500 }}>
                    {completed ? "Completed" : allStagesCompleted ? "All production stages completed" : job.stageIndex < 0 ? "Stage records unavailable" : `Current: ${STAGES[Math.min(job.stageIndex, STAGES.length - 1)]}`}
                  </div>
                </div>

                {/* Card Body */}
                <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex flex-wrap items-center gap-2 font-dm" style={{ fontSize: 14, color: "#475569" }}>
                      <Clock size={14} />
                      <span>Production due: {job.due}</span>
                      <span className="ml-2">Final delivery method: {job.deliveryMethod ?? "Not specified"}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {job.paused && (
                        <span className="flex items-center gap-1 font-dm ml-1" style={{ fontSize: 13, fontWeight: 600, color: "#C8102E" }}>
                          <Pause size={12} /> PAUSED
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 relative pr-8">
                    <ChevronDown aria-hidden className="ef-card-chevron absolute right-0 top-1 text-[#1A2B4A]" data-expanded={detailsExpanded} size={20} />
                    <div className="font-syne" style={{ fontSize: 18, fontWeight: 700, color: "#0F172A", letterSpacing: 0.5 }}>{job.product}</div>
                    <div className="font-dm mt-0.5" style={{ fontSize: 14, color: "#64748B" }}>Qty: {job.qty}</div>
                  </div>

                  <div id={`production-details-${job.id}`} className="ef-card-collapse" data-expanded={detailsExpanded} aria-hidden={!detailsExpanded}>
                    <div className="ef-card-collapse-inner">
                    <div className="flex flex-col gap-3 pb-1">
                      <div className="rounded-lg p-3 flex flex-col gap-1" style={{ backgroundColor: "#F4F6F9" }}>
                        {job.specs.map((s, i) => (
                          <div key={i} className="font-dm break-words" style={{ fontSize: 13, color: "#475569", lineHeight: 1.6 }}>{s}</div>
                        ))}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="font-dm" style={{ fontSize: 14, fontWeight: 600, color: "#475569" }}>{job.stageIndex < 0 ? "Stage unavailable" : `Stage ${stageNum} of ${STAGES.length}`}</span>
                          <span className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>{job.stageIndex < 0 ? "Unavailable" : `${pct}%`}</span>
                        </div>
                        <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: "#E2E8F0" }}>
                          <div className="h-full rounded-full transition-all" style={{ width: `${job.stageIndex < 0 ? 0 : pct}%`, backgroundColor: completed ? "#16A34A" : "#C8102E" }} />
                        </div>
                        <div className="font-dm mt-1.5" style={{ fontSize: 13, color: completed ? "#15803D" : "#64748B" }}>
                          {completed ? "JO Status: Completed" : allStagesCompleted ? "All production stages completed" : job.stageIndex < 0 ? "Stage records unavailable" : `Current: ${STAGES[Math.min(job.stageIndex, STAGES.length - 1)]}`}
                        </div>
                      </div>

                      <button
                        onClick={() => setStageMonitorId(job.id)}
                        tabIndex={detailsExpanded ? 0 : -1}
                        className="font-dm flex items-center justify-center gap-2 py-3 rounded-lg hover:opacity-90 border"
                        style={{ fontSize: 14, fontWeight: 700, backgroundColor: "#1A2B4A", color: "white", letterSpacing: 0.3, border: "none" }}
                      >
                        <ClipboardList size={14} /> View Stages →
                      </button>
                    </div>
                    </div>
                  </div>
                </div>

                {/* Card Footer */}
                <div className="shrink-0 px-4 py-2 border-t border-slate-200/70 flex items-center justify-end sm:px-5" style={{ backgroundColor: "#FAFBFC" }}>
                  {completed ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="font-dm px-3 py-1.5 rounded-full" style={{ backgroundColor: "#DCFCE7", color: "#15803D", fontSize: 13, fontWeight: 700 }}>JO COMPLETED</span>
                    </div>
                  ) : allStagesCompleted && !job.paused ? (
                    <span className="font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#15803D" }}>Stages complete · finalize in timeline</span>
                  ) : job.paused ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="font-dm flex items-center gap-1" style={{ fontSize: 13, fontWeight: 600, color: "#D97706" }}>
                        <Pause size={12} /> {realMode ? `On hold · ${job.record?.pauseReason ?? "Reason unavailable"}` : "On hold — material shortage"}
                      </span>
                      {(!readOnly || realMode) && (
                        <button
                          onClick={() => realMode
                            ? setStageMonitorId(job.id)
                            : resumeJob(job.id)}
                          disabled={realMode && !canRealWrite}
                          title={realMode ? "Review unresolved material shortages." : undefined}
                          className="flex items-center gap-2 px-4 py-2.5 rounded-md text-white font-dm hover:opacity-90"
                          style={{ backgroundColor: "#16A34A", fontSize: 14, fontWeight: 700, letterSpacing: 0.5 }}
                        >
                          ✅ Resume Production
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>

              </article>
            );
          })}
        </div>
        )}
      </div>

      {/* Full Details Side Drawer */}
      {detailId && (() => {
        const j = jobs.find((x) => x.id === detailId);
        if (!j) return null;
        const completed = j.joCompleted;
        const allStagesCompleted = j.stageIndex >= STAGES.length;
        const pct = Math.round((Math.max(0, Math.min(j.stageIndex, STAGES.length)) / STAGES.length) * 100);
        return (
          <div className="ef-details-overlay fixed inset-0 z-50 flex items-stretch justify-end" data-closing={detailClosing} style={{ backgroundColor: "rgba(15,23,42,0.5)" }} onClick={closeDetail} onAnimationEnd={(event) => { if (event.target === event.currentTarget && event.animationName === "ef-overlay-out" && detailClosing) { setDetailId(null); setDetailClosing(false); } }}>
            <div className="ef-details-panel w-full max-w-2xl bg-white h-full overflow-auto flex flex-col" style={{ boxShadow: "-20px 0 40px rgba(0,0,0,0.2)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Job details ${j.jo}`}>
              <div className="px-6 py-5 border-b border-slate-200" style={{ backgroundColor: "#1A2B4A", color: "white" }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-jb break-all" style={{ fontSize: 22, fontWeight: 600 }}>{j.jo}</div>
                    <div className="font-syne mt-1" style={{ fontSize: 16, fontWeight: 700, letterSpacing: 0.5 }}>{j.client}</div>
                    <div className="font-dm mt-0.5 text-white/70" style={{ fontSize: 15 }}>{j.product} · Qty {j.qty}</div>
                    <div className="font-dm mt-0.5 text-white/70" style={{ fontSize: 16 }}>Final delivery method: {j.deliveryMethod ?? "Not specified"}</div>
                  </div>
                  <button onClick={closeDetail} aria-label="Close" className="h-10 w-10 shrink-0 rounded-lg border border-white/20 hover:bg-white/15 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-white"><X size={20} aria-hidden /></button>
                </div>
              </div>
              <div className="sticky top-0 z-10 flex shrink-0 gap-6 border-b border-slate-200 bg-white px-6 font-dm" aria-label="Job detail sections">
                {([['overview', 'Overview'], ['activity', 'Stage Activity']] as const).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={detailTab === value} onClick={() => setDetailTab(value)}
                    className={`border-b-2 px-1 py-4 text-base font-semibold ${detailTab === value ? 'border-[#C8102E] text-[#C8102E]' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                    {label}
                  </button>
                ))}
              </div>
              {detailTab === "activity" && <div className="p-6">
                <ProductionStageActivity key={j.id} stages={STAGES} realMode={realMode}
                  events={realMode ? (remote.detail?.id === detailId ? remote.detail.productionEvents : undefined) : j.demoEvents}
                  loading={realMode && (remote.detailLoading || (!remote.detailError && remote.detail?.id !== detailId))}
                  error={realMode ? remote.detailError : ""} retry={remote.retryDetail} />
              </div>}
              <div className="p-6 flex flex-col gap-6" hidden={detailTab !== "overview"} style={detailTab !== "overview" ? { display: "none" } : undefined}>
                {realMode && <ProductionDetailStatus loading={remote.detailLoading || (!remote.detailError && remote.detail?.id !== detailId)} error={remote.detailError} retry={remote.retryDetail} />}
                <div className="grid grid-cols-2 gap-3">
                  <DetailStat icon={Calendar} label="Production Due" value={j.due} />
                  <DetailStat icon={ClipboardList} label="PO" value={j.po} />
                  <DetailStat icon={Wrench} label={completed ? "JO Status" : "Current Stage"} value={completed ? "Completed" : allStagesCompleted ? "Stages Complete" : j.stageIndex < 0 ? "Unavailable" : STAGES[Math.min(j.stageIndex, STAGES.length - 1)]} />
                  <DetailStat icon={Package} label="Progress" value={j.stageIndex < 0 ? "Unavailable" : `${pct}%`} />
                </div>
                <section>
                  <h4 className="font-syne mb-2" style={{ fontSize: 16, fontWeight: 700, color: "#0F172A" }}>Specifications</h4>
                  <div className="rounded-lg p-4 flex flex-col gap-1" style={{ backgroundColor: "#F4F6F9" }}>
                    {j.specs.map((s, i) => <div key={i} className="font-dm" style={{ fontSize: 15, color: "#475569", lineHeight: 1.6 }}>{s}</div>)}
                  </div>
                </section>
                <section>
                  <h4 className="font-syne mb-3" style={{ fontSize: 16, fontWeight: 700, color: "#0F172A" }}>Stage Timeline{realMode ? " · recorded history" : ` (${Math.min(j.stageIndex, STAGES.length)} of ${STAGES.length})`}</h4>
                  <ol className="flex flex-col gap-2">
                    {STAGES.map((s, i) => {
                      const event = realMode ? latestProductionStageEvent(j.record ?? null, i) : undefined;
                      const done = realMode ? event?.action === "done" : i < j.stageIndex;
                      const current = !done && i === j.stageIndex && !completed && j.record?.status !== "cancelled";
                      return (
                        <li key={s} className="flex items-center gap-3">
                          {done ? <CheckCircle2 size={18} style={{ color: "#16A34A" }} aria-hidden />
                            : current ? <div className="w-[18px] h-[18px] rounded-full flex items-center justify-center" style={{ backgroundColor: "#2563EB" }} aria-hidden><div className="w-2 h-2 rounded-full bg-white" /></div>
                            : <Circle size={18} style={{ color: "#CBD5E1" }} aria-hidden />}
                          <span className="font-dm flex-1" style={{ fontSize: 15, fontWeight: current ? 700 : 500, color: done ? "#475569" : current ? "#0F172A" : "#94A3B8" }}>
                            {i + 1}. {s}
                          </span>
                          {current && <span className="font-dm" style={{ fontSize: 15, fontWeight: 600, color: "#2563EB" }}>CURRENT</span>}
                          {realMode && !current && <span className="font-dm text-sm text-slate-600">{event?.action ?? "Not recorded"}</span>}
                        </li>
                      );
                    })}
                  </ol>
                </section>
                <section className="rounded-lg p-4" style={{ backgroundColor: "#FFFBEB", border: "1px solid #FDE68A" }}>
                  <h4 className="font-syne mb-2 flex items-center gap-2" style={{ fontSize: 15, fontWeight: 700, color: "#92400E" }}>
                    <User size={14} aria-hidden /> Assigned Operators
                  </h4>
                  <div className="font-dm" style={{ fontSize: 15, color: "#92400E" }}>{realMode ? 'Assigned operators are unavailable from the Production API.' : 'J. Reyes (Manager) · F. Santos · M. Tan'}</div>
                </section>
                {realMode && <section><h4 className="font-syne mb-2 text-sm font-bold text-slate-900">Uploaded Documents</h4>{remote.detail?.id === detailId && !remote.detailLoading && !remote.detailError ? (
  <ProductionProductSketches key={j.id} jobOrderId={j.id} />
) : (
  <p className="font-dm text-sm text-slate-500">Load Job Order details to view product sketches.</p>
)}<button onClick={() => setJoFileJob(j)} className="mt-2 rounded border px-3 py-2 font-dm text-sm">View JO File</button></section>}

                {/* Uploaded Documents */}
                {(j.sketch) && (
                  <section>
                    <h4 className="font-syne mb-3" style={{ fontSize: 16, fontWeight: 700, color: "#0F172A" }}>Uploaded Documents</h4>
                    <div className="flex flex-col gap-2">
                      {j.sketch && (
                        <div className="flex items-center gap-3 rounded-lg px-4 py-3" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
                          <ClipboardList size={15} style={{ color: "#1A2B4A" }} />
                          <div className="flex-1 min-w-0">
                            <div className="font-dm" style={{ fontSize: 15, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: 0.3 }}>Final Sketch / Drawing</div>
                            <div className="font-mono-jb truncate" style={{ fontSize: 16, fontWeight: 600, color: "#1A2B4A" }}>{j.sketch}</div>
                          </div>
                          <button
                            onClick={() => toast.info(`Opening: ${j.sketch}`, { description: "In production, this opens the drawing file" })}
                            className="font-dm flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 hover:bg-blue-100"
                            style={{ fontSize: 15, fontWeight: 600, color: "#1A2B4A" }}
                          >
                            <Eye size={11} /> View
                          </button>
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Stage Monitoring Page */}
      {monitoringJob && (
        <StageMonitoringPage
          key={monitoringJob.id}
          job={monitoringJob}
          readOnly={realMode ? !canRealWrite : readOnly}
          realMode={realMode}
          mutationReady={mutationReady}
          resumeReady={resumeReady}
          onStageControl={(position,action,notes,holdReason)=>
            runRealAction(
              monitoringJob.id,action,position,notes,holdReason
            )}
          mutationBusy={mutationBusy}
          shortageControls={canRealWrite && shortageRecord ? (activityButton) => (
              <ProductionShortageControls
                key={shortageRecord.id}
                record={shortageRecord}
                targetShortageId={targetShortageId}
                busy={mutationBusy || remote.detailLoading || remote.loading || Boolean(remote.error) || Boolean(remote.detailError)}
                onMutation={runShortageAction}
                leadingAction={activityButton}
                onProtectionChange={updateShortageProtection}
              />
          ) : undefined}
          onProtectionChange={updateBackgroundProtection}
          onRealRevert={(position, reason) =>
            runRealAction(monitoringJob.id, "revert", position, reason)}
          detailLoading={realMode && (remote.detailLoading || (!remote.detailError && remote.detail?.id !== stageMonitorId))}
          detailError={realMode ? remote.detailError : ""}
          retryDetail={remote.retryDetail}
          onClose={() => setStageMonitorId(null)}
          onAdvance={async (position, notes) => {
            if (position !== monitoringJob.stageIndex) return false;
            if (realMode) return runRealAction(monitoringJob.id, "complete", position, notes);
            if (!readOnly) { advanceStage(monitoringJob.id, notes); return true; }
            return false;
          }}
          onRequestComplete={() => {
            if (realMode) {
              if (mutationReady && !mutationBusy &&
                  productionStageAction(remote.detail, 9, "complete_jo", role, requestedReadOnly)) {
                setCompleteJoJob(monitoringJob);
              }
            } else if (!readOnly) setCompleteJoJob(monitoringJob);
          }}
          onUpdate={(updatedJob) => {
            if (readOnly || realMode) return;
            /* Map UI Job patches back into Inquiry shape */
            updateInquiry(updatedJob.id, {
              currentStage: updatedJob.stageIndex,
              stage: stageForIndex(updatedJob.stageIndex),
              joCompletedAt: updatedJob.stageIndex >= STAGES.length && updatedJob.joCompleted
                ? inqOf(updatedJob.id)?.joCompletedAt
                : undefined,
              paused: updatedJob.paused,
              urgent: updatedJob.urgent,
            });
          }}
        />
      )}

      {/* JO File Modal */}
      {!realMode && joFileJob && (
        <JOTemplateModal
          data={getJOTemplateData(joFileJob)}
          onClose={() => setJoFileJob(null)}
        />
      )}
      {realMode && joFileJob && <ProductionJobOrderDocument selectedId={joFileJob.id} detail={remote.detail} loading={remote.detailLoading} error={remote.detailError} retry={remote.retryDetail} onClose={() => setJoFileJob(null)} />}

      {(!readOnly || canRealWrite) && completeJoJob && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }} onClick={() => { if (!mutationBusy) setCompleteJoJob(null); }}>
          <div className="bg-white rounded-xl w-full max-w-md flex flex-col" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)" }} onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2" style={{ backgroundColor: "#FEF3C7" }}>
              <CheckCircle2 size={18} style={{ color: "#B45309" }} />
              <h3 className="font-syne" style={{ fontSize: 16, fontWeight: 700, color: "#92400E" }}>Complete JO</h3>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <p className="font-dm" style={{ fontSize: 13, color: "#0F172A" }}>
                Are you sure you want to complete this JO? It will be moved to <strong>Warehouse</strong>.
              </p>
              <div className="rounded-md p-3 flex items-center justify-between" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                <span className="font-dm" style={{ fontSize: 12, color: "#475569" }}>Job Order</span>
                <span className="font-mono-jb" style={{ fontSize: 13, fontWeight: 700, color: "#1A2B4A" }}>{completeJoJob.jo}</span>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" disabled={realMode && (!mutationReady || mutationBusy || remote.detail?.allStagesCompleted !== true)}
                  onClick={() => {
                    if (realMode) {
                      void runRealAction(completeJoJob.id, "complete_jo", 9);
                    } else completeJO(completeJoJob);
                  }} className="font-dm px-4 py-2 rounded-md text-white hover:opacity-90 flex items-center gap-2" style={{ backgroundColor: "#16A34A", fontSize: 13, fontWeight: 700 }}>
                  <CheckCircle2 size={14} /> Complete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Paused Banner */}
      {pausedJob && !readOnly && (
        <div className="fixed bottom-0 left-[240px] right-0 px-8 py-3 flex items-center gap-4 text-white" style={{ backgroundColor: "#92400E", boxShadow: "0 -2px 8px rgba(0,0,0,0.15)" }}>
          <AlertTriangle size={18} />
          <span className="font-syne" style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>⚠️ MATERIAL SHORTAGE — PRODUCTION PAUSED</span>
          <span className="font-dm" style={{ fontSize: 13 }}>· {pausedJob.jo} · {pausedJob.client}</span>
          <div className="ml-auto flex items-center gap-2">
            <span className="font-dm text-white/70" style={{ fontSize: 12 }}>Once materials arrive:</span>
            <button
              onClick={() => resumeJob(pausedJob.id)}
              className="flex items-center gap-2 px-4 py-2 rounded-md font-dm hover:opacity-90"
              style={{ backgroundColor: "#16A34A", fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}
            >
              ✅ Mark Shortage Resolved &amp; Resume
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Stage Monitoring Page ─── */
function StageMonitoringPage({
  job, readOnly, realMode, mutationReady, mutationBusy, resumeReady, onStageControl, shortageControls, onRealRevert, detailLoading, detailError, retryDetail, onClose, onUpdate, onAdvance, onRequestComplete, onProtectionChange,
}: {
  job: Job;
  readOnly: boolean;
  realMode: boolean;
  mutationReady: boolean;
  mutationBusy: boolean;
  resumeReady: boolean;
  onStageControl: (
    position:number,
    action:"start"|"hold"|"resume",
    notes?:string,
    holdReason?:string
  )=>Promise<boolean>;
  shortageControls?: (activityButton: React.ReactNode) => React.ReactNode;
  onRealRevert: (position: number, reason: string) => Promise<boolean>;
  detailLoading: boolean;
  detailError: string;
  retryDetail: () => void;
  onClose: () => void;
  onUpdate: (job: Job) => void;
  onAdvance: (position: number, notes?: string) => Promise<boolean>;
  onRequestComplete: () => void;
  onProtectionChange: (reason: string, active: boolean) => void;
}) {
  const [revertStageIdx, setRevertStageIdx] = useState<number | null>(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const [completionStageIdx, setCompletionStageIdx] = useState<number | null>(null);
  const [holdStageIdx, setHoldStageIdx] = useState<number | null>(null);

  useEffect(() => {
    onProtectionChange(
      "stage-input",
      completionStageIdx !== null || revertStageIdx !== null || holdStageIdx !== null
    );
    return () => onProtectionChange("stage-input", false);
  }, [completionStageIdx, onProtectionChange, revertStageIdx, holdStageIdx]);

  const allStagesCompleted = job.stageIndex >= STAGES.length;
  const joCompleted = job.joCompleted;

  const markDone = () => {
    if (job.paused) { toast.error("Job is paused — resolve material shortage first"); return; }
    if (allStagesCompleted) { toast.info("All 9 production stages are already completed"); return; }
    setCompletionStageIdx(job.stageIndex);
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-[#F4F6F9]">
      {/* Header */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 sm:px-8">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3">
          <button onClick={onClose} className="flex items-center gap-2 rounded-md px-1 py-2 font-dm text-sm font-semibold text-[#1A2B4A] hover:underline">
            <ArrowLeft size={16} /> Back to Production Floor
          </button>
          <span className="font-syne text-sm font-bold tracking-wide text-[#1A2B4A]"><span aria-hidden className="mr-1 text-[#C8102E]">▲</span> ENTER-FLOW</span>
        </div>
      </div>
      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto max-w-[1200px]">
          <div className="mb-5">
            <h2 className="font-syne text-[28px] leading-tight font-bold text-[#1A2B4A] sm:text-[32px]">Production Timeline</h2>
            <p className="mt-1 font-dm text-sm leading-relaxed text-slate-600">{readOnly ? "Read-only production stage history" : "Full stage history · Click Edit/Revert to update any completed stage"}</p>
          </div>
          <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-dm text-sm font-semibold uppercase tracking-wide text-slate-500">Job Order Reference</div>
                <div className="mt-1 break-all font-mono-jb text-base font-bold text-[#1A2B4A] sm:text-xl">{job.jo}</div>
                <div className="mt-1 font-dm text-base text-slate-600">{job.client}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-dm text-sm font-semibold">
                <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[#1A2B4A]">{joCompleted ? "Completed" : job.record?.status === "cancelled" ? "Cancelled" : job.stageIndex < 0 ? "Stage unavailable" : allStagesCompleted ? "Stages complete" : job.record?.status === "prepared" ? "Prepared" : "In Production"}</span>
                {job.paused && <span className="flex items-center gap-1 rounded-full bg-red-100 px-3 py-1.5 text-red-800"><Pause size={12} /> PAUSED</span>}
              </div>
            </div>
            <div className="my-6 grid grid-cols-2 gap-5 border-y border-slate-100 py-4 sm:grid-cols-4">
              {[["Product", job.product], ["Quantity", String(job.qty)], ["Production due", job.due], ["Current stage", joCompleted ? "Completed" : allStagesCompleted ? "Stages complete" : job.stageIndex < 0 ? "Unavailable" : STAGES[job.stageIndex]]].map(([label, value]) => (
                <div key={label} className="min-w-0"><div className="font-dm text-sm font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-1 break-words font-dm text-base font-semibold text-[#1A2B4A]">{value}</div></div>
              ))}
            </div>
            <div className="mb-2 flex flex-wrap justify-between gap-2 font-dm text-sm font-semibold text-slate-700"><span>Production progress</span><span>{job.stageIndex < 0 ? "Unavailable" : `${Math.min(job.stageIndex, STAGES.length)} of ${STAGES.length} completed · ${Math.round(Math.min(job.stageIndex, STAGES.length) / STAGES.length * 100)}%`}</span></div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full transition-all" style={{ backgroundColor: joCompleted ? "#16A34A" : "#C8102E", width: `${Math.max(0, Math.min(job.stageIndex, STAGES.length)) / STAGES.length * 100}%` }} /></div>
            {(() => {
              const activityButton = <button type="button" onClick={() => setActivityOpen(true)} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-3 font-dm text-sm font-semibold text-[#1A2B4A] hover:bg-slate-50"><Clock size={15} /> View Activity</button>;
              return realMode && shortageControls ? shortageControls(activityButton) : (
                <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                  {activityButton}
                  {realMode && <><button disabled className="rounded border px-3 py-2 font-dm text-sm opacity-50">Pause Production</button><button disabled className="rounded border px-3 py-2 font-dm text-sm opacity-50">Resume Production</button></>}
                </div>
              );
            })()}
          </section>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div><h3 className="font-syne text-xl font-bold text-[#1A2B4A] sm:text-2xl">Manufacturing Stages</h3><p className="font-dm text-sm leading-relaxed text-slate-600">Sequential production workflow</p></div>
            <span className="font-dm text-sm font-semibold text-slate-500">{STAGES.length} stages</span>
          </div>
          {realMode && <><ProductionDetailStatus loading={detailLoading} error={detailError} retry={retryDetail} /><p className="mb-4 font-dm text-sm leading-relaxed text-slate-600">{mutationReady ? "Stage changes are saved to the Production database." : "Stage updates require verified, available Job Order records."}</p></>}

          <div className="relative flex flex-col gap-4 pl-11 sm:pl-14">
            <div aria-hidden className="absolute bottom-8 left-[17px] top-8 w-0.5 bg-slate-200 sm:left-[21px]" />
            {STAGES.map((stageName, i) => {
              const event = realMode ? latestProductionStageEvent(job.record ?? null, i) : undefined;
              const stageRow = job.record?.stages?.find(stage => stage.position === i);
              const isDone = realMode
                ? stageRow?.status != null
                  ? stageRow.status === "completed"
                  : event?.action === "done"
                : i < job.stageIndex;
              const isCurrent = !isDone && i === job.stageIndex && !allStagesCompleted && !joCompleted && job.record?.status !== "cancelled";
              const isPending = !isDone && !isCurrent;
              const isHeld = realMode && isCurrent &&
                job.record?.manualHold === true &&
                job.record.manualHoldStageId === stageRow?.id;
              const history = job.stageHistory[i];
              const showCompleteJoButton = i === STAGES.length - 1 && allStagesCompleted && !joCompleted && !readOnly;

              let statusLabel = isPending ? "Pending" : isCurrent ? "Current" : isDone ? "Completed" : "Pending";
              let statusBg = isPending ? "#F1F5F9" : isCurrent ? "#E6ECF5" : isDone ? "#DCFCE7" : "#F1F5F9";
              let statusFg = isPending ? "#64748B" : isCurrent ? "#1A2B4A" : isDone ? "#15803D" : "#64748B";
              if (realMode && isPending && !stageRow?.status) statusLabel = "Not recorded";
              if (realMode && isCurrent) {
                statusLabel = stageRow?.status === "pending"
                  ? "Current" : stageRow?.status === "in_progress"
                    ? "In progress" : "Current";
              }

              if ((realMode ? event?.action : history?.status) === "reverted") {
                statusLabel = "Reverted";
                statusBg = "#FEF3C7";
                statusFg = "#B45309";
              }

              if (isHeld) {
                statusLabel = "On Hold";
                statusBg = "#FEF3C7";
                statusFg = "#B45309";
              }

              const stageCard = (
                <div
                  key={stageName}
                  className="relative rounded-xl border"
                  style={{
                    backgroundColor: isCurrent ? "#F1F4F8" : "#FFFFFF",
                    borderColor: isCurrent ? "#1A2B4A" : "#E2E8F0",
                    boxShadow: isCurrent ? "inset 4px 0 #C8102E" : "0 1px 2px rgba(15,23,42,0.04)",
                  }}
                >
                  <div className="flex min-h-[88px] flex-wrap items-center gap-3 px-4 py-4 sm:flex-nowrap sm:gap-5 sm:px-6">
                    {/* Stage Number */}
                    <div
                      className="absolute -left-11 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border-4 border-[#F4F6F9] font-syne sm:-left-14 sm:h-11 sm:w-11"
                      style={{
                        backgroundColor: statusLabel === "Reverted" ? "#FEF3C7" : isDone ? "#DCFCE7" : isCurrent ? "#1A2B4A" : "#E2E8F0",
                        color: statusLabel === "Reverted" ? "#B45309" : isDone ? "#15803D" : isCurrent ? "white" : "#64748B",
                        fontSize: 15, fontWeight: 700,
                      }}
                    >
                      {isDone ? <CheckCircle2 size={17} /> : i + 1}
                    </div>

                    {/* Stage Info */}
                    <div className="min-w-0 flex-1 basis-[180px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-dm" style={{ fontSize: 17, fontWeight: 600, color: isPending ? "#475569" : "#0F172A" }}>
                          {i + 1}. {stageName}
                        </span>
                        <span
                          data-stage-status={isHeld ? "on_hold" : isDone ? "completed" : isCurrent ? "current" : "pending"}
                          className="font-dm rounded-full px-2.5 py-1"
                          style={{ fontSize: 14, fontWeight: 700, backgroundColor: statusBg, color: statusFg }}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      {history && (
                        <div className="font-dm mt-0.5" style={{ fontSize: 14, color: "#64748B" }}>
                          {history.date} · Marked by {history.markedBy}
                          {history.reason && <span style={{ color: "#B45309" }}> · Reason: {history.reason}</span>}
                        </div>
                      )}
                      {event && <div className="mt-2 break-words font-dm text-sm leading-relaxed text-slate-500">{formatProductionEventTime(event.occurredAt)} · {event.performedBy == null ? "Operator unavailable" : `User ID: ${event.performedBy}`}{event.reason ? ` · ${event.action === "done" ? "Notes" : "Reason"}: ${event.reason}` : ""}</div>}
                      {isCurrent && (!readOnly || realMode) && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                          <span className="font-dm" style={{ fontSize: 14, color: "#1A2B4A", fontWeight: 600 }}>
                            {isHeld ? "Temporarily paused" : realMode && stageRow?.status === "pending" ? "Ready to start" : "Currently in progress"}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {realMode && isHeld ? (
                              <button type="button"
                                disabled={readOnly || !resumeReady || mutationBusy}
                                onClick={()=>void onStageControl(i,"resume")}
                                className="flex items-center gap-2 rounded-lg bg-[#1A2B4A] px-4 py-2.5 font-dm text-sm font-bold text-white disabled:opacity-40">
                                Resume Stage
                              </button>
                            ) : realMode && stageRow?.status === "pending" ? (
                              <button type="button"
                                disabled={readOnly || !mutationReady || mutationBusy}
                                onClick={()=>void onStageControl(i,"start")}
                                className="rounded-lg bg-[#1A2B4A] px-4 py-2.5 font-dm text-sm font-bold text-white disabled:opacity-40">
                                Start Stage
                              </button>
                            ) : (
                              <>
                                {realMode && stageRow?.status === "in_progress" && !readOnly && (
                                  <button type="button"
                                    disabled={!mutationReady || mutationBusy}
                                    onClick={()=>setHoldStageIdx(i)}
                                    className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 font-dm text-sm font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-40">
                                    <Pause size={16}/> On Hold
                                  </button>
                                )}

                                <button type="button"
                                  onClick={markDone}
                                  disabled={job.paused || readOnly || (realMode && (!mutationReady || mutationBusy))}
                                  className="flex items-center gap-2 rounded-lg bg-[#1A2B4A] px-4 py-2.5 font-dm text-sm font-bold text-white disabled:opacity-40">
                                  <CheckCircle2 size={17}/> COMPLETE STAGE
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Edit/Revert Button (only on done stages) */}
                    {isDone && (realMode || !readOnly) && (
                      <button
                        onClick={() => setRevertStageIdx(i)}
                        disabled={readOnly || (realMode && (!mutationReady || mutationBusy))}
                        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-dm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        style={{ fontSize: 14, fontWeight: 600, color: "#1A2B4A" }}
                      >
                        <Pencil size={15} /> Edit/Revert
                      </button>
                    )}
                  </div>
                </div>
              );

              return showCompleteJoButton ? (
                <div key={stageName} className="relative">
                  {stageCard}
                  <div className="mt-4 flex justify-end border-t border-slate-200 pt-4">
                    <button
                      onClick={onRequestComplete}
                      disabled={readOnly || (realMode && (!mutationReady || mutationBusy || !allStagesCompleted || joCompleted))}
                      className="flex shrink-0 items-center justify-center gap-2 rounded-md px-4 py-2.5 font-dm text-white hover:opacity-90"
                      style={{ backgroundColor: "#16A34A", fontSize: 14, fontWeight: 700 }}
                    >
                      <CheckCircle2 size={14} /> Complete JO
                    </button>
                  </div>
                </div>
              ) : stageCard;
            })}
          </div>
          {/* Activity Log */}
          {job.activityLog.length > 0 && (
            <div className="mt-8">
              <h3 className="font-syne mb-3" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>Activity Log</h3>
              <div className="flex flex-col gap-2">
                {job.activityLog.map((entry) => (
                  <div key={entry.id} className="rounded-lg px-4 py-3 border border-slate-200 bg-white">
                    <div className="flex items-start justify-between">
                      <div className="font-dm" style={{ fontSize: 13, color: "#0F172A" }}>
                        <span style={{ fontWeight: 600 }}>{entry.user}</span> changed{" "}
                        <span style={{ fontWeight: 600 }}>{entry.stageName}</span>:{" "}
                        <span style={{ color: "#64748B" }}>{entry.oldStatus} → {entry.newStatus}</span>
                      </div>
                      <span className="font-dm" style={{ fontSize: 11, color: "#94A3B8", whiteSpace: "nowrap", marginLeft: 8 }}>{entry.timestamp}</span>
                    </div>
                    <div className="font-dm mt-0.5" style={{ fontSize: 14, color: "#64748B" }}>
                      Reason: {entry.reason}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {<ProductionActivityDrawer open={activityOpen} reference={job.jo} client={job.client} stages={STAGES} realMode={realMode}
        events={realMode ? job.record?.productionEvents : job.demoEvents} loading={realMode && detailLoading}
        error={realMode ? detailError : ""} retry={retryDetail} onClose={() => setActivityOpen(false)} />}
      {holdStageIdx !== null && realMode && (
        <ProductionStageHoldDialog
          stageName={STAGES[holdStageIdx]}
          busy={mutationBusy}
          eligible={!readOnly && mutationReady &&
            job.stageIndex === holdStageIdx &&
            job.record?.stages?.find(
              stage=>stage.position===holdStageIdx
            )?.status==="in_progress"}
          onClose={()=>setHoldStageIdx(null)}
          onConfirm={async (holdReason,notes)=>{
            if(await onStageControl(
              holdStageIdx,"hold",notes,holdReason
            )) setHoldStageIdx(null);
          }}
        />
      )}
      {completionStageIdx !== null && <ProductionStageCompletionDialog
        stageName={STAGES[completionStageIdx]} nextStage={STAGES[completionStageIdx + 1]}
        busy={mutationBusy} eligible={!readOnly && !job.paused && !allStagesCompleted && !joCompleted && job.stageIndex === completionStageIdx && (!realMode || mutationReady)}
        onClose={() => setCompletionStageIdx(null)}
        onConfirm={async (notes) => {
          if (await onAdvance(completionStageIdx, notes)) setCompletionStageIdx(null);
        }} />}
      {/* Revert/Edit Stage Modal */}
      {!readOnly && revertStageIdx !== null && (
        <RevertStageModal
          stageName={STAGES[revertStageIdx]}
          realMode={realMode}
          busy={mutationBusy}
          onClose={() => { if (!mutationBusy) setRevertStageIdx(null); }}
          onSave={async (reason) => {
            if (realMode) {
              if (await onRealRevert(revertStageIdx, reason)) {
                setRevertStageIdx(null);
              }
              return;
            }
            const newHistory = [...job.stageHistory];
            newHistory[revertStageIdx] = {
              markedBy: "Tricia (Management)",
              date: "Apr 26",
              status: "reverted",
              reason,
            };

            const newStageIndex = revertStageIdx;

            const logEntry: ActivityEntry = {
              id: `log-${Date.now()}`,
              timestamp: new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
              user: "Tricia (Management)",
              stageName: STAGES[revertStageIdx],
              oldStatus: "Done",
              newStatus: "Set as Current",
              reason,
            };

            onUpdate({ ...job, stageIndex: newStageIndex, stageHistory: newHistory, activityLog: [...job.activityLog, logEntry] });
            setRevertStageIdx(null);
            toast.success("Stage updated", { description: `${STAGES[revertStageIdx]} → Set as Current` });
          }}
        />
      )}
    </div>
  );
}

/* ─── Revert/Edit Stage Modal ─── */
function RevertStageModal({
  stageName, onClose, onSave, realMode, busy,
}: {
  stageName: string;
  realMode: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");

  const save = () => {
    if (!reason.trim()) { toast.error("Reason is required"); return; }
    onSave(reason.trim());
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.65)" }} onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)" }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-syne" style={{ fontSize: 21, fontWeight: 700, color: "#0F172A" }}>
            Update Stage — {stageName}
          </h3>
          <button onClick={onClose} aria-label="Close" className="w-10 h-10 shrink-0 rounded-lg hover:bg-slate-100 flex items-center justify-center"><X size={16} /></button>
        </div>

        <div className="p-5 flex flex-col gap-3.5 sm:p-6">
          {/* Warning Banner */}
          <div className="rounded-lg px-4 py-3 flex items-start gap-3" style={{ backgroundColor: "#FFFBEB", border: "1px solid #FDE68A" }}>
            <AlertTriangle size={16} style={{ color: "#D97706", marginTop: 2, flexShrink: 0 }} />
            <span className="font-dm" style={{ fontSize: 15, color: "#92400E" }}>
              {realMode ? "This stage and subsequent recorded progress will be reset. Previous activity history will be retained." : "Reverting this stage will update the production timeline and notify management."}
            </span>
          </div>

          <div className="inline-flex self-start items-center rounded-lg px-3 py-2 font-dm" style={{ fontSize: 14, fontWeight: 700, backgroundColor: "#DBEAFE", color: "#1D4ED8", border: "2px solid #93C5FD" }}>
            🔵 Set as Current
          </div>

          {/* Reason */}
          <div className="w-full">
            <div className="font-dm mb-1" style={{ fontSize: 14, fontWeight: 600, color: "#475569" }}>Reason (required)</div>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder='e.g. "Failed quality check", "Human error — needs redo", "Client requested spec change"'
              rows={3}
              className="w-full resize-y rounded-lg border border-slate-200 px-3 py-3 font-dm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
              style={{ fontSize: 15 }}
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-end gap-3 sm:px-6">
          <button onClick={save} disabled={busy || !reason.trim()} className="font-dm px-4 py-3 rounded-lg text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40" style={{ backgroundColor: "#C8102E", fontSize: 15, fontWeight: 700 }}>Save Stage Update</button>
        </div>
      </div>
    </div>
  );
}
