import test from 'node:test';
import assert from 'node:assert/strict';
import {createPipelineDetailReader} from './pipelineDetailReader.mjs';
const rows=Array.from({length:100},(_,i)=>({id:String(i+1),stageCode:'po',updatedAt:'same'}));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(options={}){
  const calls=[],applied=[],errors=[];let time=1000;
  const reader=createPipelineDetailReader({load:async(id,signal)=>{calls.push({id,signal});return {id,items:[]};},apply:(id,detail)=>applied.push({id,detail}),onError:(id,cause)=>errors.push({id,cause}),now:()=>time,...options});
  return {reader,calls,applied,errors,time:value=>{time=value;}};
}
test('controlled request counts: initial 100, fresh unchanged 0, one changed plus one new 2',async()=>{
  const h=harness();await h.reader.updateRows(rows);await flush();assert.equal(h.calls.length,100);
  await h.reader.updateRows(rows.map(row=>({...row})));assert.equal(h.calls.length,100);
  await h.reader.updateRows([...rows.map(row=>row.id==='40'?{...row,updatedAt:'changed'}:row),{id:'101',stageCode:'inquiry'}]);assert.equal(h.calls.length,102);h.reader.dispose();
});
test('active details age out at 60 seconds and archives at 300 seconds despite unchanged timestamps',async()=>{
  const h=harness(),data=[rows[0],{...rows[1],archived:true}];await h.reader.updateRows(data);await flush();h.time(61_000);await h.reader.updateRows(data);await flush();assert.deepEqual(h.calls.map(c=>c.id),['1','2','1']);h.time(301_000);await h.reader.updateRows(data);assert.deepEqual(h.calls.map(c=>c.id),['1','2','1','1','2']);h.reader.dispose();
});
test('same-row overlapping batches coalesce one read',async()=>{
  let release;let count=0;const h=harness({load:async id=>{count++;await new Promise(resolve=>release=resolve);return {id,items:[]};}});
  const a=h.reader.updateRows([rows[0]]),b=h.reader.updateRows([{...rows[0]}]);await flush();assert.equal(count,1);release();await Promise.all([a,b]);assert.equal(h.applied.length,1);h.reader.dispose();
});
test('changed row cancels obsolete request, including transports ignoring AbortSignal',async()=>{
  const gates=[];const h=harness({load:(id,signal)=>new Promise(resolve=>gates.push({signal,resolve,id}))});
  const first=h.reader.updateRows([rows[0]]);await flush();const second=h.reader.updateRows([{...rows[0],updatedAt:'new'}]);await flush();assert.equal(gates[0].signal.aborted,true);gates[1].resolve({id:'1',items:[],value:'new'});await second;gates[0].resolve({id:'1',items:[],value:'old'});await first;await flush();assert.deepEqual(h.applied.map(a=>a.detail.value),['new']);h.reader.dispose();
});
test('explicit post-mutation refresh bypasses fresh cache and supersedes pending detail',async()=>{
  const h=harness();await h.reader.updateRows([rows[0]]);await flush();await h.reader.refreshOrder('1');assert.equal(h.calls.length,2);h.reader.dispose();
});
test('four-request bound includes explicit refresh and replacement requests',async()=>{
  let active=0,maximum=0;const releases=[];
  const h=harness({load:async id=>{active++;maximum=Math.max(maximum,active);await new Promise(resolve=>releases.push(resolve));active--;return {id,items:[]};}});
  const initial=h.reader.updateRows(rows.slice(0,8));await flush();assert.equal(active,4);const explicit=h.reader.refreshOrder('1');await flush();assert.equal(active,4);
  while(releases.length||active){for(const release of releases.splice(0))release();await flush();}
  await Promise.all([initial,explicit]);assert.equal(maximum,4);h.reader.dispose();
});
test('failed refresh retains prior successful cached detail and retries on next reconciliation',async()=>{
  let fail=false;const h=harness({load:async id=>{if(fail)throw Error('offline');return {id,items:[],value:'last success'};}});await h.reader.updateRows([rows[0]]);await flush();fail=true;h.time(61_000);await h.reader.updateRows([rows[0]]);await flush();assert.equal(h.reader.cache.get('1').detail.value,'last success');assert.equal(h.errors.length,1);fail=false;await h.reader.updateRows([rows[0]]);assert.equal(h.applied.length,2);h.reader.dispose();
});
test('removed rows and disposed sessions cannot apply late details',async()=>{
  const gates=[];const h=harness({load:id=>new Promise(resolve=>gates.push({id,resolve}))});const batch=h.reader.updateRows(rows.slice(0,2));await flush();await h.reader.updateRows([]);h.reader.dispose();for(const gate of gates)gate.resolve({id:gate.id,items:[]});await batch;await flush();assert.equal(h.applied.length,0);
});
test('invalid detail identities fail closed without poisoning cache',async()=>{
  const h=harness({load:async()=>({id:'999',items:[]})});await h.reader.updateRows([rows[0]]);assert.equal(h.reader.cache.size,0);assert.equal(h.errors.length,1);h.reader.dispose();
});
