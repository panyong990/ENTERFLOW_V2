import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Role } from "../components/Login";
import { createRealReadOnlyProvider } from "./realMode.js";
import { api } from "../api/client";
import { useSession } from "./session";
import type { SalesNotificationResult } from "../components/sales/useSalesWorkspaceData";
import { notificationDepartment, notificationTime, notificationLink, notificationTargetId, ownerAnalyticsViewForCategory, shouldToastNotification } from "../notificationModel.mjs";

import { useWarehouseRevalidation } from "../components/useWarehouseRevalidation";

export type Department = "sales" | "production" | "warehouse" | "logistics" | "payments" | "system";

export interface Notification {
  id: string;
  dept: Department;
  title: string;
  body: string;
  searchText?: string;
  time: string;        /* "2 min ago" or ISO */
  link?: string;       /* module id to navigate to */
  recipients: Role[];  /* which roles see this */
  clientName?: string;
  inquiryId?: string;
  invoiceId?: string;
  deliveryId?: string;
  stockRequestId?: string;
  materialShortageId?: string;
  jobOrderId?: string;
  resourceType?: "official-receipt";
  resourceId?: string;
  clientLink?: string;
  readBy?: string[];
  hiddenFor?: string[];
  read: boolean;
}

export const deptStyle: Record<Department, { color: string; bg: string; label: string }> = {
  sales:      { color: "#C8102E", bg: "#FEE2E2", label: "Sales" },
  production: { color: "#1A2B4A", bg: "#DBEAFE", label: "Production" },
  warehouse:  { color: "#475569", bg: "#E2E8F0", label: "Warehouse" },
  logistics:  { color: "#C9A84C", bg: "#FEF3C7", label: "Logistics" },
  payments:   { color: "#16A34A", bg: "#DCFCE7", label: "Payments" },
  system:     { color: "#475569", bg: "#E2E8F0", label: "System" },
};

const seed: Notification[] = import.meta.env.DEV ? [
  {
    id: "n1", dept: "sales", title: "New inquiry from Monaco",
    body: "INQ-007 · 50 pcs Air Oil Separator · marked URGENT",
    time: "5 min ago", link: "sales", read: false,
    recipients: ["owner", "operations", "sales"],
  },
  {
    id: "n2", dept: "production", title: "JO-2026-001 → Quality Inspection",
    body: "B.E. Aerospace · Air Filter · Stage 9 of 9",
    time: "15 min ago", link: "production", read: false,
    recipients: ["owner", "operations", "production"],
  },
  {
    id: "n3", dept: "logistics", title: "Delivery dispatched: PO-2026-9531",
    body: "Maynilad · Pleated Filter ZS20 · Lalamove",
    time: "1 hr ago", link: "logistics", read: true,
    recipients: ["owner", "operations", "logistics", "accounting"],
  },
  {
    id: "n4", dept: "payments", title: "Receipt uploaded by client",
    body: "B.E. Aerospace · ₱23,400 · BDO ref BDO-2026-04100",
    time: "3 hr ago", link: "accounting", read: false,
    recipients: ["owner", "operations", "accounting"],
  },
  {
    id: "n5", dept: "system", title: "Filter Media stock low",
    body: "Only 5 rolls left — reorder triggered",
    time: "Yesterday", link: "inventory", read: true,
    recipients: ["owner", "operations", "warehouse"],
  },
] : [];

interface Ctx {
  canMarkRead?: boolean;
  marking?: boolean;
  loading?: boolean;
  error?: string;
  available?: boolean;
  refresh?: (force?: boolean) => void;
  notifications: Notification[];
  unreadFor: (role: Role, clientName?: string) => Notification[];
  push: (n: Omit<Notification, "id" | "time" | "read">) => void;
  isReadFor: (notification: Notification, role: Role, clientName?: string) => boolean;
  markRead: (id: string, role: Role, clientName?: string) => void;
  markAllRead: (role: Role, clientName?: string) => void;
  remove: (id: string, role: Role, clientName?: string) => void;
  removeAllRead: (role: Role, clientName?: string) => void;
}

const NotifContext = createContext<Ctx | null>(null);

const NOTIFICATIONS_STORAGE_KEY = "enterflow.notifications.v1";

export function loadPersistedNotifications(storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage): Notification[] {
  if (!import.meta.env.DEV || !storage) return seed;
  try {
    const raw = storage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return seed;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seed;
    if (!parsed.every((notification) => (
      notification && typeof notification === "object"
      && typeof (notification as Notification).id === "string"
      && typeof (notification as Notification).title === "string"
      && typeof (notification as Notification).body === "string"
      && Array.isArray((notification as Notification).recipients)
      && typeof (notification as Notification).read === "boolean"
    ))) return seed;
    return parsed as Notification[];
  } catch {
    return seed;
  }
}

export function persistNotifications(mode: "demo" | "real", notifications: Notification[], storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage): void {
  if (mode !== "demo" || !import.meta.env.DEV || !storage) return;
  try {
    storage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(notifications));
  } catch (error) {
    console.error("[EnterFlow] Could not persist notifications to localStorage.");
  }
}

function recipientKey(role: Role, clientName?: string): string | undefined {
  if (role !== "client") return `role:${role}`;
  const normalizedClient = clientName?.trim().toLocaleLowerCase();
  return normalizedClient ? `client:${normalizedClient}` : undefined;
}

function isRecipient(notification: Notification, role: Role, clientName?: string): boolean {
  if (!notification.recipients.includes(role)) return false;
  if (role !== "client") return true;
  const normalizedClient = clientName?.trim().toLocaleLowerCase();
  const notificationClient = typeof notification.clientName === "string"
    ? notification.clientName.trim().toLocaleLowerCase()
    : "";
  return Boolean(normalizedClient && notificationClient === normalizedClient);
}

export function notificationDestination(notification: Notification, role: Role): string | undefined {
  return role === "client" ? notification.clientLink ?? notification.link : notification.link;
}

export function notificationStyle(dept: string) {
  return deptStyle[dept as Department] ?? deptStyle.system;
}

function hasScopeValue(values: string[] | undefined, key: string): boolean {
  return Array.isArray(values) && values.includes(key);
}

function addScopeValue(values: string[] | undefined, key: string): string[] {
  return [...new Set([...(Array.isArray(values) ? values : []), key])];
}

const approvedNotificationRoles = new Set<Role>([
  "sales", "production", "warehouse", "operations", "owner", "accounting", "logistics"
]);

export function NotificationsProvider({
  children, mode = "demo"
}: {
  children: ReactNode;
  mode?: "demo" | "real";
}) {
  const session = useSession();
  const userId = "userId" in session ? session.userId : undefined;

  const scope = mode === "real"
    ? `${session.role}:${userId ?? "unavailable"}`
    : "demo";

  return (
    <ScopedNotificationsProvider key={scope} mode={mode}>
      {children}
    </ScopedNotificationsProvider>
  );
}

function ScopedNotificationsProvider({ children, mode = "demo" }: { children: ReactNode; mode?: "demo" | "real" }) {
  const realMode = mode === "real";
  const session = useSession();
  const userId = "userId" in session ? session.userId : undefined;

  const canMarkRead = realMode &&
    Boolean(userId) &&
    approvedNotificationRoles.has(session.role);

  const available = !realMode ||
    session.role === 'sales' ||
    canMarkRead;

  const [marking,setMarking] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const seenNotificationIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    return () => mutation.current?.abort();
  }, []);
  const [loading, setLoading] = useState(realMode && available);
  const [error, setError] = useState('');
  const hasSnapshot = useRef(false);
  const [list, setList] = useState<Notification[]>(() => realMode ? [] : loadPersistedNotifications());
  const nextNotificationId = useRef(0);

  const revalidation = useWarehouseRevalidation({
    enabled: realMode && available && Boolean(userId),
    scopeKey: `${session.role}:${userId}`,
    refresh: async (signal, context) => {
    const controller = { signal };
    setLoading(!hasSnapshot.current);
    const load = async () => {
      const records: Notification[] = [];
      for (let page = 1; !controller.signal.aborted; page++) {
        type NotificationPage = Omit<SalesNotificationResult,"items"> & {
          items: {
            id:string;
            title:string;
            message:string;
            category?:string;
            type?:string;
            orderId?:string | null;
            warehouseInquiryId?:string | null;
            invoiceId?:string | null;
            deliveryId?:string | null;
            stockRequestId?:string | null;
            materialShortageId?:string | null;
            jobOrderId?:string | null;
            inquiryId?:string | null;
            createdAt:string;
            isRead:boolean;
            searchText?:string;
          }[];
        };

        const endpoint = session.role === 'sales'
          ? `/api/sales/notifications?status=all&sort=created-desc&page=${page}&pageSize=100`
          : `/api/phase2/notifications?status=all&sort=created-desc&page=${page}&pageSize=100`;

        const result = await api<NotificationPage>(
          endpoint,{signal:controller.signal}
        );

        if (controller.signal.aborted) return;

        if (!Array.isArray(result.items) ||
            result.page !== page ||
            !Number.isSafeInteger(result.total) ||
            result.total < 0) {
          throw new Error("Invalid notification response.");
        }

        for (const item of result.items) {
          if (typeof item.id !== "string" ||
              !/^[1-9]\d{0,19}$/.test(item.id) ||
              typeof item.title !== "string" ||
              typeof item.message !== "string" ||
              typeof item.createdAt !== "string" ||
              typeof item.isRead !== "boolean" ||
              item.deliveryId != null && (typeof item.deliveryId !== 'string' || !/^[1-9]\d{0,19}$/.test(item.deliveryId)) ||
              item.stockRequestId != null && (typeof item.stockRequestId !== 'string' || !/^[1-9]\d{0,19}$/.test(item.stockRequestId)) ||
              item.materialShortageId != null && (typeof item.materialShortageId !== 'string' || !/^[1-9]\d{0,19}$/.test(item.materialShortageId)) ||
              item.jobOrderId != null && (typeof item.jobOrderId !== 'string' || !/^[1-9]\d{0,19}$/.test(item.jobOrderId)) ||
              item.inquiryId != null && (typeof item.inquiryId !== 'string' || !/^[1-9]\d{0,19}$/.test(item.inquiryId)) ||
              records.some(row => row.id === item.id)) {
            throw new Error("Notification records are incomplete. Refresh to retry.");
          }

          const category = item.category ?? item.type ?? "system";
          const dept = notificationDepartment(category) as Department;

          const link = session.role === "sales"
            ? "sales"
            : dept === "production" &&
                ["production"].includes(session.role)
              ? "production"
              : session.role === "warehouse" &&
                  item.title === "Completed JO ready for Warehouse"
                ? "waybill"
                : notificationLink(dept,session.role,item.title);

          records.push({
            id:item.id,
            dept,
            title:item.title,
            body:item.message,
            time:notificationTime(item.createdAt),
            searchText:item.searchText,
            inquiryId:session.role === "sales"
              ? item.orderId ?? undefined
              : ['warehouse','operations'].includes(session.role) ? item.inquiryId ?? item.warehouseInquiryId ?? item.orderId ?? undefined : undefined,
            invoiceId: item.invoiceId ?? undefined,
            deliveryId: item.deliveryId ?? undefined,
            stockRequestId: item.stockRequestId ?? undefined,
            materialShortageId: item.materialShortageId ?? undefined,
            jobOrderId: item.jobOrderId ?? undefined,
            link,
            recipients:[session.role],
            read:item.isRead
          });
        }
        if (records.length >= result.total) {
          context.commit(() => {
            if (['sales','accounting','warehouse','production','logistics','operations','owner'].includes(session.role)) {
              const previous = seenNotificationIds.current;
              const current = new Set(records.map(record => record.id));
              if (previous) for (const record of records) {
                if (previous.has(record.id) || record.read || !shouldToastNotification(session.role,record.title)) continue;
                toast.info(record.title, {
                  description: record.body,
                  duration: 6000,
                  action: { label: 'Open', onClick: () => {
                    if (record.stockRequestId && session.role === 'sales') session.navigate?.('sales', record.inquiryId, record.stockRequestId);
                    else if (record.stockRequestId && session.role === 'warehouse') session.navigate?.('inventory', undefined, record.stockRequestId);
                    else if (record.link) session.navigate?.(record.link,
                      session.role === 'production' ? record.jobOrderId ?? notificationTargetId(record)
                        : session.role === 'logistics' ? record.deliveryId ?? notificationTargetId(record)
                        : session.role === 'accounting' || session.role === 'warehouse' ? notificationTargetId(record) : record.inquiryId,
                      session.role === 'production' ? record.materialShortageId
                        : session.role === 'owner' ? ownerAnalyticsViewForCategory(record.dept) : undefined);
                  } },
                });
              }
              seenNotificationIds.current = current;
            }
            setList(records);
            hasSnapshot.current = true;
            setError('');
          });
          return;
        }
        if (!result.items.length || result.page !== page) throw new Error('Notification records are incomplete. Refresh to retry.');
      }
    };
    try {
      await load();
    } catch (cause) {
      context.commit(() => setError(cause instanceof Error ? cause.message : 'Notifications are unavailable.'));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
    }
  });

  useEffect(() => {
    if (!realMode || !available || !userId) return;
    const update = () => { void revalidation.request(); };
    window.addEventListener('enterflow:notifications-refresh', update);
    return () => window.removeEventListener('enterflow:notifications-refresh', update);
  }, [realMode, available, userId, revalidation.request]);

  useEffect(() => {
    persistNotifications(mode, list);
  }, [list, mode]);

  const unreadFor: Ctx["unreadFor"] = (role, clientName) => {
    if (realMode && role !== session.role) return [];
    const key = recipientKey(role, clientName);
    if (!key) return [];
    return list.filter((notification) => (
      isRecipient(notification, role, clientName)
      && !hasScopeValue(notification.hiddenFor, key)
    ));
  };

  const isReadFor: Ctx["isReadFor"] = (notification, role, clientName) => {
    const key = recipientKey(role, clientName);
    return notification.read || Boolean(key && hasScopeValue(notification.readBy, key));
  };

  const push: Ctx["push"] = (n) => {
    if (n.recipients.includes("client") && !n.clientName?.trim()) {
      throw new Error("Client notifications must include the intended client name.");
    }
    const id = `n-${Date.now()}-${nextNotificationId.current++}`;
    setList((prev) => [
      { ...n, id, time: "just now", read: false },
      ...prev,
    ]);
    /* Mock email dispatch confirmation — Email gateway not implemented */
    const channels = pickChannels(n.dept);
    if (channels.length > 0) {
      setTimeout(() => {
        toast(
          `📨 ${channels.join(" + ")} notification simulated`,
          {
            description: `${n.title} → ${n.recipients.join(", ")}`,
            duration: 2200,
          }
        );
      }, 250);
    }
  };

  /* Default per-department channel routing — overridden by user preferences in production */
  function pickChannels(dept: Department): string[] {
    const map: Record<Department, string[]> = {
      sales: ["Email"],
      production: ["Email"],
      warehouse: ["Email"],
      logistics: ["Email"],
      payments: ["Email"],
      system: ["Email"],
    };
    return map[dept];
  }

  async function persistRead(ids:string[]) {
    if (!canMarkRead || mutation.current ||
        loading || error || !ids.length) return;

    const controller = new AbortController();
    mutation.current = controller;
    const release = revalidation.protection.acquire("notification-read-state");
    setMarking(true);

    try {
      for (const id of ids) {
        if (controller.signal.aborted) return;

        const result = await api<{
          notificationId:string;
          isRead:boolean;
        }>(
          `/api/phase2/notifications/${encodeURIComponent(id)}/read`,
          {
            method:"PATCH",
            signal:controller.signal
          }
        );

        if (controller.signal.aborted) return;

        if (result?.notificationId !== id ||
            result.isRead !== true) {
          throw new Error("Read status could not be confirmed.");
        }

        setList(previous => previous.map(item =>
          item.id === id ? {...item,read:true} : item
        ));
      }
    } catch {
      if (!controller.signal.aborted) {
        toast.error("Notification read status could not be fully confirmed",{
          description:"Review the refreshed records before retrying."
        });
      }
    } finally {
      if (!controller.signal.aborted) void revalidation.request(true);
      release();
      if (!controller.signal.aborted) {
        mutation.current = null;
        setMarking(false);
      }
    }
  }

  async function persistAllScopedRead() {
    if (!canMarkRead || !['sales','logistics','owner','operations'].includes(session.role) || mutation.current || loading || error) return;
    const unreadIds = list.filter(item => !item.read).map(item => item.id);
    if (!unreadIds.length) return;
    const controller = new AbortController();
    mutation.current = controller;
    const release = revalidation.protection.acquire("notification-read-state");
    setMarking(true);
    try {
      const result = await api<{ isRead: boolean; updatedCount: number }>(
        '/api/phase2/notifications/read-all', { method: 'PATCH', signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      if (result?.isRead !== true || !Number.isSafeInteger(result.updatedCount) || result.updatedCount < 0) {
        throw new Error('Read status could not be confirmed.');
      }
      setList(previous => previous.map(item =>
        unreadIds.includes(item.id) ? { ...item, read: true } : item
      ));
    } catch {
      if (!controller.signal.aborted) toast.error('Notification read status could not be confirmed', {
        description: 'Review the refreshed records before retrying.'
      });
    } finally {
      release();
      if (!controller.signal.aborted) {
        mutation.current = null;
        setMarking(false);
        void revalidation.request(true);
      }
    }
  }

  const markRead: Ctx["markRead"] = (id, role, clientName) => {
    if (realMode) {
      if (canMarkRead && role === session.role &&
          list.some(item => item.id === id && !item.read)) {
        void persistRead([id]);
      }
      return;
    }
    const key = recipientKey(role, clientName);
    if (!key) return;
    setList((prev) => prev.map((notification) => (
      notification.id === id
      && isRecipient(notification, role, clientName)
      && !isReadFor(notification, role, clientName)
        ? { ...notification, readBy: addScopeValue(notification.readBy, key) }
        : notification
    )));
  };

  const markAllRead: Ctx["markAllRead"] = (role, clientName) => {
    if (realMode) {
      if (canMarkRead && role === session.role) {
        if (['sales','logistics','owner','operations'].includes(role)) { void persistAllScopedRead(); return; }
        void persistRead(list.filter(item => !item.read).map(item => item.id));
      }
      return;
    }
    const key = recipientKey(role, clientName);
    if (!key) return;
    setList((prev) => prev.map((notification) => (
      isRecipient(notification, role, clientName) && !isReadFor(notification, role, clientName)
        ? { ...notification, readBy: addScopeValue(notification.readBy, key) }
        : notification
    )));
  };

  const remove: Ctx["remove"] = (id, role, clientName) => {
    const key = recipientKey(role, clientName);
    if (!key) return;
    setList((prev) => prev.map((notification) => (
      notification.id === id && isRecipient(notification, role, clientName)
        ? { ...notification, hiddenFor: addScopeValue(notification.hiddenFor, key) }
        : notification
    )));
  };

  const removeAllRead: Ctx["removeAllRead"] = (role, clientName) => {
    const key = recipientKey(role, clientName);
    if (!key) return;
    setList((prev) => prev.map((notification) => (
      isRecipient(notification, role, clientName) && isReadFor(notification, role, clientName)
        ? { ...notification, hiddenFor: addScopeValue(notification.hiddenFor, key) }
        : notification
    )));
  };

  const contextValue: Ctx = { canMarkRead, marking, notifications: list, unreadFor, push, isReadFor, markRead, markAllRead, remove, removeAllRead, loading, error, available, refresh: (force = false) => { void revalidation.request(force); } };
  const providerValue = realMode
    ? createRealReadOnlyProvider({ ...contextValue, isReadFor }, canMarkRead
        ? ["unreadFor", "isReadFor", "refresh", "markRead", "markAllRead"]
        : ["unreadFor", "isReadFor", "refresh"], "notifications")
    : { ...contextValue, isReadFor };

  return (
    <NotifContext.Provider value={providerValue}>
      {children}
    </NotifContext.Provider>
  );
}

export function useNotifications() {
  const c = useContext(NotifContext);
  if (!c) throw new Error("useNotifications must be inside NotificationsProvider");
  return c;
}
