import {createOwnerReportDownloadController} from "../controllers/owner-report-download.controller.js";
import {buildOwnerLogisticsDocument} from "../phase2/owner-report-logistics.js";
import {createOwnerReportSource} from '../phase2/owner-report-source.js';
import {buildOwnerRevenueDocument, buildOwnerSalesDocument, buildOwnerProductionDocument,
  buildOwnerInventoryDocument, buildOwnerPaymentsDocument} from '../phase2/owner-report-departments.js';
import {buildOwnerExecutiveDocument} from '../phase2/owner-report-executive.js';
import { Router } from 'express';
import { pool } from '../config/database.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createOwnerEmployeeDirectoryService } from '../services/owner-employee-directory.service.js';
import { createOwnerEmployeeDirectoryController } from '../controllers/owner-employee-directory.controller.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { hasPermission } from '../config/permissions.js';
import { createSalesDashboardService } from '../services/sales-dashboard.service.js';
import { createSalesDashboardController } from '../controllers/sales-dashboard.controller.js';
import { createOwnerClientsService } from '../services/owner-clients.service.js';
import { createOwnerClientsController } from '../controllers/owner-clients.controller.js';
import { createOwnerLogisticsService } from '../phase2/owner-analytics-logistics.js';
import { createOwnerInventoryMovementService } from '../phase2/owner-analytics-inventory-movements.js';
import { createOwnerInventoryShortageService } from '../phase2/owner-analytics-inventory-shortages.js';
import { createOwnerAnalyticsService } from '../phase2/owner-analytics.js';
import { createOwnerAnalyticsDetailsService } from '../phase2/owner-analytics-details.js';
import { createOwnerAnalyticsTrendsService } from '../phase2/owner-analytics-trends.js';
import { createOwnerAnalyticsDepartmentsService } from '../phase2/owner-analytics-departments.js';
import { createOwnerPaymentsService } from '../phase2/owner-analytics-payments.js';
import { createOwnerRevenueService } from '../phase2/owner-analytics-revenue.js';
import { createOwnerSalesService } from '../phase2/owner-analytics-sales.js';

import { createOwnerProductionService } from '../phase2/owner-analytics-production.js';

export function createOwnerEmployeeDirectoryRouter({
  reportSource = createOwnerReportSource({db:pool}),
  analyticsProductionService = createOwnerProductionService({ db: pool }),
  logisticsAnalyticsService = createOwnerLogisticsService({ db: pool }),
  inventoryMovementService = createOwnerInventoryMovementService({ db: pool }),
  inventoryShortageService = createOwnerInventoryShortageService({ db: pool }),
  service = createOwnerEmployeeDirectoryService({ db: pool }),
  dashboardService = createSalesDashboardService({ db: pool }),
  analyticsService = createOwnerAnalyticsService({ db: pool }),
  analyticsDetailsService = createOwnerAnalyticsDetailsService({ db: pool }),
  analyticsTrendsService = createOwnerAnalyticsTrendsService({ db: pool }),
  analyticsDepartmentsService = createOwnerAnalyticsDepartmentsService({ db: pool }),
  analyticsPaymentsService = createOwnerPaymentsService({ db: pool }),
  analyticsRevenueService = createOwnerRevenueService({ db: pool }),
  analyticsSalesService = createOwnerSalesService({ db: pool }),
  clientsService = createOwnerClientsService({ db: pool }),
  validateSessionService = validateSession,
  updateSessionActivityService = updateSessionActivity,
  permissionChecker = hasPermission
} = {}) {
  const router = Router();
  const controller = createOwnerEmployeeDirectoryController({ service });
  const permission = createPermissionMiddleware({ permissionChecker });
  const dashboardController = createSalesDashboardController({ service: dashboardService });
  router.use((request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use(createAuthenticationMiddleware({ validateSession: validateSessionService, updateSessionActivity: updateSessionActivityService }));
  router.use(createRoleMiddleware(['owner']));
  router.use((request, response, next) => {
    if (request.auth?.accountType !== 'employee') return response.status(403).json({ success: false, message: 'Employee access is required.' });
    return next();
  });
  router.get('/dashboard', permission('inquiries', 'read'), permission('quotations', 'read'), permission('orders', 'read'), permission('clients', 'read'), permission('reports', 'read'), dashboardController);

  router.get('/reports/logistics',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('deliveries', 'read'),
    permission('clients', 'read'),
    createOwnerReportDownloadController({
      reportKey:"Logistics",
      load:query=>logisticsAnalyticsService.report(query),
      build:buildOwnerLogisticsDocument
    }));
  const reportBuilders={
    revenue:buildOwnerRevenueDocument, sales:buildOwnerSalesDocument,
    production:buildOwnerProductionDocument, inventory:buildOwnerInventoryDocument,
    payments:buildOwnerPaymentsDocument, executive:buildOwnerExecutiveDocument
  };
  const reportReads={
    revenue:['orders','clients','payments'],
    sales:['inquiries','quotations','orders','clients'],
    production:['orders','production','clients'],
    inventory:['inventory','orders','production'],
    payments:['orders','clients','payments'],
    executive:['inquiries','quotations','orders','clients','production','inventory','deliveries','payments']
  };
  for(const [key,build] of Object.entries(reportBuilders)){
    router.get('/reports/'+key,
      permission('reports','read'),
      ...reportReads[key].map(resource=>permission(resource,'read')),
      createOwnerReportDownloadController({
        reportKey:key[0].toUpperCase()+key.slice(1),
        load:(query,actor)=>reportSource.report(key,query,actor),build
      }));
  }
  router.get('/analytics/logistics',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('deliveries', 'read'),
    permission('clients', 'read'),
    createOwnerClientsController(req =>
      logisticsAnalyticsService.report(req.query)));
  router.get('/analytics/inventory/shortages',
    permission('reports', 'read'),
    permission('inventory', 'read'),
    permission('orders', 'read'),
    permission('production', 'read'),
    createOwnerClientsController(req =>
      inventoryShortageService.report(req.query)));
  router.get('/analytics/inventory/movements',
    permission('reports', 'read'),
    permission('inventory', 'read'),
    permission('orders', 'read'),
    createOwnerClientsController(req =>
      inventoryMovementService.report(req.query)));
  router.get('/analytics/production/stage-performance',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('production', 'read'),
    createOwnerClientsController(req =>
      analyticsProductionService.report(req.query)));
  router.get('/analytics/overview',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('production', 'read'),
    permission('inventory', 'read'),
    permission('deliveries', 'read'),
    permission('payments', 'read'),
    createOwnerClientsController(req =>
      analyticsService.overview(req.query)));
  router.get('/analytics/details',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('production', 'read'),
    permission('inventory', 'read'),
    permission('deliveries', 'read'),
    permission('payments', 'read'),
    createOwnerClientsController(req =>
      analyticsDetailsService.details(req.query)));
  router.get('/analytics/trends',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('production', 'read'),
    permission('inventory', 'read'),
    permission('deliveries', 'read'),
    permission('payments', 'read'),
    createOwnerClientsController(req =>
      analyticsTrendsService.trends(req.query)));
  router.get('/analytics/departments',
    permission('reports', 'read'),
    permission('inquiries', 'read'),
    permission('quotations', 'read'),
    permission('inventory', 'read'),
    createOwnerClientsController(req =>
      analyticsDepartmentsService.summary(req.query)));
  router.get('/analytics/payments',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('clients', 'read'),
    permission('payments', 'read'),
    createOwnerClientsController(req =>
      analyticsPaymentsService.report(req.query)));
  router.get('/analytics/revenue',
    permission('reports', 'read'),
    permission('orders', 'read'),
    permission('clients', 'read'),
    permission('payments', 'read'),
    createOwnerClientsController(req =>
      analyticsRevenueService.report(req.query)));
  const salesAnalyticsReads = [
    permission('reports', 'read'),
    permission('inquiries', 'read'),
    permission('quotations', 'read'),
    permission('orders', 'read'),
    permission('clients', 'read')
  ];
  router.get('/analytics/sales',
    ...salesAnalyticsReads,
    createOwnerClientsController(req =>
      analyticsSalesService.report(req.query)));
  router.get('/analytics/sales/records',
    ...salesAnalyticsReads,
    createOwnerClientsController(req =>
      analyticsSalesService.records(req.query)));
  router.get('/analytics/sales/workflow-records',
    ...salesAnalyticsReads,
    permission('payments', 'read'),
    permission('production', 'read'),
    permission('deliveries', 'read'),
    createOwnerClientsController(req =>
      analyticsSalesService.workflowRecords(req.query)));

  router.get('/analytics/sales/inquiries/:id/summary',
    ...salesAnalyticsReads,
    permission('payments', 'read'),
    permission('production', 'read'),
    permission('deliveries', 'read'),
    createOwnerClientsController(req =>
      analyticsSalesService.inquirySummary(req.params.id)));

  router.get('/employees', controller);
  const clientReads = [permission('clients', 'read'), permission('orders', 'read'), permission('production', 'read')];
  router.get('/clients', ...clientReads, createOwnerClientsController(req => clientsService.list(req.query)));
  const historyReads = [...clientReads, permission('quotations', 'read')];
  router.get('/clients/:id/history', ...historyReads,
    createOwnerClientsController(req => clientsService.history(req.params.id, req.query)));
  router.get('/clients/:id/inquiries', ...historyReads,
    createOwnerClientsController(req => clientsService.inquiries(req.params.id, req.query)));
  router.get('/clients/:id/inquiries/:inquiryId/records/:kind', ...historyReads,
    createOwnerClientsController(req => clientsService.inquiryRecords(req.params.id, req.params.inquiryId, req.params.kind, req.query)));
  router.get('/clients/:id', ...clientReads, createOwnerClientsController(req => clientsService.detail(req.params.id)));
  router.use((request, response) => response.status(404).json({ success: false, message: 'Owner employee directory endpoint was not found.' }));
  return router;
}

export default createOwnerEmployeeDirectoryRouter();
