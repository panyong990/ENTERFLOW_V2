import {ok,fail} from "./core.js";
import {productionReportingPeriod} from "./owner-analytics-production.js";
import {jobOrderReferenceSql} from "./job-order-reference.js";

function decimal(value){
  if(typeof value!=="string" ||
    !/^-?\d+(\.\d{1,4})?$/.test(value))
    return null;

  const negative=value.startsWith("-");
  const [whole,fraction=""]=value.replace(/^-/,"").split(".");
  const result=BigInt(whole+fraction.padEnd(4,"0"));
  return negative?-result:result;
}

export function classifyMovement(row){
  if(row.quantityStatusBefore!=="verified")
    return "excluded";

  const before=decimal(row.previousQty);
  const after=decimal(row.newQty);
  const change=decimal(row.quantityChange);

  if(before===null || after===null || change===null ||
    before<0n || after<0n || after-before!==change)
    return "excluded";

  if(row.reason==="Restocked from supplier" &&
     change>0n && row.jobOrderId===null)
    return "stockIn";

  if(["Job Order material consumption",
      "Production shortage supply"].includes(row.reason) &&
     change<0n && row.jobOrderId!=null)
    return "stockOut";

  return "excluded";
}

export function buildMovementReport(month,rows){
  const first=new Date(month+"-01T00:00:00Z");
  const offset=(first.getUTCDay()+6)%7;

  const last=new Date(Date.UTC(
    first.getUTCFullYear(),first.getUTCMonth()+1,0
  )).getUTCDate();

  const weeks=Array.from({
    length:Math.ceil((last+offset)/7)
  },(_,i)=>({
    key:i+1,
    label:"Week "+(i+1),
    start:month+"-"+String(Math.max(1,i*7-offset+1)).padStart(2,"0"),
    end:month+"-"+String(Math.min(last,(i+1)*7-offset)).padStart(2,"0"),
    stockIn:0,
    stockOut:0,
    excluded:0,
    records:[]
  }));

  const totals={stockIn:0,stockOut:0,excluded:0};
  const ids=new Set();

  for(const row of rows){
    if(typeof row.id!=="string" || ids.has(row.id))
      throw new Error("Invalid movement identity");

    ids.add(row.id);

    const time=new Date(row.recordedAt).getTime();

    if(!Number.isFinite(time))
      throw new Error("Invalid movement timestamp");

    const day=new Date(time+28800000).toISOString().slice(0,10);

    if(day.slice(0,7)!==month)
      throw new Error("Movement outside reporting month");

    const index=Math.floor((Number(day.slice(-2))-1+offset)/7);
    const category=classifyMovement(row);

    weeks[index][category]++;
    totals[category]++;

    if(category!=="excluded"){
      weeks[index].records.push({...row,category,reportingDate:day});
    }
  }

  return {month,timezone:"Asia/Manila",totals,weeks,
    totalRecords:rows.length};
}

export function createOwnerInventoryMovementService({
  db,clock=()=>new Date()
}){
  return {
    async report(query={}){
      const now=clock();
      const period=productionReportingPeriod(query,now);

      if(!period) return fail("VALIDATION_ERROR");

      let connection;
      let clean=false;

      try{
        connection=await db.getConnection();

        await connection.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        );

        await connection.query(
          "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
        );

        const [rows]=await connection.execute(
          [
            "SELECT CAST(sm.movement_id AS CHAR) id,",
            "CAST(sm.raw_material_id AS CHAR) materialId,",
            "m.material_name material,",
            "sm.movement_reason reason,",
            "sm.quantity_status_before quantityStatusBefore,",
            "CAST(sm.qty_before AS CHAR) previousQty,",
            "CAST(sm.qty_after AS CHAR) newQty,",
            "CAST(sm.qty_change AS CHAR) quantityChange,",
            "u.abbreviation unit,",
            "CAST(sm.jo_id AS CHAR) jobOrderId,",
            "sm.reference_no reference,",
            jobOrderReferenceSql()+" jobOrderReference,",
            "CONCAT(DATE_FORMAT(sm.created_at,'%Y-%m-%dT%H:%i:%s.'),",
            "LEFT(DATE_FORMAT(sm.created_at,'%f'),3),'Z') recordedAt",
            "FROM stock_movement sm",
            "LEFT JOIN job_order j ON j.jo_id=sm.jo_id",
            "JOIN raw_material m ON m.material_id=sm.raw_material_id",
            "JOIN unit_of_measure u ON u.uom_id=sm.uom_id",
            "WHERE sm.item_type='raw_material'",
            "AND sm.created_at>=? AND sm.created_at<?",
            "AND sm.created_at<=?",
            "ORDER BY sm.created_at,sm.movement_id",
            "LIMIT 20001"
          ].join(" "),
          [period.start,period.end,period.cutoff]
        );

        if(!Array.isArray(rows) || rows.length>20000)
          throw new Error("SOURCE_LIMIT_EXCEEDED");

        const report=buildMovementReport(period.month,rows);

        await connection.rollback();
        clean=true;

        return ok({
          ...report,
          generatedAt:now.toISOString()
        });
      }catch{
        return fail("SERVICE_UNAVAILABLE");
      }finally{
        if(connection){
          if(clean) connection.release();
          else connection.destroy();
        }
      }
    }
  };
}
