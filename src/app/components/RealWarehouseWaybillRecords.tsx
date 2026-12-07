import {RecordPagination} from "./RecordPagination";
import { WarehouseProductSketches } from "./WarehouseProductSketches";
import { WarehouseReference } from "./WarehouseReference";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {Printer} from 'lucide-react';
import {
  getWarehouseShipment,
  pagePendingWarehouseShipments,
  saveWarehouseWaybill,
  type WarehouseShipment,
} from "../api/warehouseShipments";
import { warehouseWaybillsFromShipment } from "../api/warehouseWaybillAdapter.js";
import { prepareRealWaybill, storedWaybillForPrint, validateWaybillResponse } from "../api/warehouseWaybillPrint.js";
import { WaybillDocument, type WaybillDocumentData } from "./WaybillDocument";
import { WarehouseWaybillVerification,type WarehouseScanTarget } from './WarehouseWaybillVerification';
import {dispatchSummary,dispatchStatus,validDispatchIdentity} from '../api/warehouseDispatch.js';
import { useWarehouseRevalidation } from "./useWarehouseRevalidation";

function dispatchDateRange(filter:string){
  if(filter==='all')return {};
  const now=new Date(),start=new Date(now);start.setDate(start.getDate()-(filter==='7days'?6:filter==='30days'?29:0));
  const key=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return {from:key(start),to:key(now)};
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Unable to load Warehouse records.";
}

export function RealWarehouseWaybillRecords({onScanTargetChange,search='',dateFilter='all',onBusyChange,autoRevalidation=true}:{
  onScanTargetChange?:(target:WarehouseScanTarget|null)=>void;search?:string;dateFilter?:string;onBusyChange?:(value:boolean)=>void;autoRevalidation?:boolean
}={}) {
  const [page,setPage]=useState(1);
  const [total,setTotal]=useState(0);
  const scope=JSON.stringify([search,dateFilter]);
  const [pageScope,setPageScope]=useState(scope);
  const requestedPage=scope===pageScope?page:1;
  const filters={page:requestedPage,q:search,...dispatchDateRange(dateFilter)};
  const queryKey=JSON.stringify(filters);
  const [snapshotKey,setSnapshotKey]=useState('');
  const [shipments, setShipments] = useState<WarehouseShipment[]>([]);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<WarehouseShipment | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const detailRequest = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const epoch = useRef(0);
  const [busy, setBusy] = useState(false);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const [printError, setPrintError] = useState("");
  const [preview, setPreview] = useState<{ shipmentId: string; waybill: ReturnType<typeof storedWaybillForPrint>; document: WaybillDocumentData } | null>(null);
  const [qrReady, setQrReady] = useState(false);
  const [dialogOpened, setDialogOpened] = useState(false);
  const [printNotice, setPrintNotice] = useState("");
  const [itemDetails,setItemDetails]=useState<Record<string,WarehouseShipment>>({});
  const itemDetailsRef=useRef<Record<string,WarehouseShipment>>({});
  const attemptedItemDetails=useRef(new Map<string,{signature:string;at:number;success:boolean}>());
  const [itemsLoading,setItemsLoading]=useState(false);
  const [failedItemIds,setFailedItemIds]=useState<string[]>([]);
  const [detailRetry,setDetailRetry]=useState(0);
  const [verificationNotice,setVerificationNotice]=useState('');
  const verifiedIdsRef=useRef(new Set<string>());
  const detailRef=useRef(detail);
  detailRef.current=detail;

  const revalidation = useWarehouseRevalidation({
    enabled: autoRevalidation,
    scopeKey:queryKey,
    refresh: async (signal, { commit }) => {
      const response = await pagePendingWarehouseShipments(filters, signal);
      const result=response.items;
      if(!Array.isArray(result)||!Number.isSafeInteger(response.total)||response.total<0||response.pageSize!==12||!Number.isInteger(response.page)||response.page<1||response.page>Math.max(1,Math.ceil(response.total/12))||result.length!==Math.min(12,Math.max(0,response.total-(response.page-1)*12)))throw new Error('Invalid shipment page.');
      if (!Array.isArray(result) || result.length > 12 ||
          !result.every(validDispatchIdentity) ||
          new Set(result.map(row => row.id)).size !== result.length) {
        throw new Error('Shipment records could not be confirmed.');
      }

      const missing = result.filter(row => {
        // The paged endpoint returns authoritative persisted lines, including
        // an empty array. Full detail remains an explicit selected-record read.
        if(Array.isArray(row.waybillItems))return false;
        const previous=attemptedItemDetails.current.get(row.id);
        return !previous||previous.signature!==JSON.stringify(row)||Date.now()-previous.at>=(previous.success?60_000:15_000);
      });
      if (missing.length && !signal.aborted) setItemsLoading(true);

      const nextDetails: Record<string, WarehouseShipment> = {};
      const failedIds: string[] = [];
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
        while (next < missing.length && !signal.aborted) {
          const row = missing[next++];
          try {
            const value = await getWarehouseShipment(row.id, signal);
            if (value.id !== row.id || value.jobOrderId !== row.jobOrderId) {
              throw new Error('Shipment detail mismatch.');
            }
            if (!signal.aborted) nextDetails[row.id] = value;
          } catch {
            if (!signal.aborted) failedIds.push(row.id);
          }
        }
      }));

      return commit(() => {
        setTotal(response.total);setPage(response.page);setPageScope(scope);setSnapshotKey(queryKey);
        setShipments(result.filter(row => !verifiedIdsRef.current.has(row.id)));
        const visibleIds=new Set(result.map(row=>row.id));
        const mergedDetails = { ...Object.fromEntries(Object.entries(itemDetailsRef.current).filter(([id])=>visibleIds.has(id))), ...nextDetails };
        itemDetailsRef.current = mergedDetails;
        setItemDetails(mergedDetails);
        for(const id of attemptedItemDetails.current.keys())if(!visibleIds.has(id))attemptedItemDetails.current.delete(id);
        for (const row of missing) attemptedItemDetails.current.set(row.id,{signature:JSON.stringify(row),at:Date.now(),success:Boolean(nextDetails[row.id])});
        const missingIds=new Set(missing.map(row=>row.id));
        const resultIds=new Set(result.map(row=>row.id));
        setFailedItemIds(current=>[
          ...current.filter(id=>resultIds.has(id)&&!missingIds.has(id)),
          ...failedIds
        ]);
        setItemsLoading(false);
        setError("");
        setLoading(false);
        setHasSnapshot(true);
      });
    },
    onError: cause => {
      setError(errorMessage(cause));
      setLoading(false);
      setItemsLoading(false);
    }
  });

  useEffect(() => {
    if (!selectedId && !preview && !busy && !uncertainId) return;
    return revalidation.protection.acquire("waybill-scanner-session");
  }, [busy, preview, revalidation.protection, selectedId, uncertainId]);

  const handleVerified=useCallback((deliveryId:string)=>{
    verifiedIdsRef.current.add(deliveryId);
    setShipments(current=>current.filter(row=>row.id!==deliveryId));
    setSelectedId(current=>current===deliveryId?null:current);
    setVerificationNotice('Waybill successfully verified and moved to Waybill History.');
    void revalidation.request(true);
  },[revalidation.request]);


  useEffect(()=>{onBusyChange?.(busy||loading||detailLoading);return()=>onBusyChange?.(false);},[busy,loading,detailLoading,onBusyChange]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    setPreview(null); setPrintError(""); setPrintNotice(""); setDetailRetry(0);
    if (!selectedId) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError("");
      return () => { if (epoch.current === currentEpoch) epoch.current++; };
    }

    const controller = new AbortController();
    detailRequest.current?.abort();
    detailRequest.current=controller;
    if (detailRef.current?.id !== selectedId) setDetail(null);
    setDetailLoading(true);
    setDetailError("");

    getWarehouseShipment(selectedId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          if (result.id !== selectedId) {
            setDetailError("Shipment response did not match the requested record.");
            return;
          }
          setDetail(result);
          if (uncertainId === selectedId) setUncertainId(null);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setDetailError(errorMessage(cause));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });

    return () => {
      controller.abort();
      if(detailRequest.current===controller)detailRequest.current=null;
      if (epoch.current === currentEpoch) epoch.current++;
    };
  }, [selectedId, detailRetry]);

  const visibleShipments=(snapshotKey===queryKey?shipments:[]).map(row=>Array.isArray(row.waybillItems)?row:detail?.id===row.id?detail:itemDetails[row.id]??row)
    .filter(row=>!verifiedIdsRef.current.has(row.id));
  const selectionVisible=!selectedId||loading||itemsLoading||visibleShipments.some(row=>row.id===selectedId);
  useEffect(()=>{if(!selectionVisible)setSelectedId(null);},[selectionVisible]);
  useEffect(()=>{setSelectedId(null);},[search,dateFilter]);

  const waybills = detail ? warehouseWaybillsFromShipment(detail) : [];

  async function openPreview() {
    if (!detail || busyRef.current || uncertainId) return;
    busyRef.current = true; setBusy(true); setPrintError(""); setPrintNotice("");
    const selected = detail, current = epoch.current;
    let shipment = selected;
    try {
      if (!Array.isArray(selected.waybills)) throw new Error('Refresh the shipment before generating a Waybill.');
      if (selected.waybills.length === 0) {
        try {
          const saved = await saveWarehouseWaybill(selected.id);
          validateWaybillResponse(saved, selected.id);
          shipment = await getWarehouseShipment(selected.id);
          const stored = storedWaybillForPrint(shipment);
          if (shipment.id !== selected.id || stored.waybillId !== saved.id || stored.qrIdentifier !== saved.qrIdentifier || stored.reference !== saved.reference) throw new Error('Waybill read-back did not match. Refresh before retrying.');
          if (current === epoch.current) setDetail(shipment);
        } catch (cause) { if (current === epoch.current) setUncertainId(selected.id); throw cause; }
      }
      const prepared = await prepareRealWaybill(shipment);
      if (current === epoch.current) {
        setQrReady(false); setDialogOpened(false);
        setPreview({ shipmentId: selected.id, ...prepared });
      }
    } catch (cause) { if (current === epoch.current) setPrintError(errorMessage(cause)); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function openPrintDialog() {
    if (!preview || !qrReady || busyRef.current || uncertainId) return;
    try { window.print(); setDialogOpened(true); setPrintNotice('Confirm printed output below only if printing completed. A canceled dialog does not record a print.'); }
    catch { setPrintError('The print dialog could not be opened. No print was recorded.'); }
  }
  async function confirmPrinted() {
    if (!preview || !dialogOpened || !qrReady || busyRef.current || uncertainId) return;
    const selected = preview, current = epoch.current;
    busyRef.current = true; setBusy(true); setPrintError("");
    try {
      const result = await saveWarehouseWaybill(selected.shipmentId, true);
      validateWaybillResponse(result, selected.shipmentId, selected.waybill, true);
      const shipment = await getWarehouseShipment(selected.shipmentId);
      const stored = storedWaybillForPrint(shipment);
      if (shipment.id !== selected.shipmentId || stored.waybillId !== selected.waybill.waybillId || stored.qrIdentifier !== selected.waybill.qrIdentifier || stored.reference !== selected.waybill.reference || !stored.printedAt) throw new Error('Print record could not be confirmed. Refresh before retrying.');
      if (current === epoch.current) { setDetail(shipment); setDialogOpened(false); setPrintNotice('Print confirmation saved. The original QR identifier is unchanged.'); }
    } catch (cause) { if (current === epoch.current) { setUncertainId(selected.shipmentId); setPrintError(errorMessage(cause)); } }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function reconcileUncertain() {
    const shipmentId=uncertainId;
    if(!shipmentId||busyRef.current)return;

    busyRef.current=true;setBusy(true);setDetailError("");
    detailRequest.current?.abort();
    const controller=new AbortController();
    detailRequest.current=controller;
    const current=epoch.current;
    try {
      const latest=await getWarehouseShipment(shipmentId,controller.signal);
      if(latest.id!==shipmentId)throw new Error('Shipment mismatch');
      if(controller.signal.aborted||current!==epoch.current)return;
      setDetail(latest);
      itemDetailsRef.current={...itemDetailsRef.current,[shipmentId]:latest};
      setItemDetails(itemDetailsRef.current);
      setUncertainId(null);
      setPrintError("");
      void revalidation.request(true);
    } catch(cause) {
      if(!controller.signal.aborted&&current===epoch.current)setDetailError(errorMessage(cause));
    } finally {
      if(detailRequest.current===controller)detailRequest.current=null;
      busyRef.current=false;setBusy(false);
    }
  }

  function retryItemDetails() {
    for(const id of failedItemIds)attemptedItemDetails.current.delete(id);
    setFailedItemIds([]);
    void revalidation.request(true);
  }

  return (
    <>
      {verificationNotice&&(
        <p role="status" className="mb-3 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-xs font-semibold text-green-800">
          {verificationNotice}
        </p>
      )}
      {error&&hasSnapshot&&<div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><span>Could not refresh the latest shipment list: {error}</span><button type="button" disabled={busy} onClick={()=>void revalidation.request(true)} className="rounded border border-amber-300 bg-white px-3 py-1.5 font-semibold">Retry</button></div>}
      <div className="bg-white rounded-xl border border-slate-200/70 overflow-hidden" style={{boxShadow:'0 1px 2px rgba(15,23,42,0.04)'}}>
        <table className="w-full" aria-label="Real dispatch shipments" aria-busy={loading||itemsLoading}>
          <thead style={{backgroundColor:'#F4F6F9'}}><tr>
            {['JO No.','Client','Item','Qty','Method','Status'].map(label=><th scope="col" role="columnheader" key={label} className="font-dm text-left px-4 py-3" style={{fontSize:11,fontWeight:600,color:'#64748B',letterSpacing:0.4,textTransform:'uppercase'}}>{label}</th>)}
          </tr></thead>
          <tbody>
            {loading&&!hasSnapshot ? <tr><td colSpan={6} className="px-4 py-6 text-center font-dm" style={{fontSize:12,color:'#94A3B8'}}>Loading authenticated dispatch shipments...</td></tr>
              : error&&!hasSnapshot ? <tr><td colSpan={6} className="px-4 py-6 text-center font-dm"><p role="alert" className="mb-2 text-xs text-red-700">{error}</p><button type="button" disabled={busy} onClick={()=>void revalidation.request(true)} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">Retry shipment list</button></td></tr>
              : shipments.length===0 ? <tr><td colSpan={6} className="px-4 py-6 text-center font-dm" style={{fontSize:12,color:'#94A3B8'}}>No Warehouse delivery records were returned. A completed Production JO alone does not create a shipment or waybill.</td></tr>
              : visibleShipments.length===0 ? <tr><td colSpan={6} className="px-4 py-6 text-center font-dm" style={{fontSize:12,color:'#94A3B8'}}>{itemsLoading?'Loading matching shipment details...':'No matching shipments in available data.'}</td></tr>
              : visibleShipments.map(row=>{
                const expanded=selectedId===row.id,summary=dispatchSummary(row),current=expanded&&detail?.id===row.id;
                const toggle=()=>{if(!busy)setSelectedId(expanded?null:row.id);};
                return <Fragment key={row.id}>
                  <tr data-shipment-id={row.id} onClick={toggle} onKeyDown={event=>{if(event.target!==event.currentTarget)return;if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle();}}}
                    tabIndex={busy?-1:0} aria-expanded={expanded} aria-controls={'dispatch-details-'+row.id}
                    className="border-t border-slate-200/70 hover:bg-slate-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
                    <td className="px-4 py-3 font-dm" style={{fontSize:13,fontWeight:600,color:'#1A2B4A'}}><button type="button" disabled={busy} className="text-left font-dm" style={{fontSize:13,fontWeight:600,lineHeight:1.5}} aria-expanded={expanded} onKeyDown={event=>event.stopPropagation()}>
                      <WarehouseReference value={row.jobOrderReference||'Not available'}/><span className="block font-dm" style={{fontSize:11,color:'#64748B',fontWeight:400}}>Shipment {row.id} · {row.status}</span>
                    </button></td>
                    <td className="px-4 py-3 font-dm" style={{fontSize:13,fontWeight:600,color:'#0F172A'}}>{row.companyName||'Not available'}</td>
                    <td className="px-4 py-3 font-dm" style={{fontSize:13,color:'#475569'}}>{summary.available?summary.item:itemsLoading&&!itemDetails[row.id]?'Loading item details...':'Not available'}</td>
                    <td className="px-4 py-3 font-dm" style={{fontSize:13,color:'#475569'}}>{summary.quantity}</td>
                    <td className="px-4 py-3 font-dm" style={{fontSize:13,color:'#475569'}}>{row.deliveryMethodLabel||'Not available'}</td>
                    <td className="px-4 py-3"><span className="font-dm px-2 py-0.5 rounded-full" style={{fontSize:10,fontWeight:700,backgroundColor:'#FEE2E2',color:'#C8102E'}}>{dispatchStatus(row.status)}</span></td>
                  </tr>
                  {expanded && <tr><td colSpan={6} className="p-0">
                    <section id={'dispatch-details-'+row.id} aria-label={'Waybill for shipment '+row.id} className="border-t border-slate-200/70 px-4 py-3" style={{backgroundColor:'#F8FAFC'}}>
                      {detailLoading&&<p role="status" className="py-3 text-xs text-slate-600">Loading authenticated waybill details...</p>}
                      {detailError&&<p role="alert" className="flex flex-wrap items-center gap-2 py-3 text-xs text-red-700"><span>{detailError}</span><button type="button" disabled={busy} onClick={()=>setDetailRetry(value=>value+1)} className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold">Retry shipment details</button></p>}
                      {current&&!detailLoading&&!detailError&&<>
                        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div><h3 className="font-syne" style={{fontSize:13,fontWeight:700,color:'#1A2B4A',letterSpacing:0.3}}>WAYBILL</h3><p className="font-dm mt-0.5" style={{fontSize:11,color:'#64748B'}}>Shipment document</p></div>
                          <div className="flex min-w-0 flex-wrap items-center justify-end gap-4">
                            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
                              {waybills[0]?.reference&&<span className="font-dm min-w-0 max-w-full break-all sm:max-w-64" style={{fontSize:13,fontWeight:600,color:'#1A2B4A'}}><WarehouseReference value={waybills[0].reference}/></span>}
                              <span title={waybills[0]?.printedAt?`Originally printed: ${waybills[0].printedAt}`:undefined} aria-label="Waybill print status" className="font-dm flex items-center gap-1.5" style={{fontSize:11,fontWeight:600,color:waybills[0]?.printedAt?'#15803D':'#64748B'}}>
                                <span className="w-2 h-2 rounded-full" style={{backgroundColor:waybills[0]?.printedAt?'#16A34A':'#94A3B8'}} />
                                {detail.waybills?.length===0?'Not Generated':waybills.length?(waybills[0].printedAt?'Printed':'Not recorded as printed'):'Record unavailable'}
                              </span>
                            </div>
                            <button type="button" onClick={()=>{void openPreview();}} disabled={busy||Boolean(uncertainId)||!Array.isArray(detail.waybills)} className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-white font-dm hover:opacity-90 disabled:opacity-50" style={{backgroundColor:'#C8102E',fontSize:12,fontWeight:600,letterSpacing:0}}>
                              <Printer size={14} strokeWidth={2.5}/>{busy?'Preparing Waybill...':detail.waybills?.length===0?'Generate & Print Waybill':'Preview / Reprint Waybill'}
                            </button>
                          </div>
                        </div>
                        <WarehouseProductSketches deliveryId={detail.id}/>
                        {detail.salesInvoiceCount && /^[0-9]{1,20}$/.test(detail.salesInvoiceCount) && BigInt(detail.salesInvoiceCount) > 1n && <p role="status" className="mt-2 text-xs text-amber-800">Multiple sales invoices are linked to this purchase order. No single invoice reference is selected for the Waybill.</p>}
                        <WarehouseWaybillVerification key={detail.id} deliveryId={detail.id} onScanTargetChange={onScanTargetChange} onVerified={handleVerified}/>
                      </>}
                      {uncertainId&&<p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-800"><span>The last change must be reconciled. No automatic retry was made.</span><button type="button" disabled={busy} onClick={()=>void reconcileUncertain()} className="rounded border border-amber-300 bg-white px-3 py-1.5 font-semibold">Check shipment status</button></p>}
                      {printError&&<p role="alert" className="mt-2 text-xs text-red-700">{printError}</p>}
                    </section>
                  </td></tr>}
                </Fragment>;
              })}
          </tbody>
        </table>
      </div>
      {itemsLoading&&<p role="status" className="mt-2 text-xs text-slate-500">Loading persisted shipment item details...</p>}
      {!itemsLoading&&(failedItemIds.length>0||visibleShipments.some(row=>!dispatchSummary(row).available))&&<p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500"><span>Some shipment item details are unavailable. Quantities are not estimated.</span>{failedItemIds.length>0&&<button type="button" disabled={busy} onClick={retryItemDetails} className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold">Retry shipment details</button>}</p>}
      <RecordPagination label="pending shipments" page={pageScope===scope?page:1} total={total} pageSize={12} disabled={busy||loading||itemsLoading||Boolean(selectedId)||snapshotKey!==queryKey} onPage={setPage}/>
      {dateFilter!=='all' &&<p className="mt-2 text-xs text-slate-500">Filtered by actual dispatch date, or planned date when not dispatched. Undated shipments are excluded.</p>}
      {preview && (
        <div role="dialog" aria-modal="true" aria-label="Waybill Preview" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/70 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl bg-white shadow-2xl">
            <div className="waybill-preview-actions flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
              <div className="min-w-0"><h3 className="font-syne text-sm font-bold">Waybill Preview</h3><p className="break-all text-xs text-slate-500"><WarehouseReference value={preview.waybill.reference}/></p></div>
              <div className="flex gap-2">
                <button type="button" disabled={!qrReady || busy || Boolean(uncertainId)} onClick={openPrintDialog} className="rounded-md bg-slate-800 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Print Waybill</button>
                <button type="button" disabled={!dialogOpened || !qrReady || busy || Boolean(uncertainId)} onClick={() => { void confirmPrinted(); }} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-50">Confirm printed</button>
                <button type="button" disabled={busy} onClick={() => setPreview(null)} aria-label="Close Waybill preview" className="px-3 text-lg disabled:opacity-50">×</button>
              </div>
              {printNotice && <p role="status" className="w-full text-xs text-slate-600">{printNotice}</p>}
              {printError && <p role="alert" className="w-full text-xs text-red-700">{printError}</p>}
              {uncertainId && <p role="alert" className="flex w-full flex-wrap items-center gap-2 text-xs text-amber-800"><span>Reconcile the uncertain change before another business action.</span><button type="button" disabled={busy} onClick={()=>void reconcileUncertain()} className="rounded border border-amber-300 bg-white px-3 py-1.5 font-semibold">Check shipment status</button></p>}
            </div>
            <div className="overflow-auto bg-slate-100 p-4 md:p-5 print:p-0">
              <WaybillDocument data={preview.document} qrIdentifier={preview.waybill.qrIdentifier} onQrReady={() => setQrReady(true)} onQrError={() => { setQrReady(false); setPrintError('QR image could not be loaded. Printing is blocked.'); }} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
