import {Router} from 'express';
import {pool} from '../config/database.js';
import {hasPermission} from '../config/permissions.js';
import {createAuthenticationMiddleware} from '../middleware/auth.middleware.js';
import {validateSession,updateSessionActivity} from '../services/session.service.js';
import {createOperationsLogisticsService,operationsLogisticsAllowed} from '../services/operations-logistics.service.js';
export function createOperationsLogisticsRouter({db=pool,permissionChecker=hasPermission,service=createOperationsLogisticsService({db,permissionChecker}),validateSessionService=validateSession,updateSessionActivityService=updateSessionActivity}={}){
  const router=Router();router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
  router.use(createAuthenticationMiddleware({validateSession:validateSessionService,updateSessionActivity:updateSessionActivityService}));
  router.use((req,res,next)=>operationsLogisticsAllowed(req.auth,permissionChecker)?next():res.status(403).json({success:false,code:'FORBIDDEN',message:'Operations delivery read access is required.'}));
  router.use((req,res,next)=>req.method==='GET'?next():res.status(403).json({success:false,code:'FORBIDDEN',message:'Operations Logistics is read-only.'}));
  const respond=(operation,file=false)=>async(req,res)=>{try{
    const result=await service[operation](req.auth,...(operation==='list'?[req.query]:[req.params.id,req.params.fileId]));
    if(result.success){if(!file)return res.json({success:true,data:result.data});const f=result.data;
      res.set('X-Content-Type-Options','nosniff');res.set('Content-Security-Policy',"sandbox; default-src 'none'");res.set('Content-Type',f.mimeType);
      res.set('Content-Disposition',`inline; filename="${f.originalFilename.replace(/[^A-Za-z0-9._-]/g,'_')}"`);return res.send(f.buffer);}
    const status={FORBIDDEN:403,NOT_FOUND:404,VALIDATION_ERROR:400}[result.code]??503;
    return res.status(status).json({success:false,code:status===503?'SERVICE_UNAVAILABLE':result.code,message:'Operations Logistics data is unavailable.'});
  }catch{return res.status(503).json({success:false,code:'SERVICE_UNAVAILABLE',message:'Operations Logistics is temporarily unavailable.'});}};
  router.get('/',respond('list'));router.get('/:id',respond('detail'));router.get('/:id/waybill',respond('waybill'));router.get('/:id/files/:fileId',respond('document',true));return router;
}
export default createOperationsLogisticsRouter();
