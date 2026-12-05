import {ok,fail} from './core.js';
import {buildStagePerformance} from './owner-production-stage-performance.js';

const sqlDate=date=>date.toISOString().slice(0,23).replace('T',' ');

export function productionReportingPeriod(query={},now=new Date()){
  if(!query || typeof query!=='object' ||
     Array.isArray(query) ||
     Object.keys(query).some(key=>key!=='month') ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())) return null;

  const month=query.month===undefined
    ? new Date(now.getTime()+28800000).toISOString().slice(0,7)
    : query.month;

  if(typeof month!=='string' ||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;

  const [year,m]=month.split('-').map(Number);

  if(year<1000 || year>9998) return null;

  return {
    month,
    start:sqlDate(new Date(Date.UTC(year,m-1,1)-28800000)),
    end:sqlDate(new Date(Date.UTC(year,m,1)-28800000)),
    cutoff:sqlDate(now)
  };
}

const scope=[
  "js.status='completed' AND",
  "j.status<>'cancelled' AND",
  "j.archived_at IS NULL AND",
  "(js.completed_at IS NULL OR",
  "(js.completed_at>=? AND js.completed_at<?",
  "AND js.completed_at<=?))"
].join(' ');

async function select(connection,sql,params,max){
  const [rows]=await connection.execute(
    sql+' LIMIT '+(max+1),params
  );

  if(!Array.isArray(rows) || rows.length>max)
    throw new Error('SOURCE_LIMIT_EXCEEDED');

  return rows;
}

export async function readProductionPerformance(connection,period){
  const params=[period.start,period.end,period.cutoff];

  const catalog=await select(connection,[
    "SELECT CAST(stage_id AS CHAR) stage_id,",
    "stage_name,stage_order,is_active",
    "FROM production_stage WHERE is_active=1",
    "ORDER BY stage_order"
  ].join(' '),[],9);

  const stages=await select(connection,[
    "SELECT CAST(js.jo_stage_id AS CHAR) id,",
    "CAST(js.jo_id AS CHAR) jobOrderId,",
    "CAST(js.stage_id AS CHAR) stageTypeId,",
    "j.jo_no reference,j.status jobStatus,",
    "j.archived_at archivedAt,js.status,",
    "js.started_at startedAt,js.completed_at completedAt",
    "FROM job_order_stage js",
    "JOIN job_order j ON j.jo_id=js.jo_id",
    "WHERE "+scope,
    "ORDER BY js.jo_stage_id"
  ].join(' '),params,10000);

  const events=await select(connection,[
    "SELECT CAST(e.stage_event_id AS CHAR) id,",
    "CAST(e.jo_stage_id AS CHAR) stageId,",
    "e.action,e.occurred_at occurredAt",
    "FROM production_stage_event e",
    "JOIN job_order_stage js ON js.jo_stage_id=e.jo_stage_id",
    "JOIN job_order j ON j.jo_id=js.jo_id",
    "WHERE "+scope,
    "ORDER BY e.jo_stage_id,e.occurred_at,e.stage_event_id"
  ].join(' '),params,100000);

  const shortages=await select(connection,[
    "SELECT CAST(r.jo_id AS CHAR) jobOrderId,",
    "CAST(r.jo_stage_id AS CHAR) stageId,",
    "r.status,r.reported_at reportedAt,",
    "r.resolved_at resolvedAt",
    "FROM material_shortage_report r",
    "WHERE EXISTS (",
    "SELECT 1 FROM job_order_stage js",
    "JOIN job_order j ON j.jo_id=js.jo_id",
    "WHERE js.jo_id=r.jo_id AND "+scope,
    ") ORDER BY r.reported_at,r.report_id"
  ].join(' '),params,50000);

  return {catalog,stages,events,shortages};
}

export function createOwnerProductionService({
  db,clock=()=>new Date()
}){
  return {
    async report(query={}){
      const now=clock();
      const period=productionReportingPeriod(query,now);

      if(!period) return fail('VALIDATION_ERROR');

      let connection;
      let clean=false;

      try{
        connection=await db.getConnection();

        await connection.query(
          'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'
        );

        await connection.query(
          'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
        );

        const data=await readProductionPerformance(
          connection,period
        );

        const report=buildStagePerformance({
          month:period.month,...data
        });

        await connection.rollback();
        clean=true;

        return ok({
          ...report,
          generatedAt:now.toISOString(),
          calculationBasis:'completed_stage_net_recorded_duration'
        });
      }catch{
        return fail('SERVICE_UNAVAILABLE');
      }finally{
        if(connection){
          if(clean){
            connection.release();
          }else{
            connection.destroy();
          }
        }
      }
    }
  };
}
