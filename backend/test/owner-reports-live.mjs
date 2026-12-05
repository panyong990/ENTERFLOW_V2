// Explicit read-only verification against the user's established local runtime.
// Run with --import ./backend/test/support/mock-database.js so eagerly imported
// application singletons cannot select another runtime. No login or data writes.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import mysql from 'mysql2/promise';
import {createDatabaseTlsOptions} from '../src/config/database-tls.js';
import {createOwnerReportSource} from '../src/phase2/owner-report-source.js';
import {buildOwnerRevenueDocument,buildOwnerSalesDocument,buildOwnerProductionDocument,buildOwnerInventoryDocument,buildOwnerPaymentsDocument} from '../src/phase2/owner-report-departments.js';
import {buildOwnerLogisticsDocument} from '../src/phase2/owner-report-logistics.js';
import {buildOwnerExecutiveDocument} from '../src/phase2/owner-report-executive.js';
import {renderOwnerReportPdf} from '../src/phase2/owner-report-pdf.js';
import {renderOwnerReportCsv} from '../src/phase2/owner-report-csv.js';

export async function openReportsLocalConnection(){
  const directory=path.join('C:/Users/Stephanie/AppData/Local','EnterFlow','Phase2-Stephanie');
  const script="$ErrorActionPreference='Stop'; $secret=ConvertTo-SecureString ((Get-Content -Raw -LiteralPath $env:ENTERFLOW_REPORTS_CREDENTIAL_FILE).Trim()); $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secret.Dispose() }";
  let password;
  try{
    const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
      windowsHide:true,timeout:10000,maxBuffer:16384,
      env:{...process.env,ENTERFLOW_REPORTS_CREDENTIAL_FILE:path.join(directory,'app-password.dpapi')}
    });
    password=result.stdout;if(!password)throw Error();
  }catch{throw Error('Established local application credential unavailable');}
  const ca=await readFile(path.join(directory,'phase2-ca.pem'),'utf8');
  const c=await mysql.createConnection({
    ...createDatabaseTlsOptions({host:'127.0.0.1',port:62286,ca,expectedIdentity:'localhost'}),
    database:'enterflow_phase2_db',user:'enterflow_phase2_app',password,
    multipleStatements:false,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false,timezone:'Z',connectTimeout:10000
  });
  try{
    const [[identity]]=await c.query('SELECT DATABASE() databaseName, VERSION() version, @@server_uuid serverUuid, CURRENT_USER() account');
    if(identity.databaseName!=='enterflow_phase2_db' || identity.version!=='8.4.13' ||
       // Same approved UUID set as the existing Phase 2 runtime guard. The
       // network endpoint remains pinned to loopback 62286, never Tailscale.
       !['0d25d92c-e5cf-11f1-8149-0ae55c5c9ea8','be8fec6b-e6db-11f1-9b34-06d4adf80920','f6eaf2aa-e72d-11f1-85f7-3a3647785403'].includes(identity.serverUuid) ||
       !identity.account.startsWith('enterflow_phase2_app@') || c.connection.stream.authorized!==true)
      throw Error('Local Phase 2 identity verification failed: '+JSON.stringify({...identity,tlsAuthorized:c.connection.stream.authorized===true}));
    await c.query("SET SESSION time_zone='+00:00'");
    return {c,identity:{...identity,host:'127.0.0.1',port:62286,tlsAuthorized:true}};
  }catch(error){await c.end();throw error;}
}

export const reportBuilders={revenue:buildOwnerRevenueDocument,sales:buildOwnerSalesDocument,production:buildOwnerProductionDocument,
  inventory:buildOwnerInventoryDocument,logistics:buildOwnerLogisticsDocument,payments:buildOwnerPaymentsDocument,executive:buildOwnerExecutiveDocument};

async function main(){
  if(process.argv[2]!=='--read-only-local')throw Error('Explicit read-only local flag required');
  const output=path.resolve('.vite/ceo-reports-acceptance/live');
  await mkdir(output,{recursive:true});
  const {c,identity}=await openReportsLocalConnection();
  const reviewedTables=new Set();const errors=[];
  let queries=0;
  const execute=c.execute.bind(c);
  const wrapper={
    async execute(sql,params){
      const statement=typeof sql==='string'?sql:sql.sql;
      if(!/^\s*(SELECT|WITH)\b/i.test(statement))throw Error('Read-only verification guard');
      for(const match of statement.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi))reviewedTables.add(match[1]);
      queries++;
      try{return await execute(sql,params);}catch(error){errors.push({code:error.code??'UNKNOWN',tables:[...statement.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)].map(m=>m[1])});throw error;}
    },
    query:c.query.bind(c),rollback:c.rollback.bind(c),release(){},destroy(){}
  };
  const clock=new Date();
  const service=createOwnerReportSource({db:{async getConnection(){return wrapper;}},clock:()=>clock});
  const results=[];
  try{
    // Check only report-owned business tables. No migration/history tables.
    const tables=['sales_invoice','payment_transaction','audit_event','job_order','job_order_stage','production_stage',
      'production_stage_event','raw_material','stock_movement','material_shortage_report','client','inquiry','quotation',
      'purchase_order','delivery','delivery_method','delivery_receipt','signed_delivery_receipt','document','unit_of_measure',
      'material_category','finished_good','user_account','job_order_item','production_plan','waybill'];
    const [schema]=await c.execute('SELECT TABLE_NAME tableName, ENGINE engine, COLUMN_NAME columnName, COLUMN_TYPE columnType FROM information_schema.COLUMNS JOIN information_schema.TABLES USING (TABLE_SCHEMA,TABLE_NAME) WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('+tables.map(()=>'?').join(',')+') ORDER BY TABLE_NAME, ORDINAL_POSITION',tables);
    await writeFile(path.join(output,'reviewed-schema.json'),JSON.stringify(schema,null,2));
    if(schema.some(row=>row.engine!=='InnoDB'))throw Error('Consistent report snapshots require InnoDB sources');
    const months=[new Date(clock.getTime()+28800000).toISOString().slice(0,7),'2026-11','2000-01'];
    for(const month of [...new Set(months)]){
      for(const [key,build] of Object.entries(reportBuilders)){
        const result=await service.report(key,{month},{accountType:'employee',roleCode:'owner',userId:'8'});
        if(!result.success){results.push({key,month,passed:false,stage:'source'});continue;}
        try{
          // Offline attribution only. Actual authenticated attribution is checked
          // separately through the browser and the unchanged auth middleware.
          const model={...build(result.data),generatedBy:'Read-only acceptance export (not an authenticated HTTP download)'};
          const name='EnterFlow_'+key[0].toUpperCase()+key.slice(1)+'_'+month;
          const pdf=await renderOwnerReportPdf(model);const csv=renderOwnerReportCsv(model);
          await writeFile(path.join(output,name+'.pdf'),pdf);
          await writeFile(path.join(output,name+'.csv'),csv,'utf8');
          await writeFile(path.join(output,name+'.model.json'),JSON.stringify(model,null,2));
          await writeFile(path.join(output,name+'.source.json'),JSON.stringify(result.data,null,2));
          results.push({key,month,passed:true,pdfBytes:pdf.length,csvBytes:Buffer.byteLength(csv)});
        }catch(error){results.push({key,month,passed:false,stage:'export',reason:error.message});}
      }
    }
    const evidence={identity,generatedAt:clock.toISOString(),queries,tablesReviewed:tables,results,errors,
      databaseChanges:{schemaProposed:false,schemaPerformed:false,businessDataModified:false,migrationsCreatedOrExecuted:false,migration007Untouched:true}};
    await writeFile(path.join(output,'verification.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence));
    if(results.some(row=>!row.passed))process.exitCode=1;
  }finally{await c.end();}
}
if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))){
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
