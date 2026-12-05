import {ok,fail} from "./core.js";
import {productionReportingPeriod} from "./owner-analytics-production.js";
import {jobOrderReferenceSql} from "./job-order-reference.js";

function timestamp(value){
  if(value==null)return null;
  const time=new Date(value).getTime();
  if(!Number.isFinite(time))
    throw Error("Invalid shortage timestamp");
  return time;
}

function reportingMonth(time){
  return new Date(time+28800000).toISOString().slice(0,7);
}

function quantity(value){
  if(typeof value!=="string" ||
     !/^-?\d+(\.\d{1,4})?$/.test(value))
    throw Error("Invalid shortage quantity");

  const [whole,fraction=""]=value.replace(/^-/,"").split(".");
  const result=BigInt(whole+fraction.padEnd(4,"0"));
  return value.startsWith("-")?-result:result;
}

export function buildShortageReport(month,rows,now){
  const records={
    pending:[],
    supplied:[],
    resolved:[]
  };

  const affected=new Set();
  const seen=new Set();
  let resolutionTotal=0;

  for(const row of rows){
    if(typeof row.id!=="string" || seen.has(row.id))
      throw Error("Invalid shortage identity");

    seen.add(row.id);

    const reported=timestamp(row.reportedAt);
    const supplied=timestamp(row.suppliedAt);
    const resolved=timestamp(row.resolvedAt);

    if(reported===null || reported>now.getTime())
      throw Error("Invalid reporting time");

    if(quantity(row.quantityNeeded)<=0n)
      throw Error("Invalid required quantity");

    if(supplied!==null){
      if(supplied<reported || supplied>now.getTime() ||
         row.supplyMaterialId!==row.materialId ||
         row.supplyJobOrderId!==row.jobOrderId ||
         row.supplyReason!=="Production shortage supply" ||
         quantity(row.supplyDeduction)!==-quantity(row.quantityNeeded))
        throw Error("Invalid supply provenance");
    }

    let status;

    if(row.storedStatus==="resolved"){
      if(resolved===null || supplied===null ||
         resolved<supplied || resolved>now.getTime())
        throw Error("Invalid resolution history");

      if(reportingMonth(resolved)!==month)continue;

      status="resolved";
      resolutionTotal+=resolved-reported;

    }else if(row.storedStatus==="pending" && resolved===null){

      if(!["prepared","in_production"].includes(row.jobStatus) ||
         row.archivedAt!=null || row.completedAt!=null)
        continue;

      status=supplied===null?"pending":"supplied";
      affected.add(row.jobOrderId);

    }else{
      throw Error("Unsupported shortage state");
    }

    records[status].push({
      id:row.id,
      materialId:row.materialId,
      material:row.material,
      jobOrderId:row.jobOrderId,
      jobOrderReference:row.jobOrderReference,
      quantityNeeded:row.quantityNeeded,
      unit:row.unit,
      description:row.description,
      status,
      reportedAt:new Date(reported).toISOString(),
      suppliedAt:supplied===null?null:new Date(supplied).toISOString(),
      resolvedAt:resolved===null?null:new Date(resolved).toISOString(),
      supplyDurationMs:supplied===null?null:supplied-reported,
      resolutionDurationMs:resolved===null?null:resolved-reported,
      elapsedMs:(resolved??now.getTime())-reported
    });
  }

  return {
    month,
    generatedAt:now.toISOString(),
    timezone:"Asia/Manila",
    counts:{
      pending:records.pending.length,
      supplied:records.supplied.length,
      resolved:records.resolved.length
    },
    affectedActiveJobOrders:affected.size,
    averageResolutionMs:records.resolved.length
      ?resolutionTotal/records.resolved.length
      :null,
    records
  };
}

export function createOwnerInventoryShortageService({
  db,clock=()=>new Date()
}){
  return {
    async report(query={}){
      const now=clock();
      const period=productionReportingPeriod(query,now);

      if(!period)return fail("VALIDATION_ERROR");

      const cutoff=now.toISOString().replace("T"," ").slice(0,-1);

      let c;
      let clean=false;

      try{
        c=await db.getConnection();

        await c.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        );

        await c.query(
          "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
        );

        const [rows]=await c.execute(
          [
            "SELECT CAST(r.report_id AS CHAR) id,",
            "CAST(r.jo_id AS CHAR) jobOrderId,",
            jobOrderReferenceSql()+" jobOrderReference,",
            "CAST(r.raw_material_id AS CHAR) materialId,",
            "m.material_name material,",
            "CAST(r.qty_needed AS CHAR) quantityNeeded,",
            "u.abbreviation unit,r.description,",
            "r.status storedStatus,r.reported_at reportedAt,",
            "r.resolved_at resolvedAt,",
            "j.status jobStatus,j.archived_at archivedAt,",
            "j.completed_at completedAt,",
            "sm.created_at suppliedAt,",
            "sm.movement_reason supplyReason,",
            "CAST(sm.raw_material_id AS CHAR) supplyMaterialId,",
            "CAST(sm.jo_id AS CHAR) supplyJobOrderId,",
            "CAST(sm.qty_change AS CHAR) supplyDeduction",
            "FROM material_shortage_report r",
            "JOIN job_order j ON j.jo_id=r.jo_id",
            "JOIN raw_material m ON m.material_id=r.raw_material_id",
            "LEFT JOIN stock_movement sm",
            "ON sm.operation_key=CONCAT('shortage-supply:',r.report_id)",
            "JOIN unit_of_measure u",
            "ON u.uom_id=COALESCE(sm.uom_id,m.uom_id)",
            "WHERE r.reported_at<=? AND (",
            "(r.status='pending' AND r.resolved_at IS NULL",
            "AND j.status IN ('prepared','in_production')",
            "AND j.archived_at IS NULL AND j.completed_at IS NULL)",
            "OR (r.status='resolved' AND r.resolved_at>=?",
            "AND r.resolved_at<? AND r.resolved_at<=?))",
            "ORDER BY r.reported_at DESC,r.report_id DESC",
            "LIMIT 20001"
          ].join(" "),
          [cutoff,period.start,period.end,cutoff]
        );

        if(!Array.isArray(rows) || rows.length>20000)
          throw Error("SOURCE_LIMIT_EXCEEDED");

        const report=buildShortageReport(period.month,rows,now);

        await c.rollback();
        clean=true;

        return ok(report);

      }catch{
        return fail("SERVICE_UNAVAILABLE");
      }finally{
        if(c){
          if(clean)c.release();
          else c.destroy();
        }
      }
    }
  };
}
