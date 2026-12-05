// Synthetic records only. This module never connects to a database.
import {buildOwnerRevenueReport} from '../src/phase2/owner-analytics-revenue.js';
import {buildOwnerPaymentReport} from '../src/phase2/owner-payments-calculation.js';
import {buildOwnerSalesReport} from '../src/phase2/owner-sales-calculation.js';
import {presentOwnerSalesRecords} from '../src/phase2/owner-sales-records.js';
import {buildStagePerformance} from '../src/phase2/owner-production-stage-performance.js';
import {buildMovementReport} from '../src/phase2/owner-analytics-inventory-movements.js';
import {buildShortageReport} from '../src/phase2/owner-analytics-inventory-shortages.js';
import {buildLogisticsReport} from '../src/phase2/owner-logistics-calculation.js';
import {buildOwnerProductionSchedule} from '../../src/app/components/ownerProductionSchedule.mjs';
import {buildInventoryOverview} from '../../src/app/components/ownerInventoryOverview.mjs';

export const now=new Date('2026-12-05T08:00:00.000Z');
export const catalog=[
  'Molding','Cutting of Steel Plate','Spotting of Filter Core','Assembling','Inserting of Filter Media',
  'Trimming','Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting','Quality / Product Inspection'
].map((stage_name,i)=>({stage_id:String(i+1),stage_order:i+1,stage_name,is_active:1}));

export function financialFixture(size=2){
  return {
    invoices:Array.from({length:size},(_,i)=>({
      id:String(i+1),poId:String(i+1),clientId:'9007199254740993',clientName:'Synthetic Pe\u00f1a, "Manufacturing"',
      amount:i===0?'90071992547409.01':'0.10',issuedAt:'2026-12-02T01:00:00.000Z',status:i===0?'partially_paid':'issued'
    })),
    payments:size?[{id:'1',invoiceId:'1',amount:'0.10',approvedAt:'2026-12-03T02:00:00.000Z',status:'approved',paymentType:'DOWNPAYMENT'}]:[]
  };
}

export function reportsFixture(month='2026-12',size=2){
  const financial=financialFixture(size);
  const previous=new Date(month+'-01T00:00:00Z');previous.setUTCMonth(previous.getUTCMonth()-1);
  const base=previous.toISOString().slice(0,7);
  const revenue=buildOwnerRevenueReport({query:{month,months:12,section:'invoices',clientId:null,page:1,pageSize:10000,
    compareBase:base<'2000-01'?month:base,compareTarget:month,comparisonMode:'recorded_totals'},now,...financial});
  const payments=buildOwnerPaymentReport({month,now,...financial});
  const inquiries=size?[{id:'1',clientId:'9007199254740993',clientName:'Synthetic Client',status:'po',createdAt:'2026-12-01T02:00:00.000Z'}]:[];
  const quotations=size?[{id:'1',inquiryId:'1',amount:'123.45',status:'accepted',storedReference:'SYN-QT-001',revisionNumber:1,sentAt:'2026-12-02T02:00:00.000Z'}]:[];
  const purchaseOrders=size?[{id:'1',quotationId:'1'}]:[];
  const events=size?[
    {subjectType:'quotation',subjectId:'1',action:'quotation.sent',occurredAt:'2026-12-02T02:00:00.000Z',inquiryId:'1',amount:'123.45'},
    {subjectType:'quotation',subjectId:'1',action:'quotation.accepted',occurredAt:'2026-12-02T03:00:00.000Z'},
    {subjectType:'purchase_order',subjectId:'1',action:'purchase_order.received',occurredAt:'2026-12-02T04:00:00.000Z',inquiryId:'1',quotationId:'1'},
    {subjectType:'purchase_order',subjectId:'1',action:'purchase_order.validated',occurredAt:'2026-12-02T05:00:00.000Z',inquiryId:'1',quotationId:'1'}
  ].map((row,i)=>({id:String(i+1),...row})):[];
  const sales=buildOwnerSalesReport({month,months:12,now,inquiries,quotations,purchaseOrders,events,includeRecords:true});
  const yearEnd=month.slice(0,4)==='2026'?'2026-12':month.slice(0,4)+'-12';
  const annual=buildOwnerSalesReport({month:yearEnd,months:12,now,inquiries,quotations,purchaseOrders,events});
  sales.annualActivity={period:annual.period,series:annual.series.filter(row=>row.month.startsWith(month.slice(0,4)+'-'))};
  sales.records={};
  for(const section of ['inquiries','quotations','purchaseOrders']) sales.records[section]=presentOwnerSalesRecords(sales,{section,page:1,pageSize:50000}).records.items;
  const scheduledJobs=size?[
    {id:'1',reference:'SYN-JO-001',clientName:'Synthetic Client',productionDueDate:month+'-03',status:'delivered',completedAt:month+'-03T03:00:00.000Z'},
    {id:'2',reference:'SYN-JO-002',clientName:'Synthetic Client',productionDueDate:month+'-04',status:'in_production',manualHold:true,manualHoldReason:'Synthetic hold'}
  ]:[];
  const stages=size?[{id:'1',jobOrderId:'1',reference:'SYN-JO-001',stageTypeId:'1',status:'completed',jobStatus:'delivered',archivedAt:null,startedAt:month+'-02T00:00:00.000Z',completedAt:month+'-02T04:00:00.000Z'}]:[];
  const stageEvents=stages.flatMap(row=>[
    {id:'1',stageId:row.id,action:'started',occurredAt:row.startedAt},
    {id:'2',stageId:row.id,action:'held',occurredAt:month+'-02T01:00:00.000Z'},
    {id:'3',stageId:row.id,action:'resumed',occurredAt:month+'-02T02:00:00.000Z'},
    {id:'4',stageId:row.id,action:'completed',occurredAt:row.completedAt}
  ]);
  const production={generatedAt:now.toISOString(),schedule:buildOwnerProductionSchedule(scheduledJobs,month,'month','2026-12-05'),
    performance:{...buildStagePerformance({month,catalog,stages,events:stageEvents,shortages:[]}),generatedAt:now.toISOString()}};
  const stock=buildInventoryOverview({materials:size?[
    {id:'1',itemCode:'SYN-001',name:'Synthetic Material',categoryId:'1',category:'filter_media',qtyInStock:'10.1000',quantityStatus:'verified',threshold:'11.0000',thresholdStatus:'verified',unit:'pc'},
    {id:'2',itemCode:'SYN-002',name:'Synthetic Unknown',categoryId:'2',category:'end_caps',qtyInStock:null,quantityStatus:'unverified',threshold:null,thresholdStatus:'unverified',unit:'kg'}
  ]:[]});
  const movementRows=size?[{id:'1',material:'Synthetic Material',previousQty:'1.0000',newQty:'3.0000',quantityChange:'2.0000',quantityStatusBefore:'verified',reason:'Restocked from supplier',unit:'pc',jobOrderId:null,jobOrderReference:null,reference:'SYN-IN',recordedAt:month+'-02T02:00:00.000Z'}]:[];
  const shortageRows=size?[{id:'1',materialId:'1',material:'Synthetic Material',jobOrderId:'1',jobOrderReference:'SYN-JO-001',quantityNeeded:'1.0000',unit:'pc',description:'Synthetic shortage',reportedAt:month+'-01T02:00:00.000Z',suppliedAt:null,resolvedAt:null,storedStatus:'pending',jobStatus:'in_production',archivedAt:null,completedAt:null}]:[];
  const inventory={month,generatedAt:now.toISOString(),stock,movements:{...buildMovementReport(month,movementRows),generatedAt:now.toISOString()},shortages:buildShortageReport(month,shortageRows,now)};
  const shipments=size?[{id:'1',jobOrderReference:'SYN-JO-001',client:'Synthetic Client',method:'Lalamove',handoffEligible:1,status:'delivered',dispatchDate:month+'-02',estimatedDate:month+'-03',completedDate:month+'-03'}]:[];
  const logistics={...buildLogisticsReport(month,shipments,'2026-12-05'),timezone:'Asia/Manila',generatedAt:now.toISOString()};
  return {month,generatedAt:now.toISOString(),snapshotBasis:'single_read_only_repeatable_read_transaction',revenue,payments,sales,production,inventory,logistics};
}
