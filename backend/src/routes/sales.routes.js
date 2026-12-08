import { createDocumentUploadMiddleware } from '../middleware/document-upload.middleware.js';
import { Router, json } from 'express';
import { createFinishedGoodsReadService } from '../services/finished-goods-read.service.js';
import { createSalesTopClientsService } from '../services/sales-top-clients.service.js';
import { createOriginMiddleware } from '../middleware/origin.middleware.js';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createSalesClientsService } from '../services/sales-clients.service.js';
import { createSalesClientsController } from '../controllers/sales-clients.controller.js';
import { createSalesOrdersService } from '../services/sales-orders.service.js';
import { createSalesOrdersController } from '../controllers/sales-orders.controller.js';
import { createSalesDashboardService } from '../services/sales-dashboard.service.js';
import { createSalesDashboardController } from '../controllers/sales-dashboard.controller.js';
import { createSalesNotificationsService } from '../services/sales-notifications.service.js';
import { createSalesNotificationsController } from '../controllers/sales-notifications.controller.js';
import { createProductionJobOrdersService } from '../services/production-job-orders.service.js';

export function createSalesRouter({
  service = createSalesClientsService({ db: pool }),
  topClientsService = createSalesTopClientsService({ db: pool }),
  finishedGoodsService = createFinishedGoodsReadService({
    db: pool,
    audience: 'sales'
  }),
  ordersService = createSalesOrdersService({ db: pool }),
  dashboardService = createSalesDashboardService({ db: pool }),
  notificationsService = createSalesNotificationsService({ db: pool }),
  productionCalendarService = createProductionJobOrdersService({ db: pool }),
  validateSessionService = validateSession,
  updateSessionActivityService = updateSessionActivity,
  permissionChecker = hasPermission
} = {}) {
  const router = Router();
  const permission = createPermissionMiddleware({ permissionChecker });
  const requireSalesRole = createRoleMiddleware(['sales']);
  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    return next();
  });
  router.use(createAuthenticationMiddleware({
    validateSession: validateSessionService,
    updateSessionActivity: updateSessionActivityService
  }));
  // Deliberately narrow exception to the existing Sales-only operational router.
  router.get('/inquiry-rejections', createRoleMiddleware(['sales','owner']),
    (req,res,next) => req.auth.accountType === 'employee' ? next() : res.status(403).json({success:false,message:'Employee access is required.'}),
    permission('orders','read'), createSalesOrdersController({service:ordersService})('rejectionHistory'));
  router.use((request, response, next) => {
    if (request.auth?.accountType !== 'employee') {
      return response.status(403).json({ success: false, message: 'Employee access is required.' });
    }
    return requireSalesRole(request, response, next);
  });
  router.get(
    '/finished-goods',
    permission('orders', 'read'),
    permission('inventory', 'read'),
    async (request, response) => {
      try {
        const result = await finishedGoodsService.listFinishedGoods(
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
          VALIDATION_ERROR: 400,
          FORBIDDEN: 403
        }[result.code] ?? 503;

        return response.status(status).json({
          success: false,
          code: status === 503
            ? 'SERVICE_UNAVAILABLE'
            : result.code,
          message: 'Finished goods activity could not be loaded.'
        });
      } catch {
        return response.status(503).json({
          success: false,
          code: 'SERVICE_UNAVAILABLE',
          message: 'Finished goods activity is temporarily unavailable.'
        });
      }
    }
  );

  router.get('/top-clients', permission('clients', 'read'), permission('orders', 'read'), permission('invoices', 'read'), async (request, response) => {
    try {
      const result = await topClientsService.list(request.auth, request.query);
      if (result.success) return response.json({ success: true, data: result.data });
      const status = { FORBIDDEN: 403, VALIDATION_ERROR: 400 }[result.code] ?? 503;
      return response.status(status).json({ success: false, code: status === 503 ? 'SERVICE_UNAVAILABLE' : result.code, message: 'Client ranking could not be loaded.' });
    } catch {
      return response.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: 'Client ranking is temporarily unavailable.' });
    }
  });
  router.get('/clients', permission('clients', 'read'), createSalesClientsController({ service })('list'));
  router.post('/orders/:id/rejection', permission('inquiries','update'), permission('orders','update'),
    createOriginMiddleware(), json({limit:'32kb'}), createSalesOrdersController({service:ordersService})('rejectInquiry'),
    (error,req,res,next) => {
      if (res.headersSent) return next(error);
      const status=error?.type==='entity.too.large'?413:['charset.unsupported','encoding.unsupported'].includes(error?.type)?415:400;
      return res.status(status).json({success:false,code:'VALIDATION_ERROR',message:'Invalid rejection request body.'});
    });
  router.post('/orders/:id/cancellation/:requestId/accept', permission('inquiries','update'), permission('orders','update'),
    createOriginMiddleware(), createSalesOrdersController({ service: ordersService })('acceptCancellation'));
  router.post('/orders/:id/cancellation/:requestId/decline', permission('inquiries','update'), permission('orders','update'),
    createOriginMiddleware(),json({limit:'8kb'}), createSalesOrdersController({ service: ordersService })('declineCancellation'));

  router.get(
    '/clients/:id/internal-notes',
    permission('clients', 'read'),
    createSalesClientsController({ service })('readNotes')
  );

  router.patch(
    '/clients/:id/internal-notes',
    permission('clients', 'read'),
    permission('clients', 'update'),
    createOriginMiddleware(),
    json({ limit: '16kb' }),
    createSalesClientsController({ service })('updateNotes'),
    (error, req, res, next) => {
      if (res.headersSent) return next(error);
      const status = error?.type === 'entity.too.large' ? 413 : 400;
      return res.status(status).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Invalid internal notes request.'
      });
    }
  );

  router.get('/clients/:id', permission('clients', 'read'), createSalesClientsController({ service })('detail'));
  router.patch(
    '/clients/:id',
    permission('clients', 'read'),
    permission('clients', 'update'),
    createOriginMiddleware(),
    json({ limit: '8kb' }),
    createSalesClientsController({ service })('updateProfile'),
    (error, req, res, next) => {
      if (res.headersSent) return next(error);
      const status = error?.type === 'entity.too.large'
        ? 413
        : ['charset.unsupported', 'encoding.unsupported'].includes(error?.type)
          ? 415 : 400;

      return res.status(status).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Invalid client profile request body.'
      });
    }
  );
  router.post('/orders/:id/quotations', permission('orders', 'read'), permission('orders', 'update'), permission('quotations', 'create'),
    createOriginMiddleware(), json({ limit: '64kb' }), createSalesOrdersController({ service: ordersService })('createQuotation'),
    (error, req, res, next) => {
      if (res.headersSent) return next(error);
      const status = error?.type === 'entity.too.large' ? 413 : ['charset.unsupported', 'encoding.unsupported'].includes(error?.type) ? 415 : 400;
      return res.status(status).json({ success: false, code: 'VALIDATION_ERROR', message: 'Invalid quotation request body.' });
    });
  router.get('/dashboard', permission('inquiries', 'read'), permission('quotations', 'read'), permission('orders', 'read'), permission('clients', 'read'), createSalesDashboardController({ service: dashboardService }));
  router.get('/notifications', permission('notifications', 'read'), createSalesNotificationsController({ service: notificationsService }));
  router.get('/production-calendar', permission('orders', 'read'), async (request, response) => {
    const { dueFrom, dueTo, page = '1', pageSize = '100' } = request.query;
    const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    const span = validDate(dueFrom) && validDate(dueTo)
      ? (Date.parse(`${dueTo}T00:00:00Z`) - Date.parse(`${dueFrom}T00:00:00Z`)) / 86400000
      : -1;
    if (span < 0 || span > 41 || !/^[1-9]\d{0,3}$/.test(String(page)) ||
        !/^(?:[1-9]\d?|100)$/.test(String(pageSize))) {
      return response.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'A valid bounded calendar date range is required.' });
    }
    try {
      const result = await productionCalendarService.list({ status: 'all', dueFrom, dueTo, page, pageSize });
      if (!result?.success) {
        const status = result?.code === 'VALIDATION_ERROR' ? 400 : 503;
        return response.status(status).json({ success: false, code: result?.code ?? 'SERVICE_UNAVAILABLE', message: 'Production deadlines could not be loaded.' });
      }
      const { items, total, page: currentPage, pageSize: size } = result.data;
      return response.json({ success: true, data: {
        items: items.map(job => ({
          id: job.id, reference: job.reference, clientName: job.clientName ?? null,
          productSummary: job.productSummary ?? null, firstItemName: job.firstItemName ?? null,
          itemCount: job.itemCount, status: job.status,
          productionDueDate: job.productionDueDate ?? null, completedAt: job.completedAt ?? null,
          paused: job.paused, currentStageLabel: job.currentStageLabel ?? null
        })), total, page: currentPage, pageSize: size
      } });
    } catch {
      return response.status(503).json({ success: false, code: 'SERVICE_UNAVAILABLE', message: 'Production deadlines are temporarily unavailable.' });
    }
  });
  router.get('/orders', permission('orders', 'read'), createSalesOrdersController({ service: ordersService })('list'));
  router.get('/orders/:id', permission('orders', 'read'), createSalesOrdersController({ service: ordersService })('detail'));
  router.get('/orders/:id/quotations', permission('orders', 'read'), permission('quotations', 'read'), createSalesOrdersController({ service: ordersService })('quotations'));
  router.get('/orders/:id/purchase-order', permission('orders', 'read'), createSalesOrdersController({ service: ordersService })('purchaseOrder'));
  router.post('/orders/:id/purchase-order/process', permission('orders', 'update'), createOriginMiddleware(), json({ limit: '16kb' }), createSalesOrdersController({ service: ordersService })('processPurchaseOrder'));
  router.post('/orders/:id/invoice', permission('orders', 'update'), permission('invoices', 'create'), createOriginMiddleware(), createSalesOrdersController({ service: ordersService })('generateInvoice'));
  router.post('/orders/:id/job-orders', permission('orders', 'update'), createOriginMiddleware({ allowMultipart: true }),
    (request, response, next) => {
      if (request.is('multipart/form-data')) {
        return createDocumentUploadMiddleware({ multiple: true, extraFields: ['payload'], maxFiles: 10, maxFieldBytes: 65536 })(request, response, next);
      }
      return json({ limit: '8kb' })(request, response, next);
    },
    (request, response, next) => {
      if (!request.documentUpload) return next();

      try {
        const payload = JSON.parse(request.documentUpload.fields.payload);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Invalid payload');
        }

        request.body = payload;
        return next();
      } catch {
        return response.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Invalid Job Order payload.'
        });
      }
    },
    createSalesOrdersController({ service: ordersService })('createJobOrders'));
  router.get('/orders/:id/job-orders', permission('orders', 'read'), createSalesOrdersController({ service: ordersService })('jobOrders'));
  router.get('/orders/:id/delivery', permission('orders', 'read'), createSalesOrdersController({ service: ordersService })('delivery'));
  router.get('/orders/:id/stock-availability', permission('orders', 'read'), permission('inventory', 'read'), createSalesOrdersController({ service: ordersService })('stockAvailability'));
  router.use((request, response) => response.status(404).json({ success: false, message: 'Sales endpoint was not found.' }));
  return router;
}

export default createSalesRouter();
