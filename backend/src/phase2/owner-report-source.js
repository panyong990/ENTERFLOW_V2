import {ok, fail} from './core.js';
import {readOwnerFinancialSource} from './owner-analytics-payments.js';
import {buildOwnerPaymentReport, resolvePaymentPeriod} from './owner-payments-calculation.js';
import {buildOwnerRevenueReport} from './owner-analytics-revenue.js';
import {readOwnerSalesSource} from './owner-analytics-sales.js';
import {buildOwnerSalesReport} from './owner-sales-calculation.js';
import {presentOwnerSalesRecords} from './owner-sales-records.js';
import {quotationDisplayReferences} from './quotation-display-reference.js';
import {presentJobOrderReferences} from './job-order-reference.js';
import {createProductionReadMethods} from './production-read.js';
import {createInventoryService} from './inventory.js';
import {createOwnerProductionService} from './owner-analytics-production.js';
import {createOwnerInventoryMovementService} from './owner-analytics-inventory-movements.js';
import {createOwnerInventoryShortageService} from './owner-analytics-inventory-shortages.js';
import {createOwnerLogisticsService} from './owner-analytics-logistics.js';
import {buildOwnerProductionSchedule} from '../../../src/app/components/ownerProductionSchedule.mjs';
import {productionMonth, manilaToday} from '../../../src/app/components/productionCalendarModel.mjs';
import {buildInventoryOverview} from '../../../src/app/components/ownerInventoryOverview.mjs';

export const OWNER_REPORT_KEYS = ['revenue','sales','production','inventory','logistics','payments','executive'];
const MAX_RECORDS = 20000;

export function revenueReportQuery(month){
  const previous=new Date(month+'-01T00:00:00Z');
  previous.setUTCMonth(previous.getUTCMonth()-1);
  const base=previous.toISOString().slice(0,7);
  // Match OwnerRevenueComparison's initial recorded-totals selection.
  return {month,months:12,section:'invoices',clientId:null,page:1,pageSize:10000,
    compareBase:base<'2000-01'?month:base,compareTarget:month,comparisonMode:'recorded_totals'};
}

function verified(result) {
  if (result?.success !== true) throw Error('Incomplete report source');
  return result.data;
}

// The existing services keep their calculations and presenters. Their nested
// transaction boundaries are scoped to this adapter: the outer transaction
// alone owns the connection, isolation, rollback, release and destruction.
export function reportSnapshotAdapter(connection, deadline) {
  const boundaries = new Set([
    'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
    'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
  ]);
  const scoped = {
    async execute(sql, params = []) {
      if (typeof sql !== 'string' || !/^\s*(SELECT|WITH)\b/i.test(sql))
        throw Error('Reports permit SELECT only');
      const timeout = Math.min(15000, deadline - Date.now());
      if (timeout <= 0) throw Error('Report source time limit exceeded');
      // Bound even legacy list services whose original SELECT has no LIMIT.
      // Preserve their ordering, pagination and complete calculation inputs.
      const bounded='SELECT * FROM ('+sql+') AS owner_report_source LIMIT 100001';
      const result = await connection.execute({sql:bounded, timeout}, params);
      if (!Array.isArray(result[0]) || result[0].length > 100000)
        throw Error('Report source row limit exceeded');
      return result;
    },
    async query(sql) {
      if (!boundaries.has(sql)) throw Error('Unexpected report transaction command');
      return [[], []];
    },
    async rollback() {}, release() {}, destroy() {}
  };
  return {connection:scoped, db:{async getConnection(){return scoped;}}};
}

async function productionSource(db, month, now) {
  const reader = createProductionReadMethods(db);
  const range = productionMonth(month);
  const jobs = [];
  const ids = new Set();
  let total;
  for (let page=1; page===1 || jobs.length<total; page++) {
    const data = verified(await reader.list({
      status:'all', dueFrom:range.dueFrom, dueTo:range.dueTo,
      page:String(page), pageSize:'100'
    }));
    if (!Number.isSafeInteger(data.total) || data.total<0 || data.total>MAX_RECORDS ||
        (total!==undefined && total!==data.total) || data.page!==page ||
        !Array.isArray(data.items) || data.items.length!==Math.min(100,data.total-(page-1)*100))
      throw Error('Incomplete production report records');
    total=data.total;
    for (const job of data.items) {
      if (typeof job.id!=='string' || ids.has(job.id)) throw Error('Duplicate production record');
      ids.add(job.id);
      // Match JSON transport of the dashboard (SQL timestamps are Date objects).
      jobs.push(JSON.parse(JSON.stringify(job)));
    }
  }
  const performance=verified(await createOwnerProductionService({db,clock:()=>now}).report({month}));
  // Reuse the existing verified reference presenter rather than printing
  // historical UUID references as multi-line identifiers in management tables.
  const referenceConnection=await db.getConnection();
  const presented=await presentJobOrderReferences(referenceConnection,performance.stages.flatMap(stage=>stage.records),['reference']);
  const references=new Map(presented.map(row=>[row.stageId,row]));
  for(const stage of performance.stages){
    stage.records=stage.records.map(row=>references.get(row.stageId));
  }
  return {
    schedule:buildOwnerProductionSchedule(jobs,month,'month',manilaToday(now)),
    performance,
    generatedAt:now.toISOString()
  };
}

async function salesSource(connection, month, now) {
  const source=await readOwnerSalesSource(connection);
  const report=buildOwnerSalesReport({month,months:12,now,includeRecords:true,...source});
  const december=month.slice(0,4)+'-12';
  const latest=manilaToday(now).slice(0,7);
  const yearEnd=december>latest?latest:december;
  const annual=yearEnd===month?report:buildOwnerSalesReport({month:yearEnd,months:12,now,...source});
  const aliases=new Map();
  const inquiryIds=[...new Set([
    ...report.recordCollections.quotations,
    ...report.recordCollections.purchaseOrders
  ].map(row=>row.inquiryId))];
  for(let i=0;i<inquiryIds.length;i+=200){
    const batch=await quotationDisplayReferences(connection,{inquiryIds:inquiryIds.slice(i,i+200)});
    for(const [id,alias] of batch) aliases.set(id,alias);
  }
  const records={};
  for(const section of ['inquiries','quotations','purchaseOrders']){
    const result=presentOwnerSalesRecords(report,{section,page:1,pageSize:50000},aliases);
    if(result.records.items.length!==result.records.total) throw Error('Incomplete sales records');
    records[section]=result.records.items;
  }
  return {...report,records,annualActivity:{period:annual.period,series:annual.series.filter(row=>row.month.startsWith(month.slice(0,4)+'-'))}};
}

async function inventorySource(db, month, now, actor) {
  const payload=verified(await createInventoryService({db}).list(actor));
  if(payload.materials.length>MAX_RECORDS) throw Error('Inventory report limit exceeded');
  return {
    month, generatedAt:now.toISOString(),
    stock:buildInventoryOverview(payload),
    movements:verified(await createOwnerInventoryMovementService({db,clock:()=>now}).report({month})),
    shortages:verified(await createOwnerInventoryShortageService({db,clock:()=>now}).report({month}))
  };
}

export function createOwnerReportSource({db,clock=()=>new Date()}) {
  return {
    async report(key, query, actor) {
      if(!OWNER_REPORT_KEYS.includes(key)) return fail('VALIDATION_ERROR');
      const now=clock();
      try { resolvePaymentPeriod(query?.month,now); }
      catch { return fail('VALIDATION_ERROR'); }
      let c;
      let clean=false;
      try {
        c=await db.getConnection();
        await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
        const scoped=reportSnapshotAdapter(c,Date.now()+60000);
        const month=query.month;
        const load=async name=>{
          if(name==='revenue' || name==='payments'){
            const source=await readOwnerFinancialSource(scoped.connection);
            return name==='payments'
              ? buildOwnerPaymentReport({month,now,...source})
              : buildOwnerRevenueReport({query:revenueReportQuery(month),now,...source});
          }
          if(name==='sales') return salesSource(scoped.connection,month,now);
          if(name==='production') return productionSource(scoped.db,month,now);
          if(name==='inventory') return inventorySource(scoped.db,month,now,actor);
          return verified(await createOwnerLogisticsService({db:scoped.db,clock:()=>now}).report({month}));
        };
        let data;
        if(key==='executive'){
          data={month,generatedAt:now.toISOString(),snapshotBasis:'single_read_only_repeatable_read_transaction'};
          // Serial reads on one connection; never parallelize these queries.
          for(const name of OWNER_REPORT_KEYS.filter(k=>k!=='executive')) data[name]=await load(name);
        }else data=await load(key);
        await c.rollback();
        clean=true;
        return ok(data);
      } catch { return fail('SERVICE_UNAVAILABLE'); }
      finally { if(c){ if(clean)c.release(); else c.destroy(); } }
    }
  };
}
