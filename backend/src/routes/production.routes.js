import { createProductionSketchService } from '../services/production-sketch.service.js';
import { Router } from 'express';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createProductionJobOrdersService } from '../services/production-job-orders.service.js';
import { createProductionJobOrdersController } from '../controllers/production-job-orders.controller.js';

export function createProductionRouter({ service = createProductionJobOrdersService({ db: pool }), validateSessionService = validateSession, updateSessionActivityService = updateSessionActivity, permissionChecker = hasPermission, sketchService = createProductionSketchService({ db: pool }) } = {}) {
  const router = Router();
  const permission = createPermissionMiddleware({ permissionChecker });
  router.use((request, response, next) => { response.set('Cache-Control', 'no-store'); return next(); });
  router.use(createAuthenticationMiddleware({ validateSession: validateSessionService, updateSessionActivity: updateSessionActivityService }));
  router.use((request, response, next) => request.auth?.accountType === 'employee'
    ? next()
    : response.status(403).json({ success: false, message: 'Employee access is required.' }));
  router.use(createRoleMiddleware(['production', 'admin', 'owner', 'operations']));
  router.use(permission('production', 'read'));
  const controller = createProductionJobOrdersController({ service });
  router.get('/dashboard', controller('dashboard'));
  router.get('/job-orders', controller('list'));

  const sketchFailure = (res, result) => {
    const status = {
      FORBIDDEN: 403,
      VALIDATION_ERROR: 400,
      NOT_FOUND: 404
    }[result?.code] ?? 503;

    return res.status(status).json({
      success: false,
      code: result?.code ?? 'SERVICE_UNAVAILABLE',
      message: 'The product sketch could not be retrieved.'
    });
  };

  router.get('/job-orders/:id/sketches', async (req, res) => {
    try {
      const result = await sketchService.list(
        req.auth, req.params.id
      );

      return result.success
        ? res.json({ success:true, data:result.data })
        : sketchFailure(res,result);
    } catch {
      return sketchFailure(res);
    }
  });

  router.get(
    '/job-orders/:id/items/:itemId/sketches/:fileId',
    async (req,res) => {
      try {
        const result = await sketchService.retrieve(
          req.auth,req.params.id,
          req.params.itemId,req.params.fileId
        );

        if (!result.success) return sketchFailure(res,result);

        const file = result.data;

        const filename = file.originalFilename
          .replace(/[^a-zA-Z0-9._-]/g,'_');

        res.set('Cache-Control','no-store');
        res.set('X-Content-Type-Options','nosniff');
        res.set('Content-Security-Policy',"sandbox; default-src 'none'");
        res.set('Content-Type',file.mimeType);
        res.set('Content-Disposition',`inline; filename="${filename}"`);

        return res.status(200).send(file.buffer);
      } catch {
        return sketchFailure(res);
      }
    }
  );

  router.get('/job-orders/:id', controller('detail'));
  router.use((request, response) => response.status(404).json({ success: false, message: 'Production endpoint was not found.' }));
  return router;
}

export default createProductionRouter();
