import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,actor,result} from '../../test/phase2-service-fixture.mjs';
import {createDocumentWorkflowsService} from './document-workflows.service.js';
import {createMockDocumentStorage} from '../storage/document-storage.js';
const pdf={filename:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nexplicit offline fixture')};
function uploads(){return fixture({role:'client',handler(sql,p,s){
 if (sql.includes('FROM delivery_method WHERE')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if(sql.includes('FROM quotation_addon qa'))return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
 if(sql.includes('FROM quotation WHERE inquiry_id='))return [{id:'59',paymentTermCode:'NET15'}];
 if(sql.startsWith('SELECT CAST(p.po_id'))return [];
 if(sql.includes('FROM delivery_method'))return [{delivery_method_id:'1'}];
 if(sql.startsWith('SELECT v.* FROM sales_invoice'))return [{invoice_id:'69',status:'issued',total_amount:'100.00'}];
 if(sql.includes('COALESCE(SUM(amount),0)'))return [{amount:'0.00'}];
 if(sql.includes('FROM payment_method'))return [{id:'79'}];
 if(/^(INSERT INTO (document|purchase_order|proof_of_payment)|UPDATE document)/.test(sql)){s.writes.push({sql,params:p});return {affectedRows:1,insertId:'99'};}
}});}
test('purchase-order upload validates a valid PDF and stores its document association',async()=>{const h=uploads(),storage=createMockDocumentStorage(),s=createDocumentWorkflowsService({...h,storage,bucketName:'explicit-test'});const data=result(await s.uploadPurchaseOrder({clientId:'29',userId:'9',orderId:'19',file:pdf}));const doc=h.wrote('document').find(c=>c.sql.startsWith('INSERT'));assert.equal(doc.params[4],'9');assert.match(doc.params[3],/^[a-f0-9]{64}$/);const saved=h.wrote('document').find(c=>c.sql.startsWith('UPDATE'));assert.equal(saved.params[2],'mock-1');assert(storage.has(saved.params[1]));const po=h.wrote('purchase_order')[0];assert.equal(po.params[2],data.fileId);assert.equal(po.params[3],'NET15');assert.equal(h.wrote('job_order').length,0);});
test('payment-proof upload accepts a partial amount and links actual document metadata without confirming money',async()=>{const h=uploads(),s=createDocumentWorkflowsService({...h,storage:createMockDocumentStorage(),bucketName:'explicit-test'});const data=result(await s.uploadPaymentProof({clientId:'29',userId:'9',orderId:'19',invoiceId:'69',amount:'7.00',paymentMethodId:'79',file:pdf}));assert.equal(data.verificationStatus,'pending');assert.equal(h.wrote('proof_of_payment').length,1);assert.equal(h.wrote('proof_of_payment_file').length,1);assert.equal(h.wrote('payment_transaction').length,0);assert.equal(h.wrote('sales_invoice').length,0);});
test('client delivery receipt retrieval preserves shipment/document association and maps missing objects to not found',async()=>{
 const calls=[];const h=fixture({role:'client',handler(sql,params){if(sql.includes('FROM document d JOIN delivery_receipt dr')){calls.push({sql,params});return [{originalFilename:'DR-0001.pdf',mimeType:'application/pdf',bucketName:'synthetic',objectKey:'delivery/1/DR-0001.pdf',generation:'7'}];}}});
 const storage={async get(args){calls.push(args);const error=Object.assign(new Error('private object path'),{code:'NOT_FOUND'});throw error;}};
 const result=await createDocumentWorkflowsService({...h,storage}).retrieveDeliveryDocument({deliveryId:'41',fileId:'71',actor:actor('client')});
 assert.equal(result.code,'NOT_FOUND');assert.equal(calls[0].params[0],'71');assert.equal(calls[0].params[1],'41');
 assert.match(calls[0].sql,/dr\.document_id=d\.document_id OR sr\.document_id=d\.document_id/);
 assert.match(calls[0].sql,/i\.client_id=\?/);assert.match(calls[0].sql,/delivery\.sent_to_client/);
 assert.deepEqual(calls[1],{bucketName:'synthetic',objectKey:'delivery/1/DR-0001.pdf',generation:'7'});
});
test('client delivery receipt retrieval continues serving an available authorized document',async()=>{
 const h=fixture({role:'client',handler(sql){if(sql.includes('FROM document d JOIN delivery_receipt dr'))return [{originalFilename:'DR-0001.pdf',mimeType:'application/pdf',bucketName:'synthetic',objectKey:'delivery/1/DR-0001.pdf',generation:'7'}];}});
 const buffer=Buffer.from('%PDF-1.7\nsynthetic receipt');const storage={async get(){return {buffer,mimeType:'application/pdf',generation:'7'};}};
 const response=await createDocumentWorkflowsService({...h,storage}).retrieveDeliveryDocument({deliveryId:'41',fileId:'71',actor:actor('client')});
 assert.equal(response.success,true);assert.deepEqual(response.data.buffer,buffer);assert.equal(response.data.mimeType,'application/pdf');
});
test('client delivery receipt retrieval preserves temporary storage errors as service unavailable',async()=>{
 const h=fixture({role:'client',handler(sql){if(sql.includes('FROM document d JOIN delivery_receipt dr'))return [{originalFilename:'DR-0001.pdf',mimeType:'application/pdf',bucketName:'synthetic',objectKey:'delivery/1/DR-0001.pdf',generation:'7'}];}});
 const storage={async get(){throw Object.assign(new Error('private storage detail'),{code:'STORAGE_NOT_CONFIGURED'});}};
 const result=await createDocumentWorkflowsService({...h,storage}).retrieveDeliveryDocument({deliveryId:'41',fileId:'71',actor:actor('client')});
 assert.equal(result.code,'SERVICE_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(result),/private storage detail/);
});
test('D07 review queue has one available proof representative and preserves every recorded decision',async()=>{const proofs=[{id:'9007199254740993',verificationStatus:'pending',files:[]},{id:'9007199254740994',verificationStatus:'pending',files:['10','2']},{id:'9007199254740995',verificationStatus:'verified',files:['3']},{id:'9007199254740996',verificationStatus:'rejected',files:['4']}];const h=fixture({handler(sql){assert.match(sql,/SELECT CAST\(MIN\(f.document_id\)/);assert.match(sql,/d.storage_status='available'/);assert.doesNotMatch(sql,/JOIN proof_of_payment_file|review_status='pending'|SUM\(DISTINCT/);return proofs.map(({files,...p})=>({...p,fileId:files.toSorted((a,b)=>BigInt(a)<BigInt(b)?-1:1)[0]??null}));}});const rows=result(await createDocumentWorkflowsService({...h,storage:createMockDocumentStorage()}).paymentQueue());assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.id)).size,4);assert.deepEqual(rows.map(r=>r.fileId),[null,'2','3','4']);assert.deepEqual(rows.map(r=>r.verificationStatus),['pending','pending','verified','rejected']);});
test('D07 review preserves partial payments, amount bounds, finalized decisions and rejection reasons',async()=>{for(const scenario of [{decision:'verified',status:'pending',amount:'20.00'},{decision:'verified',status:'pending',amount:'7.00'},{decision:'rejected',status:'pending',amount:'20.00',reason:'Proof mismatch'},{decision:'rejected',status:'pending',amount:'20.00',reason:'',code:'VALIDATION_ERROR'},{decision:'verified',status:'verified',amount:'20.00',code:'PAYMENT_ALREADY_DECIDED'},{decision:'verified',status:'rejected',amount:'20.00',code:'PAYMENT_ALREADY_DECIDED'},{decision:'verified',status:'pending',amount:'100.01',code:'PAYMENT_AMOUNT_EXCEEDED'}]){
 const h=fixture({role:'accounting',handler(sql,p,s){if(sql.includes('FROM proof_of_payment r JOIN sales_invoice'))return [{id:'19'}];if(sql.startsWith('SELECT * FROM proof_of_payment'))return [{invoice_id:'69',payment_method_id:'79',amount_declared:scenario.amount,review_status:scenario.status}];if(sql.includes('FROM payment_transaction WHERE operation_key='))return [];if(sql.startsWith('SELECT * FROM sales_invoice'))return [{invoice_id:'69',po_id:'89',total_amount:'100.00',status:'issued'}];if(sql.includes('COALESCE(SUM(amount),0)'))return [{amount:'0.00'}];if(sql.includes('FROM proof_of_payment_file f JOIN document'))return [{total:1,available:1}];if(sql.startsWith('SELECT q.downpayment_amount'))return [{downpayment_amount:'20.00'}];if(/^(INSERT INTO payment_transaction|UPDATE sales_invoice|UPDATE proof_of_payment)/.test(sql)){s.writes.push({sql,params:p});return {affectedRows:1,insertId:'109'};}}});const service=createDocumentWorkflowsService({...h,storage:createMockDocumentStorage()});const data=result(await service.reviewPayment({paymentId:'99',actorId:'9',decision:scenario.decision,reason:scenario.reason}),scenario.code);if(scenario.code){h.assertRolledBack();assert.equal(h.wrote('payment_transaction').length,0);}else{assert.equal(data.verificationStatus,scenario.decision);assert.equal(data.verifiedAmount,scenario.decision==='verified'?scenario.amount:null);assert.equal(h.wrote('payment_transaction').length,scenario.decision==='verified'?1:0);assert.match(h.wrote('proof_of_payment')[0].sql,/WHERE receipt_id=\? AND review_status='pending'/);}
}});
