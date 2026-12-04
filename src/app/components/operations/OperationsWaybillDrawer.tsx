import {useEffect,useRef,useState} from 'react';
import {X,Eye} from 'lucide-react';
import {api} from '../../api/client';
import {getOperationsWaybill,type OperationsWaybillRecord,operationsShipmentQuantity} from '../../api/operationsWaybills';
import {WaybillDocument,type WaybillDocumentData} from '../WaybillDocument';
import {prepareRealWaybill} from '../../api/warehouseWaybillPrint.js';
import {createPortal} from 'react-dom';

export const monitoringDate=(v:string|null)=>v?new Date(v).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}):'Not recorded';
export function OperationsWaybillDrawer({id,version,onClose}:{id:string;version:number;onClose:()=>void}) {
  const requests=useRef<AbortController|null>(null);
  const[data,setData]=useState<OperationsWaybillRecord|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  const[document,setDocument]=useState<WaybillDocumentData|null>(null),[documentError,setDocumentError]=useState(false),[documentLoading,setDocumentLoading]=useState(false);
  const [modalOpen,setModalOpen]=useState(false);
  const previewRequest=useRef<AbortController|null>(null);
  const previewButton=useRef<HTMLButtonElement|null>(null);
  const modalCloseButton=useRef<HTMLButtonElement|null>(null);

  function closeWaybill(){
    previewRequest.current?.abort();
    previewRequest.current=null;
    setModalOpen(false);
    setDocument(null);
    setDocumentError(false);
    setDocumentLoading(false);
    previewButton.current?.focus();
  }

  useEffect(()=>{const c=new AbortController();requests.current=c;setData(null);setError(false);
    getOperationsWaybill(id,c.signal).then(r=>{if(!c.signal.aborted)setData(r);}).catch(()=>{if(!c.signal.aborted)setError(true);});return()=>c.abort();
  },[id,version,retry]);

  useEffect(()=>{
    setModalOpen(false);
    setDocument(null);
    setDocumentError(false);
    setDocumentLoading(false);
    return ()=>previewRequest.current?.abort();
  },[id]);

  useEffect(()=>{
    if(modalOpen)modalCloseButton.current?.focus();
  },[modalOpen]);
  useEffect(()=>{const previous=window.document.activeElement as HTMLElement|null;
    const key=(e:KeyboardEvent)=>{
      if(e.key!=='Escape')return;
      e.preventDefault();
      if(modalOpen)closeWaybill();
      else onClose();
    };window.document.addEventListener('keydown',key);
    return()=>{window.document.removeEventListener('keydown',key);previous?.focus();};},[onClose,modalOpen]);
  async function viewWaybill(){
    previewRequest.current?.abort();

    const c=new AbortController();
    previewRequest.current=c;

    setModalOpen(true);
    setDocument(null);
    setDocumentLoading(true);
    setDocumentError(false);

    try{
      const shipment=await api(
        `/api/operations/waybills/${id}/waybill`,
        {signal:c.signal}
      );

      const prepared=await prepareRealWaybill(shipment);

      if(!c.signal.aborted)setDocument(prepared.document);
    }catch{
      if(!c.signal.aborted)setDocumentError(true);
    }finally{
      if(!c.signal.aborted)setDocumentLoading(false);
    }
  }

  return <div className="fixed inset-0 z-50">
    <button className="absolute inset-0 bg-slate-900/40" aria-label="Close waybill details" onClick={onClose}/>
    <aside role="dialog" aria-modal="true" aria-label="Waybill details" className="absolute right-0 top-0 h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-6 py-4"><div><h2 className="font-syne text-lg font-bold text-slate-900">Waybill Details</h2><p className="text-xs text-slate-500">Read-only monitoring</p></div><button autoFocus aria-label="Close drawer" onClick={onClose}><X size={20}/></button></header>
      <div className="space-y-5 p-6">
        {!data&&!error&&<p role="status">Loading waybill details...</p>}
        {error&&<p role="alert">Waybill details are unavailable. <button onClick={()=>setRetry(v=>v+1)} className="ml-2 rounded border px-3 py-1">Retry details</button></p>}
        {data&&<><dl className="grid grid-cols-2 gap-4 text-sm">{[['JO No.',data.jo],['Waybill No.',data.waybill??'Not created'],['Client',data.client],['Delivery Method',data.method],['Stage',data.jobStatus==='ready_for_dispatch'?'Ready for Dispatch':data.jobStatus],['Shipment status',data.shipmentStatus],['Purchase Order',data.po],['Contact',data.contact??'Not recorded'],['Processed',monitoringDate(data.processedAt)],['Processed by',data.processedBy??'Not recorded']].map(([label,value])=><div key={label}><dt className="text-xs font-semibold uppercase text-slate-400">{label}</dt><dd className="mt-1 text-slate-900">{value}</dd></div>)}</dl>
          <table className="w-full text-sm"><thead><tr><th className="p-2 text-left">Product</th><th className="p-2 text-left">Item Code</th><th className="p-2 text-left">Enter-Fil PN</th><th className="p-2 text-right">Qty</th></tr></thead><tbody>{data.items.map((item,i)=><tr key={`${item.itemId}:${i}`} className="border-t"><td className="p-2">{item.name}</td><td className="p-2">{item.itemCode??'Not recorded'}</td><td className="p-2">{item.enterFilPN??'Not recorded'}</td><td className="p-2 text-right">{item.quantity}</td></tr>)}</tbody></table>
          <p className="text-sm text-slate-500">Shipment quantity: {operationsShipmentQuantity(data.items)}</p>

          {data.waybillId&&(
            <button
              ref={previewButton}
              type="button"
              className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-slate-50"
              onClick={()=>void viewWaybill()}
            >
              <Eye size={14}/>View waybill
            </button>
          )}
        </>}
      </div>
    </aside>

    {modalOpen&&createPortal(
      <div
        className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 p-4"
        onClick={closeWaybill}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Waybill document"
          className="flex w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
          style={{maxHeight:"95vh"}}
          onClick={event=>event.stopPropagation()}
        >
          <header className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
            <div>
              <h2 className="font-syne text-base font-bold text-slate-900">
                Waybill {data?.waybill?" - "+data.waybill:""}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Read-only document
              </p>
            </div>

            <button
              ref={modalCloseButton}
              type="button"
              aria-label="Close waybill document"
              onClick={closeWaybill}
              className="rounded-md p-2 hover:bg-slate-100"
            >
              <X size={18}/>
            </button>
          </header>

          <div className="min-h-0 overflow-auto bg-slate-50 p-6">
            {documentLoading?(
              <p role="status" className="py-10 text-center text-sm text-slate-500">
                Loading waybill document...
              </p>
            ):documentError?(
              <div role="alert" className="py-8 text-center text-sm text-slate-600">
                Waybill document is unavailable.
                <button
                  type="button"
                  onClick={()=>void viewWaybill()}
                  className="mx-auto mt-3 block rounded border px-4 py-2"
                >
                  Retry document
                </button>
              </div>
            ):document?(
              <div className="mx-auto w-fit max-w-full overflow-auto bg-white shadow-sm">
                <WaybillDocument data={document}/>
              </div>
            ):null}
          </div>
        </div>
      </div>,
      window.document.body
    )}
  </div>;
}
