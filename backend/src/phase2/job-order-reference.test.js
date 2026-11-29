import test from 'node:test';
import assert from 'node:assert/strict';
import {
  jobOrderReference,
  jobOrderReferenceSql
} from './job-order-reference.js';

test('JO reference preserves Main appearance',()=>{
  assert.equal(jobOrderReference('1',2026),'JO-2026-0001');
  assert.equal(jobOrderReference('25',2026),'JO-2026-0025');
});

test('JO reference does not truncate large identities',()=>{
  assert.equal(jobOrderReference('10000',2026),'JO-2026-10000');
  assert.equal(
    jobOrderReference('9007199254740993',2026),
    'JO-2026-9007199254740993'
  );
});

test('JO reference rejects invalid identities',()=>{
  for(const value of ['0','-1','abc','18446744073709551616',1]){
    assert.throws(()=>jobOrderReference(value,2026));
  }
});

test('JO SQL uses permanent identity and stored year',()=>{
  const sql=jobOrderReferenceSql();
  assert.ok(sql.includes('YEAR(j.jo_date)'));
  assert.ok(sql.includes('j.jo_id'));
  assert.ok(sql.includes('GREATEST(4,'));
  assert.throws(()=>jobOrderReferenceSql('invalid alias'));
});
