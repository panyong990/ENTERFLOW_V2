import { resolveWorkspaceRoute, type EmployeeRole } from "../role-access";
import { Dashboard } from "./Dashboard";
import { SalesOrders } from "./SalesOrders";
import { ProductionFloor } from "./ProductionFloor";
import { ProductionCalendar } from "./ProductionCalendar";
import { OperationsProductionFloor } from "./OperationsProductionFloor";
import { Inventory } from "./Inventory";
import { WaybillScanner } from "./WaybillScanner";
import { WaybillHistory } from "./WaybillHistory";
import { WaybillMonitoring } from "./WaybillMonitoring";
import { Logistics, LogisticsActiveJobs, OperationsLogistics } from "./Logistics";
import { Accounting } from "./Accounting";
import { DeliveryReceipts } from "./DeliveryReceipts";
import { UserManagementView } from "./UserManagementView";
import { Clients } from "./Clients";
import { NotificationsCenter } from "./NotificationsCenter";
import { AnalyticsFullView, type OwnerAnalyticsNavigation } from "./AnalyticsFullView";
import { Settings } from "./Settings";
import { AdminDashboard } from "./AdminDashboard";
import { EmployeeManagement } from "./EmployeeManagement";
import { ClientManagement } from "./ClientManagement";
import { RolesPermissions } from "./RolesPermissions";

function OriginalRoleScreen({ role, route, onNavigate, targetInquiryId, ownerAnalytics }: { ownerAnalytics?: OwnerAnalyticsNavigation; role: EmployeeRole; route: string; onNavigate: (id: string, inquiryId?: string) => void; targetInquiryId?: string }) {
  if (route === "dashboard" && role === "admin") return <AdminDashboard />;
  if (route === "dashboard") return <Dashboard variant={role} onNavigate={onNavigate} />;
  if (route === "sales") return <SalesOrders targetInquiryId={targetInquiryId} />;
  if (route === "production" && role === "operations") return <OperationsProductionFloor />;
  if (route === "production") return <ProductionFloor />;
  if (route === "production-calendar" && role === "production") {
    return (
      <main aria-labelledby="production-calendar-title" className="h-full min-w-0 overflow-auto bg-[#F4F6F9]">
        <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white px-4 py-5 sm:px-8">
          <h1 id="production-calendar-title" className="font-syne text-[28px] font-extrabold leading-tight text-slate-900">Production Calendar</h1>
          <p className="mt-1 font-dm text-[13px] text-slate-500">Monitor production schedules and Job Order deadlines.</p>
        </header>
        <div className="p-4 sm:px-8 sm:py-6">
          <ProductionCalendar onOpenFloor={() => onNavigate("production")} />
        </div>
      </main>
    );
  }
  if (route === "inventory" || route === "inventory-finished") return <Inventory key={route} initialTab={route === "inventory-finished" ? "finished" : "raw"} />;
  if (route === "waybill" && role === "operations") return <WaybillMonitoring />;
  if (route === "waybill") return <WaybillScanner />;
  if (route === "waybill-history") return <WaybillHistory />;
  if (route === "logistics-active-jobs") return <LogisticsActiveJobs onBack={() => onNavigate("dashboard")} />;
  if (route === "logistics" && role === "operations") return <OperationsLogistics />;
  if (route === "logistics") return <Logistics />;
  if (route === "delivery-receipts") return <DeliveryReceipts targetDeliveryId={targetInquiryId} />;
  if (route === "accounting") return <Accounting />;
  if (route === "users") return <UserManagementView />;
  if (route === "clients" && role === "admin") return <ClientManagement />;
  if (route === "client-requests" && role === "admin") return <ClientManagement initialTab="requests" />;
  if (route === "employee-management" && role === "admin") return <EmployeeManagement />;
  if (route === "roles" && role === "admin") return <RolesPermissions />;
  if (route === "clients") return <Clients />;
  if (route === "notifications") return <NotificationsCenter />;
  if (route === "analytics" && role === "owner" && ownerAnalytics)
    return <AnalyticsFullView ownerAnalytics={ownerAnalytics} />;
  if (route === "analytics") return <AnalyticsFullView />;
  if (route === "settings" && role === "owner") return <Settings />;
  return <main className="flex-1 p-8" role="status">This role has no workspace for this route.</main>;
}

export function RealRoleWorkspace({ role, route, onNavigate, targetInquiryId, ownerAnalytics }: { ownerAnalytics?: OwnerAnalyticsNavigation; role: EmployeeRole; route: string; onNavigate: (id: string, inquiryId?: string) => void; targetInquiryId?: string }) {

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-hidden" aria-label="Existing role workspace">
      <OriginalRoleScreen ownerAnalytics={ownerAnalytics} role={role} route={resolveWorkspaceRoute(role, route)} onNavigate={onNavigate} targetInquiryId={targetInquiryId} />
    </div>
  </div>;
}
