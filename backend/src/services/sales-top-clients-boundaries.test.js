import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSalesTopClients} from './sales-top-clients.service.js';
const now=new Date('2026-12-06T07:00:00.000Z');
const clients=[{clientId:'1',client:'Synthetic',status:'active'}];
const receipt=(id,receivedAt)=>({id,clientId:'1',quotationId:'1',inquiryId:'1',eventQuotationId:'1',eventInquiryId:'1',eventCount:1,receivedAt});
const payment=(id,approvedAt)=>({id,invoiceId:'1',status:'approved',approvedAt,amount:'50.01'});
const source={invoices:[{id:'1',poId:'1',clientId:'1',clientName:'Synthetic',status:'paid',amount:'100.02',issuedAt:'2025-11-01T00:00:00.000Z'}],payments:[payment('1','2025-12-06T15:59:59.999Z'),payment('2','2025-12-06T16:00:00.000Z')]};
test('Top Clients rolling window uses Manila approval and receipt timestamps at its first midnight',()=>{
 const r=buildSalesTopClients({clients,source,now,receipts:[receipt('1','2025-12-06T15:59:59.999Z'),receipt('2','2025-12-06T16:00:00.000Z'),receipt('3','2026-12-06T07:00:00.001Z')]});
 assert.deepEqual(r.period,{startDate:'2025-12-07',endExclusive:'2026-12-07',timeZone:'Asia/Manila'});
 assert.equal(r.items[0].totalOrders,1);assert.equal(r.items[0].revenue,'50.01');assert.equal(r.items[0].lastOrder,'2025-12-07');
});
test('Top Clients preserves PO resubmission volume and Manila last-order date',()=>{
 const r=buildSalesTopClients({clients,source,now,receipts:[receipt('1','2026-11-29T16:00:00.000Z'),receipt('2','2026-11-29T16:01:00.000Z')]});assert.equal(r.items[0].totalOrders,2);assert.equal(r.items[0].lastOrder,'2026-11-30');
});
test('Top Clients missing/duplicate receipt and inconsistent finance fail closed',()=>{
 const r=receipt('1','2026-11-29T16:00:00.000Z');
 for(const receipts of [[{...r,eventCount:0}],[{...r,eventCount:2}],[r,r]])assert.throws(()=>buildSalesTopClients({clients,source,now,receipts}));
 assert.throws(()=>buildSalesTopClients({clients,source:{...source,invoices:[{...source.invoices[0],status:'issued'}]},now,receipts:[r]}),/status mismatch/);
});
test('Top Clients leap-year rolling lower boundary retains MySQL twelve-month clamping',()=>{
 const r=buildSalesTopClients({clients:[],source:{invoices:[],payments:[]},now:new Date('2028-02-28T06:00:00.000Z'),receipts:[]});assert.equal(r.period.startDate,'2027-02-28');assert.equal(r.period.endExclusive,'2028-02-29');
});
