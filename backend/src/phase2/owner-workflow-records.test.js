import test from 'node:test';
import assert from 'node:assert/strict';
import {readWorkflowInquiryRecords} from './owner-workflow-records.js';
const source={inquiries:['1','2','3'].map(id=>({id,clientId:'1',clientName:'Synthetic '+id,status:'po',createdAt:id==='1'?'2026-11-01T00:00:00Z':'2026-12-01T00:00:00Z'}))};
const report={recordCollections:{inquiries:[{id:'2'},{id:'3'}],quotations:[{inquiryId:'1'},{inquiryId:'1'}],purchaseOrders:[{inquiryId:'1'}]}};
const filters={page:1,pageSize:1};
const loadSummary=async(_c,id)=>({success:true,data:{status:{id:id==='1'?'quotationAccepted':'inProduction',label:id==='1'?'QUOTATION ACCEPTED':'IN PRODUCTION'}}});
test('Historical inquiry with current-period quotation/PO activity is included once',async()=>{
 const r=await readWorkflowInquiryRecords({source,report,filters:{...filters,pageSize:15},loadSummary});
 assert.equal(r.records.total,3);assert.equal(r.records.items.filter(row=>row.id==='1').length,1);
});
test('Workflow status filters before pagination, including historical inquiry activity',async()=>{
 const r=await readWorkflowInquiryRecords({source,report,filters:{...filters,status:'quotationAccepted'},loadSummary});
 assert.equal(r.records.total,1);assert.equal(r.records.items[0].id,'1'); assert.equal(r.records.unfilteredTotal,3);
});
test('Search applies to historical inquiry reference/client; pagination retains total',async()=>{
 const r=await readWorkflowInquiryRecords({source,report,filters:{...filters,search:'Synthetic 1'},loadSummary});
 assert.equal(r.records.total,1); assert.equal(r.records.items[0].id,'1');
 const page=await readWorkflowInquiryRecords({source,report,filters:{...filters,page:2},loadSummary}); assert.equal(page.records.items.length,1);assert.equal(page.records.total,3);
});
test('Summary failure renders unavailable status without inventing workflow success',async()=>{
 const r=await readWorkflowInquiryRecords({source,report,filters,loadSummary:async()=>({success:false})}); assert.equal(r.records.items[0].workflowStatus.id,'unavailable');
});
