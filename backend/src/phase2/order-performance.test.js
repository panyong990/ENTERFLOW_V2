import {createHash} from 'node:crypto';
import test from 'node:test';import assert from 'node:assert/strict';
import {createOrderReadContext} from './order-read-context.js';
import {createClientOrderVersionService,clientVersionSources,digestOrderParts,canonicalVersion,appendOrderVersionRows} from './client-order-versions.js';

test('response-local coalescing preserves values, parameter identity and independent returned objects',async()=>{
 const calls=[];const c=createOrderReadContext({execute:async(sql,values)=>{calls.push([sql,values]);return [[{amount:'9007199254740993.01',id:'18446744073709551615',nullable:null,at:new Date('2026-12-07T00:00:00Z')}]];}});
 const a=await c.execute('SELECT value WHERE id=?',['1']);a[0][0].amount='changed';
 const b=await c.execute('SELECT value WHERE id=?',['1']);assert.equal(b[0][0].amount,'9007199254740993.01');assert(b[0][0].at instanceof Date);
 await c.execute('SELECT value WHERE id=?',['2']);await c.execute('WITH data AS (SELECT 1) SELECT * FROM data',[]);await c.execute('WITH data AS (SELECT 1) SELECT * FROM data',[]);
 assert.equal(calls.length,3);assert.equal(c.complete().reused,2);
 const other=createOrderReadContext({execute:async()=>{calls.push([]);return [[]];}});await other.execute('SELECT value WHERE id=?',['1']);assert.equal(calls.length,4);
});
test('failed coalesced reads retry and mutations never enter read cache',async()=>{
 let calls=0;const c=createOrderReadContext({execute:async()=>{if(++calls===1)throw Error('unavailable');return [[]];}});
 await assert.rejects(c.execute('SELECT 1'));await c.execute('SELECT 1');await c.execute('SELECT 1');assert.equal(calls,2);
 await c.execute('UPDATE sample SET state=?',['ok']);await c.execute('UPDATE sample SET state=?',['ok']);assert.equal(calls,4);
});
test('every graph dependency, row removal, null, decimals and clock context affects the opaque version',()=>{
 const parts=clientVersionSources.map(([kind])=>[kind,[{versionOrderId:'19',id:'18446744073709551615',value:null}]]);
 const base=digestOrderParts(parts,'day');assert.match(base,/^[a-f0-9]{64}$/);
 for(let i=0;i<parts.length;i++){const modified=structuredClone(parts);modified[i][1][0].value='0.0001';assert.notEqual(digestOrderParts(modified,'day'),base,parts[i][0]);const removed=structuredClone(parts);removed[i][1]=[];assert.notEqual(digestOrderParts(removed,'day'),base);}
 assert.notEqual(digestOrderParts(parts,'next-day'),base);
 const many=[['proofs',[{id:'2',v:null},{v:'1.01',id:'1'}]]];assert.equal(digestOrderParts(many,'day'),digestOrderParts([['proofs',[{id:'1',v:'1.01'},{v:null,id:'2'}]]],'day'));
});
function fixture({owned=true,failAt=-1}={}){
 const calls=[],transactions=[];let index=0;const c={query:async sql=>{transactions.push(sql);},rollback:async()=>{transactions.push('ROLLBACK');},destroy(){transactions.push('destroy');},execute:async(sql,values)=>{calls.push({sql,values});const current=index++;if(current===failAt)throw Error('read failed');return [[...(current===0&&owned?[{versionOrderId:'19',inquiry_id:'19',status:'po'}]:[])]];},release(){transactions.push('release');}};
 return {db:{getConnection:async()=>c},calls,transactions};
}
test('bounded graph versions scope every query to authenticated client and return only opaque IDs/versions',async()=>{
 const f=fixture();const result=await createClientOrderVersionService(f)('1',{ids:'19'});assert.equal(result.success,true);assert.equal(f.calls.length,clientVersionSources.length);
 for(const call of f.calls){assert.match(call.sql,/WHERE i.client_id=\? AND i.inquiry_id IN \(\?\)/);assert.deepEqual(call.values,['1','19']);assert.doesNotMatch(call.sql,/user_account|user_sessions|migration|password|token_hash/i);}
 assert.deepEqual(Object.keys(result.data).sort(),['contract','items']);assert.deepEqual(Object.keys(result.data.items[0]).sort(),['id','version']);assert.deepEqual(f.transactions,['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY','ROLLBACK','release']);
});
test('unowned graph is 404 before child reads and read failure always rolls back',async()=>{
 const denied=fixture({owned:false});assert.equal((await createClientOrderVersionService(denied)('2',{ids:'19'})).code,'NOT_FOUND');assert.equal(denied.calls.length,1);
 const failed=fixture({failAt:3});assert.equal((await createClientOrderVersionService(failed)('1',{ids:'19'})).code,'SERVICE_UNAVAILABLE');assert.deepEqual(failed.transactions,['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY','ROLLBACK','release']);
});
test('malformed, duplicate, oversized and injected version selections fail before transactions/SQL',async()=>{
 for(const query of [{},{ids:[]},{ids:'1,1'},{ids:'1 OR 1=1'},{ids:Array.from({length:101},(_,i)=>String(i+1)).join(',')},{ids:'0'},{ids:'19',other:'x'}]){const f=fixture();assert.equal((await createClientOrderVersionService(f)('1',query)).code,'VALIDATION_ERROR');assert.equal(f.calls.length,0);assert.deepEqual(f.transactions,[]);}
});

test('version snapshot rollback failure destroys the connection instead of returning it to the pool',async()=>{
 const f=fixture();const get=f.db.getConnection;f.db.getConnection=async()=>{const c=await get();c.rollback=async()=>{throw Error('rollback unavailable');};return c;};
 assert.equal((await createClientOrderVersionService(f)('1',{ids:'19'})).code,'SERVICE_UNAVAILABLE');assert(f.transactions.includes('destroy'));assert(!f.transactions.includes('release'));
});

test('100-order version partition visits5000 child identities once and preserves every old digest exactly',()=>{
 const ids=Array.from({length:100},(_,i)=>String(i+1));let visits=0;
 const values=Array.from({length:5000},(_,i)=>({get versionOrderId(){visits++;return ids[i%100];},id:String(i+1),amount:'9007199254740993.01',nullable:null}));
 const expected=new Map(ids.map(id=>[id,[['payments',values.filter(row=>row.versionOrderId===id)]]]));assert.equal(visits,500000);
 visits=0;const actual=new Map(ids.map(id=>[id,[]]));appendOrderVersionRows(actual,'payments',values);assert.equal(visits,5000);
 for(const id of ids)assert.equal(digestOrderParts(actual.get(id),'fixed-day'),digestOrderParts(expected.get(id),'fixed-day'));
 assert.throws(()=>appendOrderVersionRows(actual,'payments',[{versionOrderId:'other'}]));
});

test('incremental graph digest preserves legacy canonical bytes across empty, deep and escaped graphs',()=>{
 const legacy=(parts,day)=>createHash('sha256').update(JSON.stringify([1,day,parts.map(([kind,records])=>[kind,records.map(r=>JSON.stringify(canonicalVersion(r))).sort()])])).digest('hex');
 for(const count of [0,1,100]){
  const parts=clientVersionSources.map(([kind],k)=>[kind,Array.from({length:count},(_,i)=>({id:String(i),amount:'9007199254740993.01',nullable:null,at:new Date('2026-12-01T00:00:00Z'),nested:{z:['escaped unicode','??',null,undefined],a:k},text:'quote" slash\\ newline\n'}))]);
  assert.equal(digestOrderParts(parts,'fixed'),legacy(parts,'fixed'));
  assert.equal(digestOrderParts(parts.toReversed(),'fixed'),legacy(parts.toReversed(),'fixed'));
 }
 assert.equal(digestOrderParts([],'fixed'),legacy([],'fixed'));
});
