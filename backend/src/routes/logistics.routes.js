import { Router } from 'express';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createLogisticsService } from '../services/logistics.service.js';
import { createLogisticsController } from '../controllers/logistics.controller.js';
import { createLogisticsDashboardService } from '../services/logistics-dashboard.service.js';
import { canReadLogisticsSummary } from '../services/logistics-summary-policy.js';

export function createLogisticsRouter({
  service = createLogisticsService({ db: pool }),
  validateSessionService = validateSession,
  updateSessionActivityService = updateSessionActivity,
  permissionChecker = hasPermission,
  dashboardService = createLogisticsDashboardService({ db: pool, permissionChecker })
} = {}) {
  const router = Router();
  const permission = createPermissionMiddleware({ permissionChecker });
  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    return next();
  });
  router.use(createAuthenticationMiddleware({ validateSession: validateSessionService, updateSessionActivity: updateSessionActivityService }));
  router.use(createRoleMiddleware(['logistics']));
  const controller = createLogisticsController({ service });
  const summary = (resource, operation) => async (req, res) => {
    if (!canReadLogisticsSummary(req.auth, resource, permissionChecker)) return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Logistics summary access is required.' });
    try {
      const result = await dashboardService[operation](req.auth, req.query);
      if (result.success) return res.json({ success: true, data: result.data });
      const status = { FORBIDDEN: 403, VALIDATION_ERROR: 400 }[result.code] ?? 503;
      return res.status(status).json({ success: false, code: status === 503 ? 'SERVICE_UNAVAILABLE' : result.code, message: 'Logistics summary could not be loaded.' });
    } catch { return res.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: 'Logistics summary is temporarily unavailable.' }); }
  };
  router.get('/dashboard', summary('logistics-dashboard', 'dashboard'));
  router.get('/active-jobs', summary('logistics-active-job-summaries', 'activeJobs'));
  router.get('/shipments', permission('deliveries', 'read'), permission('waybills', 'read'), controller.list);
  router.get('/shipments/:id', permission('deliveries', 'read'), permission('waybills', 'read'), controller.detail);
  router.use((request, response) => response.status(404).json({ success: false, message: 'Logistics endpoint was not found.' }));
  return router;
}

export default createLogisticsRouter();
