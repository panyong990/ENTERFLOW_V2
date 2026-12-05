import {object,requireThat,date,failure} from '../phase2/core.js';
import {validateSalesOrderListQuery} from '../validation/sales.validation.js';

export function validateOperationsNavigation(query) {
  try {
    object(query,['section','q','page','pageSize','dateRange','fromDate','toDate','followUpStatus']);
    requireThat(['inquiry','quotation','ready','jobs'].includes(query.section));
    const result=validateSalesOrderListQuery({q:query.q,page:query.page,pageSize:query.pageSize??'10'});
    requireThat(result.success);
    const dateRange=query.dateRange??'all',followUpStatus=query.followUpStatus??'all';
    requireThat(['all','today','last7Days','last30Days','custom'].includes(dateRange));
    requireThat(['all','revisionRequested','awaitingQuotation','poPending','poRejected','poReceived'].includes(followUpStatus));
    const fromDate=query.fromDate?date(query.fromDate):null,toDate=query.toDate?date(query.toDate):null;
    requireThat(!fromDate||!toDate||fromDate<=toDate);
    return {success:true,data:{...result.data,section:query.section,dateRange,fromDate,toDate,followUpStatus}};
  } catch(error){return failure(error);}
}

export function operationsNavigationWhere(q,{hasJobOrder,quotationStatus,ready,poStatus,pendingRevision}) {
  const where=[],values=[];
  const inquiry=`(i.status='inquiry' OR (i.status='quotation' AND ${quotationStatus}='draft'))`;
  if(q.section==='jobs')where.push(hasJobOrder);
  else {
    where.push(`NOT ${hasJobOrder}`);
    if(q.section==='inquiry')where.push(inquiry);
    if(q.section==='quotation')where.push(`i.status IN ('quotation','po') AND NOT (i.status='quotation' AND COALESCE(${quotationStatus},'')='draft') AND (${ready})=0`);
    if(q.section==='ready')where.push(`i.status IN ('quotation','po') AND (${ready})=1`);
  }
  if(q.followUpStatus==='awaitingQuotation')where.push(inquiry);
  if(q.followUpStatus==='revisionRequested')where.push(`i.status='quotation' AND COALESCE(${quotationStatus},'')<>'draft' AND ${pendingRevision}`);
  const po={poPending:'pending',poRejected:'rejected',poReceived:'validated'}[q.followUpStatus];
  if(po){where.push(`i.status='po' AND ${poStatus}=?`);values.push(po);}
  if(q.dateRange!=='all') {
    const today='DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)';
    if(q.dateRange==='custom'){
      if(q.fromDate){where.push('i.created_at>=DATE_SUB(CAST(? AS DATETIME),INTERVAL 8 HOUR)');values.push(q.fromDate);}
      if(q.toDate){where.push('i.created_at<DATE_SUB(DATE_ADD(CAST(? AS DATETIME),INTERVAL 1 DAY),INTERVAL 8 HOUR)');values.push(q.toDate);}
    }else{
      const days={today:0,last7Days:6,last30Days:29}[q.dateRange];
      where.push(`i.created_at>=DATE_SUB(DATE_SUB(${today},INTERVAL ? DAY),INTERVAL 8 HOUR) AND i.created_at<DATE_SUB(DATE_ADD(${today},INTERVAL 1 DAY),INTERVAL 8 HOUR)`);values.push(days);
    }
  }
  return {where,values};
}
