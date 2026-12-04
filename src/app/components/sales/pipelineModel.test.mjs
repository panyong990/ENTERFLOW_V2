import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesOriginalSalesStatus } from './originalSalesStatus.mjs';
import { exactLineAmount, moneyAtLeast, readyForJobOrder, pipelineColumn, verifiedInvoicePaid } from './pipelineModel.mjs';
const order=()=>({id:'19',purchaseOrderId:'16',stageCode:'po',archivedAt:null,purchaseOrders:[{id:'16',status:'validated',receivedAt:'2026-11-17',clearedAt:'2026-11-17',acceptedQuotationId:'9'}],quotations:[{id:'9',status:'accepted',isCurrent:true}],jobOrders:[],invoices:[{id:'1',orderId:'19',purchaseOrderId:'16',status:'issued',amount:'100.0000',requiredDownpayment:'30.0000',verifiedDownpaymentAmount:'30.0000',issuedAt:'2026-11-17'}],payments:[{invoiceId:'1',verificationStatus:'verified',verifiedAmount:'30.0000'}]});
test('readiness requires accepted, received and cleared PO, issued invoices and assigned verified amounts',()=>{
  assert.equal(readyForJobOrder(order()),true);
  for(const mutate of [o=>o.purchaseOrders[0].clearedAt=null,o=>o.purchaseOrders[0].receivedAt=null,o=>o.purchaseOrders[0].acceptedQuotationId='8',o=>o.invoices[0].issuedAt=null,o=>o.invoices[0].amount='0',o=>o.payments[0].invoiceId='2',o=>o.payments[0].verificationStatus='pending',o=>o.payments[0].verifiedAmount=null,o=>o.payments[0].verifiedAmount='29.9999',o=>o.jobOrders.push({}),o=>o.purchaseOrders.push({}),o=>o.archivedAt='2026-11-17']) {const data=order();mutate(data);assert.equal(readyForJobOrder(data),false);}
});
test('multiple invoices are validated separately; unassigned or duplicate-looking payments cannot cover another invoice',()=>{
  const data=order();data.invoices.push({...data.invoices[0],id:'2'});
  data.payments.push({...data.payments[0],verifiedAmount:'1000'});
  assert.equal(readyForJobOrder(data),false);
  data.payments.push({...data.payments[0],invoiceId:'2'});
  assert.equal(readyForJobOrder(data),true);
});
test('decimal precision and zero-downpayment full-payment requirements are preserved',()=>{
  assert.equal(moneyAtLeast('9007199254740993.1200','9007199254740993.1201'),false);
  assert.equal(exactLineAmount('900719925474099.31200',10),'9007199254740993.12000');
  const data=order();data.invoices[0].requiredDownpayment='0.0000';assert.equal(readyForJobOrder(data),false);
  data.payments[0].verifiedAmount='100.0000';assert.equal(readyForJobOrder(data),true);
});
test('Sales follow-up filters use persisted quotation, revision, PO and invoice evidence', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T00:00:00Z') });
  const row = { stageCode: 'quotation', latestQuotationStatus: 'sent' };
  const quotation = { id: '44', isCurrent: true, status: 'sent', validUntil: '2026-12-06' };
  const detail = { quotations: [quotation] };
  assert.equal(matchesOriginalSalesStatus(row, detail, 'quotationAwaitingPO'), false);
  assert.equal(matchesOriginalSalesStatus(row, detail, 'quotationAwaitingDecision'), true);
  assert.equal(matchesOriginalSalesStatus(row, { ...detail, revisionRequests: [{ quotationId: '44', status: 'pending' }] }, 'revisionRequested'), true);
  assert.equal(matchesOriginalSalesStatus(row, { ...detail, revisionRequests: [{ quotationId: '44', status: 'approved', fulfilled: 0 }] }, 'revisionPreparing'), true);
  assert.equal(matchesOriginalSalesStatus(row, { quotations: [{ ...quotation, status: 'accepted' }] }, 'quotationAwaitingPO'), true);
  assert.equal(matchesOriginalSalesStatus(row, { quotations: [{ ...quotation, validUntil: '2026-12-03' }] }, 'quotationExpired'), true);
  assert.equal(matchesOriginalSalesStatus({ ...row, purchaseOrderId: '26' }, { purchaseOrders: [{ id: '26', status: 'rejected' }] }, 'poRejected'), true);
  assert.equal(matchesOriginalSalesStatus(row, { invoices: [{ status: 'issued', issuedAt: '2026-12-04', sentAt: null, id: '7', requiredDownpayment: '25.00' }] }, 'downpaymentPending'), true);
});

test('downstream and archived rows remain outside the three inquiry columns',()=>{
  assert.equal(pipelineColumn({stageCode:'jo'},order()),'other');
  assert.equal(pipelineColumn({stageCode:'inquiry'},null),'inquiry');
  assert.equal(pipelineColumn({stageCode:'po'},null),'quotation');
  assert.equal(pipelineColumn({id:'19',purchaseOrderId:'16',stageCode:'po'},order()),'ready');
});

test('readiness rejects mismatched order, PO, invoice, quotation and downpayment evidence', () => {
  const mutations = [
    value => value.purchaseOrderId = '17',
    value => value.purchaseOrders[0].status = 'rejected',
    value => value.quotations[0].status = 'sent',
    value => value.quotations[0].isCurrent = false,
    value => value.invoices[0].orderId = '20',
    value => value.invoices[0].purchaseOrderId = '15',
    value => value.invoices[0].status = 'draft',
    value => value.invoices[0].status = 'cancelled',
    value => value.invoices[0].verifiedDownpaymentAmount = '0.0000',
    value => delete value.invoices[0].verifiedDownpaymentAmount,
  ];
  for (const mutate of mutations) {
    const value = order(); mutate(value); assert.equal(readyForJobOrder(value), false);
  }
  assert.equal(pipelineColumn({id:'20',purchaseOrderId:'16',stageCode:'po'},order()),'quotation');
  assert.equal(pipelineColumn({id:'19',purchaseOrderId:'17',stageCode:'po'},order()),'quotation');
});

test('D07 two equal payments satisfy the downpayment without declaring the invoice fully paid', () => {
  const data = order();
  data.invoices[0].requiredDownpayment = '20.00';
  data.payments = [
    { id: '9007199254740993', invoiceId: '1', verificationStatus: 'verified', verifiedAmount: '10.00' },
    { id: '9007199254740994', invoiceId: '1', verificationStatus: 'verified', verifiedAmount: '10.00' },
  ];
  assert.equal(readyForJobOrder(data), true);
  assert.equal(verifiedInvoicePaid(data, '1', '20.00'), true);
  assert.equal(verifiedInvoicePaid(data, '1', '100.00'), false);
  data.payments[1].verificationStatus = 'pending';
  assert.equal(readyForJobOrder(data), false);
});
