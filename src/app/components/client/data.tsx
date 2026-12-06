import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { clientPortalApi, type ClientProfile, type ClientProfileUpdate, type ClientNotification, type ClientInquiryInput, type ClientInquiryCreated, type ClientOrder, type ClientOrderDetail, type ClientQuotationDecision, type InquirySketchInput } from '../../api/clientPortal';
import { ApiError } from '../../api/client';
import type { Inquiry } from './model';
import { project, type OrderBundle, type Surface } from './adapters';
import { getReferenceData } from '../../api/referenceData';
import { loadNotificationPages, notificationDepartment, notificationTime, notificationLink, watchNotificationRefresh, isClientFacingNotification } from '../../notificationModel.mjs';
import { createRevalidationController } from '../../lib/revalidationController.mjs';

export const unavailableMessage = 'This feature is not yet connected to the backend. Your draft has not been submitted.';
export function unavailable(..._args: unknown[]) { toast.info(unavailableMessage); return false; }
const blocked = (..._args: unknown[]): never => { throw new Error(unavailableMessage); };
export type State = { profile: ClientProfile | null; bundles: OrderBundle[]; notifications: ClientNotification[]; loading: boolean; error: string; refresh: () => void; refreshOnReturn: () => void; refreshOrder: (id: string) => Promise<boolean>; saveProfile: (input: ClientProfileUpdate) => Promise<ClientProfile>; markRead: (id: string) => Promise<void>; realMode: true;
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
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [bundles, setBundles] = useState<OrderBundle[]>([]);
  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [notificationRevision,setNotificationRevision] = useState(0);
  const [notificationLoading,setNotificationLoading] = useState(true);
  const [notificationError,setNotificationError] = useState('');
  const [markingNotifications,setMarkingNotifications] = useState(false);
  const notificationMutation=useRef<AbortController|null>(null);
  const notificationSnapshot=useRef(false);
  const notificationLoadPending=useRef(false);
  const listRead = useRef<AbortController | null>(null);
  const listController = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const listAdditions = useRef(new Set<string>());
  const orderReads = useRef(new Map<string, { controller: AbortController; pending: Promise<boolean> }>());
  const hasSnapshot = useRef(false);
  const knownNotifications = useRef<Set<string> | null>(null);

  const readOrder = useCallback((id: string, row?: ClientOrder, invalidate = false, parentSignal?: AbortSignal, context?: RefreshContext) => {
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
      return true;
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

    try {
      const [nextProfile, orders] = await Promise.all([
        clientPortalApi.profile(signal),
        allPages(page => clientPortalApi.orders({ page, pageSize: 100, status: 'all', sort: 'submitted-desc' }, signal), signal)
      ]);
      if (revalidationSignal.aborted || signal.aborted) return false;
      if (!context.commit(() => setProfile(nextProfile))) return false;

      for (let start = 0; start < orders.length; start += 3) {
        if (revalidationSignal.aborted || signal.aborted) return false;
        if (!context.canApply()) {
          context.commit(() => {});
          return false;
        }
        await Promise.all(orders.slice(start, start + 3).map(row =>
          readOrder(row.id, row, false, signal, context)
        ));
      }
      if (revalidationSignal.aborted || signal.aborted) return false;

      return context.commit(() => {
        const currentIds = new Set([...orders.map(order => order.id), ...listAdditions.current]);
        setBundles(current => signal.aborted ? current : current.filter(bundle => currentIds.has(bundle.order.id)));
        hasSnapshot.current = true;
        setLoading(false);
        if (!notificationLoadPending.current) setNotificationRevision(value => value + 1);
      });
    } catch (cause) {
      if (revalidationSignal.aborted || signal.aborted) return false;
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
    };
  }, [loadList]);

  const refreshOrder = async (id: string) => {
    const available = await readOrder(id, undefined, true);
    setNotificationRevision(value => value + 1);
    return available;
  };
  const saveProfile = async (input: ClientProfileUpdate) => {
    await clientPortalApi.updateProfile(input);
    const confirmed = await clientPortalApi.profile();
    setProfile(confirmed);
    return confirmed;
  };
  const error = listError || (bundles.some(bundle => bundle.errors.length) ? PARTIAL_ORDER_ERROR : '');
  useEffect(() => {
    if (document.visibilityState === 'hidden') return;
    const controller=new AbortController();
    notificationLoadPending.current=true;
    setNotificationLoading(!notificationSnapshot.current);setNotificationError('');
    void loadNotificationPages((page:number,signal:AbortSignal)=>clientPortalApi.notifications({page,pageSize:100,status:'all',sort:'created-desc'},signal),controller.signal)
      .then(rows => {
        if (controller.signal.aborted || !rows) return;
        const clientRows = rows.filter(row => isClientFacingNotification(row.category ?? row.type));
        const previous = knownNotifications.current;
        knownNotifications.current = new Set(clientRows.map(row => row.id));
        if (previous) {
          const affected = new Set(clientRows.filter(row => !previous.has(row.id) && row.orderId).map(row => row.orderId!));
          if (affected.size > 3) refresh();
          else for (const id of affected) void readOrder(id);
        }
        notificationSnapshot.current = true;
        setNotifications(clientRows);
      })
      .catch(cause=>{if(!controller.signal.aborted)setNotificationError(cause instanceof Error?cause.message:'Notifications are unavailable.');})
      .finally(()=>{if(!controller.signal.aborted){notificationLoadPending.current=false;setNotificationLoading(false);}});
    return ()=>controller.abort();
  },[notificationRevision,readOrder,refresh]);
  useEffect(()=>watchNotificationRefresh(()=>{if(!notificationMutation.current)setNotificationRevision(value=>value+1);}),[]);
  useEffect(()=>()=>notificationMutation.current?.abort(),[]);
  const persistNotificationRead = async (ids:string[]) => {
    if(notificationMutation.current||notificationLoading||notificationError||!ids.length)return;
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
    finally {if(!controller.signal.aborted){notificationMutation.current=null;setMarkingNotifications(false);setNotificationRevision(value=>value+1);}}
  };
  const markRead=async(id:string)=>{if(notifications.some(item=>item.id===id&&!item.isRead))await persistNotificationRead([id]);};
  const markAllNotificationsRead=()=>persistNotificationRead(notifications.filter(item=>!item.isRead).map(item=>item.id));
  return <Context.Provider value={{ profile, bundles, notifications, loading, error, refresh, refreshOnReturn, refreshOrder, saveProfile, markRead, realMode: true,
    notificationLoading,notificationError,markingNotifications,markAllNotificationsRead,refreshNotifications:()=>setNotificationRevision(value=>value+1) }}>{children}</Context.Provider>;
}
export function useOrders(surface: Surface = 'orders') {
  return useOrderAdapter(useClientData(), surface);
}
export function useOrderAdapter({ profile, bundles, refreshOrder }: State, surface: Surface = 'orders') {
  const rows = useMemo(() => profile ? bundles.flatMap(bundle => project(bundle, profile, surface)) : [], [profile, bundles, surface]);
  const addInquiry = async (input: ClientInquiryInput, sketches: InquirySketchInput[] = [], key?: string): Promise<ClientInquiryCreated> => {
    const created = sketches.length
      ? await clientPortalApi.createInquiryWithSketches(input, sketches, key!)
      : await clientPortalApi.createInquiry(input, undefined, key);
    await refreshOrder(created.id);
    window.dispatchEvent(new Event('enterflow:client-inquiry-submitted'));
    return created;
  };
  const decideQuotation = async (orderId: string, quotationId: string, input: ClientQuotationDecision) => {
    const result = await clientPortalApi.decideQuotation(orderId, quotationId, input);
    await refreshOrder(orderId);
    return result;
  };
  const submitPurchaseOrder = async (orderId: string, file?: File) => {
    const quotations = bundles.find(bundle => bundle.order.id === orderId)?.quotations;
    const quotation = quotations?.find(quote => quote.isLatestRevision && (quote.decision === 'accepted' || quote.status === 'accepted'));
    if (!file || !quotation) throw new Error('An accepted current quotation and PO document are required.');
    const result = await clientPortalApi.uploadPurchaseOrderDocument(orderId, { file, quotationId: quotation.id });
    await refreshOrder(orderId);
    return result;
  };
  const requestQuotationRevision = async (orderId: string, reason: string) => {
    const quotationId = bundles.find(bundle => bundle.order.id === orderId)?.quotations.find(quote => quote.isLatestRevision)?.id;
    if (!quotationId) throw new Error('Reload the current quotation before requesting a revision.');
    const result = await clientPortalApi.requestQuotationRevision(orderId, { reason, quotationId });
    await refreshOrder(orderId);
    return result;
  };
  const requestCancellation = async (orderId: string, input: { reason: string; termsAcknowledged: boolean }) => {
    if (!input.termsAcknowledged) throw new Error('Acknowledge the cancellation terms before submitting.');
    const result = await clientPortalApi.requestCancellation(orderId, { reason: input.reason, termsAcknowledged: true });
    await refreshOrder(orderId);
    return result;
  };
  const submitPayment = async (orderId: string, invoiceId: string, input: { amount: string | number; method?: string; paymentMethodId?: string; referenceNumber?: string; file: File }) => {
    const result = await clientPortalApi.uploadPaymentProof(orderId, { invoiceId, ...input });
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
export function findReceiptForNotification(..._args: unknown[]): Inquiry['officialReceipt'] | undefined { return undefined; }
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
