import { useCallback,useEffect,useState } from 'react';
import { useSession } from '../../store/session';
import { listOperationsWaybills,type OperationsWaybillPage,type OperationsWaybillFilters } from '../../api/operationsWaybills';
export function useOperationsWaybills(filters:OperationsWaybillFilters) {
  const {mode,role,userId}=useSession();
  const enabled=mode==='real'&&role==='operations';
  const [version,setVersion]=useState(0);
  const refresh=useCallback(()=>setVersion(v=>v+1),[]);
  const key=JSON.stringify([enabled,userId,role,filters,version]);
  const[state,setState]=useState<{key:string;data:OperationsWaybillPage|null;error:boolean}>({key:'',data:null,error:false});
  useEffect(()=>{
    if(!enabled)return;
    const c=new AbortController();
    const timer=window.setTimeout(()=>{
      listOperationsWaybills(filters,c.signal).then(data=>{if(!c.signal.aborted)setState({key,data,error:false});})
        .catch(()=>{if(!c.signal.aborted)setState({key,data:null,error:true});});
    },180);
    return()=>{window.clearTimeout(timer);c.abort();};
  },[key]);
  useEffect(()=>{
    if(!enabled)return;
    let timer:number|undefined;
    let last=0;
    const wake=()=>{if(document.visibilityState==='hidden'||Date.now()-last<500)return;window.clearTimeout(timer);timer=window.setTimeout(()=>{last=Date.now();refresh();},80);};
    window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
    return()=>{window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);window.clearTimeout(timer);};
  },[enabled,refresh]);
  return{data:enabled&&state.key===key?state.data:null,loading:enabled&&state.key!==key,error:enabled&&state.key===key&&state.error,refresh,version};
}
