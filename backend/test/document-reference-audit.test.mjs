import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runSharedDocumentReferenceAudit } from './shared-document-reference-readonly.mjs';

const sql = readFileSync(new URL('../../docs/PHASE_2_DOCUMENT_REFERENCE_READ_ONLY_AUDIT.sql', import.meta.url), 'utf8');
const statements = sql.split(';').map(part => part.replace(/^--[^\n]*\n/gm, '').trim()).filter(Boolean);
// Exercise the report's relational logic against disposable fixtures. These
// substitutions are SQLite compatibility only. MySQL plan and collation parity
// must be verified on the approved Phase 2 connection.
const report = statements.find(statement => statement.startsWith('WITH\n'))
  .replace(/CONVERT\((TRIM\(d\.stored_reference\)|c\.alias) USING utf8mb4\) COLLATE utf8mb4_0900_ai_ci/g, '$1 COLLATE NOCASE');
const docs = [
  ['inquiry', 'inquiry_id', 'inquiry_no'],
  ['purchase_order', 'po_id', 'po_no'],
  ['sales_invoice', 'invoice_id', 'invoice_no'],
  ['job_order', 'jo_id', 'jo_no'],
  ['delivery_receipt', 'delivery_receipt_id', 'dr_no'],
  ['waybill', 'waybill_id', 'waybill_no'],
];
const uuidReference = kind => `${kind}-01234567-89ab-4def-8abc-123456789abc`;

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("ATTACH DATABASE ':memory:' AS enterflow_phase2_db");
  for (const [table, id, reference] of docs) db.exec(`CREATE TABLE enterflow_phase2_db.${table} (${id} TEXT, ${reference} TEXT)`);
  db.exec('CREATE TABLE enterflow_phase2_db.quotation (quotation_id TEXT, inquiry_id TEXT, quotation_no TEXT, revision_no INTEGER, is_current INTEGER)');
  db.function('REGEXP_LIKE', (value, expression, mode) => value == null ? null : Number(new RegExp(expression, mode).test(value)));
  db.function('GREATEST', (left, right) => Math.max(left, right));
  db.function('CHAR_LENGTH', value => value.length);
  db.function('LPAD', (value, width, fill) => String(value).padStart(width, fill).slice(0, width));
  const quote = db.prepare('INSERT INTO enterflow_phase2_db.quotation VALUES (?, ?, ?, ?, ?)');
  return {
    quote: (id, inquiry, revision, current, reference = uuidReference('QT')) => quote.run(id, inquiry, reference, revision, current),
    retire: id => db.prepare('UPDATE enterflow_phase2_db.quotation SET is_current = 0 WHERE quotation_id = ?').run(id),
    document: (table, id, reference) => db.prepare(`INSERT INTO enterflow_phase2_db.${table} VALUES (?, ?)`).run(id, reference),
    findings: () => db.prepare(report).all(),
  };
}

test('audit opens a read-only transaction and reads only named business data and scoped quotation indexes', () => {
  assert.equal(statements.length, 4);
  assert.equal(statements[0], 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  assert.equal(statements[1], 'SHOW INDEX FROM enterflow_phase2_db.quotation');
  assert.match(statements[2], /^WITH\s/);
  assert.equal(statements[3], 'ROLLBACK');
  const tables = new Set([...statements[2].matchAll(/enterflow_phase2_db\.(\w+)/g)].map(match => match[1]));
  assert.deepEqual([...tables].sort(), ['quotation', ...docs.map(([table]) => table)].sort());
  assert.doesNotMatch(statements[2], /\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|REPLACE|INTO)\b/);
});

test('root and exact revision candidates remain stable and preserve wide document IDs and revision numbers', t => {
  const h = fixture(t);
  h.quote('1000', '355', 1, 0);
  for (let revision = 2; revision <= 100; revision++) h.quote(String(1000 + revision), '355', revision, Number(revision === 100));
  h.quote('18446744073709551615', '356', 1, 1);
  h.document('sales_invoice', '1', uuidReference('INV'));
  h.document('job_order', '2001', uuidReference('JO'));
  h.document('delivery_receipt', '25', uuidReference('DR'));
  h.document('waybill', '18446744073709551614', uuidReference('WB'));
  const before = h.findings();
  h.retire('1100');
  h.quote('1101', '355', 101, 1);
  const after = h.findings();
  const aliases = findings => findings.filter(row => row.finding === 'candidate_only').map(row => row.proposed_alias);
  for (const alias of ['QT-1000', 'QT-1000-R01', 'QT-1000-R100', 'QT-18446744073709551615-R01',
    'INV-001', 'JO-2001', 'DR-025', 'WB-18446744073709551614']) {
    assert(aliases(before).includes(alias), alias);
    assert(aliases(after).includes(alias), alias);
  }
  assert(aliases(after).includes('QT-1000-R101'));
  assert(!after.some(row => row.finding.includes('collision') || row.finding.startsWith('invalid')));
});

test('audit flags missing roots, duplicate revisions, gaps, current-row exceptions and explicit reference collisions', t => {
  const h = fixture(t);
  h.quote('10', '201', 2, 1);
  h.quote('11', '202', 1, 1);
  h.quote('12', '202', 1, 1);
  h.quote('13', '203', 1, 1);
  h.quote('14', '203', 3, 0);
  h.quote('15', '204', 1, 1);
  h.quote('16', '205', 1, 1, ' qT-015 ');
  h.quote('17', '206', 1, 1, 'QT-015-R01');
  h.document('sales_invoice', '20', uuidReference('INV'));
  h.document('sales_invoice', '21', 'INV-020');
  h.document('waybill', '31', uuidReference('WB'));
  h.document('purchase_order', '44', 'WB-031');
  const findings = h.findings();
  const has = (finding, id) => findings.some(row => row.finding === finding && row.record_id === id);
  assert(has('missing_or_duplicate_root', '201'));
  assert(has('missing_or_duplicate_root', '202'));
  assert(has('duplicate_revision_number', '202'));
  assert(has('invalid_current_revision', '202'));
  assert(has('invalid_or_gapped_revision_sequence', '203'));
  assert(has('invalid_current_revision', '203'));
  assert(has('family_contains_non_uuid_reference', '205'));
  assert(has('preserve_non_uuid_reference', '16'));
  assert(!findings.some(row => row.finding === 'candidate_only' && ['10', '11', '12', '13', '14', '16', '17', '21'].includes(row.record_id)));
  const collisions = findings.filter(row => row.finding === 'stored_reference_collision');
  assert.deepEqual(collisions.map(row => [row.proposed_alias, row.evidence]).sort(),
    [['INV-020', 'INV:21'], ['QT-015', 'QT:16'], ['QT-015-R01', 'QT:17'], ['WB-031', 'PO:44']]);
});

test('operator runner bounds SELECTs and verifies the representative PO by its exact linked quotation', async () => {
  const statements = [], events = [];
  const db = { async query({ sql, timeout }, parameters) {
    statements.push(sql);
    assert.equal(timeout, 20000);
    if (sql.startsWith('SELECT @@transaction_isolation')) return [[{ isolationLevel: 'REPEATABLE-READ', caseInsensitive: 1 }]];
    if (sql.startsWith('SHOW INDEX')) return [[{ Key_name: 'PRIMARY', Seq_in_index: 1, Column_name: 'quotation_id', Non_unique: 0 }]];
    if (sql.startsWith('EXPLAIN')) return [[{ EXPLAIN: '{"table":{"table_name":"quotation","access_type":"index","key":"PRIMARY"}}' }]];
    if (sql.startsWith('WITH\ntarget_quotation')) {
      assert.deepEqual(parameters, ['15', '15']);
      assert.match(sql, /q\.quotation_id = p\.quotation_id/);
      return [[
        { kind: 'INQ', record_id: '15', stored_reference: uuidReference('INQ') },
        { kind: 'PO', record_id: '1', stored_reference: uuidReference('PO'), quotation_id: '50' },
        { kind: 'QT', record_id: '50', revision_no: 2, quotation_status: 'accepted', stored_reference: uuidReference('QT') },
        { kind: 'INV', record_id: '3', stored_reference: uuidReference('INV') },
      ]];
    }
    if (sql.startsWith('WITH')) return [[
      { finding: 'candidate_only', kind: 'QT', record_id: '50', proposed_alias: 'QT-042-R02' },
      { finding: 'stored_reference_collision', kind: 'QT', record_id: '42', proposed_alias: 'QT-042-R01' },
      { finding: 'candidate_only', kind: 'INV', record_id: '3', proposed_alias: 'INV-003' },
    ]];
    assert.match(sql, /^START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY$|^ROLLBACK$/);
    return [[]];
  } };
  await runSharedDocumentReferenceAudit(db, event => events.push(event));
  const evidence = events.find(event => event.event === 'reference_audit_representative_records');
  assert.equal(evidence.po001MatchesInquiry, true);
  assert.equal(evidence.po001QuotationId, '50');
  assert.equal(evidence.po001QuotationStatus, 'accepted');
  const quotation = evidence.rows.find(row => row.kind === 'QT');
  assert.deepEqual([quotation.quotationRootId, quotation.candidateDisplayReference, quotation.candidateRevisionReference, quotation.validation],
    ['42', 'QT-042', 'QT-042-R02', 'held_collision']);
  assert.equal(evidence.rows.find(row => row.kind === 'INV').validation, 'candidate_passed_snapshot_checks');
  assert.equal(statements.at(-1), 'ROLLBACK');
});

test('operator runner rolls back on a failed plan and never fetches business rows', async () => {
  const calls = [], events = [];
  const db = { async query({ sql }) {
    calls.push(sql);
    if (sql.startsWith('SELECT @@transaction_isolation')) return [[{ isolationLevel: 'REPEATABLE-READ', caseInsensitive: 1 }]];
    if (sql.startsWith('EXPLAIN')) throw new Error('fixture plan failed');
    return [[]];
  } };
  await assert.rejects(runSharedDocumentReferenceAudit(db, event => events.push(event)), /fixture plan failed/);
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert(!calls.some(sql => sql.startsWith('WITH')));
  assert(!events.some(event => event.event === 'reference_audit_readonly_complete'));
});
