-- Run with the existing approved Phase 2 read-only SQL client.
-- First verify the selected schema, server UUID, MySQL version and TLS using
-- the approved connection procedure. The expected schema is enterflow_phase2_db.
-- A coverage row alone does not approve rollout. Review every exception.
START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;

SHOW INDEX FROM enterflow_phase2_db.quotation;

WITH
documents AS (
    SELECT 'INQ' AS kind, CAST(inquiry_id AS CHAR) AS record_id, inquiry_no AS stored_reference
    FROM enterflow_phase2_db.inquiry
    UNION ALL
    SELECT 'PO', CAST(po_id AS CHAR), po_no FROM enterflow_phase2_db.purchase_order
    UNION ALL
    SELECT 'QT', CAST(quotation_id AS CHAR), quotation_no FROM enterflow_phase2_db.quotation
    UNION ALL
    SELECT 'INV', CAST(invoice_id AS CHAR), invoice_no FROM enterflow_phase2_db.sales_invoice
    UNION ALL
    SELECT 'JO', CAST(jo_id AS CHAR), jo_no FROM enterflow_phase2_db.job_order
    UNION ALL
    SELECT 'DR', CAST(delivery_receipt_id AS CHAR), dr_no FROM enterflow_phase2_db.delivery_receipt
    UNION ALL
    SELECT 'WB', CAST(waybill_id AS CHAR), waybill_no FROM enterflow_phase2_db.waybill
),
reference_shapes AS (
    SELECT documents.*,
        REGEXP_LIKE(stored_reference,
            CONCAT('^', kind, '-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'), 'i') AS uuid_shape
    FROM documents
),
quotation_families AS (
    SELECT q.inquiry_id,
        COUNT(*) AS revision_rows,
        COUNT(DISTINCT q.revision_no) AS distinct_revisions,
        COUNT(CASE WHEN q.revision_no = 1 THEN 1 END) AS root_rows,
        MIN(CASE WHEN q.revision_no = 1 THEN q.quotation_id END) AS root_id,
        MAX(q.revision_no) AS last_revision,
        COUNT(CASE WHEN q.revision_no IS NULL OR q.revision_no < 1 THEN 1 END) AS invalid_revisions,
        COUNT(CASE WHEN q.is_current = 1 THEN 1 END) AS current_rows,
        MAX(CASE WHEN q.is_current = 1 THEN q.revision_no END) AS current_revision,
        COUNT(CASE WHEN q.is_current IS NULL OR q.is_current NOT IN (0, 1) THEN 1 END) AS invalid_current_flags,
        COUNT(CASE WHEN COALESCE(s.uuid_shape, 0) <> 1 THEN 1 END) AS non_uuid_rows
    FROM enterflow_phase2_db.quotation q
    JOIN reference_shapes s ON s.kind = 'QT' AND s.record_id = CAST(q.quotation_id AS CHAR)
    GROUP BY q.inquiry_id
),
quotation_roots AS (
    SELECT inquiry_id, CAST(root_id AS CHAR) AS root_id,
        CONCAT('QT-', LPAD(CAST(root_id AS CHAR), GREATEST(3, CHAR_LENGTH(CAST(root_id AS CHAR))), '0')) AS base_alias
    FROM quotation_families
    WHERE root_rows = 1 AND invalid_revisions = 0
        AND revision_rows = distinct_revisions AND distinct_revisions = last_revision
        AND current_rows = 1 AND current_revision = last_revision AND invalid_current_flags = 0
        AND non_uuid_rows = 0
),
candidate_aliases AS (
    SELECT 'QT' AS kind, root_id AS record_id, base_alias AS alias FROM quotation_roots
    UNION ALL
    SELECT 'QT', CAST(q.quotation_id AS CHAR),
        CONCAT(r.base_alias, '-R',
            LPAD(CAST(q.revision_no AS CHAR), GREATEST(2, CHAR_LENGTH(CAST(q.revision_no AS CHAR))), '0'))
    FROM enterflow_phase2_db.quotation q
    JOIN quotation_roots r ON r.inquiry_id = q.inquiry_id
    UNION ALL
    SELECT kind, record_id, CONCAT(kind, '-', LPAD(record_id, GREATEST(3, CHAR_LENGTH(record_id)), '0'))
    FROM reference_shapes
    WHERE kind IN ('INV', 'JO', 'DR', 'WB') AND uuid_shape = 1
),
examined_kinds AS (
    SELECT 'QT' AS kind UNION ALL SELECT 'INV' UNION ALL SELECT 'JO' UNION ALL SELECT 'DR' UNION ALL SELECT 'WB'
)
SELECT /*+ MAX_EXECUTION_TIME(15000) */ 'rows_checked' AS finding, k.kind, NULL AS record_id, NULL AS proposed_alias, CAST(COUNT(s.record_id) AS CHAR) AS evidence
FROM examined_kinds k LEFT JOIN reference_shapes s ON s.kind = k.kind
GROUP BY k.kind
UNION ALL
SELECT 'quotation_families_checked', 'QT', NULL, NULL, CAST(COUNT(*) AS CHAR)
FROM quotation_families
UNION ALL
SELECT 'quotation_families_with_one_root', 'QT', NULL, NULL, CAST(COUNT(*) AS CHAR)
FROM quotation_families WHERE root_rows = 1
UNION ALL
SELECT 'missing_or_duplicate_root', 'QT', CAST(inquiry_id AS CHAR), NULL, CAST(root_rows AS CHAR)
FROM quotation_families WHERE root_rows <> 1
UNION ALL
SELECT 'invalid_or_gapped_revision_sequence', 'QT', CAST(inquiry_id AS CHAR), NULL,
    CONCAT('rows=', revision_rows, ', distinct=', distinct_revisions, ', max=', COALESCE(last_revision, 0))
FROM quotation_families WHERE invalid_revisions > 0 OR revision_rows <> distinct_revisions OR distinct_revisions <> last_revision
UNION ALL
SELECT 'duplicate_revision_number', 'QT', CAST(inquiry_id AS CHAR), NULL,
    CONCAT('revision=', COALESCE(revision_no, 0), ', rows=', COUNT(*))
FROM enterflow_phase2_db.quotation GROUP BY inquiry_id, revision_no HAVING COUNT(*) > 1
UNION ALL
SELECT 'invalid_current_revision', 'QT', CAST(inquiry_id AS CHAR), NULL,
    CONCAT('current rows=', current_rows, ', revision=', COALESCE(current_revision, 0), ', max=', COALESCE(last_revision, 0))
FROM quotation_families WHERE current_rows <> 1 OR current_revision <> last_revision OR invalid_current_flags > 0
UNION ALL
SELECT 'family_contains_non_uuid_reference', 'QT', CAST(inquiry_id AS CHAR), NULL, CAST(non_uuid_rows AS CHAR)
FROM quotation_families WHERE non_uuid_rows > 0
UNION ALL
SELECT 'preserve_non_uuid_reference', kind, record_id, NULL, NULL
FROM reference_shapes WHERE kind IN ('QT', 'INV', 'JO', 'DR', 'WB') AND COALESCE(uuid_shape, 0) <> 1
UNION ALL
SELECT 'candidate_alias_collision', NULL, NULL, alias, CAST(COUNT(*) AS CHAR)
FROM candidate_aliases GROUP BY alias HAVING COUNT(*) > 1
UNION ALL
SELECT 'stored_reference_collision', c.kind, c.record_id, c.alias, CONCAT(d.kind, ':', d.record_id)
FROM candidate_aliases c
JOIN documents d ON CONVERT(TRIM(d.stored_reference) USING utf8mb4) COLLATE utf8mb4_0900_ai_ci =
    CONVERT(c.alias USING utf8mb4) COLLATE utf8mb4_0900_ai_ci
UNION ALL
SELECT 'candidate_alias_count', k.kind, NULL, NULL, CAST(COUNT(c.record_id) AS CHAR)
FROM examined_kinds k LEFT JOIN candidate_aliases c ON c.kind = k.kind
GROUP BY k.kind
UNION ALL
SELECT 'candidate_only', kind, record_id, alias, NULL
FROM candidate_aliases
ORDER BY finding, kind, record_id, proposed_alias;

ROLLBACK;
