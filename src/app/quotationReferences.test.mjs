import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesQuotationReference } from './quotationReferences.mjs';

test('search matches the original reference, base and exact revision without prefix ambiguity', () => {
  const rows = [{ reference: 'QT-Original', displayReference: 'QT-001', revisionDisplayReference: 'QT-001-R100' }];
  assert(matchesQuotationReference(rows, 'QT-original'));
  assert(matchesQuotationReference(rows, 'qt-001'));
  assert(matchesQuotationReference(rows, 'Qt-001-R100'));
  assert(!matchesQuotationReference(rows, 'QT-001-R10'));
  assert(!matchesQuotationReference([{ reference: 'QT-Original' }], 'qt-001'));
});
