import test from 'node:test';
import assert from 'node:assert/strict';
import {requiredDeliveryMethods,seedMissingDeliveryMethods} from './delivery-reference-seed.mjs';

function fixture(rows, failInsert=false) {
  let saved;
  const calls=[];
  return {calls, rows, async beginTransaction(){ saved=structuredClone(rows);calls.push('BEGIN'); },
    async execute(sql,params){
      calls.push(sql);
      if (sql.startsWith('SELECT') && params) return [rows.filter(row=>row.label===params[0])];
      if (sql.startsWith('SELECT')) return [structuredClone(rows)];
      assert.match(sql,/^INSERT INTO delivery_method\(method_name,is_active\) VALUES \(\?,1\)$/);
      if (failInsert) throw new Error('Synthetic insert failure');
      rows.push({id:String(100+rows.length),label:params[0],active:1});
      return [{affectedRows:1,warningStatus:0}];
    },async commit(){calls.push('COMMIT');},async rollback(){rows.splice(0,rows.length,...saved);calls.push('ROLLBACK');}};
}
test('seed inserts only missing methods and preserves existing IDs and unrelated records',async()=>{
  const existing=[{id:'9007199254740993',label:'Company Vehicle',active:1},{id:'27',label:'Other carrier',active:1}];
  const c=fixture(structuredClone(existing));
  const result=await seedMissingDeliveryMethods(c);
  assert.deepEqual(result.inserted,requiredDeliveryMethods.slice(1));
  assert.deepEqual(c.rows.slice(0,2),existing);
  assert.equal(c.calls.at(-1),'COMMIT');
  const again=await seedMissingDeliveryMethods(c);
  assert.deepEqual(again.inserted,[]);
});
test('inactive existing method is preserved and missing inserts roll back',async()=>{
  const initial=[{id:'71',label:'Company Vehicle',active:0}];
  const c=fixture(structuredClone(initial));
  await assert.rejects(seedMissingDeliveryMethods(c),/inactive/);
  assert.deepEqual(c.rows,initial);
  assert.equal(c.calls.at(-1),'ROLLBACK');
});
test('insert failure rolls back without committing',async()=>{
  const c=fixture([],true);
  await assert.rejects(seedMissingDeliveryMethods(c),/Synthetic/);
  assert.deepEqual(c.rows,[]);
  assert.ok(!c.calls.includes('COMMIT'));
  assert.equal(c.calls.at(-1),'ROLLBACK');
});
