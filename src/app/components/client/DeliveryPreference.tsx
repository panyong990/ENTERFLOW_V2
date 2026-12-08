import {useEffect,useState} from 'react';
import {getReferenceData} from '../../api/referenceData';
import {useClientData} from './data';

const supported=['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'];
export function DeliveryPreference({readOnly=false,value,onChange,disabled=false}:{readOnly?:boolean;value?:string;onChange?:(value:string)=>void;disabled?:boolean}){
 const{profile}=useClientData();
 const[methods,setMethods]=useState<{id:string;name:string}[]>([]),[error,setError]=useState('');
 const selected=value??profile?.preferredDeliveryMethodId??'';
 useEffect(()=>{const c=new AbortController();getReferenceData(c.signal).then(result=>{
  if(!Array.isArray(result.deliveryMethods)||!result.deliveryMethods.every(m=>typeof m.id==='string'&&/^[1-9]\d{0,19}$/.test(m.id)&&supported.includes(m.name))||new Set(result.deliveryMethods.map(m=>m.id)).size!==result.deliveryMethods.length)throw Error('Delivery choices could not be verified.');
  if(!c.signal.aborted)setMethods(result.deliveryMethods);
 }).catch(()=>{if(!c.signal.aborted)setError('Delivery choices could not be loaded. Reopen this page to retry.');});return()=>c.abort();},[]);
 const recorded=methods.find(m=>m.id===profile?.preferredDeliveryMethodId);
 if(readOnly)return <p className="font-dm text-xs text-slate-600">Company delivery preference: {recorded?.name??(profile?.preferredDeliveryMethodId?'Recorded method unavailable':'No preference recorded')}. Confirm the eligible delivery method for this new transaction; existing documents are unchanged.</p>;
 return <div className="flex flex-col gap-3 font-dm text-sm">
  <label>Preferred Delivery Method<select aria-label="Preferred Delivery Method" value={selected} disabled={disabled||!profile||!methods.length} onChange={e=>onChange?.(e.target.value)} className="ml-2 rounded border p-2">
   <option value="">No preference</option>{selected&&!methods.some(m=>m.id===selected)&&<option value={selected} disabled>Recorded method unavailable</option>}{methods.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
  </select></label>
  <p>Applies to future transactions for your company. You may confirm a different eligible delivery method for each transaction. Existing quotations, purchase orders, invoices and shipments remain unchanged.</p>
  <p>Pick-up contacts and notification opt-outs remain unavailable.</p>
  {error&&<p role="alert">{error}</p>}
 </div>;
}
