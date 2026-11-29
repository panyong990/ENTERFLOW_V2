// Explicit business-table audit; never inspects migration files or metadata.
import { loadRuntimeEnvironment, validateRuntimeConfig } from '../src/config/runtime-config.js';
import { seedMissingDeliveryMethods } from './delivery-reference-seed.mjs';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function runDeliveryIntegrationAudit(pool,runtime,{seed=false,log=()=>{}}={}) {
if (!runtime.phase2?.shared) throw new Error('Expected the approved shared Phase 2 runtime');
let c, stage='connection_acquire_and_identity_guard', table=null, seeding='not_started';
try {
  c = await pool.getConnection(); // Guard verifies database/account/UUID and authorized TLS first.
  log({ event: 'verified-target', database: runtime.database, phase2: runtime.phase2,
    tls: { authorized: c.connection.stream.authorized, protocol: c.connection.stream.getProtocol() } });
  stage='begin_read_only';
  await c.query('START TRANSACTION READ ONLY');
  const tables=['delivery_method','inquiry','quotation','quotation_addon','purchase_order','job_order','sales_invoice','payment_transaction','audit_event'];
  stage='discover_business_tables';
  const [found]=await c.execute(`SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${tables.map(()=>'?').join(',')})`,tables);
  const present=new Set(found.map(row=>row.tableName));
  log({stage,present:[...present],missing:tables.filter(name=>!present.has(name))});
  for (const name of tables.filter(name=>present.has(name))) {
    stage='inspect_columns'; table=name;
    const [columns] = await c.execute(`SHOW COLUMNS FROM ${name}`);
    log({table:name, columns: columns.map(x=>({name:x.Field,type:x.Type,nullable:x.Null}))});
  }
  const query=async(nextStage,nextTable,sql,params=[])=>{
    stage=nextStage;table=nextTable;
    if(!present.has(table)){log({stage,table,status:'absent',querySkipped:true});return [[]];}
    return c.execute(sql,params);
  };
  log({deliveryMethods:(await query('read_delivery_references','delivery_method','SELECT CAST(delivery_method_id AS CHAR) id,method_name label,is_active active FROM delivery_method ORDER BY delivery_method_id'))[0]});
  log({inquiry:(await query('read_inquiry','inquiry',"SELECT CAST(inquiry_id AS CHAR) id,inquiry_no,status FROM inquiry WHERE inquiry_no IN ('INQ-015','INQ-000015') OR inquiry_id=15"))[0]});
  log({quotations:(await query('read_quotation_revisions','quotation','SELECT CAST(quotation_id AS CHAR) id,revision_no,status,is_current,time_of_delivery,downpayment_percent FROM quotation WHERE inquiry_id=15 ORDER BY quotation_id'))[0]});
  log({shippingAddons:(await query('read_shipping_addons','quotation_addon',"SELECT CAST(a.quotation_id AS CHAR) quotationId,a.label,a.unit_price,a.include_in_unit_price FROM quotation_addon a JOIN quotation q ON q.quotation_id=a.quotation_id WHERE q.inquiry_id=15 AND a.addon_type='shipping'"))[0]});
  log({purchaseOrders:(await query('read_purchase_orders','purchase_order','SELECT CAST(p.po_id AS CHAR) id,CAST(p.quotation_id AS CHAR) quotationId,CAST(p.delivery_method_id AS CHAR) deliveryMethodId,dm.method_name label FROM purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN delivery_method dm ON dm.delivery_method_id=p.delivery_method_id WHERE q.inquiry_id=15'))[0]});
  log({jobOrders:(await query('read_job_orders','job_order','SELECT CAST(j.jo_id AS CHAR) id,CAST(j.delivery_method_id AS CHAR) deliveryMethodId,j.due_date FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=15'))[0]});
  log({invoices:(await query('read_invoices','sales_invoice','SELECT CAST(v.invoice_id AS CHAR) id,CAST(v.po_id AS CHAR) purchaseOrderId,v.status FROM sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=15'))[0]});
  log({verifiedPayments:(await query('read_verified_payments','payment_transaction',"SELECT CAST(t.payment_id AS CHAR) id,CAST(t.invoice_id AS CHAR) invoiceId,t.transaction_type,t.approval_status,DATE_FORMAT(t.approved_at,'%Y-%m-%dT%H:%i:%s.%fZ') verifiedAt FROM payment_transaction t JOIN sales_invoice v ON v.invoice_id=t.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=15"))[0]});
  log({quotationDeliverySnapshots:(await query('read_quotation_delivery_snapshots','audit_event',"SELECT CAST(e.subject_id AS CHAR) quotationId,e.action,JSON_EXTRACT(e.after_value,'$.deliveryMethodId') deliveryMethodId,JSON_EXTRACT(e.after_value,'$.deliveryMethodLabel') deliveryMethodLabel FROM audit_event e JOIN quotation q ON q.quotation_id=e.subject_id WHERE e.subject_type='quotation' AND e.action IN ('quotation.drafted','quotation.sent') AND q.inquiry_id=15 ORDER BY e.audit_event_id LIMIT 30"))[0]});
  stage='finish_read_only';table=null;
  await c.rollback();
  if (seed) {
    stage='seed_missing_delivery_references';table='delivery_method';seeding='started';
    log(await seedMissingDeliveryMethods(c));
    seeding='committed';
  }
  log({auditComplete:true,seeding,orderAndFinancialWrites:0});
  return true;
} catch (error) {
  log({auditFailed:true,stage,table,code:error.code ?? error.name,seeding,referenceInsertsAttempted:seeding!=='not_started',orderAndFinancialWrites:0});
  return false;
} finally {
  if (c) { await c.rollback(); c.release(); }
}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  loadRuntimeEnvironment();
  const runtime=validateRuntimeConfig();
  if(!runtime.phase2?.shared)throw new Error('Expected the approved shared Phase 2 runtime');
  const {pool}=await import('../src/config/database.js');
  const evidence=[];
  const log=value=>{evidence.push(value);console.log(JSON.stringify(value));};
  try {
    if(!await runDeliveryIntegrationAudit(pool,runtime,{seed:process.argv.includes('--seed-missing-reference-methods'),log}))process.exitCode=1;
  } finally {
    await pool.end();
    await mkdir('backend/test/evidence', {recursive:true});
    try { await copyFile('backend/test/evidence/delivery-integration-shared.json','backend/test/evidence/delivery-integration-shared.json.previous'); }
    catch(error) { if(error.code!=='ENOENT')throw error; }
    await writeFile('backend/test/evidence/delivery-integration-shared.json', JSON.stringify({capturedAt:new Date().toISOString(),events:evidence},null,2));
  }
}
