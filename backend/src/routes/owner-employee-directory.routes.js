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
import { createOwnerAnalyticsService } from '../phase2/owner-analytics.js';
import { createOwnerAnalyticsDetailsService } from '../phase2/owner-analytics-details.js';
import { createOwnerAnalyticsTrendsService } from '../phase2/owner-analytics-trends.js';
import { createOwnerAnalyticsDepartmentsService } from '../phase2/owner-analytics-departments.js';
import { createOwnerPaymentsService } from '../phase2/owner-analytics-payments.js';
import { createOwnerRevenueService } from '../phase2/owner-analytics-revenue.js';

export function createOwnerEmployeeDirectoryRouter({
  service = createOwnerEmployeeDirectoryService({ db: pool }),
  dashboardService = createSalesDashboardService({ db: pool }),
  analyticsService = createOwnerAnalyticsService({ db: pool }),
  analyticsDetailsService = createOwnerAnalyticsDetailsService({ db: pool }),
  analyticsTrendsService = createOwnerAnalyticsTrendsService({ db: pool }),
  analyticsDepartmentsService = createOwnerAnalyticsDepartmentsService({ db: pool }),
  analyticsPaymentsService = createOwnerPaymentsService({ db: pool }),
  analyticsRevenueService = createOwnerRevenueService({ db: pool }),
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
