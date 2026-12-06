import test from 'node:test';
import assert from 'node:assert/strict';
import { createInventoryReadCoordinator } from './inventoryReadCoordinator.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };

test('compatible reads share one provider-owned request', async () => {
  const gate=deferred(); let calls=0;
  const reader=createInventoryReadCoordinator({load:()=>{calls++;return gate.promise;}});
  const first=reader.request();
  assert.equal(reader.request(),first);
  await Promise.resolve(); assert.equal(calls,1);
  gate.resolve(); await first; reader.dispose();
});

test('fresh reconciliations share a successor and never join a pre-mutation read', async () => {
  const gates=[deferred(),deferred()]; let calls=0;
  const reader=createInventoryReadCoordinator({load:()=>gates[calls++].promise});
  const old=reader.request(); const fresh=reader.request({fresh:true});
  assert.equal(reader.request({fresh:true}),fresh);
  assert.notEqual(old,fresh);
  gates[0].resolve(); await old; await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2);
  let settled=false; void fresh.then(()=>{settled=true;});
  await Promise.resolve(); assert.equal(settled,false);
  gates[1].resolve(); await fresh; reader.dispose();
});

test('failed older read does not prevent fresh reconciliation', async () => {
  const gate=deferred(); let calls=0;
  const reader=createInventoryReadCoordinator({load:()=>++calls===1?gate.promise:Promise.resolve()});
  const old=reader.request(); const fresh=reader.request({fresh:true});
  gate.reject(new Error('temporary')); await assert.rejects(old,/temporary/);
  await fresh; assert.equal(calls,2); reader.dispose();
});

test('provider disposal aborts shared work and rejects active and queued waiters', async () => {
  let signal;
  const reader=createInventoryReadCoordinator({load:s=>{signal=s;return new Promise(()=>{});}});
  const current=reader.request(); const fresh=reader.request({fresh:true});
  await Promise.resolve(); reader.dispose();
  assert.equal(signal.aborted,true);
  await assert.rejects(current,/closed/); await assert.rejects(fresh,/closed/);
  await assert.rejects(reader.request(),/closed/);
});
