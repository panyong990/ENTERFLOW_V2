import test from 'node:test';import assert from 'node:assert/strict';
import {createPipelineDetailReader} from './pipelineDetailReader.mjs';
import {canReuseOrder,parseOrderVersions,ORDER_RECONCILIATION_MS} from '../client/orderFreshness.mjs';
const flush=()=>new Promise(r=>setImmediate(r));
test('160 mixed active/archive summaries need zero details until observed; unchanged/changed/new/deleted request counts stay bounded',async()=>{
 const rows=Array.from({length:160},(_,i)=>({id:String(i+1),status:i<80?'quotation':'archived'})),calls=[],applied=[];let at=1000;
 const reader=createPipelineDetailReader({automatic:false,now:()=>at,load:async(id)=>{calls.push(id);return {id,items:[]};},apply:id=>applied.push(id)});
 await reader.updateRows(rows);assert.equal(calls.length,0);
 const release=reader.watchOrder('1');reader.watchOrder('81');await flush();assert.deepEqual(calls,['1','81']);
 await reader.updateRows(rows);assert.equal(calls.length,2);
 await reader.updateRows([{...rows[0],updatedAt:'child-summary-change'},...rows.slice(1),{id:'161'}]);assert.equal(calls.length,3);
 release();at+=61_000;await reader.updateRows(rows.slice(1));assert.equal(calls.length,3);assert(!reader.cache.has('1'));assert(!calls.includes('161'));
 at+=240_000;await reader.updateRows(rows.slice(1));assert.equal(calls.length,4);assert.equal(calls.at(-1),'81');
 await reader.refreshOrder('2');assert.equal(calls.at(-1),'2');reader.dispose();assert.equal(applied.length,5);
});
test('observed held detail replaced by changed signature cannot overwrite new detail; watch sharing coalesces',async()=>{
 const gates=[],applied=[];const reader=createPipelineDetailReader({automatic:false,load:(id,signal)=>new Promise(resolve=>gates.push({resolve,id,signal})),apply:(id,d)=>applied.push(d)});
 await reader.updateRows([{id:'1'}]);const a=reader.watchOrder('1'),b=reader.watchOrder('1');await flush();assert.equal(gates.length,1);
 const next=reader.updateRows([{id:'1',changed:true}]);await flush();assert(gates[0].signal.aborted);gates[1].resolve({id:'1',items:[],value:'new'});await next;gates[0].resolve({id:'1',items:[],value:'old'});await flush();assert.deepEqual(applied.map(x=>x.value),['new']);a();b();reader.dispose();
});
test('Client graph reuse requires exact complete version/row, bounded age and a successful prior snapshot',()=>{
 const token='a'.repeat(64),row={id:'19',status:'po'},prior={version:token,row:JSON.stringify(row),at:1000};
 assert(canReuseOrder(prior,token,row,61000));assert(!canReuseOrder(prior,'b'.repeat(64),row,61000));assert(!canReuseOrder(prior,undefined,row,61000));assert(!canReuseOrder(prior,token,{...row,status:'delivered'},61000));assert(!canReuseOrder(prior,token,row,1000+ORDER_RECONCILIATION_MS));assert(!canReuseOrder(prior,token,row,999));assert(!canReuseOrder(undefined,token,row,61000));
 const result={contract:'client-order-graph-v1',items:[{id:'19',version:token}]};assert.equal(parseOrderVersions(result,['19']).get('19'),token);for(const bad of [{...result,contract:'partial'}, {...result,items:[]},{...result,items:[...result.items,...result.items]},{...result,items:[{id:'20',version:token}]}])assert.equal(parseOrderVersions(bad,['19']).size,0);
});
