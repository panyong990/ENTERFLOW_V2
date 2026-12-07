// Retained bounded Step412 case policy. Importing this does not authorize live use.
import {boundedQuery,salesPolicy} from './read-only-browser.mjs';
export function rolePolicy(alias){return u=>{
 if(!boundedQuery(u))return false;
 const p=u.pathname;
 if(p==='/api/auth/me')return true;
 if(alias==='sales')return salesPolicy(u);
 if(p==='/api/phase2/notifications')return !['logistics','Admin','kimcom','nvindustry'].includes(alias);
 if(p==='/api/inventory')return ['operations','warehouse','production','owner'].includes(alias);
 if(p==='/api/phase2/reference-data')return !['kimcom','nvindustry'].includes(alias);
 if(alias==='Admin')return /^\/api\/admin\/(dashboard|roles|employees|clients)(\/([1-9]|10))?$/.test(p)||p==='/api/client-applications';
 if(alias==='operations')return /^\/api\/phase2\/operations\/(dashboard|orders|orders\/summary|orders\/(18|19|20)|production\/summary|inventory\/finished-goods|inventory\/materials\/(150|151)\/history)$/.test(p)||/^\/api\/operations\/(waybills|logistics)(\/(3|4)(\/waybill|\/files\/(37|38|40|41))?)?$/.test(p)||/^\/api\/production\/job-orders(\/(3|4|5))?$/.test(p);
 if(alias==='warehouse')return /^\/api\/warehouse\/(dashboard|finished-goods|shipments|waybill-history|materials\/(150|151)\/history)(\/(3|4))?$/.test(p)||p==='/api/stock-requests'||/^\/api\/phase2\/warehouse\/(shortages|inventory\/finished-goods\/activity)$/.test(p);
 if(alias==='production')return /^\/api\/production\/(dashboard|job-orders(\/(3|4|5)(\/materials|\/sketches|\/sketches\/[1-9]\d*)?)?)$/.test(p);
 if(alias==='logistics')return /^\/api\/logistics\/(dashboard|active-jobs|shipments(\/(3|4))?)$/.test(p);
 if(alias==='accountant')return /^\/api\/accounting\/(dashboard|ledger-summary|ledger-page|invoices(\/(4|5|6))?|payments(\/(5|6|7|8|9|10))?)$/.test(p)||p==='/api/documents/accounting/payment-proof-queue'||/^\/api\/phase2\/accounting\/delivery-receipts(\/(3|4))?$/.test(p)||/^\/api\/phase2\/documents\/deliveries\/(3|4)\/files\/(37|38|40|41)$/.test(p)||p==='/api/phase2/documents/invoices/4/official-receipt/44';
 if(alias==='owner')return /^\/api\/owner\/(dashboard|analytics\/(overview|details|trends|departments|revenue|sales|sales\/records|payments|production\/stage-performance|logistics|inventory\/movements|inventory\/shortages)|reports\/(executive|revenue|sales|production|inventory|logistics|payments))$/.test(p)||/^\/api\/production\/job-orders(\/(3|4|5))?$/.test(p)||p==='/api/sales/inquiry-rejections';
 if(['kimcom','nvindustry'].includes(alias))return /^\/api\/client\/(profile|dashboard|orders|notifications)$/.test(p)||/^\/api\/client\/orders\/(17|18|19|20)(\/(quotations|purchase-order|job-orders|delivery|invoices|payments))?$/.test(p)||/^\/api\/phase2\/documents\/deliveries\/(3|4)\/files\/(37|38|40|41)$/.test(p)||p==='/api/phase2/documents/invoices/4/official-receipt/44';
 return false;
};}
