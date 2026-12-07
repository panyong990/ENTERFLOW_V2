import {useEffect,useMemo,useState} from 'react';
import {getAccountingLedgerPage,getAccountingLedgerSummary,type AccountingLedgerQuery,type AccountingLedgerPage,type AccountingLedgerSummary} from '../../api/accounting';

export interface LedgerNavigation {section:'overview'|'downpayment'|'active-cycle'|'history';q:string;from:string;to:string;downpaymentStatus:string;cycleStatus:string;downpaymentPage:number;cyclePage:number;historyPage?:number}
function useSection(enabled:boolean,query:AccountingLedgerQuery,version:number){
  const [attempt,setAttempt]=useState(0);
  const key=JSON.stringify([query,enabled]);
  const [state,setState]=useState<{key:string;data:AccountingLedgerPage|null;version:number;loading:boolean;error:string}>({key:'',data:null,version:-1,loading:true,error:''});
  useEffect(()=>{
    if(!enabled){
      setState(s=>s.key?{key:'',data:null,version:-1,loading:true,error:''}:s);
      return;
    }
    const controller=new AbortController();
    setState(s=>({key,data:s.key===key?s.data:null,version:s.version,loading:true,error:''}));
    getAccountingLedgerPage(query,controller.signal).then(data=>{
      if(!controller.signal.aborted)setState({key,data,version,loading:false,error:''});
    }).catch(error=>{if(!controller.signal.aborted)setState(s=>({...s,key,loading:false,error:error instanceof Error?error.message:'Payment section is unavailable.'}));});
    return()=>controller.abort();
  },[key,version,attempt]);
  const current=enabled&&key===state.key;
  return {data:current?state.data:null,version:state.version,
    ready:current&&state.version===version&&!state.loading&&!state.error&&!!state.data,
    loading:enabled&&(!current||state.loading&&!state.data),
    refreshing:current&&!!state.data&&(state.loading||state.version!==version&&!state.error),
    error:current?state.error:'',retry:()=>{
      setState(s=>({...s,loading:true,error:''}));
      setAttempt(n=>n+1);
    }};
}

export function useAccountingLedgerNavigation(enabled:boolean,options:LedgerNavigation|undefined,version:number){
  const navigation=options??{section:'overview',q:'',from:'',to:'',downpaymentStatus:'ALL',cycleStatus:'ALL',downpaymentPage:1,cyclePage:1};
  const preview=navigation.section==='overview';
  const common={q:navigation.q,from:navigation.from,to:navigation.to};
  const downpayment=useSection(enabled&&(preview||navigation.section==='downpayment'),{...common,section:'downpayment',status:navigation.downpaymentStatus,page:preview?1:navigation.downpaymentPage,pageSize:preview?5:10},version);
  const cycle=useSection(enabled&&(preview||navigation.section==='active-cycle'),{...common,section:'active-cycle',status:navigation.cycleStatus,page:preview?1:navigation.cyclePage,pageSize:preview?5:10},version);
  const history=useSection(enabled&&navigation.section==='history',{...common,section:'history',status:'ALL',page:navigation.historyPage??1,pageSize:10},version);
  const [summaryState,setSummary]=useState<{data:AccountingLedgerSummary|null;error:string;loading:boolean}>({data:null,error:'',loading:true});
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    setSummary(s=>({...s,loading:true,error:''}));
    getAccountingLedgerSummary(controller.signal).then(data=>{if(!controller.signal.aborted)setSummary({data,error:'',loading:false});}).catch(error=>{if(!controller.signal.aborted)setSummary(s=>({...s,error:error instanceof Error?error.message:'Ledger totals are unavailable.',loading:false}));});
    return()=>controller.abort();
  },[enabled,version]);
  const sections={downpayment,'active-cycle':cycle,history};
  const owners = useMemo(()=>{
    const byInvoice=new Map<string,keyof typeof sections>();
    const candidates: (keyof typeof sections)[]=['history','active-cycle','downpayment'];
    candidates.sort((left,right)=>sections[right].version-sections[left].version);
    for(const key of candidates){
      for(const invoice of sections[key].data?.items??[]){
        if(!byInvoice.has(invoice.id))byInvoice.set(invoice.id,key);
      }
    }
    return byInvoice;
  },[downpayment.data,downpayment.version,cycle.data,cycle.version,history.data,history.version]);
  const snapshot=useMemo(()=>{
    const entries=[['downpayment',downpayment.data],['active-cycle',cycle.data],['history',history.data]] as const;
    return {
      invoices:entries.flatMap(([key,page])=>page?.items.filter(row=>owners.get(row.id)===key)??[]),
      payments:entries.flatMap(([key,page])=>page?.payments.filter(row=>owners.get(row.invoiceId)===key)??[]),
      proofs:entries.flatMap(([key,page])=>page?.proofs.filter(row=>owners.get(row.invoiceId)===key)??[]),
      proofError:'',summary:summaryState.data,summaryError:summaryState.error
    };
  },[owners,downpayment.data,cycle.data,history.data,summaryState.data,summaryState.error]);
  return {snapshot,owners,loading:history.loading||downpayment.loading||cycle.loading||summaryState.loading&&!summaryState.data,refreshing:history.refreshing||downpayment.refreshing||cycle.refreshing||summaryState.loading&&!!summaryState.data,error:history.error||downpayment.error||cycle.error,sections};
}
