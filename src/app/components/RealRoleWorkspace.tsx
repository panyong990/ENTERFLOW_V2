import { lazy, Suspense } from "react";
import { WorkspaceLoading } from "./WorkspaceLoading";
import type { OwnerAnalyticsNavigation } from "./AnalyticsFullView";
const Dashboard = lazy(() => import("./Dashboard").then(module => ({ default: module.Dashboard })));
const SalesOrders = lazy(() => import("./SalesOrders").then(module => ({ default: module.SalesOrders })));
const ProductionFloor = lazy(() => import("./ProductionFloor").then(module => ({ default: module.ProductionFloor })));
const ProductionCalendar = lazy(() => import("./ProductionCalendar").then(module => ({ default: module.ProductionCalendar })));
const OperationsProductionFloor = lazy(() => import("./OperationsProductionFloor").then(module => ({ default: module.OperationsProductionFloor })));
const Inventory = lazy(() => import("./Inventory").then(module => ({ default: module.Inventory })));
const WaybillScanner = lazy(() => import("./WaybillScanner").then(module => ({ default: module.WaybillScanner })));
const WaybillHistory = lazy(() => import("./WaybillHistory").then(module => ({ default: module.WaybillHistory })));
const WaybillMonitoring = lazy(() => import("./WaybillMonitoring").then(module => ({ default: module.WaybillMonitoring })));
const Logistics = lazy(() => import("./Logistics").then(module => ({ default: module.Logistics })));
const LogisticsActiveJobs = lazy(() => import("./Logistics").then(module => ({ default: module.LogisticsActiveJobs })));
const OperationsLogistics = lazy(() => import("./Logistics").then(module => ({ default: module.OperationsLogistics })));
const Accounting = lazy(() => import("./Accounting").then(module => ({ default: module.Accounting })));
const DeliveryReceipts = lazy(() => import("./DeliveryReceipts").then(module => ({ default: module.DeliveryReceipts })));
const UserManagementView = lazy(() => import("./UserManagementView").then(module => ({ default: module.UserManagementView })));
const Clients = lazy(() => import("./Clients").then(module => ({ default: module.Clients })));
const NotificationsCenter = lazy(() => import("./NotificationsCenter").then(module => ({ default: module.NotificationsCenter })));
const AnalyticsFullView = lazy(() => import("./AnalyticsFullView").then(module => ({ default: module.AnalyticsFullView })));
const Settings = lazy(() => import("./Settings").then(module => ({ default: module.Settings })));
const AdminDashboard = lazy(() => import("./AdminDashboard").then(module => ({ default: module.AdminDashboard })));
const EmployeeManagement = lazy(() => import("./EmployeeManagement").then(module => ({ default: module.EmployeeManagement })));
const ClientManagement = lazy(() => import("./ClientManagement").then(module => ({ default: module.ClientManagement })));
const RolesPermissions = lazy(() => import("./RolesPermissions").then(module => ({ default: module.RolesPermissions })));

import { resolveWorkspaceRoute, type EmployeeRole } from "../role-access";

function OriginalRoleScreen({ role, route, onNavigate, targetInquiryId, ownerAnalytics }: { ownerAnalytics?: OwnerAnalyticsNavigation; role: EmployeeRole; route: string; onNavigate: (id: string, inquiryId?: string) => void; targetInquiryId?: string }) {
  if (route === "dashboard" && role === "admin") return <AdminDashboard />;
  if (route === "dashboard") return <Dashboard variant={role} onNavigate={onNavigate} />;
  if (route === "sales") return <SalesOrders targetInquiryId={targetInquiryId} />;
  if (route === "production" && role === "operations") return <OperationsProductionFloor />;
  if (route === "production") return <ProductionFloor />;
  if (route === "production-calendar" && (role === "production" || role === "operations")) {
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
      <Suspense fallback={<WorkspaceLoading />}><OriginalRoleScreen ownerAnalytics={ownerAnalytics} role={role} route={resolveWorkspaceRoute(role, route)} onNavigate={onNavigate} targetInquiryId={targetInquiryId} /></Suspense>
    </div>
  </div>;
}
