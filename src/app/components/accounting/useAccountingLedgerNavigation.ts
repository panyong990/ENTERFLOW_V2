import {useEffect,useMemo,useState} from 'react';
import {getAccountingLedgerPage,getAccountingLedgerSummary,type AccountingLedgerQuery,type AccountingLedgerPage,type AccountingLedgerSummary} from '../../api/accounting';

export interface LedgerNavigation {section:'overview'|'downpayment'|'active-cycle'|'fulfillment'|'history';q:string;from:string;to:string;downpaymentStatus:string;cycleStatus:string;downpaymentPage:number;cyclePage:number;fulfillmentPage?:number;historyPage?:number}
function useSection(enabled:boolean,query:AccountingLedgerQuery,version:number){
  const [attempt,setAttempt]=useState(0);
  const key=JSON.stringify([query,enabled]);
  const [state,setState]=useState<{key:string;data:AccountingLedgerPage|null;loading:boolean;error:string}>({key:'',data:null,loading:true,error:''});
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    setState(s=>({key,data:s.key===key?s.data:null,loading:true,error:''}));
    getAccountingLedgerPage(query,controller.signal).then(data=>{
      if(!controller.signal.aborted)setState({key,data,loading:false,error:''});
    }).catch(error=>{if(!controller.signal.aborted)setState(s=>({...s,key,loading:false,error:error instanceof Error?error.message:'Payment section is unavailable.'}));});
    return()=>controller.abort();
  },[key,version,attempt]);
  const current=enabled&&key===state.key;
  return {data:current?state.data:null,loading:enabled&&(!current||state.loading&&!state.data),refreshing:enabled&&current&&state.loading&&!!state.data,error:current?state.error:'',retry:()=>setAttempt(n=>n+1)};
}

export function useAccountingLedgerNavigation(enabled:boolean,options:LedgerNavigation|undefined,version:number){
  const navigation=options??{section:'overview',q:'',from:'',to:'',downpaymentStatus:'ALL',cycleStatus:'ALL',downpaymentPage:1,cyclePage:1};
  const preview=navigation.section==='overview';
  const common={q:navigation.q,from:navigation.from,to:navigation.to};
  const downpayment=useSection(enabled&&(preview||navigation.section==='downpayment'),{...common,section:'downpayment',status:navigation.downpaymentStatus,page:preview?1:navigation.downpaymentPage,pageSize:preview?5:10},version);
  const cycle=useSection(enabled&&(preview||navigation.section==='active-cycle'),{...common,section:'active-cycle',status:navigation.cycleStatus,page:preview?1:navigation.cyclePage,pageSize:preview?5:10},version);
  const fulfillment=useSection(enabled&&(preview||navigation.section==='fulfillment'),{...common,section:'fulfillment',status:'ALL',page:preview?1:navigation.fulfillmentPage??1,pageSize:preview?5:10},version);
  const history=useSection(enabled&&navigation.section==='history',{...common,section:'history',status:'ALL',page:navigation.historyPage??1,pageSize:10},version);
  const [summaryState,setSummary]=useState<{data:AccountingLedgerSummary|null;error:string;loading:boolean}>({data:null,error:'',loading:true});
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    setSummary(s=>({...s,loading:true,error:''}));
    getAccountingLedgerSummary(controller.signal).then(data=>{if(!controller.signal.aborted)setSummary({data,error:'',loading:false});}).catch(error=>{if(!controller.signal.aborted)setSummary(s=>({...s,error:error instanceof Error?error.message:'Ledger totals are unavailable.',loading:false}));});
    return()=>controller.abort();
  },[enabled,version]);
  const snapshot=useMemo(()=>{
    const pages=[downpayment.data,cycle.data,fulfillment.data,history.data].filter((p):p is AccountingLedgerPage=>!!p);
    return {invoices:[...new Map(pages.flatMap(p=>p.items).map(r=>[r.id,r])).values()],payments:[...new Map(pages.flatMap(p=>p.payments).map(r=>[r.id,r])).values()],proofs:[...new Map(pages.flatMap(p=>p.proofs).map(r=>[r.id,r])).values()],proofError:'',summary:summaryState.data,summaryError:summaryState.error};
  },[downpayment.data,cycle.data,fulfillment.data,summaryState.data,summaryState.error,history.data]);
  return {snapshot,loading:history.loading||downpayment.loading||cycle.loading||fulfillment.loading||summaryState.loading&&!summaryState.data,refreshing:history.refreshing||downpayment.refreshing||cycle.refreshing||fulfillment.refreshing||summaryState.loading&&!!summaryState.data,error:history.error||downpayment.error||cycle.error||fulfillment.error,sections:{downpayment,'active-cycle':cycle,fulfillment,history}};
}
