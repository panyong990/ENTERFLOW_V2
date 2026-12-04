import { Router } from 'express';
import { pool } from '../config/database.js';
import { hasPermission } from '../config/permissions.js';
import { createAuthenticationMiddleware } from '../middleware/auth.middleware.js';
import { validateSession, updateSessionActivity } from '../services/session.service.js';
import { createOperationsWaybillsService, operationsWaybillAllowed } from '../services/operations-waybills.service.js';

export function createOperationsWaybillsRouter({ db=pool, permissionChecker=hasPermission,
  service=createOperationsWaybillsService({db,permissionChecker}),validateSessionService=validateSession,updateSessionActivityService=updateSessionActivity }={}) {
  const router=Router();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
  router.use(createAuthenticationMiddleware({validateSession:validateSessionService,updateSessionActivity:updateSessionActivityService}));
  router.use((req,res,next)=>operationsWaybillAllowed(req.auth,permissionChecker)?next():res.status(403).json({success:false,code:'FORBIDDEN',message:'Operations read access is required.'}));
  router.use((req,res,next)=>req.method==='GET'?next():res.status(403).json({success:false,code:'FORBIDDEN',message:'Waybill monitoring is read-only.'}));
  const respond=operation=>async(req,res)=>{
    try {
      const result=await service[operation](req.auth,...(operation==='list'?[req.query]:[req.params.id]));
      if(result.success)return res.json({success:true,data:result.data});
      const status={VALIDATION_ERROR:400,FORBIDDEN:403,NOT_FOUND:404}[result.code]??503;
      return res.status(status).json({success:false,code:status===503?'SERVICE_UNAVAILABLE':result.code,message:'Waybill monitoring records are unavailable.'});
    }catch{return res.status(503).json({success:false,code:'SERVICE_UNAVAILABLE',message:'Waybill monitoring is temporarily unavailable.'});}
  };
  router.get('/',respond('list'));
  router.get('/:id',respond('detail'));
  router.get('/:id/waybill',respond('waybill'));
  return router;
}
export default createOperationsWaybillsRouter();
