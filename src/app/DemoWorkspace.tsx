import { useState } from "react";
import { Sidebar } from "./components/Sidebar";
import { Dashboard } from "./components/Dashboard";
import { SalesOrders } from "./components/SalesOrders";
import { ProductionFloor } from "./components/ProductionFloor";
import { OperationsProductionFloor } from "./components/OperationsProductionFloor";
import { Inventory } from "./components/Inventory";
import { WaybillScanner } from "./components/WaybillScanner";
import { WaybillHistory } from "./components/WaybillHistory";
import { WaybillMonitoring } from "./components/WaybillMonitoring";
import { Logistics, LogisticsActiveJobs, OperationsLogistics } from "./components/Logistics";
import { Accounting } from "./components/Accounting";
import { DeliveryReceipts } from "./components/DeliveryReceipts";
import { UserManagementView } from "./components/UserManagementView";
import { ClientManagement } from "./components/ClientManagement";
import { EmployeeManagement } from "./components/EmployeeManagement";
import { RolesPermissions } from "./components/RolesPermissions";
import { AdminDashboard } from "./components/AdminDashboard";
import { Clients } from "./components/Clients";
import { Settings } from "./components/Settings";
import { NotificationsCenter } from "./components/NotificationsCenter";
import { AnalyticsFullView, type ViewKey } from "./components/AnalyticsFullView";
import { ClientPortal } from "./components/ClientPortal";
import { Login, type Role } from "./components/Login";
import { Unauthorized } from "./components/Unauthorized";
import { OrdersProvider, useOrders } from "./store/orders";
import { SettingsProvider } from "./store/settings";
import { MaterialsProvider } from "./store/materials";
import { NotificationsProvider, useNotifications } from "./store/notifications";
import { StockRequestsProvider } from "./store/stockRequests";
import { SessionProvider } from "./store/session";
import { allowedFor, landingFor, resolveWorkspaceRoute } from "./role-access";

interface Session { role: Role; name: string }

function Shell({session,onLogout}: {session:Session;onLogout:()=>void}) {
  const [active, setActive] = useState(landingFor[session.role]);
  const [targetInquiryId, setTargetInquiryId] = useState<string | undefined>();
  const [targetStockRequestId, setTargetStockRequestId] = useState<string | undefined>();
  const [targetInvoiceId, setTargetInvoiceId] = useState<string | undefined>();
  const [targetProductionJobOrderId, setTargetProductionJobOrderId] = useState<string | undefined>();
  const [targetProductionShortageId, setTargetProductionShortageId] = useState<string | undefined>();
  const [targetLogisticsDeliveryId, setTargetLogisticsDeliveryId] = useState<string | undefined>();
  const [ownerAnalyticsView, setOwnerAnalyticsView] = useState<ViewKey>("all");
  const { inquiries } = useOrders();
  const { unreadFor, isReadFor } = useNotifications();

  const logout = onLogout;
  const navigate = (id: string, inquiryId?: string, stockRequestId?: string) => {
    if (session.role === 'owner' && id === 'analytics' && ['all','revenue','sales','production','inventory','logistics','payments','reports'].includes(stockRequestId ?? '')) setOwnerAnalyticsView(stockRequestId as ViewKey);
    setTargetInquiryId(inquiryId);
    setTargetStockRequestId(stockRequestId);
    setTargetInvoiceId(id === "accounting" ? inquiryId : undefined);
    setTargetProductionJobOrderId(id === "production" && session.role === "production" ? inquiryId : undefined);
    setTargetProductionShortageId(id === "production" && session.role === "production" ? stockRequestId : undefined);
    setTargetLogisticsDeliveryId(id === "logistics" && session.role === "logistics" ? inquiryId : undefined);
    setActive(resolveWorkspaceRoute(session.role, id));
  };

  if (session.role === "client") {
    return <ClientPortal onLogout={logout} clientName={session.name} />;
  }

  const role = session.role;
  const allowed = allowedFor[role];
  const isLogisticsActiveJobs = role === "logistics" && active === "logistics-active-jobs";
  const permissionRoute = active === "inventory-finished" ? "inventory" : active;
  const isAllowed = allowed.includes(permissionRoute) || isLogisticsActiveJobs;

  const poCount = inquiries.filter((i) => i.stage === "po").length;
  const inquiryCount = inquiries.filter((i) => i.stage === "inquiry").length;
  const unreadCount = unreadFor(role).filter((notification) => !isReadFor(notification, role)).length;
  const badges: Record<string, number> = { sales: poCount + inquiryCount };

  const screen = !isAllowed ? <Unauthorized /> :
    active === "sales" ? <SalesOrders targetInquiryId={targetInquiryId} targetStockRequestId={targetStockRequestId} /> :
    active === "production" && role === "operations" ? <OperationsProductionFloor /> :
    active === "production" ? <ProductionFloor targetJobOrderId={role === "production" ? targetProductionJobOrderId : undefined} targetShortageId={role === "production" ? targetProductionShortageId : undefined} /> :
    active === "inventory" || active === "inventory-finished"
      ? <Inventory key={active} initialTab={active === "inventory-finished" ? "finished" : "raw"} targetStockRequestId={role === "warehouse" ? targetStockRequestId : undefined} targetShortageId={role === "warehouse" ? targetInquiryId : undefined} /> :
    active === "waybill" && role === "operations" ? <WaybillMonitoring /> :
    active === "waybill" ? <WaybillScanner targetInquiryId={role === "warehouse" ? targetInquiryId : undefined} /> :
    active === "waybill-history" ? <WaybillHistory /> :
    active === "logistics-active-jobs" ? <LogisticsActiveJobs onBack={() => setActive("dashboard")} /> :
    active === "logistics" && role === "operations" ? <OperationsLogistics /> :
    active === "logistics" ? <Logistics targetDeliveryId={role === "logistics" ? targetLogisticsDeliveryId : undefined} /> :
    active === "dashboard" && role === "admin" ? <AdminDashboard /> :
    active === "delivery-receipts" ? <DeliveryReceipts targetDeliveryId={targetInquiryId} /> :
    active === "accounting" ? <Accounting targetInvoiceId={targetInvoiceId} /> :
    active === "users" ? <UserManagementView /> :
    active === "employee-management" ? <EmployeeManagement /> :
    active === "roles" ? <RolesPermissions /> :
    active === "clients" ? role === "admin" ? <ClientManagement /> : <Clients /> :
    active === "notifications" ? <NotificationsCenter /> :
    active === "analytics" ? <AnalyticsFullView key={session.role === 'owner' ? ownerAnalyticsView : 'all'} initialView={session.role === 'owner' ? ownerAnalyticsView : 'all'} /> :
    active === "settings" ? <Settings /> :
    <Dashboard variant={role} onNavigate={navigate} />;

  return (
    <SessionProvider role={role} name={session.name} navigate={navigate}>
      <div className="size-full flex font-dm" style={{ backgroundColor: "#F4F6F9" }}>
        <Sidebar role={role} active={active === "inventory-finished" ? "inventory" : isLogisticsActiveJobs ? "dashboard" : active} onNavigate={navigate} onLogout={logout} badges={badges} unreadNotif={role === "production" && active === "dashboard" ? 0 : unreadCount} />
        {screen}
      </div>
    </SessionProvider>
  );
}

export default function DemoApp({session,onLogout}:{session:Session;onLogout:()=>void}) {
  return (
    <SettingsProvider>
      <MaterialsProvider>
        <OrdersProvider>
          <NotificationsProvider>
            <StockRequestsProvider>
              <Shell session={session} onLogout={onLogout} />
            </StockRequestsProvider>
          </NotificationsProvider>
        </OrdersProvider>
      </MaterialsProvider>
    </SettingsProvider>
  );
}
