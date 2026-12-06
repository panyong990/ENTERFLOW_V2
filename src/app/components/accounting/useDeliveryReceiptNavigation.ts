import {useCallback,useEffect,useRef,useState} from 'react';
import {getAccountingDashboard} from '../../api/accountingDashboard';
import {getAccountingDeliveryPage,getAccountingDeliveryReceipt,type AccountingDeliveryPage,type AccountingDeliveryReceipt} from '../../api/accountingDeliveryReceipts';

export function useDeliveryReceiptNavigation(enabled:boolean,q:string,filter:string,sort:string,expandedId:string|null,readProtected=false,targetId?:string){
  const [fulfillmentCompletedCount,setFulfillmentCompletedCount]=useState<number|null>(null);
  const [dashboardError,setDashboardError]=useState('');
  const [page,setRequestedPage]=useState(1);
  const clampedRequest=useRef<string|null>(null);
  const [data,setData]=useState<AccountingDeliveryPage|null>(null);
  const [loading,setLoading]=useState(enabled),[error,setError]=useState('');
  const [details,setDetails]=useState<Record<string,AccountingDeliveryReceipt>>({});
  const [detailError,setDetailError]=useState(''),[detailLoading,setDetailLoading]=useState(false);
  const detailController=useRef<AbortController|null>(null);
  const detailCache=useRef(new Map<string,{signature:string;fetchedAt:number}>());
  const detailPending=useRef<{id:string;signature:string;promise:Promise<void>}|null>(null);
  const failedDetails=useRef(new Set<string>());
  const latestData=useRef(data);latestData.current=data;
  const forceDetail=useRef(false),deferred=useRef(false),protectedRead=useRef(readProtected);protectedRead.current=readProtected;
  const request=useRef<((force?:boolean)=>Promise<boolean>)|null>(null);
  const setPage=useCallback((next:number)=>{
    clampedRequest.current=null;
    setRequestedPage(next);
  },[]);
  const refresh=useCallback(()=>request.current?.(true)??Promise.resolve(false),[]);
  useEffect(()=>{
    if(!enabled){
      clampedRequest.current=null;
      return;
    }
    const requestKey=JSON.stringify([page,q,filter,sort,targetId]);
    const alreadyLoaded=clampedRequest.current===requestKey;
    clampedRequest.current=null;
    let alive=true,controller:AbortController|null=null,inFlight:Promise<boolean>|null=null,lastEvent=0;
    const load=(force=false):Promise<boolean>=>{
      if(document.visibilityState==='hidden'||!force&&protectedRead.current){deferred.current=true;return Promise.resolve(false);}
      // A mutation must read again after any pre-mutation request finishes.
      if(inFlight)return force?inFlight.then(()=>alive?load():false):inFlight;
      deferred.current=false;
      clearTimeout(timer);
      controller=new AbortController();
      setLoading(true);setError('');
      inFlight=Promise.all([getAccountingDeliveryPage({page,q:q.trim(),filter,sort,deliveryId:targetId},controller.signal),getAccountingDashboard(controller.signal).then(data=>({data,error:''})).catch(()=>({data:null,error:'Fulfillment count is unavailable.'}))]).then(([result,dashboard])=>{
        if(!alive||controller?.signal.aborted)return false;
        const ids=new Set(result.items.map(row=>row.id));
        setDetails(current=>Object.fromEntries(Object.entries(current).filter(([id])=>ids.has(id))));
        for(const id of detailCache.current.keys())if(!ids.has(id)){detailCache.current.delete(id);failedDetails.current.delete(id);}
        setData(result);
        if(dashboard.data)setFulfillmentCompletedCount(dashboard.data.fulfillmentCompletedCount);
        setDashboardError(dashboard.error);
        if(result.page!==page){
          clampedRequest.current=JSON.stringify([result.page,q,filter,sort,targetId]);
          setRequestedPage(result.page);
        }
        return true;
      }).catch(e=>{if(alive&&!controller?.signal.aborted)setError(e instanceof Error?e.message:'Delivery receipts are unavailable.');return false;}).finally(()=>{if(alive){inFlight=null;setLoading(false);}});
      return inFlight;
    };
    request.current=load;
    const timer=alreadyLoaded
      ? undefined
      : setTimeout(()=>void load(),q.trim()?300:0);
    const onFocus=()=>{
      if(document.visibilityState==='hidden'||Date.now()-lastEvent<15_000)return;
      lastEvent=Date.now();void load();
    };
    window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onFocus);
    const maintenance=window.setInterval(onFocus,60_000);
    return()=>{alive=false;clearTimeout(timer);window.clearInterval(maintenance);controller?.abort();request.current=null;window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);};
  },[enabled,page,q,filter,sort,targetId]);
  useEffect(()=>{if(enabled&&!readProtected&&deferred.current)void request.current?.();},[enabled,readProtected]);
  const loadDetail=useCallback((id:string,force=false):Promise<void>=>{
    const signature=JSON.stringify(latestData.current?.items.find(row=>row.id===id));
    const cached=detailCache.current.get(id),age=cached?Date.now()-cached.fetchedAt:Infinity;
    if(!force&&!failedDetails.current.has(id)&&cached?.signature===signature&&age>=0&&age<60_000)return Promise.resolve();
    if(!force&&detailPending.current?.id===id&&detailPending.current.signature===signature&&!detailController.current?.signal.aborted)return detailPending.current.promise;
    detailController.current?.abort();const controller=new AbortController();detailController.current=controller;
    setDetailLoading(true);setDetailError('');
    const promise=(async()=>{try{
      const row=await getAccountingDeliveryReceipt(id,controller.signal);
      if(!controller.signal.aborted){detailCache.current.set(id,{signature,fetchedAt:Date.now()});failedDetails.current.delete(id);setDetails(current=>({...current,[id]:row}));}
    }catch(e){if(!controller.signal.aborted){failedDetails.current.add(id);setDetailError(e instanceof Error?e.message:'Delivery details are unavailable.');}}
    finally{if(!controller.signal.aborted)setDetailLoading(false);if(detailController.current===controller)detailPending.current=null;}
    })();
    detailPending.current={id,signature,promise};return promise;
  },[]);
  useEffect(()=>{
    if(enabled&&expandedId&&data?.items.some(row=>row.id===expandedId)){void loadDetail(expandedId,forceDetail.current);forceDetail.current=false;}
    return()=>detailController.current?.abort();
  },[enabled,expandedId,loadDetail,data]);
  const revalidate=useCallback(async()=>{
    forceDetail.current=true;
    const result=await refresh();
    return result;
  },[refresh]);
  return {data,fulfillmentCompletedCount,dashboardError,items:data?.items.map(row=>row.id===expandedId?(details[row.id]??row):row)??[],page:data?.page??page,setPage,loading,error,refresh:revalidate,detailReady:Boolean(expandedId&&details[expandedId]),detailLoading,detailError,retryDetail:()=>expandedId&&loadDetail(expandedId,true)};
}
