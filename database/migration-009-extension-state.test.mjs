import test from 'node:test';
import assert from 'node:assert/strict';
import { phase2Part1Files } from './migration-phase2.mjs';
import { migration009Filename,migration009Checksum } from './migration-009-contract.mjs';
import { verify009ExtensionState } from './migration-009-extension-state.mjs';
import { inspect009AllowlistedLedger } from './migration-009-extension-ledger.mjs';

const baseline=()=>phase2Part1Files.map(([file,checksum],i)=>({file,checksum,state:'applied',started_at:new Date(1000+i*2000),applied_at:new Date(2000+i*2000),error_code:null}));
const done=()=>({file:migration009Filename,checksum:migration009Checksum,state:'applied',started_at:new Date(20000),applied_at:new Date(21000),error_code:null});
test('explicit baseline permits pending and exact already-applied state',()=>{
  assert.equal(verify009ExtensionState({extensionRows:baseline(),record009:null,schema:'absent',aggregateCount:6}),'pending');
  assert.equal(verify009ExtensionState({extensionRows:baseline(),record009:done(),schema:'applied',aggregateCount:7}),'applied');
});

test('collector reads only an aggregate and exact allowlisted keys',async()=>{
  const rows=baseline(), calls=[];
  const db={query:async sql=>{calls.push(sql);return [[{total:6}]];},execute:async(sql,params)=>{calls.push(params[0]);return [rows.filter(row=>row.file===params[0])];}};
  assert.deepEqual(await inspect009AllowlistedLedger(db,'absent'),{state:'pending',total:6});
  assert.equal(calls.length,8);
  assert.deepEqual(calls.slice(1),[...phase2Part1Files.map(([file])=>file),migration009Filename]);
  const unknown={...db,query:async()=>[[{total:7}]]};
  await assert.rejects(inspect009AllowlistedLedger(unknown,'absent'),/Unexpected/);
});

test('collector recognizes only exact applied 009 and rejects extra rows',async()=>{
  const all=[...baseline(),done()];
  const db={query:async()=>[[{total:7}]],execute:async(_sql,params)=>[all.filter(row=>row.file===params[0])]};
  const result=await inspect009AllowlistedLedger(db,'applied',{includeRows:true});
  assert.equal(result.state,'applied');assert.equal(result.extensionRows.length,6);
  await assert.rejects(inspect009AllowlistedLedger({...db,query:async()=>[[{total:8}]]},'applied'),/Unexpected/);
});
test('rejects partial schema, inconsistent state, checksum mismatch and unresolved failure',()=>{
  for(const change of [{schema:'partial'},{schema:'applied'},{extensionRows:baseline().slice(1)},{aggregateCount:7},{record009:{...done(),checksum:'0'.repeat(64)},aggregateCount:7},{record009:{...done(),state:'failed'},aggregateCount:7}])
    assert.throws(()=>verify009ExtensionState({extensionRows:baseline(),record009:null,schema:'absent',aggregateCount:6,...change}));
});
test('does not accept arbitrary or reordered extension entries',()=>{
  const rows=baseline();rows[0]={...rows[0],file:'unexpected.sql'};
  assert.throws(()=>verify009ExtensionState({extensionRows:rows,record009:null,schema:'absent',aggregateCount:6}));
  const outOfOrder=baseline();outOfOrder[1].started_at=new Date(0);
  assert.throws(()=>verify009ExtensionState({extensionRows:outOfOrder,record009:null,schema:'absent',aggregateCount:6}),/ordering/);
  const milliseconds=baseline();milliseconds[1].started_at=new Date(1999);
  assert.throws(()=>verify009ExtensionState({extensionRows:milliseconds,record009:null,schema:'absent',aggregateCount:6}),/ordering/);
});
