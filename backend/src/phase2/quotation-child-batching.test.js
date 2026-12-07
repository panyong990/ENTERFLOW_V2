import test from'node:test';import assert from'node:assert/strict';
import{createPhase2Reads}from'./reads.js';import{quotationPerformanceFixture}from'../../test/support/quotation-performance-fixture.mjs';
const lineCalls=f=>f.calls.filter(x=>x.sql.includes('FROM quotation_item qi JOIN unit_of_measure'));
const addonCalls=f=>f.calls.filter(x=>x.sql.includes('FROM quotation_addon WHERE quotation_id'));
test('history batches commercial child reads while preserving every visible revision, exact IDs and decimals',async()=>{
 for(const clientId of [null,'1']){const f=quotationPerformanceFixture({revisions:12,clientId}),r=await createPhase2Reads({...f,clientId}).quotations('19');assert.equal(r.success,true);assert.equal(r.data.length,clientId?11:12);assert.equal(lineCalls(f).length,1);assert.equal(addonCalls(f).length,1);
  assert.deepEqual(r.data.map(q=>q.id),f.quotes.filter(q=>!clientId||q.status!=='draft').map(q=>q.id));
  for(const q of r.data){assert.equal(q.lines.length,1);assert.equal(q.lines[0].quotationId,q.id);assert.equal(q.lines[0].unitPrice,'9007199254740993.0001');assert.equal(q.lines[0].orderItemId,'18446744073709551615');assert(!('internalExtra'in q.lines[0]));assert.equal(q.addons.length,1);assert.equal(q.addons[0].quotationId,q.id);assert.equal(q.addons[0].includeInUnitPrice,false);if(clientId)assert(!('costing'in q));}
  const owned=f.calls[0];assert.deepEqual(owned.params,clientId?['19','1']:['19']);if(clientId){assert(f.calls.find(x=>x.sql.includes('FROM quotation WHERE')).sql.includes("status NOT IN ('draft','approved')"));assert(!lineCalls(f)[0].params.includes(f.quotes[0].id));}
 }
});
test('empty and single quotation histories retain their original query shape and empty values',async()=>{
 for(const revisions of [0,1]){const f=quotationPerformanceFixture({revisions}),r=await createPhase2Reads(f).quotations('19');assert.equal(r.success,true);assert.equal(r.data.length,revisions);assert.equal(lineCalls(f).length,revisions);if(revisions)assert.match(lineCalls(f)[0].sql,/WHERE qi.quotation_id=\? ORDER BY qi.line_no/);}
});
test('history batching rejects a child outside the selected authorized quotation set',async()=>{
 const f=quotationPerformanceFixture({foreignChild:true});const r=await createPhase2Reads(f).quotations('19');assert.equal(r.success,false);assert.equal(r.code,'SERVICE_UNAVAILABLE');assert(!r.data);
});
test('unowned parent fails before quotation headers or children are acquired',async()=>{
 const f=quotationPerformanceFixture({denied:true,clientId:'2'}),r=await createPhase2Reads({...f,clientId:'2'}).quotations('19');assert.equal(r.code,'NOT_FOUND');assert.equal(f.calls.length,1);
});
test('missing optional addons remain empty without losing line/history data; real line failures stay failures',async()=>{
 const f=quotationPerformanceFixture({missingAddons:true}),r=await createPhase2Reads(f).quotations('19');assert.equal(r.success,true);assert.equal(r.data.length,3);assert(r.data.every(q=>q.lines.length===1&&q.addons.length===0));
 const bad=quotationPerformanceFixture({failLines:true});assert.equal((await createPhase2Reads(bad).quotations('19')).code,'SERVICE_UNAVAILABLE');
});
test('batches are response-local and a subsequent read observes a changed child immediately',async()=>{
 const f=quotationPerformanceFixture(),reads=createPhase2Reads(f),first=await reads.detail('19');assert.equal(first.success,true);f.state.text='Changed authoritative fixture line';const second=await reads.detail('19');assert.equal(second.success,true);assert.equal(first.data.quotations[0].lines[0].description,'Exact recorded fixture line');assert.equal(second.data.quotations[0].lines[0].description,'Changed authoritative fixture line');
});
test('large revision histories chunk bound parameters without omission, duplication or numeric identity conversion',async()=>{
 const f=quotationPerformanceFixture({revisions:201}),r=await createPhase2Reads(f).quotations('19');assert.equal(r.success,true);assert.equal(r.data.length,201);assert.equal(new Set(r.data.map(q=>q.id)).size,201);assert.equal(lineCalls(f).length,3);assert.equal(addonCalls(f).length,3);for(const call of [...lineCalls(f),...addonCalls(f)]){assert(call.params.length<=100);assert(call.params.every(x=>typeof x==='string'));}
});
