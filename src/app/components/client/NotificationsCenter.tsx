import { useState } from "react";
import { Bell, CheckCheck, Trash2, Search, Filter, Send } from "lucide-react";
import { Toaster, toast } from "sonner";
import {
  useNotifications,
  notificationDestination,
  notificationStyle,
  type Department,
} from "./data";
import { useSession } from "../../store/session";
import { useOrders, unavailable } from "./data";
import { NotificationBell } from "./NotificationBell";
import { findReceiptForNotification, isOfficialReceiptNotification } from "./data";
import { OfficialReceiptPreviewModal } from "./OfficialReceiptPreviewModal";
import type { Role } from "../Login";
import { canNavigateToNotification } from "./data";
import { notificationListState, notificationListSummary } from "../../notificationModel.mjs";

interface Props {
  role?: Role;
  clientName?: string;
  onNavigate?: (id: string, inquiryId?: string) => void;
}

export function NotificationsCenter({ role: roleProp, clientName, onNavigate }: Props = {}) {
  const session = useSession();
  const role = roleProp ?? session.role;
  const notificationClient = role === "client" ? clientName ?? session.name : undefined;
  const navigate = onNavigate ?? ((id: string, _orderId?: string) => session.navigate?.(id));
  const { unreadFor, isReadFor, markRead, markAllRead, remove, removeAllRead, push: pushNotif,loading,error,refresh,marking } = useNotifications();
  const { inquiries, completedJOs, updateInquiry } = useOrders();
  const allInqs = [...inquiries, ...completedJOs];
  const items = unreadFor(role, notificationClient);
  const resetFilters = () => { setQuery(""); setFilterDept("all"); setReadFilter("all"); };
  const [query, setQuery] = useState("");
  const [filterDept, setFilterDept] = useState<"all" | Department>("all");
  const [readFilter, setReadFilter] = useState<"all" | "unread" | "read">("all");
  /* Section G — per-notification reply drafts for urgent-upgrade requests */
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [receiptToView, setReceiptToView] = useState<NonNullable<ReturnType<typeof findReceiptForNotification>> | null>(null);

  const visible = items.filter((n) => {
    const q = query.toLowerCase();
    const searchOk = !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q) || n.searchText?.toLowerCase().includes(q);
    const deptOk = filterDept === "all" || n.dept === filterDept;
    const read = isReadFor(n, role, notificationClient);
    const readOk = readFilter === "all" || (readFilter === "unread" ? !read : read);
    return searchOk && deptOk && readOk;
  });

  const handleClick = (notification: (typeof items)[number]) => {
    markRead(notification.id, role, notificationClient);
    if (isOfficialReceiptNotification(notification)) {
      const receipt = findReceiptForNotification(notification, allInqs, notificationClient);
      if (receipt) setReceiptToView(receipt);
      else toast.error("Official Receipt files are not yet available from the Client API.");
      return;
    }
    const destination = notificationDestination(notification, role);
    if (destination) {
      if (canNavigateToNotification(role, destination)) navigate?.(destination, notification.invoiceId ?? notification.inquiryId);
      else toast.info("This notification has no destination available to your role.");
    }
  };

  return (
    <div className="flex-1 h-full overflow-auto" style={{ backgroundColor: "#F4F6F9" }}>
      <Toaster position="bottom-right" richColors />

      <header className={`bg-white border-b border-slate-200/70 px-8 py-5 sticky top-0 z-10 ${role === "client" ? "" : "flex items-start justify-between"}`}>
        <div>
          <h1 className="font-syne flex items-center gap-3" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>
            <Bell size={26} style={{ color: "#C8102E" }} /> Notifications
          </h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            All in-app notifications for your role · Filtered for {role}
          </p>
        </div>
        {role !== "client" && (
          <NotificationBell role={role} clientName={notificationClient} onNavigate={navigate} />
        )}
      </header>

      <div className="px-8 py-8 flex flex-col gap-5">
        {/* Stats + actions */}
        <p className="-mb-3 font-dm text-xs text-slate-500">History totals cover all loaded notifications; filters apply to the list below.</p>
        <div className="grid grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-slate-200/70 p-4">
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>Total</div>
            <div className="font-syne mt-1" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1 }}>{loading||error?'—':items.length}</div>
          </div>
          <div className="bg-white rounded-xl border-2 p-4" style={{ borderColor: "#C8102E" }}>
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#991B1B", letterSpacing: 0.5, textTransform: "uppercase" }}>Unread</div>
            <div className="font-syne mt-1" style={{ fontSize: 28, fontWeight: 800, color: "#C8102E", lineHeight: 1 }}>{loading||error?'—':items.filter(n => !isReadFor(n, role, notificationClient)).length}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200/70 p-4">
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>Read</div>
            <div className="font-syne mt-1" style={{ fontSize: 28, fontWeight: 800, color: "#16A34A", lineHeight: 1 }}>{loading||error?'—':items.filter(n => isReadFor(n, role, notificationClient)).length}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200/70 p-4 flex flex-col gap-2 justify-center">
            <button
              disabled={Boolean(loading||error||marking)} onClick={()=>markAllRead(role,notificationClient)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-dm border border-slate-200 disabled:cursor-not-allowed disabled:opacity-50"
              style={{ fontSize: 11, fontWeight: 600, color: "#1A2B4A" }}
              title="Mark all notifications as read"
            >
              <CheckCheck size={12} /> Mark all read
            </button>
            <button
              disabled
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-dm border border-red-200 disabled:cursor-not-allowed disabled:opacity-50"
              style={{ fontSize: 11, fontWeight: 600, color: "#C8102E" }}
              title="Clearing notifications is unavailable in Real Mode"
            >
              <Trash2 size={12} /> Clear read
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl border border-slate-200/70 p-4 flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notifications..."
              className="font-dm w-full pl-9 pr-4 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
              style={{ fontSize: 13 }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Filter size={13} style={{ color: "#94A3B8" }} />
            <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Department:</span>
            {(role === "client" ? ["all", "sales", "logistics", "payments"] as const : ["all", "sales", "production", "warehouse", "logistics", "payments", "system"] as const).map((d) => {
              const active = filterDept === d;
              const s = d === "all" ? null : notificationStyle(d);
              return (
                <button
                  key={d}
                  onClick={() => setFilterDept(d)}
                  className="font-dm px-2.5 py-1 rounded-full transition-colors"
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    backgroundColor: active ? (s?.color ?? "#1A2B4A") : (s?.bg ?? "#F1F5F9"),
                    color: active ? "white" : (s?.color ?? "#64748B"),
                    letterSpacing: 0.4,
                    textTransform: "uppercase",
                  }}
                >
                  {d === "all" ? "All" : s?.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Status:</span>
            {(["all", "unread", "read"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setReadFilter(r)}
                className="font-dm px-2.5 py-1 rounded-full"
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  backgroundColor: readFilter === r ? "#1A2B4A" : "#F1F5F9",
                  color: readFilter === r ? "white" : "#64748B",
                  letterSpacing: 0.4,
                  textTransform: "uppercase",
                }}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {/* List */}
        <div className="bg-white rounded-xl border border-slate-200/70 overflow-hidden" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
          {!loading && !error && <div role="status" className="border-b border-slate-100 px-5 py-2 font-dm text-xs text-slate-500">{notificationListSummary(visible.length, items.length)}</div>}
          {error ? <div role="alert" className="px-6 py-12 text-center font-dm text-sm text-slate-500">Notifications could not be loaded. <button onClick={refresh} className="underline">Retry</button></div> : loading ? <div role="status" className="px-6 py-12 text-center font-dm text-sm text-slate-500">Loading notifications…</div> : notificationListState(items.length, visible.length) === "empty-history" ? (
            <div className="px-6 py-12 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>
              <Bell size={32} style={{ color: "#CBD5E1", margin: "0 auto 8px" }} />
              No notifications have been recorded for this account yet.
            </div>
          ) : notificationListState(items.length, visible.length) === "filtered-empty" ? (
            <div className="px-6 py-12 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>
              <Bell size={32} style={{ color: "#CBD5E1", margin: "0 auto 8px" }} />
              <p>No notifications match the current search and filters.</p>
              <button type="button" onClick={resetFilters} className="mt-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Reset filters</button>
            </div>
          ) : (
            visible.map((n) => {
              const d = notificationStyle(n.dept);
              /* Section G — detect urgent-upgrade-request notifications and surface a reply input */
              const isUrgent = role !== "client" && n.title.includes("Urgent upgrade requested");
              const destination = notificationDestination(n, role);
              const destinationAvailable = Boolean(destination && canNavigateToNotification(role, destination));
              const read = isReadFor(n, role, notificationClient);
              const inqCode = isUrgent ? n.body.split(" · ")[0] : "";
              const linkedInq = isUrgent ? allInqs.find((i) => i.code === inqCode) : undefined;
              const draft = replyDraft[n.id] ?? "";
              const sendReply = () => {
                if (draft.trim().length < 3) { toast.error("Type your reply first"); return; }
                if (linkedInq) {
                  updateInquiry(linkedInq.id, { urgentUpgradeResponse: draft.trim() });
                  pushNotif({
                    dept: "production",
                    title: `Reply to your urgent upgrade request`,
                    body: `${linkedInq.code} · ${draft.trim()}`,
                    link: "status",
                    clientName: linkedInq.clientName,
                    recipients: ["client"],
                  });
                }
                unavailable("Reply sent to client");
                setReplyDraft((p) => ({ ...p, [n.id]: "" }));
                markRead(n.id, role, notificationClient);
              };
              return (
                <div
                  key={n.id}
                  className="flex items-start gap-4 px-5 py-4 border-b border-slate-100 hover:bg-slate-50 transition-colors group"
                  style={{ backgroundColor: read ? "white" : "#FEFCE8" }}
                >
                  <button onClick={() => handleClick(n)} className="flex-1 text-left flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 9, fontWeight: 800, backgroundColor: d.bg, color: d.color, letterSpacing: 0.5, textTransform: "uppercase" }}>{d.label}</span>
                      {!read && <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: "#C8102E" }} />}
                      <span className="ml-auto font-dm" style={{ fontSize: 11, color: "#94A3B8" }}>{n.time}</span>
                    </div>
                    <div className="font-dm" style={{ fontSize: 14, fontWeight: 600, color: "#0F172A" }}>{n.title}</div>
                    <div className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>{n.body}</div>
                    {destinationAvailable && !isUrgent && (
                      <div className="font-dm mt-0.5" style={{ fontSize: 11, color: "#C8102E", fontWeight: 600 }}>Click to view in {destination} →</div>
                    )}
                    {isUrgent && (
                      <div className="mt-2 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={draft}
                          onChange={(e) => setReplyDraft((p) => ({ ...p, [n.id]: e.target.value }))}
                          onClick={(e) => e.stopPropagation()}
                          placeholder={linkedInq?.urgentUpgradeResponse ? "Update your reply..." : "Reply to client (e.g. \"Confirmed for May 5\" or \"Sorry, earliest is May 10\")"}
                          className="flex-1 font-dm px-3 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                          style={{ fontSize: 12 }}
                        />
                        <button onClick={(e) => { e.stopPropagation(); sendReply(); }} className="font-dm flex items-center gap-1 px-3 py-2 rounded-md text-white hover:opacity-90" style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#C8102E" }}>
                          <Send size={11} /> Send Reply
                        </button>
                      </div>
                    )}
                    {isUrgent && linkedInq?.urgentUpgradeResponse && (
                      <div className="mt-1 font-dm rounded-md px-2 py-1" style={{ fontSize: 11, color: "#15803D", backgroundColor: "#F0FDF4", border: "1px solid #BBF7D0" }}>
                        ✓ Last reply sent: {linkedInq.urgentUpgradeResponse}
                      </div>
                    )}
                  </button>
                  <button
                    disabled
                    className="opacity-0 group-hover:opacity-100 transition-opacity w-8 h-8 rounded-md flex items-center justify-center disabled:cursor-not-allowed disabled:opacity-50"
                    style={{ color: "#94A3B8" }}
                    title="Hide notification from your history"
                    aria-label="Hide notification from your history"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="rounded-md px-4 py-3 font-dm" style={{ fontSize: 11, color: "#1E40AF", backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
          ℹ️ Notifications are role-filtered. Email alerts via <strong>SendGrid</strong> — toggle channels per event in Settings.
        </div>
      </div>
      {receiptToView && <OfficialReceiptPreviewModal receipt={receiptToView} onClose={() => setReceiptToView(null)} />}
    </div>
  );
}
