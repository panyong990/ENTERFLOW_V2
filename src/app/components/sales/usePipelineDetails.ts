import {useCallback,useEffect,useRef,useState} from "react";
import {ApiError} from "../../api/client";
import {getSalesOrder,mapSalesOrder} from "../../api/salesOrders.js";
import {useSession} from "../../store/session";
import {createPipelineDetailReader} from "./pipelineDetailReader.mjs";
import type {SalesOrderDetail,SalesOrderRow} from "../useSalesOrders";

type Details={scope:string;records:Record<string,SalesOrderDetail>;errors:Record<string,string>;loading:boolean};
export function usePipelineDetails(rows:SalesOrderRow[]|undefined,enabled:boolean){
  const session=useSession();
  const scope=JSON.stringify([session.mode,session.role,session.userId]);
  const [state,setState]=useState<Details>({scope,records:{},errors:{},loading:false});
  const reader=useRef<ReturnType<typeof createPipelineDetailReader>|null>(null);
  const latest=useRef(rows);latest.current=rows;
  const revision=useRef(0);
  const refreshOrder=useCallback((id:string)=>reader.current?.refreshOrder(id)??Promise.resolve(false),[]);
  useEffect(()=>{
    if(!enabled)return;
    const instance=createPipelineDetailReader({
      load:async(id:string,signal:AbortSignal)=>mapSalesOrder(await getSalesOrder(id,signal)) as SalesOrderDetail,
      apply:(id:string,detail:SalesOrderDetail)=>setState(current=>{
        const errors={...current.errors};delete errors[id];
        return {...current,errors,records:{...current.records,[id]:detail}};
      }),
      onError:(id:string,cause:unknown)=>{
        const requestId=cause instanceof ApiError?cause.requestId:undefined;
        setState(current=>({...current,errors:{...current.errors,[id]:`Order details could not be updated.${requestId?` Request ${requestId}.`:""}`}}));
      },
    });
    reader.current=instance;setState({scope,records:{},errors:{},loading:false});
    return()=>{++revision.current;instance.dispose();if(reader.current===instance)reader.current=null;};
  },[scope,enabled]);
  useEffect(()=>{
    if(!enabled||!rows)return;
    let active=true,lastRequested=0;
    const update=()=>{
      const token=++revision.current;
      const ids=new Set((latest.current??[]).map(row=>row.id));
      setState(current=>({...current,loading:true,records:Object.fromEntries(Object.entries(current.records).filter(([id])=>ids.has(id))),errors:Object.fromEntries(Object.entries(current.errors).filter(([id])=>ids.has(id)))}));
      void reader.current?.updateRows(latest.current??[]).then(()=>{
        if(active&&token===revision.current)setState(current=>({...current,loading:false}));
      });
    };
    update();
    const background=()=>{
      if(document.visibilityState==='hidden'||Date.now()-lastRequested<3000)return;
      lastRequested=Date.now();update();
    };
    const timer=window.setInterval(background,60_000);
    window.addEventListener('focus',background);document.addEventListener('visibilitychange',background);
    return()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',background);document.removeEventListener('visibilitychange',background);};
  },[rows,enabled,scope]);
  return {...(state.scope===scope?state:{records:{},errors:{},loading:enabled}),refreshOrder};
}
