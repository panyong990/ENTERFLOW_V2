import {object,requireThat} from './core.js';
import {PRODUCTION_STAGE_NAMES} from './production-stage-policy.js';

const active = "j.status IN ('prepared','in_production')";
const completed = "(j.completed_at IS NOT NULL OR j.status IN ('ready_for_dispatch','delivered'))";
const today = 'DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)';
const overdue = `(${active} AND j.due_date < ${today})`;

export function productionMonitoringFilters(query) {
  object(query,['view','q','status','stage','jobStatus','dueDate','page','pageSize','createdFrom','createdTo']);
  const floor=query.view==='floor';
  requireThat(['monitoring','floor'].includes(query.view) && (query.status===undefined || query.status==='all'));
  for(const key of ['page','pageSize'])requireThat(query[key]===undefined || ['string','number'].includes(typeof query[key]) && /^[1-9]\d*$/.test(String(query[key])));
  requireThat(query.q===undefined || typeof query.q==='string');
  const stage=query.stage??'all',status=query.jobStatus??'all',due=query.dueDate??'all';
  requireThat(stage==='all' || floor&&stage==='quality' || typeof stage==='string' && /^[0-8]$/.test(stage));
  requireThat((floor?['active','completed']:['all','inProgress','completed','overdue']).includes(status));
  requireThat(['all','overdue','today','upcoming'].includes(due));
  const where=[],params=[];
  if(floor&&status==='active')where.push(`${active} AND NOT ${completed}`);
  if(query.createdFrom!==undefined||query.createdTo!==undefined){
    requireThat(floor&&[query.createdFrom,query.createdTo].every(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v)))&&query.createdFrom<query.createdTo);
    where.push('j.created_at>=? AND j.created_at<?');params.push(...[query.createdFrom,query.createdTo].map(v=>v.replace('T',' ').replace('Z','')));
  }

  // Preserve the monitoring screen's active, non-overdue In Progress filter;
  // its separate KPI retains the existing status='in_production' definition.
  if(status==='inProgress')where.push(`${active} AND NOT ${completed} AND (j.due_date IS NULL OR j.due_date >= ${today})`);
  if(status==='completed')where.push(completed);
  if(status==='overdue')where.push(overdue);
  if(due==='overdue')where.push(overdue);
  if(due==='today')where.push(`j.due_date=${today}`);
  if(due==='upcoming')where.push(`j.due_date>${today}`);
  let prefix='',join='';
  if(stage!=='all') {
    // SQL equivalent of progress(): nine canonical stages, a completed prefix,
    // at most one in-progress stage at the cursor, then only pending stages.
    // Invalid/missing progress uses the screen's existing stage-zero fallback.
    const names=PRODUCTION_STAGE_NAMES.map((name,index)=>`WHEN ${index+1} THEN '${name.replaceAll("'","''")}'`).join(' ');
    const next="MIN(CASE WHEN js.status<>'completed' THEN s.stage_order END)";
    const running="MIN(CASE WHEN js.status='in_progress' THEN s.stage_order END)";
    prefix=`WITH monitoring_stages AS (
      SELECT js.jo_id,CASE WHEN COUNT(*)=9 AND COUNT(DISTINCT s.stage_order)=9
        AND SUM(CASE WHEN BINARY s.stage_name=BINARY CASE s.stage_order ${names} END
          AND js.status IN ('pending','in_progress','completed') THEN 1 ELSE 0 END)=9
        AND COALESCE(MAX(CASE WHEN js.status='completed' THEN s.stage_order END),0)<COALESCE(${next},10)
        AND SUM(js.status='in_progress')<=1 AND (${running} IS NULL OR ${running}=${next})
        THEN COALESCE(${next}-1,9) ELSE 0 END stageCursor
      FROM job_order_stage js JOIN production_stage s ON s.stage_id=js.stage_id GROUP BY js.jo_id
    ) `;
    join=' LEFT JOIN monitoring_stages ms ON ms.jo_id=j.jo_id';
    where.push(`(COALESCE(ms.stageCursor,0)${stage==='quality'?'>=':'='}?${stage==='8'?` OR (${completed} AND ms.stageCursor=9)`:''})`);
    params.push(stage==='quality'?7:Number(stage));
  }
  return {where,params,prefix,join,order:`CASE WHEN ${active} THEN 0 WHEN ${completed} THEN 1 ELSE 2 END,j.created_at DESC,j.jo_id DESC`};
}
