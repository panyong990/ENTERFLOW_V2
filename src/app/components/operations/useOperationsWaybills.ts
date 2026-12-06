import {useCallback,useEffect,useRef,useState} from 'react';
import { useSession } from '../../store/session';
import { listOperationsWaybills,type OperationsWaybillPage,type OperationsWaybillFilters } from '../../api/operationsWaybills';
import { useWarehouseRevalidation } from '../useWarehouseRevalidation';
export function useOperationsWaybills(filters:OperationsWaybillFilters) {
  const {mode,role,userId}=useSession();
  const enabled=mode==='real'&&role==='operations';
  const key=JSON.stringify([enabled,userId,role,filters]);
  const[state,setState]=useState<{key:string;data:OperationsWaybillPage|null;error:boolean}>({key:'',data:null,error:false});
  const requestStarted=useRef("");
  const revalidation=useWarehouseRevalidation({
    enabled,
    scopeKey:key,
    initialRequest:false,
    refresh:async(signal,{commit})=>{
      requestStarted.current=key;
      const data=await listOperationsWaybills(filters,signal);
      return commit(()=>setState({key,data,error:false}));
    },
    onError:()=>setState(previous=>({
      key,
      data:previous.key===key?previous.data:null,
      error:true
    }))
  });
  useEffect(()=>{
    if(!enabled)return;
    const timer=window.setTimeout(()=>{
      if(requestStarted.current!==key)void revalidation.request(true);
    },180);
    return()=>window.clearTimeout(timer);
  },[enabled,key,revalidation.request]);
  const refresh=useCallback(()=>void revalidation.request(true),[revalidation.request]);
  return{data:enabled&&state.key===key?state.data:null,loading:enabled&&state.key!==key,error:enabled&&state.key===key&&state.error,refresh};
}
