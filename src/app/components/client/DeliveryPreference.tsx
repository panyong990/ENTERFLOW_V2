import {useEffect,useRef,useState} from 'react';
import {getReferenceData} from '../../api/referenceData';
import {useClientData} from './data';

const supported=['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'];
export function DeliveryPreference({readOnly=false}:{readOnly?:boolean}){
 const{profile,saveProfile}=useClientData();
 const[methods,setMethods]=useState<{id:string;name:string}[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const[selected,setSelected]=useState(profile?.preferredDeliveryMethodId??''),[busy,setBusy]=useState(false);
 const dirty=useRef(false),lock=useRef(false);
 useEffect(()=>{if(!dirty.current)setSelected(profile?.preferredDeliveryMethodId??'');},[profile]);
 useEffect(()=>{const c=new AbortController();getReferenceData(c.signal).then(result=>{
  if(!Array.isArray(result.deliveryMethods)||!result.deliveryMethods.every(m=>typeof m.id==='string'&&/^[1-9]\d{0,19}$/.test(m.id)&&supported.includes(m.name))||new Set(result.deliveryMethods.map(m=>m.id)).size!==result.deliveryMethods.length)throw Error('Delivery choices could not be verified.');
  if(!c.signal.aborted)setMethods(result.deliveryMethods);
 }).catch(()=>{if(!c.signal.aborted)setError('Delivery choices could not be loaded. Reopen this page to retry.');});return()=>c.abort();},[]);
 const recorded=methods.find(m=>m.id===profile?.preferredDeliveryMethodId);
 if(readOnly)return <p className="font-dm text-xs text-slate-600">Company delivery preference: {recorded?.name??(profile?.preferredDeliveryMethodId?'Recorded method unavailable':'No preference recorded')}. Confirm the eligible delivery method for this new transaction; existing documents are unchanged.</p>;
 const save=async()=>{if(lock.current||!profile)return;lock.current=true;setBusy(true);setError('');setNotice('');try{
  const expected=selected||null;const confirmed=await saveProfile({preferredDeliveryMethodId:expected});
  if(confirmed.preferredDeliveryMethodId!==expected)throw Error('Delivery preference could not be confirmed. Reload before retrying.');
  dirty.current=false;setSelected(confirmed.preferredDeliveryMethodId??'');setNotice('Delivery preference saved for future transactions.');
 }catch(cause){setError(cause instanceof Error?cause.message:'Delivery preference could not be saved.');}finally{lock.current=false;setBusy(false);}};
 return <div className="flex flex-col gap-3 font-dm text-sm">
  <label>Preferred Delivery Method<select aria-label="Preferred Delivery Method" value={selected} disabled={busy||!profile||!methods.length} onChange={e=>{dirty.current=true;setSelected(e.target.value);setNotice('');}} className="ml-2 rounded border p-2">
   <option value="">No preference</option>{selected&&!methods.some(m=>m.id===selected)&&<option value={selected} disabled>Recorded method unavailable</option>}{methods.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
  </select></label>
  <p>Applies to future transactions for your company. You may confirm a different eligible delivery method for each transaction. Existing quotations, purchase orders, invoices and shipments remain unchanged.</p>
  <p>Pick-up contacts and notification opt-outs remain unavailable.</p>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <button type="button" disabled={busy||!profile||!methods.length||!dirty.current||selected===(profile.preferredDeliveryMethodId??'')} onClick={()=>void save()} className="rounded bg-[#C8102E] p-2 text-white disabled:opacity-50">{busy?'Saving preference...':'Save Delivery Preference'}</button>
 </div>;
}
