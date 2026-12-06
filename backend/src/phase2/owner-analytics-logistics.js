import {ok} from "./core.js";
import {productionReportingPeriod} from "./owner-analytics-production.js";
import {buildLogisticsReport} from "./owner-logistics-calculation.js";
import {logisticsHandoffPredicate} from "./logistics.js";
import {jobOrderReferenceSql} from "./job-order-reference.js";

function eventDate(previousStatus,nextStatus,dateColumn){
  return [
    "(SELECT CASE WHEN COUNT(*)=1 THEN",
    "DATE_FORMAT(DATE_ADD(MAX(ae.occurred_at), INTERVAL 8 HOUR),'%Y-%m-%d')",
    "ELSE NULL END FROM audit_event ae",
    "WHERE ae.subject_type='delivery'",
    "AND ae.subject_id=d.delivery_id",
    "AND ae.action='delivery.status_changed'",
    "AND JSON_UNQUOTE(JSON_EXTRACT(ae.before_value,'$.status'))="+previousStatus,
    "AND JSON_UNQUOTE(JSON_EXTRACT(ae.after_value,'$.status'))="+nextStatus,
    "AND DATE(ae.occurred_at)=DATE(d."+dateColumn+")",
    "AND ae.occurred_at<=?)"
  ].join(" ");
}

export function createOwnerLogisticsService({
  db,clock=()=>new Date()
}){
  return {
    async report(query={}){
      const now=clock();
      const period=productionReportingPeriod(query,now);

      if(!period)return {
        success:false,code:"VALIDATION_ERROR"
      };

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

        const [rows]=await connection.execute([
          "SELECT CAST(d.delivery_id AS CHAR) id,",
          "CAST(d.jo_id AS CHAR) jobOrderId,",
          jobOrderReferenceSql()+" jobOrderReference,",
          "c.company_name client,",
          "dm.method_name method,d.status,",
          "1 handoffEligible,",
          "DATE_FORMAT(d.estimated_delivery_date,'%Y-%m-%d') estimatedDate,",
          eventDate("'pending'","'in_transit'","dispatch_date")+" dispatchDate,",
          eventDate("'in_transit'","d.status","delivered_date")+" completedDate",
          "FROM delivery d",
          "JOIN job_order j ON j.jo_id=d.jo_id",
          "JOIN purchase_order p ON p.po_id=j.po_id",
          "JOIN quotation q ON q.quotation_id=p.quotation_id",
          "JOIN inquiry i ON i.inquiry_id=q.inquiry_id",
          "JOIN client c ON c.client_id=i.client_id",
          "JOIN delivery_method dm ON dm.delivery_method_id=d.delivery_method_id",
          "WHERE "+logisticsHandoffPredicate,
          "AND d.status IN ('pending','in_transit','delivered','picked_up')",
          "AND d.created_at<=?",
          "ORDER BY d.delivery_id DESC",
          "LIMIT 20001"
        ].join(" "),[
          period.cutoff,period.cutoff,period.cutoff
        ]);

        if(!Array.isArray(rows)||rows.length>20000){
          throw Error("SOURCE_LIMIT_EXCEEDED");
        }

        const today=new Date(
          now.getTime()+28800000
        ).toISOString().slice(0,10);

        const report=buildLogisticsReport(
          period.month,rows,today
        );

        await connection.rollback();
        clean=true;

        return ok({
          ...report,
          timezone:"Asia/Manila",
          generatedAt:now.toISOString()
        });

      }catch{
        return {
          success:false,code:"SERVICE_UNAVAILABLE"
        };
      }finally{
        if(connection){
          if(clean)connection.release();
          else connection.destroy();
        }
      }
    }
  };
}
