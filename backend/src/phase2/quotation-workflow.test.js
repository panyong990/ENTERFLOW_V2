import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';
import { createSalesOrdersService, createClientPortalService } from './workflows.js';
import { createPhase2Reads } from './reads.js';
import { decimal, format, rounded } from './core.js';
import { validatePhase2Quotation } from '../validation/phase2-quotation.validation.js';

// An explicitly offline database double. It does not prove MySQL persistence.
function workflow(options = {}) {
  let serial = 100;
  const quotes=[], lines=[], addons=[], requests=[], audits=[], pos=[];
  const clients = options.clients ?? new Map([['29', { addressLine1: 'Client site', companyAddress: 'Client site' }]]);
  const h=fixture({...options,handler(sql,p,s) {
    if(options.errorAt?.test(sql)) throw Object.assign(new Error('SYNTHETIC_PRIVATE_SQL_PASSWORD'), {code:'ER_NO_DEFAULT_FOR_FIELD'});
    if (sql.includes('FROM user_account u JOIN role r') && sql.includes('FOR SHARE')) return [{...s.user}];
    if (sql.includes('FROM user_account u JOIN role r')) return [];
    if (sql.includes('FROM client_user WHERE client_id=')) return [{id:'39'}];
    if (sql.includes('FROM inquiry i JOIN client')) return [{...s.inquiry}];
    if (sql.includes('FROM inquiry WHERE inquiry_id=')) return [{...s.inquiry}];
    if (options.shipment && sql.includes('FROM delivery d JOIN job_order') && sql.includes('deliveryAddress')) {
      assert.match(sql, /q\.place_of_delivery/);
      assert.match(sql, /JOIN quotation q ON q\.quotation_id=p\.quotation_id/);
      return quotes.at(-1) ? [{id:'91',deliveryAddress:quotes.at(-1).placeOfDelivery}] : [];
    }
    if (sql.includes('FROM client c WHERE c.client_id=?')) {
      if (options.legacy && sql.includes('c.barangay')) throw Object.assign(new Error("Unknown column 'c.barangay' in 'field list'"), {code:'ER_BAD_FIELD_ERROR'});
      return clients.has(p[0]) ? [clients.get(p[0])] : [];
    }
    if (sql.startsWith('WITH family_rows')) {
      if (!p.includes(s.inquiry.id) && !p.includes(s.inquiry.inquiry_id)) return [];
      const root = quotes.find(quote => quote.revisionNumber === 1);
      if (!root) return [];
      const displayReference = `QT-${root.id.padStart(3, '0')}`;
      return quotes.map(quote => ({
        quotationId: quote.id, inquiryId: p[0], reference: quote.reference, status: quote.status,
        displayReference, revisionDisplayReference: `${displayReference}-R${String(quote.revisionNumber).padStart(2, '0')}`
      }));
    }
    if (sql.includes('FROM inquiry_item WHERE')) return [{inquiry_item_id:'11',line_no:1,quantity:options.quantity ?? 3,filter_name:'Filter'}];
    if (sql.includes('FROM inquiry_item ii')) return [{id:'11',quantity:3,filterName:'Filter'}];
    if (sql.includes('FROM unit_of_measure')) return [{uom_id:'1'}];
    if (sql.includes('FROM raw_material m JOIN material_category')) return [{materialId:'71',materialName:'Carton',referenceUnitPrice:'5.0000',categoryName:'packaging'}];
    if (sql.includes('FROM raw_material WHERE')) return [{material_id:'61',uom_id:'1',reference_unit_price:'10.0000'}];
    if (sql.startsWith('INSERT INTO quotation(')) {
      const id=String(++serial);
      quotes.push({id,reference:p[0],revisionNumber:p[2],issuedOn:p[3],validUntil:p[4],paymentTermCode:p[5],timeOfDelivery:p[6],placeOfDelivery:p[7],note:p[9],downpaymentPercent:p[10],downpaymentAmount:p[11],subtotal:p[12],addonsTotal:p[13],totalAmount:p[14],status:p[15],isCurrent:1,sentAt:p[15]==='sent'?'2026-11-25T01:00:00Z':null});
      return {affectedRows:1,insertId:id};
    }
    if (sql.startsWith('UPDATE quotation SET is_current')) { quotes.find(q=>q.id===p[0]).isCurrent=0; return {affectedRows:1}; }
    if (sql.startsWith('UPDATE quotation SET status=?')) {
      const q=quotes.find(q=>q.id===(p.length===5?p[4]:p[1]));
      q.status=p[0];
      if (p.length === 5) {
        q.sentAt = new Date().toISOString();
        q.issuedOn = p[2];
        q.validUntil = p[3];
      }
      return {affectedRows:1};
    }
    if (sql.startsWith('UPDATE cost_estimate ce')) return {affectedRows:1};
    if (sql.includes('FROM quotation WHERE quotation_id=')) {
      const q=quotes.find(q=>q.id===p[0]);
      return q?[{...q,is_current:q.isCurrent,revision_no:q.revisionNumber,quotation_no:q.reference,quotation_date:q.issuedOn,valid_until:q.validUntil,downpayment_percent:q.downpaymentPercent,downpayment_amount:q.downpaymentAmount,total_amount:q.totalAmount}]:[];
    }
    if (sql.includes('FROM quotation WHERE inquiry_id=')) {
      let found=quotes;
      if (sql.includes('is_current=1')) found=found.filter(q=>q.isCurrent);
      if (sql.includes("status='sent'")) found=found.filter(q=>q.status==='sent');
      if (sql.includes("status='accepted'")) found=found.filter(q=>q.status==='accepted');
      if (sql.includes('NOT IN')) found=found.filter(q=>!['draft','approved'].includes(q.status));
      return found.map(q=>({...q}));
    }
    if (sql.startsWith('INSERT INTO quotation_item')) {
      const id=String(++serial);lines.push({id,quotationId:p[0],orderItemId:p[1],lineNumber:p[2],description:p[3],quantity:p[4],uomId:p[5],unitLabel:'pc',unitPrice:p[6],lineTotal:format(rounded(decimal(p[6])*BigInt(p[4]),100n),2)});
      return {affectedRows:1,insertId:id};
    }
    if (sql.includes('FROM quotation_item qi JOIN unit_of_measure')) return lines.filter(q=>q.quotationId===p[0]).map(q=>({...q}));
    if (sql.startsWith('INSERT INTO quotation_addon')) {
      const id=String(++serial);addons.push({id,quotationId:p[0],kind:p[1],materialId:p[2],label:p[3],quantity:p[4],unitPrice:p[5],includeInUnitPrice:p[6]});return {affectedRows:1,insertId:id};
    }
    if (sql.includes('line_total AS amount FROM quotation_addon WHERE')) return addons
      .filter(addon => addon.quotationId === p[0] && addon.kind === 'shipping')
      .map(addon => ({label:addon.label, amount:addon.unitPrice}));
    if (sql.includes('FROM quotation_addon WHERE')) return addons.filter(q=>q.quotationId===p[0]).map(q=>({...q}));
    if (sql.startsWith('INSERT INTO audit_event')) {audits.push({action:p[1],subjectId:p[3],after:p[5]});return {affectedRows:1,insertId:String(++serial)};}
    if (sql.startsWith('SELECT rr.request_id FROM quotation_revision_request rr') && sql.includes('WHERE rr.quotation_id='))
      return requests.filter(r => r.quotationId === p[0] && (r.status === 'pending' || r.status === 'approved' && !audits.some(e => e.subjectId === r.id && e.action === 'quotation.revision_fulfilled')));
    if (sql.startsWith('SELECT rr.request_id')) return requests.filter(r=>r.status==='approved' && !audits.some(e=>e.subjectId===r.id && e.action==='quotation.revision_fulfilled')).map(r=>({requestId:r.id,quotationId:r.quotationId})).slice(-1);
    if (sql.startsWith('SELECT CAST(rr.request_id')) return requests.map(r=>({...r,revisionNumber:quotes.find(q=>q.id===r.quotationId).revisionNumber,fulfilled:audits.some(e=>e.subjectId===r.id && e.action==='quotation.revision_fulfilled')}));
    if (sql.includes("subject_type='quotation_revision_request'") && sql.includes('FROM audit_event') && sql.includes('WHERE ae.subject_type')) {
      return audits.some(e=>e.subjectId===String(p[0]) && e.action==='quotation.revision_fulfilled') ? [{audit_event_id:'1'}] : [];
    }
    if (sql.includes('FROM audit_event') && !sql.includes('FROM purchase_order')) {
      const event=audits.filter(e=>e.subjectId===p[0] && (!sql.includes('JSON_CONTAINS_PATH') || Object.hasOwn(JSON.parse(e.after)??{}, 'deliveryMethodId')) && (!sql.includes("action='purchase_order.validated'") || e.action==='purchase_order.validated') && (!sql.includes("action IN ('purchase_order.validated'") || ['purchase_order.validated','purchase_order.rejected'].includes(e.action))).at(-1);
      return event?[{...(sql.includes('JSON_CONTAINS_PATH') ? {deliveryMethodId:JSON.parse(event.after)?.deliveryMethodId,deliveryMethodLabel:JSON.parse(event.after)?.deliveryMethodLabel} : {}),action:event.action,decisionAction:event.action,discountPercent:JSON.parse(event.after)?.discountPercent??null,pricingSummary:JSON.parse(event.after)?.pricingSummary}]:[];
    }
    if (sql.startsWith('INSERT INTO quotation_revision_request')) {const id=String(++serial);requests.push({id,quotationId:p[0],reason:p[2],status:'pending'});return {affectedRows:1,insertId:id};}
    if (sql.startsWith('SELECT request_id FROM quotation_revision_request')) return requests.filter(r=>r.quotationId===p[0]&&r.status==='pending');
    if (sql.startsWith('SELECT rr.*')) return requests.filter(r=>r.id===p[0] && quotes.some(q=>q.id===r.quotationId)).map(r=>({...r,request_id:r.id,quotation_id:r.quotationId,quotationIsCurrent:quotes.find(q=>q.id===r.quotationId).isCurrent,quotationStatus:quotes.find(q=>q.id===r.quotationId).status}));
    if (sql.startsWith('SELECT CAST(request_id AS CHAR)')) return requests.filter(r=>r.id===p[0]);
    if (sql.startsWith('UPDATE quotation_revision_request')) {Object.assign(requests.find(r=>r.id===p[3]),{status:p[0],reviewNote:p[2],decidedAt:'2026-12-08T03:00:00Z'});return {affectedRows:1};}
    if (sql.includes('FROM quotation_revision_request rr') && sql.includes('NOT EXISTS')) return requests.filter(r=>r.status==='approved' && !audits.some(e=>e.subjectId===r.id && e.action==='quotation.revision_fulfilled')).map(r=>({requestId:r.id,quotationId:r.quotationId})).slice(-1);
    if (sql.includes('FROM quotation_revision_request rr')) return requests.map(r=>({...r,revisionNumber:quotes.find(q=>q.id===r.quotationId).revisionNumber}));
    if (sql.includes('FROM document WHERE document_id=')) return [{document_id:p[0]}];
    if (sql.includes('FROM delivery_method WHERE')) return p[0] === '82' ? [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}]
      : p[0] === '83' ? [{deliveryMethodId:'83',deliveryMethodLabel:'Client Pick-up'}] : [];
    if (sql.includes('FROM quotation_addon qa LEFT JOIN delivery_method')) return addons.filter(a=>a.quotationId===p[0] && a.kind==='shipping').map(a=>({deliveryMethodId:'82',deliveryMethodLabel:a.label}));
    if (sql.startsWith('INSERT INTO purchase_order')) {const id=String(++serial);pos.push({id,po_id:id,reference:p[0],quotation_id:p[1],acceptedQuotationId:p[1],receivedAt:'2026-11-25',delivery_method_id:p[4],deliveryMethodId:p[4],deliveryMethodLabel:'Lalamove'});return {affectedRows:1,insertId:id};}
    if (sql.startsWith('SELECT p.po_id FROM purchase_order')) return pos.map(po=>({po_id:po.id}));
    if (sql.includes('FROM purchase_order p JOIN quotation')) return pos.map(po=>{
      const q=quotes.find(q=>q.id===po.acceptedQuotationId);
      return {...po,quoteStatus:q.status,quotationPaymentTermCode:q.paymentTermCode,documentStatus:'available',downpayment_percent:q.downpaymentPercent,downpayment_amount:q.downpaymentAmount,total_amount:q.totalAmount};
    });
    if (sql.startsWith('INSERT INTO cost_estimate') || sql.startsWith('INSERT INTO notification')) return {affectedRows:1,insertId:String(++serial)};
    if (sql.startsWith('UPDATE inquiry')) {s.inquiry.status=sql.includes("'po'")?'po':'quotation';return {affectedRows:1};}
    if (sql.startsWith('SELECT')) return [];
  }});
  const sales=createSalesOrdersService({...h,logger:options.logger??{error(){}}}), client=createClientPortalService(h);
  const as=role=>{h.state.user.roleCode=role;h.state.user.clientId=role==='client'?'29':null;};
  return {...h,sales,client,as,quotes,lines,addons,requests,audits,pos};
}
const body={deliveryMethodId:'82',status:'sent',issuedOn:'2026-11-25',validUntil:'2099-12-31',paymentTermCode:'NET15',timeOfDelivery:'14 days',placeOfDelivery:'Client site',note:'Deliver to reception',downpaymentPercent:20,vatType:'Exclusive',vatRate:12,includeLabor:true,applyMarkup:true,applyVat:true,discountPercent:10,packaging:{materialId:'71',quantity:'2',includeInUnitPrice:false},shipping:{label:'Lalamove',amount:'1.00',includeInUnitPrice:true},costing:[{orderItemId:'11',uomId:'1',laborCost:'5',markupPercent:'10',materials:[{rawMaterialId:'61',qtyPerFilter:'2',uomId:'1'}]}]};

test('new shipment draft and direct send use only the registered address of the linked client', async () => {
  const clientId = '9007199254740993';
  const address = 'Unit 4, Alicia, Quezon City, Metro Manila 0123';
  for (const status of ['draft', 'sent']) {
    const h = workflow({clients: new Map([[clientId, {addressLine1:'Unit 4',companyAddress:address}],
      ['29',{addressLine1:'Another client',companyAddress:'Another client with the same company name'}]])});
    h.state.inquiry.clientId = clientId;
    assert.equal(result(await h.sales.detail('19')).registeredCompanyAddress, address);
    const input = {...body,status};
    if (status === 'draft') delete input.placeOfDelivery;
    else input.placeOfDelivery = 'Untrusted browser address';
    result(await h.sales.createQuotation('19',input,actor('sales')));
    assert.equal(h.quotes[0].placeOfDelivery,address);
    const reads = h.calls.filter(call => call.sql.includes('FROM client c WHERE c.client_id=?'));
    assert.deepEqual(reads.map(call=>call.params),[[clientId],[clientId]]);
    assert.match(reads.at(-1).sql,/FOR SHARE$/);
  }
});

test('legacy address is accepted by the compatible projection and kept through a profile change', async () => {
  const original = '100 Legacy Road, Pasig 1600';
  const clients = new Map([['29',{addressLine1:original,companyAddress:original}]]);
  const h = workflow({clients,legacy:true,shipment:true});
  const draft = result(await h.sales.createQuotation('19',{...body,status:'draft'},actor('sales')));
  const queries = h.calls.filter(call=>call.sql.includes('FROM client c WHERE c.client_id=?'));
  assert.equal(queries.length,2);
  assert.match(queries[0].sql,/c\.barangay/);
  assert.doesNotMatch(queries[1].sql,/c\.barangay/);
  clients.set('29',{addressLine1:'Updated address',companyAddress:'Updated address'});
  result(await h.sales.createQuotation('19',{...body,baseQuotationId:draft.id,placeOfDelivery:'Updated address'},actor('sales')));
  assert.deepEqual(h.quotes.map(row=>row.placeOfDelivery),[original,original]);
  assert.equal(result(await h.sales.detail('19')).registeredCompanyAddress,'Updated address');
  assert.equal(result(await h.sales.delivery('19')).shipments[0].deliveryAddress,original);
  h.as('client');
  assert.equal(result(await h.client.quotations('29','19'))[0].placeOfDelivery,original);
  assert.equal(Object.hasOwn(result(await h.client.detailOrder('29','19')),'registeredCompanyAddress'),false);
});

test('missing registered address rejects shipment writes, but a new pickup needs no client address', async () => {
  const h = workflow({clients:new Map([['29',{addressLine1:null,companyAddress:'0123'}]])});
  for (const status of ['draft','sent']) {
    result(await h.sales.createQuotation('19',{...body,status},actor('sales')),'QUOTATION_ADDRESS_REQUIRED');
    assert.equal(h.quotes.length,0);
  }
  result(await h.sales.createQuotation('19',{...body,deliveryMethodId:'83',shipping:{...body.shipping,label:'Client Pick-up'}},actor('sales')));
  assert.equal(h.quotes[0].placeOfDelivery,'Pick up from Enter-Fil warehouse');
});

test('saving and sending an existing quotation preserve its stored destination byte for byte',async()=>{
  const h=workflow();
  const old=result(await h.sales.createQuotation('19',{...body,status:'draft'},actor('sales')));
  const placeOfDelivery='  Confirmed client site\nReceiving Dock  ';
  h.quotes[0].placeOfDelivery=placeOfDelivery;
  const draft=result(await h.sales.createQuotation('19',{...body,status:'draft',baseQuotationId:old.id,placeOfDelivery},actor('sales')));
  result(await h.sales.createQuotation('19',{...body,baseQuotationId:draft.id,placeOfDelivery},actor('sales')));
  assert.deepEqual(h.quotes.map(row=>row.placeOfDelivery),[placeOfDelivery,placeOfDelivery,placeOfDelivery]);
  h.as('client');
  assert.equal(result(await h.client.quotations('29','19'))[0].placeOfDelivery,placeOfDelivery);
});

test('connected offline quotation draft/send, client revision, revised send, acceptance and PO processing preserve history',async()=>{
  const h=workflow();
  const draft=result(await h.sales.createQuotation('19',{...body,status:'draft'},actor('sales')));
  assert.equal(draft.status,'draft');assert.equal(draft.sentAt,null);assert.equal(h.state.inquiry.status,'inquiry');
  h.as('client');assert.deepEqual(result(await h.client.quotations('29','19')),[]);
  h.as('sales');const sent=result(await h.sales.createQuotation('19',{...body,baseQuotationId:draft.id},actor('sales')));
  assert.equal(sent.status,'sent');assert.ok(sent.sentAt);assert.equal(sent.addonsTotal,'10.00');
  assert.equal(sent.totalAmount,'94.16');
  h.as('client');let visible=result(await h.client.quotations('29','19'));
  assert.equal(visible.length,1);assert.equal(visible[0].totalAmount,sent.totalAmount);
  assert.equal(visible[0].displayReference, `QT-${draft.id.padStart(3, '0')}`);
  assert.equal(visible[0].lines[0].unitPrice,'28.0533');assert.equal(visible[0].lines[0].unitLabel,'pc');
  assert.equal(visible[0].addons.length,2);assert.equal(visible[0].note,'Deliver to reception');
  assert.ok(visible[0].pricingSummary);assert.equal('costing' in visible[0],false);
  const request=result(await h.client.requestQuotationRevision('29','9','19',{quotationId:sent.id,reason:'Please revise the delivery date'}));
  result(await h.client.requestQuotationRevision('29','9','19',{quotationId:sent.id,reason:'Please revise again'}),'REVISION_ALREADY_PENDING');
  h.as('sales');const detail=result(await h.sales.detail('19'));assert.equal(detail.purchaseOrder,null);assert.equal(detail.revisionRequests[0].quotationId,sent.id);
  result(await h.sales.reviewRevision('19',request.id,{decision:'approved'},actor('sales')));
  h.as('client');result(await h.client.requestQuotationRevision('29','9','19',{quotationId:sent.id,reason:'Another change before revised quote'}),'REVISION_ALREADY_PENDING');
  h.as('sales');
  const revised=result(await h.sales.createQuotation('19',{...body,baseQuotationId:sent.id,timeOfDelivery:'10 days'},actor('sales')));
  assert.equal(h.quotes.find(q=>q.id===sent.id).status,'sent');assert.equal(h.quotes.find(q=>q.id===sent.id).isCurrent,0);
  assert(h.audits.some(e=>e.action==='quotation.revision_fulfilled' && e.subjectId===request.id));
  h.as('client');visible=result(await h.client.quotations('29','19'));assert.equal(visible.at(-1).id,revised.id);assert.equal(visible.at(-1).isLatestRevision,true);
  assert.equal(visible.at(-1).revisionDisplayReference, `QT-${draft.id.padStart(3, '0')}-R03`);
  result(await h.client.decideQuotation('29','9','19',sent.id,{decision:'accepted'}),'QUOTATION_NOT_ELIGIBLE');
  result(await h.client.requestQuotationRevision('29','9','19',{quotationId:sent.id,reason:'Outdated request'}),'QUOTATION_NOT_ELIGIBLE');
  result(await h.client.submitPurchaseOrder('29','9','19',{quotationId:revised.id,documentId:'701'}),'QUOTATION_NOT_ACCEPTED');
  result(await h.client.decideQuotation('29','9','19',revised.id,{decision:'accepted'}));
  visible=result(await h.client.quotations('29','19'));assert.equal(visible.at(-1).decision,'accepted');
  const po=result(await h.client.submitPurchaseOrder('29','9','19',{quotationId:revised.id,documentId:'701'}));
  assert.equal(po.acceptedQuotationId,revised.id);
  h.as('sales');assert.equal(result(await h.sales.purchaseOrder('19')).id,po.id);
  result(await h.sales.createJobOrders('19',actor('sales'),{dueDate:'2099-12-31',poVerified:true,specsVerified:true,termsVerified:true}),'PURCHASE_ORDER_NOT_VALIDATED');
  assert.equal(result(await h.sales.processPurchaseOrder('19',actor('sales'),{purchaseOrderId:po.id,decision:'validated'})).status,'validated');
  result(await h.sales.createQuotation('19',{...body,baseQuotationId:revised.id},actor('sales')),'INVALID_STATE');
  assert.equal(h.quotes.length,3);
});

test('a freshly sent quotation cannot be revised again without an approved client request',async()=>{
  const h=workflow();
  const sent=result(await h.sales.createQuotation('19',{...body,status:'sent'},actor('sales')));
  result(await h.sales.createQuotation('19',{...body,baseQuotationId:sent.id},actor('sales')),'REVISION_REQUEST_REQUIRED');
  assert.equal(h.quotes.length,1);
  assert.equal(h.audits.some(e=>e.action==='quotation.revision_fulfilled'),false);
});

test('new, edited, reopened and reviewed drafts remain unsent across repeated saves', async()=>{
  const h=workflow();
  let latest;
  for(let save=0;save<4;save++){
    latest=result(await h.sales.createQuotation('19',{...body,status:'draft',intent:'save_draft',baseQuotationId:latest?.id??null,note:`Draft ${save}`},actor('sales')));
    assert.equal(latest.status,'draft');assert.equal(latest.sentAt,null);
    const readback=result(await h.sales.quotations('19')).at(-1);
    assert.equal(readback.status,'draft');assert.equal(readback.sent,false);
    assert.equal(readback.note,`Draft ${save}`);
    assert.equal(result(await h.sales.approveQuotation('19',latest.id,actor('sales'),{send:false})).status,'draft');
  }
  assert.equal(h.quotes.length,4);
  assert.equal(h.quotes.filter(q=>q.isCurrent).length,1);
  assert.equal(h.state.inquiry.status,'inquiry');
  assert(h.audits.every(e=>e.action==='quotation.drafted'));
  assert.equal(h.calls.some(call=>call.sql.startsWith('INSERT INTO notification')),false);
  assert.equal(h.calls.some(call=>call.sql.startsWith('UPDATE cost_estimate ce')),false);
});

test('draft action cannot request SENT and only explicit send records sent side effects', async()=>{
  const h=workflow();
  result(await h.sales.createQuotation('19',{...body,intent:'save_draft'},actor('sales')),'VALIDATION_ERROR');
  assert.equal(h.quotes.length,0);
  const draft=result(await h.sales.createQuotation('19',{...body,status:'draft',intent:'save_draft'},actor('sales')));
  const sent=result(await h.sales.createQuotation('19',{...body,intent:'send_to_client',baseQuotationId:draft.id},actor('sales')));
  assert.equal(sent.status,'sent');assert.ok(sent.sentAt);
  assert.equal(h.audits.filter(e=>e.action==='quotation.sent').length,1);
  assert(h.calls.some(call=>call.sql.startsWith('INSERT INTO notification')));
  assert.equal(h.quotes[0].status,'draft');assert.equal(h.quotes[0].sentAt,null);
});

test('review never downgrades sent or accepted quotations and accepted edits are rejected', async()=>{
  const h=workflow();
  const sent=result(await h.sales.createQuotation('19',body,actor('sales')));
  assert.equal(result(await h.sales.approveQuotation('19',sent.id,actor('sales'),{send:false})).status,'sent');
  h.as('client');result(await h.client.decideQuotation('29','9','19',sent.id,{decision:'accepted'}));
  h.as('sales');
  const callsBefore=h.calls.length;
  assert.equal(result(await h.sales.approveQuotation('19',sent.id,actor('sales'),{send:false})).status,'accepted');
  assert.equal(h.calls.slice(callsBefore).some(call=>/^(UPDATE|INSERT|DELETE)/.test(call.sql)),false);
  result(await h.sales.createQuotation('19',{...body,status:'draft',baseQuotationId:sent.id},actor('sales')),'INVALID_STATE');
  assert.equal(h.quotes.at(-1).status,'accepted');assert.ok(h.quotes.at(-1).sentAt);
});

test('explicit approval send can send an initial draft without a review transition', async()=>{
  const h=workflow();
  const draft=result(await h.sales.createQuotation('19',{...body,status:'draft'},actor('sales')));
  assert.equal(result(await h.sales.approveQuotation('19',draft.id,actor('sales'),{send:true})).status,'sent');
  assert.equal(h.quotes[0].status,'sent');assert.ok(h.quotes[0].sentAt);
  assert.equal(h.state.inquiry.status,'quotation');
  assert.equal(h.audits.filter(e=>e.action==='quotation.sent').length,1);
});

test('saving revision drafts does not fulfill the request; explicit send fulfills it once',async()=>{
  const h=workflow();
  const sent=result(await h.sales.createQuotation('19',body,actor('sales')));
  h.as('client');
  const request=result(await h.client.requestQuotationRevision('29','9','19',{quotationId:sent.id,reason:'Change delivery timing'}));
  h.as('sales');result(await h.sales.reviewRevision('19',request.id,{decision:'approved'},actor('sales')));
  let draft=result(await h.sales.createQuotation('19',{...body,status:'draft',intent:'save_draft',baseQuotationId:sent.id},actor('sales')));
  draft=result(await h.sales.createQuotation('19',{...body,status:'draft',intent:'save_draft',baseQuotationId:draft.id,timeOfDelivery:'21 days'},actor('sales')));
  assert.equal(h.audits.some(e=>e.action==='quotation.revision_fulfilled'),false);
  assert.equal(result(await h.sales.detail('19')).revisionRequests[0].fulfilled,false);
  result(await h.sales.approveQuotation('19',draft.id,actor('sales'),{send:true}));
  assert.equal(h.audits.filter(e=>e.action==='quotation.revision_fulfilled'&&e.subjectId===request.id).length,1);
  assert.equal(result(await h.sales.detail('19')).revisionRequests[0].fulfilled,true);
  result(await h.sales.createQuotation('19',{...body,baseQuotationId:draft.id},actor('sales')),'REVISION_REQUEST_REQUIRED');
  assert.equal(h.quotes.find(q=>q.id===sent.id).status,'sent');
});

for(const [pattern,stage] of [
  [/^INSERT INTO quotation\(/,'quotation_insert'],
  [/^INSERT INTO quotation_item\(/,'quotation_item_insert'],
  [/^INSERT INTO cost_estimate\(/,'quotation_estimate_insert'],
  [/^INSERT INTO audit_event\(/,'quotation_audit'],
  [/^SELECT CAST\(quotation_id AS CHAR\) id,quotation_no reference,revision_no revisionNumber,status,is_current/,'quotation_readback']
]) test(`draft failure preserves the original safe SQL error at ${stage} before rollback`,async()=>{
  const entries=[];
  const h=workflow({errorAt:pattern,logger:{error:value=>entries.push(JSON.parse(value))}});
  result(await h.sales.createQuotation('19',{...body,status:'draft'},actor('sales')),'SERVICE_UNAVAILABLE');
  assert.equal(entries[0].operation,'sales.orders.createQuotation');
  assert.equal(entries[0].stage,stage);assert.equal(entries[0].code,'ER_NO_DEFAULT_FOR_FIELD');
  assert.equal(JSON.stringify(entries).includes('SYNTHETIC_PRIVATE'),false);
  assert(h.calls.some(call=>call.sql==='ROLLBACK'));
  assert.equal(h.calls.some(call=>call.sql==='COMMIT'),false);
});

test('replaying the same saved draft request cannot create a second revision',async()=>{
  const h=workflow();
  const input={...body,status:'draft',intent:'save_draft',baseQuotationId:null};
  result(await h.sales.createQuotation('19',input,actor('sales')));
  result(await h.sales.createQuotation('19',input,actor('sales')),'QUOTATION_STALE');
  assert.equal(h.quotes.length,1);
  assert.equal(h.audits.filter(e=>e.action==='quotation.drafted').length,1);
  assert.equal(h.audits.some(e=>e.action==='quotation.sent'),false);
});

test('lost draft commit acknowledgement stays unknown and same-base replay is stopped',async()=>{
  const entries=[];
  const h=workflow({commitLost:true,logger:{error:value=>entries.push(JSON.parse(value))}});
  const input={...body,status:'draft',baseQuotationId:null};
  result(await h.sales.createQuotation('19',input,actor('sales')),'WRITE_OUTCOME_UNKNOWN');
  assert.equal(entries[0].stage,'transaction_commit');
  assert(h.calls.some(call=>call.sql==='DESTROY'));
  // Model the possible committed outcome: the original quotation is visible.
  result(await h.sales.createQuotation('19',input,actor('sales')),'QUOTATION_STALE');
  assert.equal(h.quotes.length,1);assert.equal(h.quotes[0].status,'draft');
  assert.equal(h.calls.filter(call=>call.sql==='COMMIT').length,1);
});

test('order detail reports the failing related read without hiding it or leaking SQL',async()=>{
  const entries=[];
  const h=fixture({handler:sql=>{
    if(sql.includes('FROM inquiry i JOIN client'))return [{id:'19',status:'quotation'}];
    if(sql.includes('FROM job_order j JOIN purchase_order'))throw Object.assign(new Error('private SQL and credentials'),{code:'ER_BAD_FIELD_ERROR'});
    return [];
  }});
  const value=await createPhase2Reads({...h,logger:{error:entry=>entries.push(JSON.parse(entry))}}).detail('19');
  result(value,'SERVICE_UNAVAILABLE');
  assert.equal(entries[0].operation,'orders.read.jobOrders');assert.equal(entries[0].code,'ER_BAD_FIELD_ERROR');
  assert.equal(JSON.stringify(value).includes('private'),false);assert.equal(JSON.stringify(entries).includes('private'),false);
});


test('Client detail retains successful collections and flags only the failed read', async () => {
  const log = [];
  const h = workflow({ errorAt: /FROM purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN document/,
    logger: { error: (...args) => log.push(args) } });
  result(await h.sales.createQuotation('19', body, actor('sales')));
  const detail = result(await createPhase2Reads({ db: h.db, clientId: '29', logger: { error: (...args) => log.push(args) } }).detail('19'));
  assert.deepEqual(detail.unavailableSections, ['purchaseOrder']);
  assert.equal(detail.purchaseOrder, undefined);
  assert.equal(detail.quotations.length, 1);
  assert.equal(detail.quotations[0].costing, undefined);
  assert.doesNotMatch(JSON.stringify(detail), /SYNTHETIC_PRIVATE_SQL_PASSWORD|SELECT CAST/);
  assert.ok(log.length > 0);
});

test('configured delivery without freight can be drafted and both send paths enforce the recorded freight rule', async () => {
  const h = workflow();
  const free = {...body, packaging: null, shipping: null, status: 'draft'};
  const draft = result(await h.sales.createQuotation('19', free, actor('sales')));
  assert.equal(draft.deliveryMethodId, '82');
  assert.equal(h.addons.length, 0);
  assert.equal(JSON.parse(h.audits[0].after).deliveryMethodLabel, 'Lalamove');
  result(await h.sales.createQuotation('19', {...free, status:'sent', baseQuotationId:draft.id}, actor('sales')), 'VALIDATION_ERROR');
  result(await h.sales.approveQuotation('19', draft.id, actor('sales'), {send:true}), 'VALIDATION_ERROR');
  assert.equal(h.quotes.length, 1);
  assert.equal(h.quotes[0].status, 'draft');
});

test('issuance rebases estimated dates and a timely accepted quote can reach PO after expiry', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T15:59:59Z') });
  const h = workflow();
  const input = { ...body, status: 'draft', validityDays: 3, issuedOn: '2026-12-04', validUntil: '2026-12-07' };
  const draft = result(await h.sales.createQuotation('19', input, actor('sales')));
  assert.equal(h.quotes[0].validUntil, '2026-12-07');
  h.as('client');
  assert.deepEqual(result(await h.client.quotations('29', '19')), []);
  h.as('sales');
  t.mock.timers.setTime(Date.parse('2026-12-04T16:00:00Z'));
  result(await h.sales.approveQuotation('19', draft.id, actor('sales'), { send: true }));
  assert.equal(h.quotes[0].issuedOn, '2026-12-05');
  assert.equal(h.quotes[0].validUntil, '2026-12-08');
  h.as('client');
  t.mock.timers.setTime(Date.parse('2026-12-08T15:59:59Z'));
  result(await h.client.decideQuotation('29', '9', '19', draft.id, { decision: 'accepted' }));
  t.mock.timers.setTime(Date.parse('2026-12-08T16:00:00Z'));
  const po = result(await h.client.submitPurchaseOrder('29', '9', '19', { quotationId: draft.id, documentId: '99' }));
  assert.equal(po.acceptedQuotationId, draft.id);
  assert.equal(h.quotes[0].validUntil, '2026-12-08');
});

test('legacy direct send rejects an elapsed date and duration-based issuance calculates fresh dates', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T16:00:00Z') });
  const h = workflow();
  const input = { ...body, issuedOn: '2026-12-01', validUntil: '2026-12-04' };
  result(await h.sales.createQuotation('19', input, actor('sales')), 'QUOTATION_NOT_ELIGIBLE');
  assert.equal(h.quotes.length, 0);
  result(await h.sales.createQuotation('19', { ...input, validityDays: 3 }, actor('sales')));
  assert.equal(h.quotes[0].issuedOn, '2026-12-05');
  assert.equal(h.quotes[0].validUntil, '2026-12-08');
});

test('expired sent quotation cannot be accepted or used for a new PO', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T16:00:00Z') });
  const h = workflow();
  const quote = result(await h.sales.createQuotation('19', { ...body, status: 'sent', issuedOn: '2026-12-04', validUntil: '2026-12-07', validityDays: 3 }, actor('sales')));
  h.quotes[0].validUntil = '2026-12-08';
  h.as('client');
  result(await h.client.decideQuotation('29', '9', '19', quote.id, { decision: 'accepted' }), 'QUOTATION_NOT_ELIGIBLE');
  result(await h.client.submitPurchaseOrder('29', '9', '19', { quotationId: quote.id, documentId: '701' }), 'QUOTATION_NOT_ACCEPTED');
  assert.equal(h.pos.length, 0);
});

test('custom validity persists, rebases draft duration on issuance and preserves issued dates', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T18:00:00Z') });
  const legacy = { ...body, status: 'draft', issuedOn: '2026-12-22', validUntil: '2027-01-21' };
  const altered = { ...legacy, validityDays: 14, validUntil: '2027-01-05' };
  const validation = validatePhase2Quotation(altered);
  assert.equal(validation.success, true);
  const h = workflow();
  const draft = result(await h.sales.createQuotation('19', altered, actor('sales')));
  assert.equal(h.quotes[0].validUntil, '2027-01-05');
  result(await h.sales.approveQuotation('19', draft.id, actor('sales'), { send: true }));
  assert.equal(h.quotes[0].issuedOn, '2026-12-23');
  assert.equal(h.quotes[0].validUntil, '2027-01-06');

  const priorIssuedValidity = '2027-01-06';
  h.quotes[0].validUntil = priorIssuedValidity;
  result(await h.sales.approveQuotation('19', draft.id, actor('sales'), { send: false }));
  result(await h.sales.approveQuotation('19', draft.id, actor('sales'), { send: true }), 'QUOTATION_NOT_ELIGIBLE');
  assert.equal(h.quotes[0].validUntil, priorIssuedValidity);
});

for (const [percent, payment, balance] of [[50, '212301.52', '212301.52'], [20, '84920.61', '339682.43']]) {
  test(`quotation stores four-place prices and rounds ${percent}% downpayment on centavo totals`, async () => {
    const h = workflow({ quantity: 10 });
    const input = {
      ...body, discountPercent: 0, downpaymentPercent: percent,
      packaging: { materialId: '71', quantity: '3.6', includeInUnitPrice: true },
      shipping: { label: 'Lalamove', amount: '30.00', includeInUnitPrice: false },
      costing: [{ orderItemId: '11', uomId: '1', laborCost: '380', markupPercent: '30',
        description: 'Saved authored product description', materials: [{ rawMaterialId: '61', qtyPerFilter: '2877.9', uomId: '1' }] }]
    };
    result(await h.sales.createQuotation('19', input, actor('sales')));
    assert.equal(h.lines[0].description, input.costing[0].description);
    assert.equal(h.lines[0].unitPrice, '42457.3040');
    assert.equal(h.lines[0].lineTotal, '424573.04');
    assert.equal(h.quotes[0].totalAmount, '424603.04');
    assert.equal(h.quotes[0].downpaymentAmount, payment);
    assert.equal(format(decimal(h.quotes[0].totalAmount, 2) - decimal(payment, 2), 2), balance);
  });
}

test('send rejects missing and unknown delivery IDs and mismatched shipping labels without writes', async () => {
  for (const change of [{deliveryMethodId:undefined}, {deliveryMethodId:'999'}, {shipping:{...body.shipping,label:'AP Cargo'}}]) {
    const h = workflow();
    assert.equal((await h.sales.createQuotation('19',{...body,...change},actor('sales'))).success,false);
    assert.equal(h.quotes.length,0);
  }
});

test('a draft without a method stays a draft and cannot bypass the send endpoint guard', async () => {
  const h=workflow();
  const draft=result(await h.sales.createQuotation('19',{...body,status:'draft',deliveryMethodId:undefined,shipping:null},actor('sales')));
  result(await h.sales.approveQuotation('19',draft.id,actor('sales'),{send:true}),'DELIVERY_METHOD_REQUIRED');
  assert.equal(h.quotes[0].status,'draft');
});


test('PO approval rejects a method different from its exact accepted quotation snapshot', async () => {
  const h=workflow();
  const quote=result(await h.sales.createQuotation('19',body,actor('sales')));
  h.as('client');
  result(await h.client.decideQuotation('29','9','19',quote.id,{decision:'accepted'}));
  const po=result(await h.client.submitPurchaseOrder('29','9','19',{quotationId:quote.id,documentId:'91'}));
  h.pos[0].delivery_method_id='999';
  h.as('sales');
  result(await h.sales.processPurchaseOrder('19',actor('sales'),{purchaseOrderId:po.id,decision:'validated'}),'DELIVERY_METHOD_REQUIRED');
  assert.equal(h.audits.some(a=>a.action==='purchase_order.validated'),false);
});


test('revision rejection persists response, preserves the issued quote and restores its existing Client decision eligibility', async () => {
  const h = workflow(); const sent = result(await h.sales.createQuotation('19', body, actor('sales')));
  h.as('client'); const request = result(await h.client.requestQuotationRevision('29','9','19',{ quotationId: sent.id, reason: 'Please consider 10% discount' }));
  h.as('sales'); const decision = result(await h.sales.reviewRevision('19',request.id,{decision:'rejected',reason:'Unable to change the recorded price'},actor('sales')));
  assert.equal(decision.reviewNote,'Unable to change the recorded price'); assert.equal(h.quotes[0].totalAmount,sent.totalAmount); assert.equal(h.quotes[0].status,'sent'); assert.equal(h.quotes.length,1);
  h.as('client'); result(await h.client.decideQuotation('29','9','19',sent.id,{decision:'accepted'}));
});
