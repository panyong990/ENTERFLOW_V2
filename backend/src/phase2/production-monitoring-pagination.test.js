import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionJobOrdersService} from '../services/production-job-orders.service.js';
import {productionMonitoringFilters} from './production-monitoring-filters.js';
import {progress,PRODUCTION_STAGE_NAMES} from './production-stage-policy.js';
import {readOperationsProductionSummary} from './production-dashboard.js';

const day='2026-12-05';
const stagesFor=(id,cursor)=>PRODUCTION_STAGE_NAMES.map((label,position)=>({jobOrderId:id,id:String(BigInt(id)*10n+BigInt(position+1)),stageId:String(position+1),label,position,status:position<cursor?'completed':'pending'}));
const source=Array.from({length:245},(_,index)=>{
  const id=String(index+1),status=['prepared','in_production','ready_for_dispatch','delivered','cancelled'][index%5];
  return {id,reference:`JO-2026-${id.padStart(4,'0')}`,purchaseOrderReference:`PO-${id}`,clientName:`Customer ${index+1}`,status,createdAt:new Date(Date.UTC(2026,0,1+index)).toISOString(),completedAt:['ready_for_dispatch','delivered'].includes(status)?'2026-12-01T00:00:00Z':null,productionDueDate:index%4===0?'2026-12-01':index%4===1?day:index%4===2?'2026-12-10':null,firstItemName:index===199?'Needle beyond hundred':'Filter',itemCount:'1',quantity:'6',unresolvedShortageCount:'0',pendingShortageCount:'0',archived:index===240,stages:stagesFor(id,index%10)};
});
const active=r=>['prepared','in_production'].includes(r.status);
const done=r=>!!r.completedAt||['ready_for_dispatch','delivered'].includes(r.status);
const overdue=r=>active(r)&&r.productionDueDate!==null&&r.productionDueDate<day;
function expected(query,records=source){
  let visible=records.filter(r=>!r.archived);
  if(query.q)visible=visible.filter(r=>[r.reference,r.purchaseOrderReference,r.clientName,r.firstItemName].some(v=>v.toLowerCase().includes(query.q.toLowerCase())));
  if(query.jobStatus==='active')visible=visible.filter(r=>active(r)&&!done(r));
  if(query.createdFrom)visible=visible.filter(r=>r.createdAt>=query.createdFrom&&r.createdAt<query.createdTo);
  if(query.jobStatus==='inProgress')visible=visible.filter(r=>active(r)&&!done(r)&&!overdue(r));
  if(query.jobStatus==='completed')visible=visible.filter(done);
  if(query.jobStatus==='overdue')visible=visible.filter(overdue);
  if(query.dueDate==='overdue')visible=visible.filter(overdue);
  if(query.dueDate==='today')visible=visible.filter(r=>r.productionDueDate===day);
  if(query.dueDate==='upcoming')visible=visible.filter(r=>r.productionDueDate>day);
  if(query.stage!==undefined&&query.stage!=='all')visible=visible.filter(r=>{
    const cursor=progress(r.stages).currentStageCursor??0;
    return query.stage==='quality'?cursor>=7:cursor===Number(query.stage)||done(r)&&cursor===9&&query.stage==='8';
  });
  const group=r=>active(r)?0:done(r)?1:2;
  return visible.sort((a,b)=>group(a)-group(b)||b.createdAt.localeCompare(a.createdAt)||(BigInt(a.id)<BigInt(b.id)?1:-1));
}
function harness(query={},records=source){
  const calls=[],controls=[],eligible=expected(query,records);
  const db={async getConnection(){return {async query(sql){controls.push(sql);},async rollback(){controls.push('ROLLBACK');},release(){controls.push('RELEASE');},destroy(){controls.push('DESTROY');},async execute(sql,p=[]){
    calls.push({sql,p});assert.equal((sql.match(/\?/g)??[]).length,p.length);
    if(sql.trimStart().startsWith('SELECT CAST(js.jo_id'))return [eligible.filter(r=>p.includes(r.id)).flatMap(r=>r.stages)];
    if(sql.includes('FROM job_order j JOIN purchase_order')){
      assert.match(sql,/j.archived_at IS NULL/);
      if(sql.includes('SELECT COUNT(DISTINCT j.jo_id)'))return [[{total:String(eligible.length)}]];
      assert.match(sql,/ORDER BY CASE WHEN j.status IN \('prepared','in_production'\).*j.created_at DESC,j.jo_id DESC LIMIT \? OFFSET \?/s);
      return [eligible.slice(Number(p.at(-1)),Number(p.at(-1))+Number(p.at(-2)))];
    }
    throw Error('Unexpected isolated SQL');
  }};}};
  return {service:createProductionJobOrdersService({db}),calls,controls,eligible};
}
const request=(query={})=>({view:'monitoring',pageSize:6,...query});
test('six per page, all eligible records beyond 100, complete unique traversal and deterministic active/completed ordering',async()=>{
  const h=harness(),ids=[];
  for(let page=1;page<=Math.ceil(h.eligible.length/6);page++){
    const r=await h.service.list(request({page}));assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,244);assert.equal(r.data.page,page);assert.equal(r.data.pageSize,6);assert.ok(r.data.items.length<=6);ids.push(...r.data.items.map(r=>r.id));
  }
  assert.equal(ids.length,244);assert.equal(new Set(ids).size,244);assert.deepEqual(ids,h.eligible.map(r=>r.id));
  assert.ok(h.controls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));assert.ok(h.controls.includes('ROLLBACK'));assert.ok(!h.controls.includes('DESTROY'));
});
test('filtered totals and searches across all records apply to count and page before LIMIT',async()=>{
  for(const query of [{q:'Needle beyond hundred'},{q:'PO-200'},{q:'Customer 200'},{jobStatus:'inProgress'},{jobStatus:'completed'},{jobStatus:'overdue'},{dueDate:'overdue'},{dueDate:'today'},{dueDate:'upcoming'},{stage:'3'},{stage:'8',jobStatus:'completed'},{stage:'0',jobStatus:'inProgress',dueDate:'today'}]){
    const h=harness(query),r=await h.service.list(request(query));assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,h.eligible.length);assert.deepEqual(r.data.items.map(r=>r.id),h.eligible.slice(0,6).map(r=>r.id));
    const [count,page]=h.calls;assert.deepEqual(page.p.slice(0,-2),count.p);assert.equal(count.sql.slice(count.sql.lastIndexOf('WHERE j.archived_at')),page.sql.slice(page.sql.lastIndexOf('WHERE j.archived_at'),page.sql.lastIndexOf('ORDER BY')).trim());
    if(query.q)assert.ok(count.p.every(p=>p===`%${query.q}%`));
  }
});
test('out-of-range and genuinely empty pages use accurate totals and valid page metadata',async()=>{
  const h=harness(),r=await h.service.list(request({page:999}));assert.equal(r.data.page,41);assert.equal(r.data.items.length,4);assert.equal(h.calls[1].p.at(-1),'240');
  const empty=harness({q:'absent'}),e=await empty.service.list(request({page:99,q:'absent'}));assert.equal(e.data.total,0);assert.equal(e.data.page,1);assert.deepEqual(e.data.items,[]);
});
test('monitoring defaults to six and uses decimal-string IDs to break equal creation times',async()=>{
  const records=['9007199254740993','9007199254740994','9007199254740992'].map(id=>({...source[0],id,archived:false,createdAt:'2026-12-01T00:00:00Z',stages:stagesFor(id,0)}));
  const h=harness({},records),r=await h.service.list({view:'monitoring'});assert.equal(r.data.pageSize,6);assert.deepEqual(r.data.items.map(r=>r.id),['9007199254740994','9007199254740993','9007199254740992']);
});
test('unsupported fields, pagination and filters are rejected without SQL data reads',async()=>{
  for(const invalid of [{view:'bad'},{page:0},{page:1.1},{page:'1e2'},{pageSize:101},{stage:'9'},{stage:2},{jobStatus:'running'},{dueDate:'yesterday'},{status:'cancelled'},{q:['x']},{userId:'99'}]){
    const h=harness(),r=await h.service.list({...request(),...invalid});assert.equal(r.code,'VALIDATION_ERROR',JSON.stringify(invalid));assert.equal(h.calls.length,0);
  }
});
test('stage filtering preserves validated progress and final-stage completion behavior',()=>{
  const sql=productionMonitoringFilters({view:'monitoring',stage:'8'});
  assert.match(sql.prefix,/COUNT\(\*\)=9 AND COUNT\(DISTINCT s.stage_order\)=9/);assert.match(sql.prefix,/SUM\(js.status='in_progress'\)<=1/);assert.match(sql.prefix,/BINARY s.stage_name/);
  assert.match(sql.where.join(' '),/ms.stageCursor=9/);assert.deepEqual(sql.params,[8]);
  for(let cursor=0;cursor<=9;cursor++)assert.equal(progress(stagesFor('1',cursor)).currentStageCursor,cursor);
  assert.equal(progress(stagesFor('1',2).slice(1)).currentStageCursor,null);
});
test('KPI aggregate remains independent of page, search and list filters',async()=>{
  const records=source.filter(r=>!r.archived),totals={activeJobs:records.filter(active).length,inProgress:records.filter(r=>r.status==='in_production').length,overdue:records.filter(overdue).length,completedJobs:records.filter(done).length};
  const calls=[],db={async getConnection(){return {release(){},async execute(sql,p){calls.push({sql,p});assert.match(sql,/FROM job_order\s+WHERE archived_at IS NULL/);assert.doesNotMatch(sql,/LIMIT|OFFSET|LIKE|monitoring_stages/);return [[totals]];}};}};
  const result=await readOperationsProductionSummary(db);assert.deepEqual(result.data,totals);assert.ok(result.data.activeJobs>6);assert.equal(calls.length,1);
});

test('Floor bounded navigation traverses mixed stages without omissions, searches the full population and clamps pages',async()=>{
  for(const query of [{jobStatus:'active'},{jobStatus:'completed'},{jobStatus:'active',stage:'3'},{jobStatus:'completed',stage:'quality'},{jobStatus:'completed',q:'Needle beyond hundred'},{jobStatus:'active',createdFrom:'2026-01-01T00:00:00.000Z',createdTo:'2026-03-01T00:00:00.000Z'}]){
    const h=harness(query),ids=[];
    for(let page=1;page<=Math.max(1,Math.ceil(h.eligible.length/12));page++){
      const r=await h.service.list({view:'floor',pageSize:12,page,...query});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,h.eligible.length);assert.ok(r.data.items.length<=12);ids.push(...r.data.items.map(i=>i.id));
    }
    assert.deepEqual(ids,h.eligible.map(i=>i.id));assert.equal(new Set(ids).size,ids.length);
    const last=await h.service.list({view:'floor',pageSize:12,page:999,...query});assert.equal(last.data.page,Math.max(1,Math.ceil(h.eligible.length/12)));
    const count=h.calls.find(c=>c.sql.includes('SELECT COUNT(DISTINCT j.jo_id)')),paged=h.calls.find(c=>c.sql.includes('LIMIT ? OFFSET ?'));
    assert.deepEqual(count.p,paged.p.slice(0,-2));
    if(query.jobStatus==='active')assert.match(count.sql,/j.status IN \('prepared','in_production'\).*AND NOT/);
    if(query.createdFrom)assert.match(count.sql,/j.created_at>=\? AND j.created_at<\?/);
  }
});
