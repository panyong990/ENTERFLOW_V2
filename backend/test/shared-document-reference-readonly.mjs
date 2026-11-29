import { readFile } from 'node:fs/promises';
import { inquiryReference } from '../src/phase2/inquiry-reference.js';
import { purchaseOrderReference } from '../src/phase2/purchase-order-reference.js';

// The operator's existing inspector is responsible for TLS, authentication
// and target identity. This module only accepts its verified connection.
const auditUrl = new URL('../../docs/PHASE_2_DOCUMENT_REFERENCE_READ_ONLY_AUDIT.sql', import.meta.url);
const representativeSql = `WITH
target_quotation AS (
    SELECT quotation_id, quotation_no, revision_no, status FROM enterflow_phase2_db.quotation WHERE inquiry_id = ?
),
target_po AS (
    SELECT p.po_id, p.po_no, p.quotation_id FROM enterflow_phase2_db.purchase_order p
    JOIN target_quotation q ON q.quotation_id = p.quotation_id
),
target_job AS (
    SELECT j.jo_id, j.jo_no, p.quotation_id FROM enterflow_phase2_db.job_order j
    JOIN target_po p ON p.po_id = j.po_id
),
target_delivery AS (
    SELECT d.delivery_id, j.quotation_id FROM enterflow_phase2_db.delivery d
    JOIN target_job j ON j.jo_id = d.jo_id
)
SELECT /*+ MAX_EXECUTION_TIME(15000) */ 'INQ' AS kind, CAST(inquiry_id AS CHAR) AS record_id, inquiry_no AS stored_reference,
    NULL AS quotation_id, NULL AS revision_no, NULL AS quotation_status
FROM enterflow_phase2_db.inquiry WHERE inquiry_id = ?
UNION ALL
SELECT 'QT', CAST(quotation_id AS CHAR), quotation_no, CAST(quotation_id AS CHAR), revision_no, status FROM target_quotation
UNION ALL
SELECT 'PO', CAST(po_id AS CHAR), po_no, CAST(quotation_id AS CHAR), NULL, NULL FROM target_po
UNION ALL
SELECT 'INV', CAST(v.invoice_id AS CHAR), v.invoice_no, CAST(p.quotation_id AS CHAR), NULL, NULL
FROM enterflow_phase2_db.sales_invoice v JOIN target_po p ON p.po_id = v.po_id
UNION ALL
SELECT 'JO', CAST(jo_id AS CHAR), jo_no, CAST(quotation_id AS CHAR), NULL, NULL FROM target_job
UNION ALL
SELECT 'DR', CAST(r.delivery_receipt_id AS CHAR), r.dr_no, CAST(d.quotation_id AS CHAR), NULL, NULL
FROM enterflow_phase2_db.delivery_receipt r JOIN target_delivery d ON d.delivery_id = r.delivery_id
UNION ALL
SELECT 'WB', CAST(w.waybill_id AS CHAR), w.waybill_no, CAST(d.quotation_id AS CHAR), NULL, NULL
FROM enterflow_phase2_db.waybill w JOIN target_delivery d ON d.delivery_id = w.delivery_id
ORDER BY kind, record_id`;

function describeRepresentativeRows(rows, findings) {
  const aliases = new Map();
  const collisions = new Set();
  for (const row of findings) {
    if (row.finding === 'candidate_only') {
      const key = `${row.kind}:${row.record_id}`;
      aliases.set(key, [...(aliases.get(key) ?? []), row.proposed_alias]);
    } else if (row.finding.endsWith('_collision')) {
      collisions.add(row.proposed_alias);
    }
  }
  return rows.map(row => {
    const options = aliases.get(`${row.kind}:${row.record_id}`) ?? [];
    const exactAlias = row.kind === 'QT' ? options.find(alias => /-R\d+$/.test(alias)) : null;
    const baseAlias = exactAlias?.replace(/-R\d+$/, '') ?? null;
    const candidate = row.kind === 'QT' ? baseAlias : options[0] ?? null;
    const existing = row.kind === 'INQ' ? inquiryReference(row.record_id)
      : row.kind === 'PO' ? purchaseOrderReference(row.record_id) : null;
    const conflict = candidate && [...collisions].some(alias =>
      alias === candidate || (row.kind === 'QT' && alias.startsWith(`${baseAlias}-R`)));
    return {
      ...row, existingDisplayReference: existing, candidateDisplayReference: candidate,
      candidateRevisionReference: exactAlias ?? null, quotationRootId: baseAlias ? BigInt(baseAlias.slice(3)).toString() : null,
      validation: existing ? 'existing_mapping' : !candidate ? 'held_or_original_reference'
        : conflict ? 'held_collision' : 'candidate_passed_snapshot_checks',
    };
  });
}

function summarizePlan(plan) {
  const tables = [];
  function visit(value) {
    if (value == null || typeof value !== 'object') return;
    if (value.table_name && value.access_type) tables.push({
      table: value.table_name, access: value.access_type, index: value.key ?? null,
      estimatedRows: value.rows_examined_per_scan ?? null,
    });
    Object.values(value).forEach(visit);
  }
  visit(plan);
  return tables;
}

export async function runSharedDocumentReferenceAudit(db, report, onStage = () => {}) {
  const statements = (await readFile(auditUrl, 'utf8')).split(';')
    .map(part => part.replace(/^--[^\n]*\n/gm, '').trim()).filter(Boolean);
  const [begin, indexes, audit, rollback] = statements;
  if (statements.length !== 4 || begin !== 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY' ||
      indexes !== 'SHOW INDEX FROM enterflow_phase2_db.quotation' || !audit.startsWith('WITH\n') ||
      /\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|REPLACE|INTO|FOR UPDATE)\b/i.test(audit) ||
      rollback !== 'ROLLBACK') throw new Error('Unexpected reference audit statements');
  const query = (sql, params) => db.query({ sql, timeout: 20000 }, params);
  onStage('audit_preflight');
  const [[preflight]] = await query("SELECT @@transaction_isolation AS isolationLevel, CONVERT('qt-001' USING utf8mb4) COLLATE utf8mb4_0900_ai_ci = 'QT-001' AS caseInsensitive");
  if (preflight.isolationLevel !== 'REPEATABLE-READ' || Number(preflight.caseInsensitive) !== 1) {
    throw new Error('Consistent snapshot or collision collation prerequisite unavailable');
  }
  report({ event: 'reference_audit_preflight', ...preflight });
  onStage('audit_begin_read_only');
  await query(begin);
  let auditError;
  try {
    onStage('audit_quotation_indexes');
    const [quoteIndexes] = await query(indexes);
    report({ event: 'reference_audit_indexes', indexes: quoteIndexes.map(({ Key_name, Seq_in_index, Column_name, Non_unique }) =>
      ({ name: Key_name, position: Seq_in_index, column: Column_name, unique: Number(Non_unique) === 0 })) });
    onStage('audit_mysql_plan');
    const [[planRow]] = await query(`EXPLAIN FORMAT=JSON ${audit}`);
    const payload = planRow.EXPLAIN;
    report({ event: 'reference_audit_mysql_plan_parsed', tables: summarizePlan(typeof payload === 'string' ? JSON.parse(payload) : payload) });
    onStage('audit_historical_reference_checks');
    const [findings] = await query(audit);
    report({ event: 'reference_audit_findings', findings: findings.filter(row => row.finding !== 'candidate_only') });
    onStage('audit_representative_inquiry');
    const [rows] = await query(representativeSql, ['15', '15']);
    const po001 = rows.find(row => row.kind === 'PO' && row.record_id === '1');
    const linkedQuotation = po001 && rows.find(row => row.kind === 'QT' && row.record_id === po001.quotation_id);
    report({ event: 'reference_audit_representative_records', inquiryReference: 'INQ-015',
      po001MatchesInquiry: Boolean(po001), po001QuotationId: linkedQuotation?.record_id ?? null,
      po001QuotationStatus: linkedQuotation?.quotation_status ?? null,
      rows: describeRepresentativeRows(rows, findings) });
  } catch (error) {
    auditError = error;
    throw error;
  } finally {
    if (!auditError) onStage('audit_rollback');
    try {
      await query(rollback);
    } catch (error) {
      if (!auditError) throw error;
      report({ event: 'reference_audit_rollback_failed' });
    }
  }
  report({ event: 'reference_audit_readonly_complete' });
}
