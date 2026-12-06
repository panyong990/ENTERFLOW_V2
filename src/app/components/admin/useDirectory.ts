import { useCallback, useEffect, useRef, useState } from "react";
import { api, queryString, type DirectoryResult } from "../../api/client";
import { createRevalidationController } from "../../lib/revalidationController.mjs";
import { listOwnerEmployeeDirectory } from "../../api/ownerEmployeeDirectory";

type RefreshContext = {
  commit: (apply: () => void) => boolean;
};

type DirectorySnapshot = {
  scope: string;
  data: DirectoryResult;
};

type DirectoryFailure = {
  scope: string;
  message: string;
};

type DirectoryStatus = {
  scope: string;
  loading: boolean;
};

type DirectoryOptions = {
  isProtected?: () => boolean;
};

export function useDirectory(
  real: boolean,
  kind: "clients" | "employees",
  filters: Record<string, string | number>,
  { isProtected }: DirectoryOptions = {},
) {
  const query = queryString(filters);
  const scope = `${kind}:${query}`;
  const latest = useRef({ kind, query, scope, isProtected });
  latest.current = { kind, query, scope, isProtected };

  const [snapshot, setSnapshot] = useState<DirectorySnapshot | null>(null);
  const [failure, setFailure] = useState<DirectoryFailure | null>(null);
  const [status, setStatus] = useState<DirectoryStatus | null>(null);
  const controller = useRef<ReturnType<typeof createRevalidationController> | null>(null);

  const refresh = useCallback(() => {
    return controller.current?.request({ force: true }) ?? Promise.resolve(false);
  }, []);
  const resume = useCallback(() => {
    return controller.current?.resume() ?? Promise.resolve(false);
  }, []);

  useEffect(() => {
    if (!real) return;

    const visible = () => document.visibilityState === "visible";
    const instance = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: visible,
      isProtected: () => latest.current.isProtected?.() ?? false,
      refresh: async (signal: AbortSignal, context: RefreshContext) => {
        const request = latest.current;
        if (request.scope !== scope || signal.aborted) return false;

        context.commit(() => setStatus({ scope, loading: true }));
        try {
          const data = await api<DirectoryResult>(
            `/api/admin/${request.kind}?${request.query}`,
            { signal },
          );
          if (signal.aborted || latest.current.scope !== scope) return false;

          return context.commit(() => {
            setSnapshot({ scope, data });
            setFailure(current => current?.scope === scope ? null : current);
            setStatus({ scope, loading: false });
          });
        } catch (cause) {
          if (signal.aborted || latest.current.scope !== scope) return false;

          context.commit(() => {
            setFailure({
              scope,
              message: cause instanceof Error ? cause.message : "Directory data is unavailable.",
            });
            setStatus({ scope, loading: false });
          });
          return false;
        }
      },
    });

    controller.current = instance;
    const update = () => {
      if (!visible()) return;
      if (instance.pending) void instance.resume();
      else void instance.request();
    };
    const onAdminChanged = () => void instance.request({ force: true });
    const initial = window.setTimeout(
      () => void instance.request({ force: true }),
      200,
    );
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    window.addEventListener("enterflow:admin-changed", onAdminChanged);
    document.addEventListener("visibilitychange", update);

    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("enterflow:admin-changed", onAdminChanged);
      document.removeEventListener("visibilitychange", update);
      instance.dispose();
      if (controller.current === instance) controller.current = null;
    };
  }, [real, scope]);

  const data = snapshot?.scope === scope ? snapshot.data : null;
  const error = failure?.scope === scope ? failure.message : "";
  const loading = real && !data &&
    (status?.scope !== scope || status.loading);
  return { data, loading, error, refresh, resume };
}

export function useOwnerEmployeeDirectory(real:boolean,filters:Record<string,string|number>) {
 const [data,setData]=useState<Awaited<ReturnType<typeof listOwnerEmployeeDirectory>>|null>(null);const [loading,setLoading]=useState(real);const [error,setError]=useState('');const [version,setVersion]=useState(0);
 const sequence=useRef(0);const refresh=useCallback(()=>setVersion(value=>value+1),[]);const query=queryString(filters);
 useEffect(()=>{if(!real)return;const token=++sequence.current;const controller=new AbortController();setLoading(true);setError('');
 const timer=setTimeout(()=>{listOwnerEmployeeDirectory(filters,controller.signal).then(result=>{if(token===sequence.current)setData(result);}).catch(cause=>{if(token===sequence.current&&!controller.signal.aborted)setError(cause.message);}).finally(()=>{if(token===sequence.current&&!controller.signal.aborted)setLoading(false);});},200);
 return()=>{++sequence.current;clearTimeout(timer);controller.abort();};},[real,query,version]);
 return {data,loading,error,refresh};
}
