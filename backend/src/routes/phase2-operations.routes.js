import { createProductionSketchService } from '../services/production-sketch.service.js';
import { createOperationsFinishedGoodsDetailService } from '../services/operations-finished-goods-detail.service.js';
import { createOperationsFinishedGoodsService } from '../services/operations-finished-goods.service.js';
import { createWarehouseMaterialHistoryService } from '../services/warehouse-material-history.service.js';
import { readOperationsProductionSummary } from '../phase2/production-dashboard.js';
import { createOperationsOrdersService } from '../services/operations-orders.service.js';
import { createOperationsDashboardService } from '../services/operations-dashboard.service.js';
import { createShipmentReadService } from '../phase2/logistics.js';
import { Router, json } from 'express';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { createPermissionMiddleware } from '../middleware/permission.middleware.js';
import { createRoleMiddleware } from '../middleware/role.middleware.js';
import { createOriginMiddleware } from '../middleware/origin.middleware.js';
import { createDocumentUploadMiddleware } from '../middleware/document-upload.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createSalesOrdersService } from '../services/sales-orders.service.js';
import { createProductionJobOrdersService } from '../services/production-job-orders.service.js';
import { createAccountingService } from '../services/accounting.service.js';
import { createDocumentWorkflowsService } from '../services/document-workflows.service.js';
import { createDeliveryOperations } from '../phase2/logistics.js';
import { createWarehouseShortageService } from '../phase2/warehouse-shortages.js';
import { createSalesNotificationsService } from '../services/sales-notifications.service.js';
import { createSalesDashboardService } from '../services/sales-dashboard.service.js';
import { ok, read, rows,object,failure } from '../phase2/core.js';
import { respondPhase2 } from '../controllers/phase2-response.js';
export function createPhase2OperationsRouter({
  db = pool,
  validateSessionService = validateSession,
  updateSessionActivityService = updateSessionActivity,
  permissionChecker = hasPermission,
  appOrigin = process.env.APP_ORIGIN,
  storage,
  bucketName
} = {}) {
  const router = Router(),
    permission = createPermissionMiddleware({
      permissionChecker
    }),
    origin = createOriginMiddleware({
      appOrigin
    });
  const sales = createSalesOrdersService({
      db
    }),
    production = createProductionJobOrdersService({
      db
    }),
    accounting = createAccountingService({
      db
    }),
    delivery = createDeliveryOperations({
      db
    }),
    documents = createDocumentWorkflowsService({
      db,
      storage,
      bucketName
    }),
    notifications = createSalesNotificationsService({
      db
    });
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(createAuthenticationMiddleware({
    validateSession: validateSessionService,
    updateSessionActivity: updateSessionActivityService
  }));
  const role = roles => createRoleMiddleware(roles);
  const action = work => async (req, res) => {
    try {
      return respondPhase2(res, await work(req));
    } catch(error) {
      return respondPhase2(res,failure(error));
    }
  };
  const operationsDashboard = createOperationsDashboardService({db});
  const operationsOrders = createOperationsOrdersService({db});

  const operationsFinishedGoodsDetail =
    createOperationsFinishedGoodsDetailService({db});

  const warehouseFinishedGoodsDetail =
    createOperationsFinishedGoodsDetailService({
      db,
      accessRole: 'warehouse'
    });

  router.get(
    '/warehouse/inventory/finished-goods/detail/:source/:id',
    role(['warehouse']),
    permission('inventory', 'read'),
    action(req => warehouseFinishedGoodsDetail.detail(
      req.auth,
      req.params.source,
      req.params.id,
      req.query
    ))
  );

  router.get(
    '/operations/inventory/finished-goods/:source/:id',
    role(['operations']),
    permission('inventory', 'read'),
    action(req => operationsFinishedGoodsDetail.detail(
      req.auth,
      req.params.source,
      req.params.id,
      req.query
    ))
  );

  const operationsFinishedGoods =
    createOperationsFinishedGoodsService({db});

  const warehouseFinishedGoodsActivity =
    createOperationsFinishedGoodsService({
      db,
      accessRole: 'warehouse'
    });

  router.get(
    '/warehouse/inventory/finished-goods/activity',
    role(['warehouse']),
    permission('inventory', 'read'),
    action(req => warehouseFinishedGoodsActivity.list(
      req.auth, req.query
    ))
  );

  router.get(
    '/operations/inventory/finished-goods',
    role(['operations']),
    permission('inventory', 'read'),
    action(req => operationsFinishedGoods.list(
      req.auth, req.query
    ))
  );

  router.get(
    '/operations/orders/summary',
    role(['operations']),
    permission('orders','read'),
    action(req => operationsOrders.summary(req.auth))
  );

  router.get(
    '/operations/orders/:id',
    role(['operations']),
    permission('orders','read'),
    action(req => operationsOrders.detail(
      req.auth, req.params.id
    ))
  );

  router.get(
    '/operations/orders',
    role(['operations']),
    permission('orders','read'),
    action(req => operationsOrders.list(req.auth, req.query))
  );

  router.get(
    '/operations/dashboard',
    role(['operations']),
    permission('reports','read'),
    action(req => operationsDashboard.getDashboard(req.auth))
  );

  const warehouseShortages = createWarehouseShortageService({db});
  router.get('/warehouse/shortages', role(['warehouse']), permission('inventory','read'), action(req => warehouseShortages.list(req.auth)));
  router.post('/warehouse/job-orders/:id/shortages/:reportId/supply', role(['warehouse']), permission('inventory','update'), origin, json({limit:'4kb'}), action(req => warehouseShortages.supply(req.auth,req.params.id,req.params.reportId,req.body)));
  const notificationScope = roleCode => ({ accountingFacingOnly: roleCode === 'accounting', salesFacingOnly: roleCode === 'sales', warehouseFacingOnly: roleCode === 'warehouse', productionFacingOnly: roleCode === 'production', logisticsFacingOnly: roleCode === 'logistics', managementFacingOnly: roleCode === 'owner' || roleCode === 'operations' });
  router.get('/notifications',permission('notifications','read'), action(req => notifications.list(req.auth.userId, req.query, notificationScope(req.auth.roleCode))));
  router.patch('/notifications/read-all',role(['sales','logistics','owner','operations']),permission('notifications','update'),origin,action(req => notifications.markAllRead(req.auth.userId,notificationScope(req.auth.roleCode))));
  router.patch('/notifications/:id/read',permission('notifications','update'), origin, action(req => notifications.markRead(req.auth.userId, req.params.id, notificationScope(req.auth.roleCode))));
  router.get('/reference-data',(req,res,next)=>['orders','inventory','production','deliveries'].some(resource=>permissionChecker(req.auth.roleCode,resource,'read'))?next():res.status(403).json({success:false,code:'FORBIDDEN',message:'Reference access is not permitted.'}), action(() => read(db, async c => ok({
    filterTypes: await rows(c, 'SELECT CAST(filter_type_id AS CHAR) id,filter_type_name name,template_group templateGroup FROM filter_type WHERE is_active=1 ORDER BY filter_type_name'),
    paymentMethods: await rows(c, 'SELECT CAST(payment_method_id AS CHAR) id,method_name name,instructions FROM payment_method WHERE is_active=1 ORDER BY method_name'),
    deliveryMethods: await rows(c, 'SELECT CAST(delivery_method_id AS CHAR) id,method_name name FROM delivery_method WHERE is_active=1 ORDER BY method_name'),
    units: await rows(c, 'SELECT CAST(uom_id AS CHAR) id,uom_name name,abbreviation FROM unit_of_measure ORDER BY uom_name'),
    materialCategories: await rows(c, 'SELECT CAST(material_category_id AS CHAR) id,category_name name FROM material_category ORDER BY category_name'),
    productionStages: await rows(c, 'SELECT CAST(stage_id AS CHAR) id,stage_name name,stage_order position FROM production_stage ORDER BY stage_order'),
    paymentTerms: [{
      code: 'NET15',
      label: '15-Day Terms'
    }, {
      code: 'NET30',
      label: '30-Day Terms'
    }]
  }))));
  router.get('/reports/summary', permission('reports', 'read'), action(() => createSalesDashboardService({
    db
  }).dashboard()));
  router.post('/sales/orders/:id/revisions/:requestId/review', role(['sales']), permission('quotations', 'update'), origin, json({
    limit: '8kb'
  }), action(req => sales.reviewRevision(req.params.id, req.params.requestId, req.body, req.auth)));
  router.post('/sales/orders/:id/quotations/:quotationId/approval', role(['sales']), permission('quotations', 'approve'), origin, json({
    limit: '4kb'
  }), action(req => sales.approveQuotation(req.params.id, req.params.quotationId, req.auth, req.body)));


  // Explicit document field allowlist.
  // Do not expose production events or internal workflow data.
  const inventoryDocumentFields = [
    'id','reference','clientName','filterName',
    'filterTypeCode','quantity','jobDate','createdAt',
    'createdBy','purchaseOrderReference',
    'productionDueDate','rush','itemCode','enterFilPN',
    'preparedByName','requestedDeliveryDate','deliveryMethodLabel'
  ];

  const inventorySpecificationFields = [
    'od1','od2','id1','id2','height','overallHeight',
    'length','width','thickness','depth','pocketCount',
    'diameter','clothCuttingWidth','clothCuttingLength',
    'springPlateCenterToCenter','springPlateWidth',
    'springPlateLength','padOd','padId','media',
    'innerCore','outerCore','oring','gasket','endCap',
    'oemPartNumber','brand','filtrationRating',
    'others','notes'
  ];

  const inventoryPick = (record, fields) =>
    Object.fromEntries(
      fields.filter(key =>
        Object.prototype.hasOwnProperty.call(record,key)
      ).map(key => [key,record[key]])
    );

  const inventoryDocumentProjection = record => ({
    ...inventoryPick(record, [
      ...inventoryDocumentFields,
      ...inventorySpecificationFields
    ]),
    trace: inventoryPick(record.trace ?? {}, [
      'createdBy','purchaseOrderReference'
    ]),
    items: record.items.map(item =>
      inventoryPick(item, [
        'id','itemName','quantity','itemCode','enterFilPN',
        ...inventorySpecificationFields
      ])
    )
  });

  // Read-only completed JO documents for inventory workspaces.
  for (const inventoryRole of ['warehouse','operations']) {
    const inventorySketches = createProductionSketchService({
      db, storage, inventoryRole
    });

    const base = '/' + inventoryRole +
      '/inventory/job-orders/:id';

    const employeeOnly = (req,res,next) =>
      req.auth?.accountType === 'employee'
        ? next()
        : res.status(403).json({success:false,code:'FORBIDDEN'});

    const documentFailure = (res,result) => {
      const status = {
        FORBIDDEN:403,
        VALIDATION_ERROR:400,
        NOT_FOUND:404
      }[result?.code] ?? 503;

      return res.status(status).json({
        success:false,
        code:result?.code ?? 'SERVICE_UNAVAILABLE',
        message:'Inventory document unavailable.'
      });
    };

    router.get(base,
      employeeOnly,
      role([inventoryRole]),
      permission('inventory','read'),
      action(async req => {
        const eligible = await inventorySketches.list(
          req.auth,req.params.id
        );

        if (!eligible.success) return eligible;

        const result = await production.detail(req.params.id);

        if (!result.success) return result;

        const record = result.data;

        if (!record ||
            String(record.id) !== String(req.params.id) ||
            !Array.isArray(record.items)) {
          return {
            success:false,
            code:'SERVICE_UNAVAILABLE'
          };
        }

        return {
          success:true,
          data:inventoryDocumentProjection(record)
        };
      })
    );

    router.get(base + '/sketches',
      employeeOnly,
      role([inventoryRole]),
      permission('inventory','read'),
      action(req => inventorySketches.list(
        req.auth,req.params.id
      ))
    );

    router.get(base + '/items/:itemId/sketches/:fileId',
      employeeOnly,
      role([inventoryRole]),
      permission('inventory','read'),
      async (req,res) => {
        try {
          const result = await inventorySketches.retrieve(
            req.auth,req.params.id,
            req.params.itemId,req.params.fileId
          );

          if (!result.success) {
            return documentFailure(res,result);
          }

          const file = result.data;
          const filename = file.originalFilename
            .replace(/[^a-zA-Z0-9._-]/g,'_');

          res.set('Cache-Control','no-store');
          res.set('X-Content-Type-Options','nosniff');
          res.set('Content-Security-Policy',"sandbox; default-src 'none'");
          res.set('Content-Type',file.mimeType);
          res.set('Content-Disposition',
            'inline; filename="' + filename + '"');

          return res.status(200).send(file.buffer);
        } catch {
          return documentFailure(res);
        }
      }
    );
  }

  router.post('/production/job-orders/:id/stages', role(['production', 'admin']), permission('production', 'update'), origin, json({
    limit: '8kb'
  }), action(req => production.stage(req.auth, req.params.id, req.body)));
  router.post('/production/job-orders/:id/complete', role(['production', 'admin']), permission('production', 'update'), origin, json({
    limit: '4kb'
  }), action(req => production.completeJobOrder(req.auth, req.params.id, req.body)));
  router.post('/production/plans', role(['production', 'admin']), permission('production', 'update'), origin, json({
    limit: '8kb'
  }), action(req => production.schedule(req.auth, req.body)));
  router.post(
    '/production/job-orders/:id/shortages/:reportId/resolve',
    role(['production','admin']),
    permission('production','update'),
    origin,
    json({limit:'4kb'}),
    action(req => production.resolveShortage(
      req.auth,req.params.id,req.params.reportId,req.body
    ))
  );

  router.post('/production/shortages', role(['production', 'admin']), permission('production', 'update'), origin, json({
    limit: '8kb'
  }), action(req => production.shortage(req.auth, req.body)));
  router.post('/warehouse/deliveries', role(['warehouse', 'admin']), permission('deliveries', 'update'), origin, json({
    limit: '32kb'
  }), action(req => delivery.create(req.auth, req.body)));
  router.post('/warehouse/deliveries/:id/waybill', role(['warehouse']), permission('waybills', 'create'), origin, json({
    limit: '4kb'
  }), (req, res, next) => req.body?.printed === true ? permission('waybills', 'update')(req, res, next) : next(),
  action(req => delivery.waybill(req.auth, req.params.id, req.body)));

  const accountingDRReads = createShipmentReadService({
    db,
    roleCode: 'accounting',
    printedWaybillOnly: true
  });

  router.get(
    '/accounting/delivery-receipts',
    role(['accounting']),
    permission('deliveryReceipts', 'read'),
    action(req => accountingDRReads.listShipments(
      req.auth, req.query
    ))
  );

  router.get(
    '/accounting/delivery-receipts/:id',
    role(['accounting']),
    permission('deliveryReceipts', 'read'),
    action(req => accountingDRReads.getShipment(
      req.auth, req.params.id
    ))
  );


  router.post(
    '/accounting/deliveries/:id/generate-receipt',
    role(['accounting']),
    permission('deliveryReceipts', 'create'),
    origin,
    json({limit:'4kb'}),
    action(req => documents.generateAccountingReceipt({
      actor:req.auth,
      deliveryId:req.params.id
    }))
  );


  router.post(
    '/accounting/deliveries/:id/correct-receipt',
    role(['accounting']),
    permission('deliveryReceipts', 'update'),
    origin,
    json({limit:'4kb'}),
    action(req => documents.correctAccountingReceipt({
      actor:req.auth,
      deliveryId:req.params.id,
      body:req.body
    }))
  );

  router.post(
    '/accounting/deliveries/:id/handoff-receipt',
    role(['accounting']),
    permission('deliveryReceipts', 'create'),
    origin,
    json({limit:'4kb'}),
    action(req => delivery.handoffReceipt(
      req.auth, req.params.id, req.body
    ))
  );

  router.post('/accounting/deliveries/:id/receipt', role(['accounting']), permission('deliveryReceipts', 'create'), origin, json({
    limit: '8kb'
  }), action(req => delivery.receipt(req.auth, req.params.id, req.body)));
  router.patch('/logistics/deliveries/:id', role(['logistics']), permission('deliveries', 'update'), origin, json({
    limit: '8kb'
  }), action(req => delivery.update(req.auth, req.params.id, req.body)));
  router.post(
    '/logistics/deliveries/:id/send-to-client',
    role(['logistics']),
    permission('deliveries', 'update'),
    origin,
    json({ limit: '4kb' }),
    action(req => delivery.sendToClient(
      req.auth, req.params.id, req.body
    ))
  );
  router.post('/logistics/deliveries/:id/signed-receipt', role(['logistics']), permission('deliveries', 'update'), origin, json({
    limit: '8kb'
  }), action(req => delivery.signedReceipt(req.auth, req.params.id, req.body)));

  router.post(
    '/client/deliveries/:id/signed-receipt',
    role(['client']),
    permission('signedDeliveryReceipts', 'create'),
    origin,
    json({ limit: '8kb' }),
    action(req => delivery.signedReceipt(
      req.auth,
      req.params.id,
      req.body
    ))
  );

  router.post(
    '/accounting/invoices/:id/official-receipt',
    role(['accounting']),
    permission('payments', 'verify'),
    origin,
    json({limit:'4kb'}),
    action(req => {
      object(req.body,['confirmed']);

      return documents.issueOfficialReceipt({
        actor:req.auth,
        invoiceId:req.params.id,
        confirmed:req.body?.confirmed
      });
    })
  );

  router.post('/accounting/proofs/:id/review', role(['accounting']), permission('payments', 'verify'), origin, json({
    limit: '8kb'
  }), action(req => {object(req.body,['decision','reason']);return accounting.reviewProof({
    paymentId: req.params.id,
    actor: req.auth,
    decision: req.body?.decision,
    reason: req.body?.reason,
    operationKey: req.get('Idempotency-Key')
  });}));
  router.post('/documents/deliveries/:id', role(['accounting', 'logistics', 'client']), (req, res, next) => permissionChecker(req.auth.roleCode, req.auth.roleCode === 'client' ? 'signedDeliveryReceipts' : req.auth.roleCode === 'accounting' ? 'deliveryReceipts' : 'deliveries', req.auth.roleCode === 'logistics' ? 'update' : 'create') ? next() : res.status(403).json({
    success: false,
    message: 'Document access is not permitted.'
  }), createOriginMiddleware({
    appOrigin,
    allowMultipart: true
  }), createDocumentUploadMiddleware(), action(req => documents.uploadDeliveryDocument({
    actor: req.auth,
    deliveryId: req.params.id,
    file: req.documentUpload.file
  })));

  router.get(
    '/documents/invoices/:id/official-receipt/:fileId',
    role(['client', 'accounting']),
    (req, res, next) =>
      permissionChecker(
        req.auth.roleCode,
        req.auth.roleCode === 'client' ? 'orders' : 'payments',
        'read'
      )
        ? next()
        : res.status(403).json({
            success: false,
            message: 'Document access is not permitted.'
          }),
    async (req, res) => {
      try {
        const result = await documents.retrieveOfficialReceipt({
          actor: req.auth,
          invoiceId: req.params.id,
          fileId: req.params.fileId
        });

        if (!result.success) {
          return respondPhase2(res, result);
        }

        res.set('Content-Type', 'application/pdf');
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        res.set(
          'Content-Security-Policy',
          "sandbox; default-src 'none'"
        );

        res.set(
          'Content-Disposition',
          'inline; filename="' +
          result.data.originalFilename.replace(
            /[^A-Za-z0-9._-]/g, '_'
          ) + '"'
        );

        return res.send(result.data.buffer);
      } catch {
        return respondPhase2(res, {
          code: 'SERVICE_UNAVAILABLE'
        });
      }
    }
  );

  router.get('/documents/deliveries/:id/files/:fileId', role(['client', 'accounting', 'logistics']), (req, res, next) => permissionChecker(req.auth.roleCode, req.auth.roleCode === 'client' ? 'orders' : req.auth.roleCode === 'accounting' ? 'deliveryReceipts' : 'deliveries', 'read') ? next() : res.status(403).json({
    success: false,
    message: 'Document access is not permitted.'
  }), async (req, res) => {
    try {
      const result = await documents.retrieveDeliveryDocument({
        actor: req.auth,
        deliveryId: req.params.id,
        fileId: req.params.fileId
      });
      if (!result.success) return respondPhase2(res, result);
      res.set('Content-Type', result.data.mimeType);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "sandbox; default-src 'none'");
      res.set('Content-Disposition', `inline; filename="${result.data.originalFilename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
      return res.send(result.data.buffer);
    } catch {
      return respondPhase2(res, {
        code: 'SERVICE_UNAVAILABLE'
      });
    }
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return res.status(error?.type === 'entity.too.large' ? 413 : 400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Invalid request body.'
    });
  });
  router.get(
    '/operations/production/summary',
    role(['operations']),
    permission('production','read'),
    action(() => readOperationsProductionSummary(db))
  );

  const operationsMaterialHistory =
    createWarehouseMaterialHistoryService({
      db,
      accessRole: 'operations'
    });

  router.get(
    '/operations/inventory/materials/:id/history',
    role(['operations']),
    permission('inventory', 'read'),
    action(req => operationsMaterialHistory.list(
      req.auth,
      req.params.id,
      req.query
    ))
  );

  return router;
}
export default createPhase2OperationsRouter();
