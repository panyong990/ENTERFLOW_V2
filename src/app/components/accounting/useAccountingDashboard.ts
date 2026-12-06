import { useCallback, useEffect, useRef, useState } from 'react';
import { getAccountingDashboard, type AccountingDashboardData } from '../../api/accountingDashboard';
import {createRevalidationController} from '../../lib/revalidationController.mjs';
import {useSession} from '../../store/session';

export function useAccountingDashboard(enabled: boolean) {
  const session=useSession();
  const scope=JSON.stringify([session.mode,session.role,session.userId]);
  const dataScope=useRef(scope);
  const [data, setData] = useState<AccountingDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const reader=useRef<ReturnType<typeof createRevalidationController>|null>(null);
  const refresh = useCallback(() => reader.current?.request({force:true}), []);
  useEffect(() => {
    if (!enabled) { setData(null); setLoading(false); setError(false); return; }
    let active=true;
    setData(null);setLoading(true);setError(false);
    const controller=createRevalidationController({
      minIntervalMs:15_000,
      isVisible:()=>document.visibilityState!=='hidden',
      refresh:async(signal,context)=>{
        setLoading(true);setError(false);
        try {const result=await getAccountingDashboard(signal);return context.commit(()=>{dataScope.current=scope;setData(result);});}
        catch {context.commit(()=>setError(true));return false;}
        finally {if(active&&!signal.aborted)setLoading(false);}
      },
    });
    reader.current=controller;
    const update=()=>{if(controller.pending)void controller.resume();else void controller.request();};
    void controller.request({force:true});
    const timer=window.setInterval(update,60_000);
    window.addEventListener('focus',update);document.addEventListener('visibilitychange',update);
    return ()=>{active=false;controller.dispose();window.clearInterval(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);if(reader.current===controller)reader.current=null;};
  }, [enabled,scope]);
  const snapshot=enabled&&dataScope.current===scope?data:null;
  return { data:snapshot, loading:enabled&&loading&&!snapshot, refreshing:enabled&&loading&&!!snapshot, error:enabled&&error, refresh };
}
export type AccountingDashboardState = ReturnType<typeof useAccountingDashboard>;
