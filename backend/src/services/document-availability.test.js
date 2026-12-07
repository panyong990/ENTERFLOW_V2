import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentWorkflowsService} from '../phase2/documents.js';
import {fixture,actor} from '../../test/phase2-service-fixture.mjs';

function setup(code,found=true){
 const h=fixture({handler(sql){
  if(sql.includes('FROM document d JOIN purchase_order')||sql.includes('FROM document d JOIN inquiry_item'))return found?[{originalFilename:'synthetic.pdf',mimeType:'application/pdf',bucketName:'offline',objectKey:'synthetic',generation:'1'}]:[];
 }});let storageReads=0;
 const service=createDocumentWorkflowsService({...h,storage:{async get(){storageReads++;if(code)throw Object.assign(new Error('Private storage details must never escape'),{code});return {buffer:Buffer.from('%PDF-synthetic')};}}});
 return {service,h,reads:()=>storageReads};
}
for(const code of ['ENOENT','NOT_FOUND',404])test(`Owned missing PO/sketch objects return NOT_FOUND for ${code}`,async()=>{
 const x=setup(code);
 assert.deepEqual(await x.service.retrieveFile({fileId:'701',purchaseOrderId:'16',actor:actor('sales')}),{success:false,code:'NOT_FOUND'});
 assert.deepEqual(await x.service.sketches({orderId:'19',itemId:'1',fileId:'701',actor:actor('sales')},true),{success:false,code:'NOT_FOUND'});
 assert.equal(x.reads(),2);assert.equal(x.h.state.writes.length,0);
});
for(const code of ['EACCES','ETIMEDOUT','UNKNOWN'])test(`Storage ${code} remains SERVICE_UNAVAILABLE`,async()=>{
 const x=setup(code);assert.deepEqual(await x.service.retrieveFile({fileId:'701',purchaseOrderId:'16',actor:actor('sales')}),{success:false,code:'SERVICE_UNAVAILABLE'});
});
test('Missing parent metadata never reaches object storage',async()=>{
 const x=setup('ENOENT',false);assert.deepEqual(await x.service.retrieveFile({fileId:'701',purchaseOrderId:'16',actor:actor('sales')}),{success:false,code:'NOT_FOUND'});assert.equal(x.reads(),0);
});
test('Authorized available object preserves exact bytes',async()=>{
 const x=setup();const result=await x.service.retrieveFile({fileId:'701',purchaseOrderId:'16',actor:actor('sales')});assert.equal(result.success,true);assert.deepEqual(result.data.buffer,Buffer.from('%PDF-synthetic'));
});
