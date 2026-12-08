import test from 'node:test';
import assert from 'node:assert/strict';
import { inquiryReference, inquiryReferenceSql, presentInquiryReferences } from './inquiry-reference.js';
import { insertInquiry } from './workflows.js';
import { createPhase2Reads } from './reads.js';
import { createSalesNotificationsService } from './notifications.js';
import { fixture, result } from '../../test/phase2-service-fixture.mjs';

test('existing identities have deterministic permanent references without dense renumbering',()=>{
  const ids=['1','2','9','19','999','1000','1001','9007199254740993','18446744073709551615'];
  assert.deepEqual(ids.map(inquiryReference),['INQ-001','INQ-002','INQ-009','INQ-019','INQ-999','INQ-1000','INQ-1001','INQ-9007199254740993','INQ-18446744073709551615']);
  assert.equal(new Set(ids.map(inquiryReference)).size,ids.length);
  // Removing or archiving another identity cannot shift this assignment.
  assert.equal(inquiryReference(ids.filter(id=>id!=='2')[2]),'INQ-019');
  for(const invalid of [0,1,Number.MAX_SAFE_INTEGER+1,'0','01','-1','18446744073709551616','not-an-id'])assert.throws(()=>inquiryReference(invalid));
});

test('SQL formatter grows with BIGINT length and rejects dynamic identifiers',()=>{
  assert.match(inquiryReferenceSql(),/GREATEST\(3,CHAR_LENGTH\(CAST\(i.inquiry_id AS CHAR\)\)\)/);
  assert.match(inquiryReferenceSql('ni.inquiry_id'),/CAST\(ni.inquiry_id AS CHAR\)/);
  assert.throws(()=>inquiryReferenceSql('inquiry_id); DROP TABLE inquiry;'));
});

test('overlapping creations use each database-assigned identity without an application counter',async()=>{
  const ids=['1000','1002','1001','9007199254740993'];
  const saved=[];
  const values=await Promise.all(ids.map(async id=>{
    const connection={async execute(sql,params){
      if(sql.includes('SELECT contact_person contactPerson'))return [[{contactPerson:'Client'}]];
      if(sql.includes('INSERT INTO inquiry(')){
        saved.push({id,legacyReference:params[0]});
        await Promise.resolve();
        return [{affectedRows:1,insertId:id}];
      }
      if(sql.startsWith('SELECT DATE_FORMAT'))return [[{submittedAt:'2026-11-28T00:00:00Z'}]];
      if(sql.includes('FROM user_account u JOIN role r'))return [[]];
      throw new Error('Unexpected offline statement');
    }};
    return (await insertInquiry(connection,'29','9',{contactPerson:'Client',paymentTermCode:'NET15',generalNotes:null,requestedDeliveryDate:null,products:[]})).result;
  }));
  assert.deepEqual(values.map(row=>row.reference),ids.map(inquiryReference));
  assert.equal(new Set(values.map(row=>row.reference)).size,ids.length);
  for(const value of values){
    assert.equal(value.id,ids[values.indexOf(value)]);
    assert.equal(value.legacyReference,saved.find(row=>row.id===value.id).legacyReference);
    assert.match(value.legacyReference,/^INQ-[a-f0-9-]{36}$/);
  }
});

test('Client and Sales API reads expose the same reference and use the inquiry contact snapshot',async()=>{
  const legacy='INQ-c84fd8f6-9789-48a8-b735-876094446799';
  for(const clientId of [undefined,'29']){
    const h=fixture({handler(sql,params){
      if(sql.startsWith('SELECT CAST(inquiry_id AS CHAR) orderId,CAST(quotation_id AS CHAR)')){assert.deepEqual(params,['19']);return [];}
      if(sql.includes('FROM cancellation_request WHERE inquiry_id IN')){assert.deepEqual(params,['19','19']);return [];}
      if(sql.startsWith('SELECT COUNT'))return [{total:1}];
      if(sql.includes('FROM inquiry i JOIN client')){
        assert.match(sql,/i\.contact_person contactPerson/);
        return [{id:'19',reference:legacy,status:'inquiry',paymentTermCode:'NET15',contactPerson:'Historical contact'}];
      }
    }});
    const value=result(await createPhase2Reads({...h,clientId}).list({q:'INQ-019'})).items[0];
    assert.equal(value.id,'19');assert.equal(value.reference,'INQ-019');assert.equal(value.legacyReference,legacy);
    assert.equal(value.contactPerson,'Historical contact');
    const searchCalls=h.calls.filter(call=>call.params&&call.sql.includes('FROM inquiry i JOIN client'));
    assert.equal(searchCalls.length,2,'Both list and count retain the same search/ownership predicate');
    for(const call of searchCalls){
      assert.match(call.sql,/i.inquiry_no LIKE \?/);
      assert.match(call.sql,/CONCAT\('INQ-'/);
      assert.equal(call.params.filter(p=>p==='%INQ-019%').length,6);
      if(clientId)assert(call.params.includes(clientId));
    }
  }
});

test('old notification references are presented without rewriting stored text or unrelated UUIDs',async()=>{
  const legacy='INQ-c84fd8f6-9789-48a8-b735-876094446799';
  const missing='INQ-12345678-1234-4567-89ab-123456789abc';
  const original=[{title:`New inquiry ${legacy}`,message:`${legacy} / ${missing} / QT-c84fd8f6-9789-48a8-b735-876094446799`}];
  const calls=[];
  const rendered=await presentInquiryReferences({async execute(sql,params){calls.push({sql,params});return [[{id:'19',legacyReference:legacy}]];}},original);
  assert.equal(rendered[0].title,'New inquiry INQ-019');
  assert(rendered[0].message.includes(missing));
  assert(rendered[0].message.includes('QT-c84fd8f6-9789-48a8-b735-876094446799'));
  assert.equal(original[0].title,`New inquiry ${legacy}`);
  assert.equal(calls.length,1);assert.match(calls[0].sql,/^SELECT /);
  assert.deepEqual(calls[0].params,[legacy,missing]);
});

test('notification search supports short and legacy references inside the existing recipient boundary',async()=>{
  const h=fixture({handler:sql=>sql.startsWith('SELECT COUNT')?[{total:0,unread:0}]:[]});
  result(await createSalesNotificationsService(h).list('9',{q:'INQ-019'}));
  for(const call of h.calls.filter(call=>call.params)){
    assert.match(call.sql,/WHERE (?:n[.])?user_id=\?/);assert.match(call.sql,/EXISTS\(SELECT 1 FROM inquiry ni/);
    assert.equal(call.params[0],'9');assert.equal(call.params.filter(p=>p==='%INQ-019%').length, 8);
  }
});
