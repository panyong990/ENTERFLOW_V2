import test from 'node:test';
import assert from 'node:assert/strict';
import { quotationWriteBlocked, quarantineQuotationWrite } from './quotationWriteSafety.mjs';

test('an uncertain write remains blocked across modal consumers without affecting another inquiry',()=>{
  assert.equal(quotationWriteBlocked('test-order-19'),false);
  quarantineQuotationWrite('test-order-19');
  assert.equal(quotationWriteBlocked('test-order-19'),true);
  // Another modal reading the same module cannot reset its uncertainty lock.
  quarantineQuotationWrite('test-order-19');
  assert.equal(quotationWriteBlocked('test-order-19'),true);
  assert.equal(quotationWriteBlocked('test-order-20'),false);
});
