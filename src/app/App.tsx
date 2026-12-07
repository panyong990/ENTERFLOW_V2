import { lazy, Suspense, useRef as useSessionRef, useEffect, useState } from "react";
import { Login, type Role } from "./components/Login";
import { SessionProvider } from "./store/session";
import { api, enableRealRequests, type RealIdentity } from "./api/client";
import { MandatoryPasswordChange } from "./components/MandatoryPasswordChange";
import { WorkspaceLoading } from "./components/WorkspaceLoading";

const DemoApp = lazy(() => import("./DemoWorkspace"));
const Sidebar = lazy(() => import("./components/Sidebar").then(module => ({ default: module.Sidebar })));
const RealEmployeeShell = lazy(() => import("./components/RealEmployeeShell").then(module => ({ default: module.RealEmployeeShell })));
const RealWorkspaceUnavailable = lazy(() => import("./components/RealEmployeeShell").then(module => ({ default: module.RealWorkspaceUnavailable })));
const RealClientPortal = lazy(() => import("./components/RealClientPortal").then(module => ({ default: module.RealClientPortal })));
const ClientManagement = lazy(() => import("./components/ClientManagement").then(module => ({ default: module.ClientManagement })));
const EmployeeManagement = lazy(() => import("./components/EmployeeManagement").then(module => ({ default: module.EmployeeManagement })));
const RolesPermissions = lazy(() => import("./components/RolesPermissions").then(module => ({ default: module.RolesPermissions })));
const AdminDashboard = lazy(() => import("./components/AdminDashboard").then(module => ({ default: module.AdminDashboard })));

interface Session { role: Role; name: string }

export default function App() {
  const [demo,setDemo]=useState<Session|null>(null);
  const [identity,setIdentity]=useState<RealIdentity|null>(null);
  const [checking,setChecking]=useState(true);
  const [error,setError]=useState('');
  const [active,setActive]=useState('dashboard');
  const sessionControl=useSessionRef({
    generation:0,
    foreground:false,
    authenticated:false
  });

  const invalidateSession=()=>{
    const state=sessionControl.current;
    state.generation++;
    state.foreground=false;
    state.authenticated=false;
  };

  const restore=async(background=false)=>{
    const state=sessionControl.current;

    if(background && (state.foreground || !state.authenticated)){
      return;
    }

    const generation=++state.generation;

    if(!background){
      state.foreground=true;
      setChecking(true);
      setError('');
      enableRealRequests(true);
    }

    try{
      const user=await api<RealIdentity>(
        '/api/auth/me',{public:true}
      );

      if(generation!==state.generation)return;

      if(!['owner','admin','operations','sales','accounting','production','warehouse','logistics','client'].includes(user.roleCode)){
        throw new Error('Unsupported account role.');
      }

      state.authenticated=true;
      setIdentity(user);
    }catch(cause){
      if(generation!==state.generation)return;

      state.authenticated=false;
      setIdentity(null);

      if((cause as {status?:number}).status===401){
        if(background)setError('Your session has expired. Please sign in again.');
      }else{
        setError(cause instanceof Error
          ? cause.message
          : 'Unable to verify session.');
      }
    }finally{
      if(generation===state.generation && !background){
        state.foreground=false;
        setChecking(false);
      }
    }
  };
  useEffect(()=>{void restore();
    const expired=()=>{
      invalidateSession();
      setIdentity(null);
      setChecking(false);
      setError('Your session has expired. Please sign in again.');
    };
    const recheck=()=>{void restore(true);};
    window.addEventListener('enterflow:session-expired',expired);window.addEventListener('enterflow:session-recheck',recheck);
    return()=>{
      invalidateSession();
      window.removeEventListener('enterflow:session-expired',expired);
      window.removeEventListener('enterflow:session-recheck',recheck);
    };
  },[]);
  const logout=async()=>{
    const state=sessionControl.current;
    const generation=++state.generation;

    state.foreground=true;
    setChecking(true);

    try{
      await api('/api/auth/logout',{method:'POST',body:{}});

      if(generation!==state.generation)return;

      state.authenticated=false;
      setIdentity(null);
      setActive('dashboard');
      setError('');
    }catch(cause){
      if(generation!==state.generation)return;

      setError(cause instanceof Error
        ? cause.message
        : 'Logout could not be confirmed.');
    }finally{
      if(generation===state.generation){
        state.foreground=false;
        setChecking(false);
      }
    }
  };
  if(demo) return <Suspense fallback={<WorkspaceLoading />}> <div className="h-full flex flex-col"><div className="bg-amber-50 text-amber-900 border-b px-3 py-1 text-xs text-center">Demo Preview - sample data; changes stay in this browser.</div><div className="flex-1 min-h-0"><DemoApp session={demo} onLogout={()=>{setDemo(null);enableRealRequests(true);void restore();}} /></div></div> </Suspense>;
  if(checking)return <div className="h-full flex items-center justify-center" role="status">Checking authenticated session...</div>;
  if(!identity)return <Login onLogin={(role,name)=>{if(!import.meta.env.DEV)return;invalidateSession();enableRealRequests(false);setDemo({role,name});}} onRealLogin={async()=>{setActive('dashboard');await restore();}} sessionError={error} />;
  if(error)return <div className="h-full flex items-center justify-center bg-slate-50"><div role="alert" className="max-w-lg rounded-xl border bg-white p-6"><p>{error}</p><button className="mt-4 rounded border p-2" onClick={()=>void logout()}>Retry sign out</button></div></div>;
  if(identity.mustChangePassword)return <MandatoryPasswordChange onComplete={()=>{invalidateSession();setIdentity(null);setError('Password changed. Please sign in again with your new password.');}} />;
  if(identity.accountType==='client')return <Suspense fallback={<WorkspaceLoading />}> <SessionProvider key={`${identity.userId}:${identity.roleCode}`} mode="real" role="client" name={identity.displayName} userId={identity.userId}><RealClientPortal displayName={identity.displayName} onLogout={()=>void logout()} /></SessionProvider> </Suspense>;
  if(identity.accountType!=='employee'||identity.roleCode==='client')return <Suspense fallback={<WorkspaceLoading />}> <RealWorkspaceUnavailable title="Workspace unavailable" detail="This account type and role combination is not supported." onLogout={()=>void logout()} /> </Suspense>;
  if(identity.roleCode!=='admin')return <Suspense fallback={<WorkspaceLoading />}> <RealEmployeeShell key={`${identity.userId}:${identity.roleCode}`} identity={identity as RealIdentity & {roleCode:Exclude<Role,'client'>}} onLogout={()=>void logout()} /> </Suspense>;
  const screen=active==='clients'||active==='client-requests'?<ClientManagement key={active} initialTab={active==='client-requests'?'requests':'directory'} />:active==='employee-management'?<EmployeeManagement />:active==='roles'?<RolesPermissions />:<AdminDashboard />;
  return <SessionProvider key={`${identity.userId}:${identity.roleCode}`} mode="real" role="admin" name={identity.displayName} userId={identity.userId} navigate={setActive}>
    <div className="h-full flex bg-[#F5F7FB]"><Suspense fallback={<WorkspaceLoading />}><Sidebar role="admin" active={active==='client-requests'?'clients':active} onNavigate={setActive} onLogout={()=>void logout()} userName={identity.displayName} /></Suspense><Suspense fallback={<WorkspaceLoading />}>{screen}</Suspense></div>
  </SessionProvider>;
}
