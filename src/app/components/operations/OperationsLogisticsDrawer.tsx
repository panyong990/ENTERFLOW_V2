import {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,Eye} from 'lucide-react';
import {api} from '../../api/client';
import {getOperationsShipment,type OperationsShipmentDetail,type OperationsShipmentDocument} from '../../api/operationsLogistics';
import {WaybillDocument,type WaybillDocumentData} from '../WaybillDocument';
import {prepareRealWaybill} from '../../api/warehouseWaybillPrint.js';
import {SecureDocumentPreview} from '../SecureDocumentPreview';
import {shipmentStatus} from '../RealLogisticsShipments';

export const logisticsTime=(value:string|null)=>value?new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}):'Not recorded';
export function OperationsLogisticsDrawer({id,onClose}:{id:string;onClose:()=>void}){
  const[data,setData]=useState<OperationsShipmentDetail|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  const[modal,setModal]=useState<{kind:'waybill'|'file';title:string;file?:OperationsShipmentDocument}|null>(null);
  const[waybill,setWaybill]=useState<WaybillDocumentData|null>(null),[documentError,setDocumentError]=useState(false),[documentRetry,setDocumentRetry]=useState(0);
  const[documentLoading,setDocumentLoading]=useState(false);const preview=useRef<AbortController|null>(null),opener=useRef<HTMLElement|null>(null),closeModalButton=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{const c=new AbortController();setData(null);setError(false);getOperationsShipment(id,c.signal).then(r=>{if(!c.signal.aborted)setData(r);}).catch(()=>{if(!c.signal.aborted)setError(true);});return()=>c.abort();},[id,retry]);
  const closeModal=useCallback(()=>{preview.current?.abort();setModal(null);setWaybill(null);setDocumentError(false);opener.current?.focus();},[]);
  useEffect(()=>()=>preview.current?.abort(),[]);
  useEffect(()=>{if(modal)closeModalButton.current?.focus();},[modal]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();modal?closeModal():onClose();}};document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);},[modal,onClose,closeModal]);
  async function showWaybill(){
    opener.current=document.activeElement as HTMLElement;preview.current?.abort();const c=new AbortController();preview.current=c;
    setModal({kind:'waybill',title:'Waybill'});setWaybill(null);setDocumentError(false);setDocumentLoading(true);
    try{const shipment=await api(`/api/operations/logistics/${id}/waybill`,{signal:c.signal});const result=await prepareRealWaybill(shipment);if(!c.signal.aborted)setWaybill(result.document);}
    catch{if(!c.signal.aborted)setDocumentError(true);}finally{if(!c.signal.aborted)setDocumentLoading(false);}
  }
  function showFile(file:OperationsShipmentDocument){opener.current=document.activeElement as HTMLElement;setDocumentError(false);setDocumentRetry(0);setModal({kind:'file',title:file.kind==='receipt'?'Delivery Receipt':'Signed Delivery Receipt',file});}
  const fileError=useCallback(()=>setDocumentError(true),[]);
  const field=(label:string,value:string|null)=><div key={label}><dt className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-1 break-words text-sm text-slate-900">{value||'Not recorded'}</dd></div>;
  return <div className="fixed inset-0 z-50"><button className="absolute inset-0 bg-slate-900/40" aria-label="Close delivery details" onClick={onClose}/>
    <aside role="dialog" aria-modal="true" aria-label="Delivery details" className="absolute right-0 top-0 h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-6 py-4"><div><h2 className="font-syne text-lg font-bold text-[#1A2B4A]">Delivery Details</h2><p className="mt-1 text-xs text-slate-500">Read-only monitoring</p></div><button autoFocus aria-label="Close drawer" onClick={onClose}><X size={20}/></button></header>
      <div className="space-y-5 p-6">{!data&&!error&&<p role="status">Loading shipment details...</p>}{error&&<p role="alert">Shipment details are unavailable. <button onClick={()=>setRetry(v=>v+1)} className="ml-2 rounded border px-3 py-1">Retry details</button></p>}
      {data&&<><dl className="grid grid-cols-2 gap-4">{[['JO Number',data.jo],['Waybill Number',data.waybill],['PO Number',data.po],['Invoice reference',data.invoiceReferences.map(r=>r.reference).join(', ')||null],['Client',data.client],['Delivery Method',data.method],['Current Status',shipmentStatus(data).label],['Delivery Address',data.deliveryAddress],['Driver',data.driverName],['Driver contact',data.driverPhone],['Vehicle',data.vehiclePlate],['Tracking link',data.trackingLink],['Received by',data.receivedBy],['Handed over',logisticsTime(data.handedOffAt)],['Dispatch date',data.dispatchDate],['Dispatched by',data.dispatchedBy],['Completion',data.completedAt?logisticsTime(data.completedAt):data.completionDate],['Completed by',data.completedBy]].map(([l,v])=>field(l,v))}</dl>
        <section><h3 className="font-syne mb-3 text-sm font-bold">Shipment items</h3><table className="w-full text-xs"><thead><tr><th className="p-2 text-left">Product / Item</th><th className="p-2 text-left">Item Code</th><th className="p-2 text-left">Enter-Fil PN</th><th className="p-2 text-right">Qty</th></tr></thead><tbody>{data.items.map((i,index)=><tr key={`${i.itemId}:${index}`} className="border-t"><td className="p-2">{i.name}</td><td className="p-2">{i.itemCode??'Not recorded'}</td><td className="p-2">{i.enterFilPN??'Not recorded'}</td><td className="p-2 text-right">{i.quantity}</td></tr>)}</tbody></table><p className="mt-2 text-xs text-slate-500">Allocated shipment quantity: {data.quantity??'Unavailable'}</p></section>
        <section><h3 className="font-syne mb-3 text-sm font-bold">Shipment history</h3>{data.events.length?<ol className="space-y-2">{data.events.map(e=><li key={e.id} className="rounded border p-3 text-xs text-slate-600"><strong>{e.action.replace(/^delivery\./,'').replaceAll('_',' ')}</strong>{e.status?` · ${shipmentStatus({status:e.status}).label}`:''}<div>{logisticsTime(e.occurredAt)} · {e.employee??'Employee not recorded'}</div></li>)}</ol>:<p className="text-xs text-slate-400">No recorded shipment events.</p>}</section>
        <section><h3 className="font-syne mb-3 text-sm font-bold">Documents</h3><div className="flex flex-wrap gap-2">{data.waybillId?<button className="inline-flex items-center gap-2 rounded border px-3 py-2 text-xs" onClick={()=>void showWaybill()}><Eye size={14}/>View waybill</button>:<p className="text-xs text-slate-400">Waybill unavailable.</p>}
          {(['receipt','signed-receipt'] as const).map(kind=>{const docs=data.documents.filter(d=>d.kind===kind),label=kind==='receipt'?'Delivery Receipt':'signed Delivery Receipt';return docs.length?docs.map((d,i)=>d.available&&d.id?<button key={`${kind}:${d.id}:${i}`} className="rounded border px-3 py-2 text-xs" onClick={()=>showFile(d)}>View {label}</button>:<p key={`${kind}:${i}`} className="text-xs text-slate-400">{label} unavailable.</p>):<p key={kind} className="text-xs text-slate-400">{label} unavailable.</p>;})}
        </div></section>
      </>}
      </div>
    </aside>
    {modal&&createPortal(<div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 p-4" onClick={closeModal}><section role="dialog" aria-modal="true" aria-label={`${modal.title} document`} className="grid grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl bg-white shadow-2xl" style={{width:"min(1100px, calc(100vw - 32px))",height:"92vh",maxHeight:"calc(100vh - 32px)"}} onClick={e=>e.stopPropagation()}>
      <header className="flex items-center justify-between border-b px-6 py-4"><div><h2 className="font-syne font-bold">{modal.title}</h2><p className="mt-1 text-xs text-slate-500">Read-only document</p></div><button ref={closeModalButton} aria-label="Close document modal" onClick={closeModal}><X size={20}/></button></header>
      <div className="min-h-0 overflow-auto bg-slate-50 p-3">{modal.kind==='waybill'?documentLoading?<p role="status">Loading waybill document...</p>:documentError?<p role="alert">Waybill document is unavailable. <button onClick={()=>void showWaybill()} className="ml-2 rounded border px-3 py-1">Retry document</button></p>:waybill?<div className="mx-auto max-w-[700px] bg-white"><WaybillDocument data={waybill}/></div>:null:<>
        {documentError&&<button className="mb-3 rounded border px-3 py-1 text-sm" onClick={()=>{setDocumentError(false);setDocumentRetry(v=>v+1);}}>Retry document</button>}
        <SecureDocumentPreview viewOnly key={`${modal.file?.id}:${documentRetry}`} path={`/api/operations/logistics/${id}/files/${modal.file?.id}`} label={modal.file?.filename??modal.title} onError={fileError}/></>}
      </div>
    </section></div>,document.body)}
  </div>;
}
