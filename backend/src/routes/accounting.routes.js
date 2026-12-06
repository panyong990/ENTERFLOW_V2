import { Router } from 'express';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createAccountingService } from '../services/accounting.service.js';
import { createAccountingController } from '../controllers/accounting.controller.js';
import { createAccountingDashboardService } from '../services/accounting-dashboard.service.js';

export function createAccountingRouter({
  service = createAccountingService({ db: pool }),
  dashboardService = createAccountingDashboardService({ db: pool }),
  validateSessionService = validateSession,
  updateSessionActivityService = updateSessionActivity,
  permissionChecker = hasPermission
} = {}) {
  const router = Router();
  const permission = createPermissionMiddleware({ permissionChecker });
  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    return next();
  });
  router.use(createAuthenticationMiddleware({ validateSession: validateSessionService, updateSessionActivity: updateSessionActivityService }));
  router.use(createRoleMiddleware(['accounting']));
  const controller = createAccountingController({ service });

  router.get('/dashboard', permission('invoices', 'read'), permission('payments', 'read'), async (request, response) => {
    try {
      const result = await dashboardService.dashboard(request.auth, request.query);
      if (result.success) return response.json({ success: true, data: result.data });
      const status = { FORBIDDEN: 403, VALIDATION_ERROR: 400 }[result.code] ?? 503;
      return response.status(status).json({ success: false, code: status === 503 ? 'SERVICE_UNAVAILABLE' : result.code, message: 'Finance dashboard could not be loaded.' });
    } catch {
      return response.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: 'Finance dashboard is temporarily unavailable.' });
    }
  });

  router.get('/ledger-summary',
    permission('invoices', 'read'),
    permission('payments', 'read'),
    async (request, response) => {
      try {
        const result = await dashboardService.ledgerSummary(
          request.auth,
          request.query
        );

        if (result.success) {
          return response.json({
            success: true,
            data: result.data
          });
        }

        const status = {
          FORBIDDEN: 403,
          VALIDATION_ERROR: 400
        }[result.code] ?? 503;

        return response.status(status).json({
          success: false,
          code: status === 503
            ? 'SERVICE_UNAVAILABLE'
            : result.code,
          message: 'Accounting ledger summary could not be loaded.'
        });
      } catch {
        return response.status(503).json({
          success: false,
          code: 'SERVICE_UNAVAILABLE',
          message: 'Accounting ledger summary is temporarily unavailable.'
        });
      }
    }
  );

  router.get('/ledger-page',permission('invoices','read'),permission('payments','read'),async(req,res)=>{
    try{
      const result=await service.ledgerPage(req.auth,req.query);
      if(result.success)return res.json({success:true,data:result.data});
      const status={FORBIDDEN:403,VALIDATION_ERROR:400}[result.code]??503;
      return res.status(status).json({success:false,code:result.code,message:'Payment section could not be loaded.'});
    }catch{return res.status(503).json({success:false,code:'SERVICE_UNAVAILABLE',message:'Payment section is temporarily unavailable.'});}
  });
  router.get('/invoices', permission('invoices', 'read'), controller.listInvoices);
  router.get('/invoices/:id', permission('invoices', 'read'), controller.getInvoice);
  router.get('/payments', permission('payments', 'read'), controller.listPayments);
  router.get('/payments/:id', permission('payments', 'read'), controller.getPayment);
  router.use((request, response) => response.status(404).json({ success: false, message: 'Accounting endpoint was not found.' }));
  return router;
}

export default createAccountingRouter();
