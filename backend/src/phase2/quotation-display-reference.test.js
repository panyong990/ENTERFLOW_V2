import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { presentInvoiceQuotationReferences, quotationAliasFields, quotationDisplayReferences, searchQuotationAlias } from './quotation-display-reference.js';
import { createPhase2Reads } from './reads.js';
import { fixture as phase2Fixture, result } from '../../test/phase2-service-fixture.mjs';

const stored = id => `QT-01234567-89ab-4def-8abc-${id.padStart(12, '0').slice(-12)}`;

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE inquiry(inquiry_id TEXT, client_id TEXT, inquiry_no TEXT);
    CREATE TABLE quotation(quotation_id TEXT, inquiry_id TEXT, quotation_no TEXT, revision_no INTEGER, is_current INTEGER, status TEXT);
    CREATE TABLE purchase_order(po_no TEXT); CREATE TABLE sales_invoice(invoice_no TEXT);
    CREATE TABLE job_order(jo_no TEXT); CREATE TABLE delivery_receipt(dr_no TEXT); CREATE TABLE waybill(waybill_no TEXT);
    INSERT INTO inquiry VALUES ('15','29','INQ-original'),('16','30','INQ-other'),('17','29','INQ-third');`);
  db.function('REGEXP_LIKE', (value, expression, flag) => value == null ? null : Number(new RegExp(expression, flag).test(value)));
  db.function('GREATEST', (a, b) => Math.max(a, b));
  db.function('CHAR_LENGTH', value => value.length);
  db.function('LPAD', (value, width, fill) => value.padStart(width, fill).slice(0, width));
  const connection = { async execute(sql, bindings) {
    // Exercise the exact runtime query with SQLite equivalents of MySQL's string operations.
    const statement = sql.replace(/CONVERT\((TRIM\(s\.stored_ref\)|v\.(?:base_ref|revision_ref)) USING utf8mb4\) COLLATE utf8mb4_0900_ai_ci/g, '$1 COLLATE NOCASE');
    return [db.prepare(statement).all(...bindings)];
  } };
  return { db, connection, quote: (id, inquiry, revision, current, status = 'sent', reference = stored(id)) =>
    db.prepare('INSERT INTO quotation VALUES (?, ?, ?, ?, ?, ?)').run(id, inquiry, reference, revision, current, status) };
}

test('validated families use the persisted root and exact revision, including new revisions and wide IDs', async t => {
  const { quote, db, connection } = fixture(t);
  quote('1000', '15', 1, 0, 'draft');
  for (let number = 2; number <= 100; number++) quote(String(1000 + number), '15', number, Number(number === 100));
  quote('18446744073709551615', '16', 1, 1);
  const before = await quotationDisplayReferences(connection, { inquiryIds: ['15', '16'] });
  assert.deepEqual(quotationAliasFields(before, '1100', stored('1100')), {
    displayReference: 'QT-1000', revisionDisplayReference: 'QT-1000-R100'
  });
  assert.equal(before.get('18446744073709551615').displayReference, 'QT-18446744073709551615');
  db.exec("UPDATE quotation SET is_current=0 WHERE quotation_id='1100'");
  quote('1101', '15', 101, 1);
  const after = await quotationDisplayReferences(connection, { inquiryIds: ['15'] });
  assert.equal(after.get('1100').revisionDisplayReference, 'QT-1000-R100');
  assert.equal(after.get('1101').revisionDisplayReference, 'QT-1000-R101');
  assert.equal(after.get('1101').reference, stored('1101'));
  assert.deepEqual(quotationAliasFields(after, '1101', stored('1100')), {});
});

test('missing roots, gaps, mixed explicit families and collisions hold the entire family', async t => {
  const { quote, db, connection } = fixture(t);
  quote('4', '15', 2, 1);
  quote('5', '16', 1, 0);
  quote('8', '16', 3, 1);
  quote('6', '17', 1, 0);
  quote('7', '17', 2, 1);
  assert.deepEqual([...await quotationDisplayReferences(connection, { inquiryIds: ['15', '16', '17'] })].map(([id]) => id).sort(), ['6', '7']);
  for (const collision of [' qt-006 ', 'QT-006-R01']) {
    db.prepare('INSERT INTO waybill VALUES (?)').run(collision);
    assert.equal((await quotationDisplayReferences(connection, { inquiryIds: ['17'] })).size, 0);
    db.exec('DELETE FROM waybill');
  }
  db.prepare('UPDATE quotation SET quotation_no=? WHERE quotation_id=?').run('SPECIAL-REFERENCE', '7');
  assert.equal((await quotationDisplayReferences(connection, { inquiryIds: ['17'] })).size, 0);
});

test('alias search scopes client results, separates family from exact revision and retains invoice associations', async t => {
  const { quote, connection } = fixture(t);
  quote('1', '15', 1, 0, 'draft');
  quote('10', '15', 2, 1, 'accepted');
  assert.deepEqual(await searchQuotationAlias(connection, ' qt-001 ', '29'), { inquiryId: '15' });
  assert.deepEqual(await searchQuotationAlias(connection, 'QT-001-R02', '29'), { inquiryId: '15', quotationId: '10' });
  assert.equal(await searchQuotationAlias(connection, 'QT-001-R01', '29'), null);
  assert.equal(await searchQuotationAlias(connection, 'QT-001-R02', '30'), null);
  const document = { id: '33', orderId: '15', quotationId: '10', quotationReference: stored('10'), reference: 'INV-original' };
  const [invoice] = await presentInvoiceQuotationReferences(connection, [document]);
  assert.deepEqual(invoice, { ...document, quotationDisplayReference: 'QT-001-R02' });
});

test('Sales and Client reads attach the same exact alias to a quotation and its PO and invoice', async () => {
  const reference = stored('10');
  const matched = { inquiryId: '15', quotationId: '10', reference, status: 'accepted',
    displayReference: 'QT-001', revisionDisplayReference: 'QT-001-R07' };
  for (const clientId of [null, '29']) {
    const h = phase2Fixture({ handler(sql, params) {
    if (/^\s*SELECT\s+COUNT\(\*\) paymentCount/.test(sql)) { assert.match(sql,/FROM payment_transaction t/);return [{paymentCount:0,linkedCount:0,documentCount:0,documentId:null}]; }
      if (sql.startsWith('WITH family_rows')) return [matched];
      if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '15', reference: 'INQ-original' }];
      if (sql.includes('FROM quotation WHERE')) return [{ id: '10', reference, revisionNumber: 7, status: 'accepted' }];
      if (sql.includes('FROM purchase_order p JOIN quotation')) return [{ id: '1', reference: 'PO-original', acceptedQuotationId: '10',
        acceptedQuotationReference: reference, documentStatus: 'available', fileId: '9' }];
      if (sql.includes('FROM sales_invoice v JOIN purchase_order')) return [{ id: '11', orderId: '15', purchaseOrderId: '1', quotationId: '10',
        quotationReference: reference, reference: 'INV-official', status: 'issued', outstandingAmount: '10.00' }];
      if (sql.includes('FROM inquiry WHERE inquiry_id=?')) return params[0] === '15' && (!clientId || params[1] === clientId) ? [{ id: '15' }] : [];
      if (/FROM (quotation_item qi|quotation_addon|audit_event|cost_estimate ce)\b/.test(sql)) return [];
    } });
    const reads = createPhase2Reads({ ...h, clientId });
    const [quote] = result(await reads.quotations('15'));
    assert.equal(quote.reference, reference);
    assert.equal(quote.revisionDisplayReference, 'QT-001-R07');
    const po = result(await reads.purchaseOrder('15'));
    assert.equal(po.acceptedQuotationReference, reference);
    assert.equal(po.acceptedQuotationDisplayReference, 'QT-001-R07');
    assert.equal(po.files[0].id, '9');
    assert.equal(po.files[0].purchaseOrderId, '1');
    const [invoice] = result(await reads.invoices('15'));
    assert.equal(invoice.reference, 'INV-official');
    assert.equal(invoice.quotationId, '10');
    assert.equal(invoice.quotationDisplayReference, 'QT-001-R07');
  }
});

test('Client order list carries an exact revision ID only for the scoped alias match and still searches stored references', async () => {
  const h = phase2Fixture({ handler(sql, params) {
    if (sql.startsWith('WITH family_rows')) {
      assert.deepEqual(params, ['1', '29']);
      assert.match(sql, /qi\.client_id=\?/);
      return [{ inquiryId: '15', quotationId: '10', status: 'accepted', reference: stored('10'),
        displayReference: 'QT-001', revisionDisplayReference: 'QT-001-R07' }];
    }
    assert.match(sql, /i\.client_id=\?/);
    assert.equal(params[0], '29');
    if (params[1] !== '15') {
      assert.match(sql, /qs\.quotation_no = \? AND qs\.status NOT IN \('draft','approved'\)/);
      assert(params.includes('EXPLICIT-QUOTE'));
    }
    return sql.startsWith('SELECT COUNT(*)') ? [{ total: 1 }] : [{ id: '15', reference: 'INQ-original' }];
  } });
  const reads = createPhase2Reads({ ...h, clientId: '29' });
  assert.equal(result(await reads.list({ q: 'QT-001-R07' })).items[0].matchedQuotationId, '10');
  assert.equal(result(await reads.list({ q: 'QT-001' })).items[0].matchedQuotationId, undefined);
  assert.equal(result(await reads.list({ q: 'EXPLICIT-QUOTE' })).items[0].matchedQuotationId, undefined);
});
