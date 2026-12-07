import test from 'node:test';
import assert from 'node:assert/strict';
import {presentNotificationDocumentReferences,notificationCategory} from './notification-document-references.js';
import {createSalesNotificationsService} from './notifications.js';
const invoice='INV-642aac8c-cef0-47a5-b59d-b31775ff2eaa';
const quotation='QT-642aac8c-cef0-47a5-b59d-b31775ff2eaa';
test('invoice and exact quotation revision use established display formats without stored rewrites',async()=>{
  const original=[{id:'9',title:invoice,message:quotation,isRead:0,createdAt:'2026-11-30T00:00:00Z'}];
  const calls=[];
  const c={async execute(sql,p){calls.push({sql,p});
    if(sql.includes('FROM sales_invoice WHERE'))return [[{id:'9007199254740993',legacyReference:invoice}]];
    if(sql.includes('FROM quotation WHERE quotation_no IN'))return [[{id:'31',inquiryId:'19',legacyReference:quotation}]];
    assert.match(sql,/WITH family_rows/);
    return [[{quotationId:'31',inquiryId:'19',reference:quotation,displayReference:'QT-021',revisionDisplayReference:'QT-021-R02'}]];
  }};
  const result=await presentNotificationDocumentReferences(c,original);
  assert.equal(result[0].title,'INV-9007199254740993');assert.equal(result[0].message,'QT-021-R02');
  assert.equal(original[0].message,quotation);assert.equal(result[0].createdAt,original[0].createdAt);
  for(const call of calls){assert.match(call.sql,/^SELECT|^WITH/);assert.equal((call.sql.match(/\?/g)??[]).length,call.p.length);}
});
test('unknown/colliding quotation aliases remain unchanged',async()=>{
  const original=[{title:'Document',message:quotation}];
  const c={async execute(sql){return [sql.startsWith('SELECT')?[{id:'31',inquiryId:'19',legacyReference:quotation}]:[]];}};
  assert.deepEqual(await presentNotificationDocumentReferences(c,original),original);
});
test('workflow types use MAIN departments',()=>{
  assert.equal(notificationCategory('purchase_order'),'sales');
  assert.equal(notificationCategory('payment'),'payments');assert.equal(notificationCategory('delivery'),'logistics');
  assert.equal(notificationCategory('unknown'),'system');
});
test('exact quotation-revision search resolves aliases inside recipient-owned notification text',async()=>{
  const calls=[];
  const alias={quotationId:'31',inquiryId:'19',reference:quotation,displayReference:'QT-021',revisionDisplayReference:'QT-021-R02'};
  const db={getConnection:async()=>({release(){},async execute(sql,p){
    calls.push({sql,p});
    if(sql.startsWith('WITH'))return [[alias]];
    if(sql.startsWith('SELECT quotation_no legacyReference'))return [[{legacyReference:quotation}]];
    if(sql.startsWith('SELECT COUNT(*)'))return [[{total:1,unread:1}]];
    if(sql.startsWith('SELECT CAST(n.notification_id'))return [[{id:'91',title:'Quotation sent',message:quotation,type:'quotation',isRead:0}]];
    if(sql.includes('FROM quotation WHERE quotation_no IN'))return [[{id:'31',inquiryId:'19',legacyReference:quotation}]];
    throw new Error('Unexpected SQL');
  }})};
  const result=await createSalesNotificationsService({db}).list('71',{q:'QT-021-R02'});
  assert.equal(result.success,true);assert.equal(result.data.items[0].message,'QT-021-R02');
  assert.ok(result.data.items[0].searchText.includes(quotation));
  const count=calls.find(call=>call.sql.startsWith('SELECT COUNT(*)'));
  assert.match(count.sql,/WHERE (?:n[.])?user_id=\? AND \(/);assert.equal(count.p[0],'71');assert.deepEqual(count.p.slice(-2),[quotation,quotation]);
  for(const call of calls)assert.equal((call.sql.match(/\?/g)??[]).length,call.p.length);
});
