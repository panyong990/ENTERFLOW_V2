import {useCallback,useEffect,useRef,useState} from 'react';
import {useSession} from '../../store/session';
import {createRevalidationController} from '../../lib/revalidationController.mjs';

// Only read snapshots belong here. Form values and transaction recovery stay
// with their existing owners and are never initialized again by this hook.
export function useSalesReadResource<T>(key:string,enabled:boolean,load:(signal:AbortSignal)=>Promise<T>,{debounceMs=0,automatic=true}={}){
  const session=useSession();
  const scope=JSON.stringify([session.mode,session.role,session.userId,key]);
  const sales=automatic&&session.mode==='real'&&session.role==='sales';
  const latest=useRef(load);latest.current=load;
  const [state,setState]=useState<{scope:string;data:T|null;loading:boolean;error:string}>({scope:'',data:null,loading:enabled,error:''});
  const instance=useRef<ReturnType<typeof createRevalidationController>|null>(null);
  const refresh=useCallback(()=>instance.current?.request({force:true})??Promise.resolve(false),[]);
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    const controller=createRevalidationController({
      minIntervalMs:15_000,
      isVisible:()=>!sales||document.visibilityState!=='hidden',
      refresh:async(signal,context)=>{
        setState(current=>({scope,data:current.scope===scope?current.data:null,loading:true,error:''}));
        try{
          const data=await latest.current(signal);
          return context.commit(()=>setState({scope,data,loading:false,error:''}));
        }catch(cause){
          context.commit(()=>setState(current=>({...current,error:cause instanceof Error?cause.message:'Sales records are unavailable.'})));
          return false;
        }finally{
          if(active&&!signal.aborted)setState(current=>current.scope===scope?{...current,loading:false}:current);
        }
      },
    });
    instance.current=controller;
    const initial=window.setTimeout(()=>void controller.request({force:true}),debounceMs);
    const update=()=>{window.clearTimeout(initial);if(controller.pending)void controller.resume();else void controller.request();};
    const changed=()=>{window.clearTimeout(initial);void controller.request({force:true});};
    const timer=sales?window.setInterval(update,60_000):undefined;
    if(sales){window.addEventListener('focus',update);document.addEventListener('visibilitychange',update);window.addEventListener('enterflow:sales-changed',changed);window.addEventListener('enterflow:client-inquiry-submitted',changed);}
    return()=>{
      active=false;window.clearTimeout(initial);window.clearInterval(timer);controller.dispose();
      if(instance.current===controller)instance.current=null;
      if(sales){window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);window.removeEventListener('enterflow:sales-changed',changed);window.removeEventListener('enterflow:client-inquiry-submitted',changed);}
    };
  },[scope,enabled,sales,debounceMs]);
  const current=enabled&&state.scope===scope;
  const data=current?state.data:null;
  return {data,error:current?state.error:'',loading:enabled&&(!current||state.loading&&data===null),refreshing:enabled&&current&&state.loading&&data!==null,refresh};
}
