import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { clientPortalApi, type ClientProfile, type ClientProfileUpdate, type ClientNotification, type ClientInquiryInput, type ClientInquiryCreated, type ClientOrder, type ClientOrderDetail, type ClientInvoice, type ClientQuotationDecision, type InquirySketchInput } from '../../api/clientPortal';
import { ApiError } from '../../api/client';
import type { Inquiry } from './model';
import { project, type ClientView, type OrderBundle, type Surface } from './adapters';
import { getReferenceData } from '../../api/referenceData';
import { loadNotificationPages, notificationDepartment, notificationTime, notificationLink, isClientFacingNotification } from '../../notificationModel.mjs';
import { createRevalidationProtection } from '../../lib/revalidationProtection.mjs';
import { createRevalidationController } from '../../lib/revalidationController.mjs';
import {canReuseOrder,parseOrderVersions} from './orderFreshness.mjs';

export const unavailableMessage = 'This feature is not yet connected to the backend. Your draft has not been submitted.';
export function unavailable(..._args: unknown[]) { toast.info(unavailableMessage); return false; }
const blocked = (..._args: unknown[]): never => { throw new Error(unavailableMessage); };
export type State = { profile: ClientProfile | null; bundles: OrderBundle[]; notifications: ClientNotification[]; loading: boolean; error: string; refresh: () => void; refreshOnReturn: () => void; refreshOrder: (id: string) => Promise<boolean>; saveProfile: (input: ClientProfileUpdate) => Promise<ClientProfile>; markRead: (id: string) => Promise<void>; realMode: true;
  getMutationSignal?: () => AbortSignal;
  notificationLoading?: boolean; notificationError?: string; refreshNotifications?: () => void; markingNotifications?: boolean; markAllNotificationsRead?: () => Promise<void> };
const Context = createContext<State | null>(null);
export function useOptionalClientData() { return useContext(Context); }
export function useClientData() { const data = useContext(Context); if (!data) throw new Error('Client data provider required'); return data; }
async function allPages<T>(read: (page: number) => Promise<{ items: T[]; total: number; page: number; pageSize: number }>, signal: AbortSignal) {
  const items: T[] = [];
  for (let page = 1; !signal.aborted; page++) {
    const result = await read(page);
    items.push(...result.items);
    if (items.length >= result.total) return items;
    if (!result.items.length || result.page !== page) throw new Error('The service returned an incomplete page. Refresh to retry.');
  }
  throw new Error('Request cancelled');
}
function reportOrderReadFailure(cause: unknown) {
  if (cause instanceof ApiError && cause.requestId) {
    console.warn('Client order read failed', { requestId: cause.requestId, status: cause.status });
  }
}

function mergeOrderDetail(order: ClientOrderDetail, previous?: OrderBundle): OrderBundle {
  const sections = {
    quotations: order.quotations,
    purchaseOrder: order.purchaseOrder,
    jobOrders: order.jobOrders,
    deliveries: order.deliveries,
    invoices: order.invoices,
    payments: order.payments
  };
  const errors = Object.keys(sections).filter(key =>
    order.unavailableSections?.includes(key) || sections[key as keyof typeof sections] === undefined);
  return {
    order,
    quotations: sections.quotations ?? previous?.quotations ?? [],
    purchaseOrder: sections.purchaseOrder === undefined ? previous?.purchaseOrder ?? null : sections.purchaseOrder,
    jobOrders: sections.jobOrders ?? previous?.jobOrders ?? [],
    shipments: sections.deliveries ?? previous?.shipments ?? [],
    invoices: sections.invoices ?? previous?.invoices ?? [],
    payments: sections.payments ?? previous?.payments ?? [],
    errors
  };
}
const PARTIAL_ORDER_ERROR = 'Some order details could not be updated. Retry to load the latest information.';
type RefreshContext = {
  canApply: () => boolean;
  commit: (apply: () => void) => boolean;
};

export function ClientDataProvider({ children }: { children: ReactNode }) {
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const getMutationSignal = () => { const signal = lifetime.current.signal; signal.throwIfAborted(); return signal; };
  const profileGeneration = useRef(0);
  const profileWrites = useRef(0);
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [bundles, setBundles] = useState<OrderBundle[]>([]);
  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const notificationController = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const notificationProtection = useRef(createRevalidationProtection()).current;
  const [notificationLoading,setNotificationLoading] = useState(true);
  const [notificationError,setNotificationError] = useState('');
  const [markingNotifications,setMarkingNotifications] = useState(false);
  const notificationMutation=useRef<AbortController|null>(null);
  const notificationSnapshot=useRef(false);
  const listRead = useRef<AbortController | null>(null);
  const listController = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const listAdditions = useRef(new Set<string>());
  const orderReads = useRef(new Map<string, { controller: AbortController; pending: Promise<boolean> }>());
  const hasSnapshot = useRef(false);
  const knownNotifications = useRef<Set<string> | null>(null);
  const orderFreshness=useRef(new Map<string,{version:string;row:string;at:number}>());

  const readOrder = useCallback((id: string, row?: ClientOrder, invalidate = false, parentSignal?: AbortSignal, context?: RefreshContext) => {
    if(!row||invalidate)orderFreshness.current.delete(id);
    if (!row && listRead.current) listAdditions.current.add(id);
    const existing = orderReads.current.get(id);
    if (existing && !invalidate) return existing.pending;
    existing?.controller.abort();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (parentSignal?.aborted) controller.abort();
    else parentSignal?.addEventListener('abort', abort, { once: true });
    const update = (project: (previous?: OrderBundle) => OrderBundle | undefined) => {
      if (controller.signal.aborted || parentSignal?.aborted) return;
      const apply = () => setBundles(current => {
        if (controller.signal.aborted) return current;
        const index = current.findIndex(bundle => bundle.order.id === id);
        const updated = project(current[index]);
        return !updated ? current : index === -1 ? [...current, updated]
          : current.map((bundle, i) => i === index ? updated : bundle);
      });
      if (context) context.commit(apply);
      else apply();
    };
    const pending = (controller.signal.aborted
      ? Promise.resolve(null)
      : clientPortalApi.order(id, controller.signal)).then(order => {
      if (!order) return false;
      if (order?.id !== id || !Array.isArray(order.items)) throw new Error('Invalid order response');
      update(previous => mergeOrderDetail(order, previous));
      return mergeOrderDetail(order).errors.length===0;
    }).catch(cause => {
      if (!controller.signal.aborted && !parentSignal?.aborted) reportOrderReadFailure(cause);
      update(previous => previous ? { ...previous, errors: ['order'] } : row ? {
        order: { ...row, items: [] }, specificationsUnavailable: true,
        quotations: [], purchaseOrder: null, jobOrders: [], shipments: [], invoices: [], payments: [], errors: ['order']
      } : undefined);
      if (!controller.signal.aborted && !parentSignal?.aborted && !row) {
        if (context) context.commit(() => setListError(PARTIAL_ORDER_ERROR));
        else setListError(PARTIAL_ORDER_ERROR);
      }
      return false;
    }).finally(() => {
      parentSignal?.removeEventListener('abort', abort);
      if (orderReads.current.get(id)?.controller === controller) orderReads.current.delete(id);
    });
    orderReads.current.set(id, { controller, pending });
    return pending;
  }, []);

  const loadList = useCallback(async (revalidationSignal: AbortSignal, context: RefreshContext) => {
    if (listRead.current) return false;
    const request = new AbortController();
    const abort = () => request.abort();
    if (revalidationSignal.aborted) request.abort();
    else revalidationSignal.addEventListener('abort', abort, { once: true });
    const signal = request.signal;
    listRead.current = request;
    listAdditions.current.clear();
    context.commit(() => {
      setLoading(!hasSnapshot.current);
      setListError('');
    });

    const generation = profileGeneration.current;
    const canReadProfile = profileWrites.current === 0;
    try {
      const ordersRead = allPages(page => clientPortalApi.orders({ page, pageSize: 100, status: 'all', sort: 'submitted-desc' }, signal), signal);
      // Owned IDs come from the complete list, not the profile. Start their
      // version reads as soon as that list is available, overlapping a slower
      // profile. Both prerequisites still gate every detail and publication.
      const versionsRead = ordersRead.then(async orders => {
        const versions = new Map<string, string>();
        for (let start = 0; start < orders.length; start += 100) {
          if (signal.aborted || revalidationSignal.aborted || !context.canApply()) break;
          const ids = orders.slice(start, start + 100).map(row => row.id);
          try {
            for (const [id, version] of parseOrderVersions(await clientPortalApi.orderVersions(ids, signal), ids)) versions.set(id, version);
          } catch { if (signal.aborted) break; /* Preserve authoritative full-read fallback. */ }
        }
        return versions;
      }, () => new Map<string, string>()).then(
        versions => ({ ok: true as const, versions }),
        cause => ({ ok: false as const, cause })
      );
      const [nextProfile, orders] = await Promise.all([
        clientPortalApi.profile(signal), ordersRead
      ]);
      if (revalidationSignal.aborted || signal.aborted) return false;
      if (!context.commit(() => {
        if (canReadProfile && profileWrites.current === 0 && generation === profileGeneration.current) setProfile(nextProfile);
      })) return false;

      const versionResult = await versionsRead;
      if (!versionResult.ok) throw versionResult.cause;
      const versions = versionResult.versions;
      if (revalidationSignal.aborted || signal.aborted) return false;
      const changed=orders.filter(row=>!canReuseOrder(orderFreshness.current.get(row.id),versions.get(row.id),row));
      // Refill a free detail slot immediately; a slow order must not hold up
      // unrelated orders. Keep the existing three-detail bound (notifications
      // remain independent), full acquisition gate and version-before-read order.
      let next = 0;
      const completed = await Promise.all(Array.from({ length: Math.min(3, changed.length) }, async () => {
        while (next < changed.length) {
          if (revalidationSignal.aborted || signal.aborted) return false;
          if (!context.canApply()) {
            context.commit(() => {});
            return false;
          }
          const row = changed[next++];
          const success=await readOrder(row.id,row,false,signal,context);
          if(success&&versions.has(row.id)&&context.canApply())context.commit(()=>orderFreshness.current.set(row.id,{version:versions.get(row.id)!,row:JSON.stringify(row),at:Date.now()}));
          else orderFreshness.current.delete(row.id);
        }
        return true;
      }));
      if (completed.includes(false)) return false;
      if (revalidationSignal.aborted || signal.aborted) return false;

      return context.commit(() => {
        const currentIds = new Set([...orders.map(order => order.id), ...listAdditions.current]);
        for(const id of orderFreshness.current.keys())if(!currentIds.has(id))orderFreshness.current.delete(id);
        setBundles(current => signal.aborted ? current : current.filter(bundle => currentIds.has(bundle.order.id)));
        hasSnapshot.current = true;
        setLoading(false);

      });
    } catch (cause) {
      if (revalidationSignal.aborted || signal.aborted) return false;
      request.abort();
      reportOrderReadFailure(cause);
      context.commit(() => {
        setListError('Orders could not be updated. Retry to load the latest information.');
        setLoading(false);
      });
      return false;
    } finally {
      revalidationSignal.removeEventListener('abort', abort);
      if (listRead.current === request) listRead.current = null;
      if (!revalidationSignal.aborted && !signal.aborted) {
        context.commit(() => setLoading(false));
      }
    }
  }, [readOrder]);

  const refresh = useCallback(() => {
    void listController.current?.request({ force: true });
  }, []);

  const refreshOnReturn = useCallback(() => {
    const controller = listController.current;
    if (document.visibilityState === 'hidden' || !controller) return;
    if (controller.pending) void controller.resume();
    else void controller.request();
  }, []);

  useEffect(() => {
    const visible = () => document.visibilityState === 'visible';
    const controller = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: visible,
      refresh: loadList,
    });
    listController.current = controller;
    const update = () => {
      if (!visible()) return;
      if (controller.pending) void controller.resume();
      else void controller.request();
    };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    void controller.request({ force: true });

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
      controller.dispose();
      if (listController.current === controller) listController.current = null;
      listRead.current?.abort();
      listRead.current = null;
      for (const read of orderReads.current.values()) read.controller.abort();
      orderReads.current.clear();
      orderFreshness.current.clear();
    };
  }, [loadList]);

  const refreshOrder = async (id: string) => {
    if (lifetime.current.signal.aborted) return false;
    const available = await readOrder(id, undefined, true);
    void notificationController.current?.request({ force: true });
    return available;
  };
  const saveProfile = async (input: ClientProfileUpdate) => {
    const signal = getMutationSignal();
    const generation = ++profileGeneration.current;
    profileWrites.current++;
    try {
      await clientPortalApi.updateProfile(input, signal);
      signal.throwIfAborted();
      const confirmed = await clientPortalApi.profile(signal);
      signal.throwIfAborted();
      if (generation !== profileGeneration.current) throw new Error('Profile save was superseded. Reload before retrying.');
      setProfile(confirmed);
      return confirmed;
    } finally { profileWrites.current--; }
  };
  const error = listError || (bundles.some(bundle => bundle.errors.length) ? PARTIAL_ORDER_ERROR : '');
  useEffect(() => {
    const visible = () => document.visibilityState === 'visible';
    const controller = createRevalidationController({
      minIntervalMs: 15_000, isVisible: visible, protection: notificationProtection,
      refresh: async (signal: AbortSignal, context: RefreshContext) => {
        context.commit(() => { setNotificationLoading(!notificationSnapshot.current); setNotificationError(''); });
        try {
          const rows = await loadNotificationPages((page: number, signal: AbortSignal) => clientPortalApi.notifications({page,pageSize:100,status:'all',sort:'created-desc'},signal), signal);
          if (!rows || signal.aborted) return false;
          return context.commit(() => {
            const clientRows = rows.filter(row => isClientFacingNotification(row.category ?? row.type));
            const previous = knownNotifications.current;
            knownNotifications.current = new Set(clientRows.map(row => row.id));
            if (previous) {
              const affected = new Set(clientRows.filter(row => !previous.has(row.id) && row.orderId).map(row => row.orderId!));
              if (affected.size > 3) refresh();
              else for (const id of affected) void readOrder(id);
            }
            notificationSnapshot.current = true;
            setNotifications(clientRows); setNotificationLoading(false);
          });
        } catch (cause) {
          context.commit(() => { setNotificationError(cause instanceof Error ? cause.message : 'Notifications are unavailable.'); setNotificationLoading(false); });
          return false;
        }
      }
    });
    notificationController.current = controller;
    const update = () => { if (visible()) void (controller.pending ? controller.resume() : controller.request()); };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('enterflow:notifications-refresh', update);
    void controller.request({ force: true });
    return () => {
      window.clearInterval(timer); window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update); window.removeEventListener('enterflow:notifications-refresh', update);
      controller.dispose(); if (notificationController.current === controller) notificationController.current = null;
      notificationMutation.current?.abort();
    };
  }, [notificationProtection, readOrder, refresh]);

  const persistNotificationRead = async (ids:string[]) => {
    if(lifetime.current.signal.aborted)return;
    if(notificationMutation.current||notificationLoading||notificationError||!ids.length)return;
    const release = notificationProtection.acquire('notification-read');
    const controller=new AbortController();notificationMutation.current=controller;setMarkingNotifications(true);
    try {
      for(const id of [...new Set(ids)]) {
        if(controller.signal.aborted)return;
        const result=await clientPortalApi.markNotificationRead(id,controller.signal);
        if(controller.signal.aborted)return;
        if(result.notificationId!==id||result.isRead!==true)throw new Error('Notification read status could not be confirmed.');
        setNotifications(current=>current.map(item=>item.id===id?{...item,isRead:true}:item));
      }
    } catch(cause) {if(!controller.signal.aborted)toast.error(cause instanceof Error?cause.message:'Notification update failed.');}
    finally {if(!controller.signal.aborted){notificationMutation.current=null;setMarkingNotifications(false);notificationController.current?.defer();}release();}
  };
  const markRead=async(id:string)=>{if(notifications.some(item=>item.id===id&&!item.isRead))await persistNotificationRead([id]);};
  const markAllNotificationsRead=()=>persistNotificationRead(notifications.filter(item=>!item.isRead).map(item=>item.id));
  return <Context.Provider value={{ profile, bundles, notifications, loading, error, refresh, refreshOnReturn, refreshOrder, saveProfile, markRead, realMode: true, getMutationSignal,
    notificationLoading,notificationError,markingNotifications,markAllNotificationsRead,refreshNotifications:()=>{const controller=notificationController.current;if(controller)void controller.request({force:!controller.running});} }}>{children}</Context.Provider>;
}
export function useOrders(surface: Surface = 'orders') {
  return useOrderAdapter(useClientData(), surface);
}
export function useOrderAdapter({ profile, bundles, refreshOrder, getMutationSignal }: State, surface: Surface = 'orders', orderId?: string) {
  // Reuse pure presentation work only for the exact immutable bundle object.
  // A new profile or surface gets a new cache; authoritative reads, freshness
  // checks and bundle replacement still happen normally.
  const projectBundle = useMemo(() => {
    const projections = new WeakMap<OrderBundle, ClientView[]>();
    return (bundle: OrderBundle): ClientView[] => {
      if (!profile) return [];
      const previous = projections.get(bundle);
      if (previous) return previous;
      const rows = project(bundle, profile, surface);
      projections.set(bundle, rows);
      return rows;
    };
  }, [profile, surface]);
  const rows = useMemo(() => profile ? bundles.filter(bundle => orderId === undefined || bundle.order.id === orderId).flatMap(projectBundle) : [], [profile, bundles, projectBundle, orderId]);
  const addInquiry = async (input: ClientInquiryInput, sketches: InquirySketchInput[] = [], key?: string): Promise<ClientInquiryCreated> => {
    const signal = getMutationSignal?.();
    const created = sketches.length
      ? await clientPortalApi.createInquiryWithSketches(input, sketches, key!, signal)
      : await clientPortalApi.createInquiry(input, signal, key);
    signal?.throwIfAborted();
    await refreshOrder(created.id);
    window.dispatchEvent(new Event('enterflow:client-inquiry-submitted'));
    return created;
  };
  const decideQuotation = async (orderId: string, quotationId: string, input: ClientQuotationDecision) => {
    const result = await clientPortalApi.decideQuotation(orderId, quotationId, input, getMutationSignal?.());
    await refreshOrder(orderId);
    return result;
  };
  const submitPurchaseOrder = async (orderId: string, file?: File) => {
    const quotations = bundles.find(bundle => bundle.order.id === orderId)?.quotations;
    const quotation = quotations?.find(quote => quote.isLatestRevision && (quote.decision === 'accepted' || quote.status === 'accepted'));
    if (!file || !quotation) throw new Error('An accepted current quotation and PO document are required.');
    const result = await clientPortalApi.uploadPurchaseOrderDocument(orderId, { file, quotationId: quotation.id }, getMutationSignal?.());
    await refreshOrder(orderId);
    return result;
  };
  const requestQuotationRevision = async (orderId: string, reason: string) => {
    const quotationId = bundles.find(bundle => bundle.order.id === orderId)?.quotations.find(quote => quote.isLatestRevision)?.id;
    if (!quotationId) throw new Error('Reload the current quotation before requesting a revision.');
    const result = await clientPortalApi.requestQuotationRevision(orderId, { reason, quotationId }, getMutationSignal?.());
    await refreshOrder(orderId);
    return result;
  };
  const requestCancellation = async (orderId: string, input: { reason: string; termsAcknowledged: boolean }) => {
    if (!input.termsAcknowledged) throw new Error('Acknowledge the cancellation terms before submitting.');
    const result = await clientPortalApi.requestCancellation(orderId, { reason: input.reason, termsAcknowledged: true }, getMutationSignal?.());
    await refreshOrder(orderId);
    return result;
  };
  const submitPayment = async (orderId: string, invoiceId: string, input: { amount: string | number; method?: string; paymentMethodId?: string; referenceNumber?: string; file: File }) => {
    const result = await clientPortalApi.uploadPaymentProof(orderId, { invoiceId, ...input }, getMutationSignal?.());
    await refreshOrder(orderId);
    return result;
  };
  return useMemo(() => ({ inquiries: rows, completedJOs: rows.filter(row => !!row.joNumber), byClient: (_name: string) => rows,
    decideQuotation, submitPurchaseOrder, requestQuotationRevision, requestCancellation,
    addInquiry, addInquiryWithProductSketches: addInquiry, uploadPO: blocked, updateInquiry: blocked, submitPayment,
    generatePONumber: () => 'Assigned by backend on submission', savePendingSignedDeliveryReceipt: blocked, submitPendingSignedDeliveryReceipt: blocked, discardPendingSignedDeliveryReceipt: blocked,
  }), [rows, addInquiry, decideQuotation, submitPurchaseOrder, requestQuotationRevision, requestCancellation, submitPayment]);
}
export function useSettings(loadPaymentMethods = false) {
  const [paymentMethods, setPaymentMethods] = useState<{ id: string; label: string; type: string; details: string }[]>([]);
  const [paymentMethodsLoading, setPaymentMethodsLoading] = useState(loadPaymentMethods);
  const [paymentMethodsError, setPaymentMethodsError] = useState('');
  const hasPaymentMethodSnapshot = useRef(false);
  const controller = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const refreshPaymentMethods = useCallback(() => {
    return controller.current?.request({ force: true }) ?? Promise.resolve(false);
  }, []);

  useEffect(() => {
    if (!loadPaymentMethods) return;

    const visible = () => document.visibilityState === 'visible';
    const instance = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: visible,
      refresh: async (signal: AbortSignal, context: RefreshContext) => {
        context.commit(() => {
          setPaymentMethodsLoading(!hasPaymentMethodSnapshot.current);
          setPaymentMethodsError('');
        });
        try {
          const data = await getReferenceData(signal);
          if (signal.aborted) return false;
          const methods = (data.paymentMethods ?? [])
            .filter(method => method.id && method.name?.trim())
            .map(method => ({
              id: method.id,
              label: method.name,
              type: '',
              details: method.instructions?.trim() || 'Payment instructions have not been configured for this method.',
            }));
          return context.commit(() => {
            setPaymentMethods(methods);
            hasPaymentMethodSnapshot.current = true;
            setPaymentMethodsError('');
            setPaymentMethodsLoading(false);
          });
        } catch (cause) {
          if (signal.aborted) return false;
          context.commit(() => {
            setPaymentMethodsError(cause instanceof Error ? cause.message : 'Payment methods are unavailable.');
            setPaymentMethodsLoading(false);
          });
          return false;
        }
      },
    });
    controller.current = instance;
    const update = () => {
      if (!visible()) return;
      if (instance.pending) void instance.resume();
      else void instance.request();
    };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    void instance.request({ force: true });

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
      instance.dispose();
      if (controller.current === instance) controller.current = null;
    };
  }, [loadPaymentMethods]);
  return {
    settings: { bankDetails: { bankName: 'Unavailable', accountName: '—', accountNumber: '—' }, paymentMethods },
    paymentMethodsLoading,
    paymentMethodsError,
    refreshPaymentMethods,
  };
}
export async function loadProductSketchAttachment(..._args: unknown[]) { return null as { fileName: string; dataUrl: string } | null; }
// File reading prepares a transient draft only. It never opens the Demo IndexedDB.
export { readFileAsDataUrl } from '../../store/attachments';
export type Department = string;
export function notificationStyle(dept: string) {
  if(dept==='warehouse')return {color:'#475569',bg:'#E2E8F0',label:'Warehouse'};
  return ({ sales: { color: '#C8102E', bg: '#FEE2E2', label: 'Sales' }, production: { color: '#1A2B4A', bg: '#DBEAFE', label: 'Production' }, logistics: { color: '#C9A84C', bg: '#FEF3C7', label: 'Logistics' }, payments: { color: '#16A34A', bg: '#DCFCE7', label: 'Payments' }, system: { color: '#475569', bg: '#E2E8F0', label: 'System' } } as Record<string, {color: string; bg: string; label: string}>)[dept] ?? { label: dept || 'System', bg: '#E2E8F0', color: '#475569' };
}
export function notificationDestination(n: { inquiryId?: string; dept?: string }, _role?: string) { return notificationLink(n.dept,'client') ?? (n.inquiryId ? 'orders' : 'notifications'); }
export function canNavigateToNotification(role: string, route: string) { return role === 'client' && ['orders', 'status', 'logistics', 'accounting', 'settings', 'notifications'].includes(route); }
export function isOfficialReceiptNotification(n: { title: string; body: string }) { return /official receipt/i.test(n.title + n.body); }
export function findReceiptForNotification(notification: {invoiceId?: string | null; inquiryId?: string; orderId?: string | null; clientId?: string | null}, rows: Inquiry[], _clientName?: string) {
  const invoiceId = notification.invoiceId;
  const orderId = notification.orderId ?? notification.inquiryId;
  if (!invoiceId || !orderId) return undefined;
  const matches = new Map<string, {invoice: ClientInvoice; row: ClientView}>();
  for (const row of rows as ClientView[]) {
    if (row.orderId !== orderId || !row.source || !row.ownedClientId ||
        (notification.clientId != null && notification.clientId !== row.ownedClientId)) continue;
    for (const invoice of row.source.invoices ?? []) {
      if (invoice.id !== invoiceId || invoice.orderId !== orderId) continue;
      const key = JSON.stringify([row.ownedClientId, invoice.id, invoice.reference, invoice.officialReceiptStatus, invoice.officialReceiptDocumentId, invoice.officialReceiptReference]);
      matches.set(key, {invoice, row});
    }
  }
  if (matches.size !== 1) return undefined;
  const {invoice, row} = [...matches.values()][0];
  const documentId = invoice.officialReceiptDocumentId;
  if (invoice.officialReceiptStatus !== 'issued' || !invoice.officialReceiptReference ||
      typeof documentId !== 'string' || !/^[1-9]\d*$/.test(documentId) || !invoice.reference) return undefined;
  return {orNumber: invoice.officialReceiptReference, invoiceId, invoiceNo: invoice.reference,
    clientName: row.clientName, secure: true as const,
    documentDataUrl: `/api/phase2/documents/invoices/${encodeURIComponent(invoiceId)}/official-receipt/${encodeURIComponent(documentId)}`};
}
export function useNotifications() {
  return useNotificationAdapter(useClientData());
}
export function useNotificationAdapter({ notifications, markRead, notificationLoading,notificationError,refreshNotifications,markingNotifications,markAllNotificationsRead }: State) {
  const rows = notifications
    .filter(n => isClientFacingNotification(n.category??n.type))
    .map(n => ({ ...n, dept: notificationDepartment(n.category??n.type), body: n.message, read: n.isRead, inquiryId: n.orderId ?? undefined, invoiceId: n.invoiceId ?? undefined, ts: n.createdAt, time: notificationTime(n.createdAt) }));
  return { unreadFor: (..._args: unknown[]) => rows, isReadFor: (n: {read: boolean}, ..._args: unknown[]) => n.read,
    markRead: (id: string, ..._args: unknown[]) => markRead(id), markAllRead: (..._args:unknown[])=>markAllNotificationsRead?.(), remove: unavailable, removeAllRead: unavailable, push: blocked,
    loading:notificationLoading,error:notificationError,refresh:refreshNotifications,marking:markingNotifications,canMarkRead:true,available:true };
}
