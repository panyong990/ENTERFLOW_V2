-- Run only through the approved operator-authenticated read-only MySQL session
-- after attesting the shared server, TLS and enterflow_phase2_db identity.
START TRANSACTION READ ONLY;

WITH target AS (
    SELECT v.invoice_id, v.invoice_no, v.status, p.po_id, q.quotation_id, q.revision_no,
        CONCAT('INV-', LPAD(CAST(v.invoice_id AS CHAR),
            GREATEST(3, CHAR_LENGTH(CAST(v.invoice_id AS CHAR))), '0')) candidate
    FROM enterflow_phase2_db.sales_invoice v
    JOIN enterflow_phase2_db.purchase_order p ON p.po_id = v.po_id
    JOIN enterflow_phase2_db.quotation q ON q.quotation_id = p.quotation_id
    JOIN enterflow_phase2_db.inquiry i ON i.inquiry_id = q.inquiry_id
    WHERE i.inquiry_id = 15
      AND (SELECT MIN(p0.po_id) FROM enterflow_phase2_db.purchase_order p0
           JOIN enterflow_phase2_db.quotation q0 ON q0.quotation_id = p0.quotation_id
           WHERE q0.inquiry_id = i.inquiry_id) = 1
      AND v.status IN ('issued', 'partially_paid', 'paid')
), references_in_use AS (
    SELECT 'invoice' kind, invoice_no stored_ref FROM enterflow_phase2_db.sales_invoice
    UNION ALL SELECT 'inquiry', inquiry_no FROM enterflow_phase2_db.inquiry
    UNION ALL SELECT 'purchase_order', po_no FROM enterflow_phase2_db.purchase_order
    UNION ALL SELECT 'quotation', quotation_no FROM enterflow_phase2_db.quotation
    UNION ALL SELECT 'job_order', jo_no FROM enterflow_phase2_db.job_order
    UNION ALL SELECT 'delivery_receipt', dr_no FROM enterflow_phase2_db.delivery_receipt
    UNION ALL SELECT 'waybill', waybill_no FROM enterflow_phase2_db.waybill
)
SELECT /*+ MAX_EXECUTION_TIME(15000) */
    CAST(t.invoice_id AS CHAR) invoice_id, t.invoice_no stored_invoice_reference,
    CAST(t.po_id AS CHAR) approved_submission_id,
    CAST(t.quotation_id AS CHAR) linked_quotation_id, t.revision_no, t.status, t.candidate,
    REGEXP_LIKE(t.invoice_no,'^INV-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$','i') generated_shape,
    (SELECT COUNT(*) FROM references_in_use r
     WHERE CONVERT(TRIM(r.stored_ref) USING utf8mb4) COLLATE utf8mb4_0900_ai_ci =
           CONVERT(t.candidate USING utf8mb4) COLLATE utf8mb4_0900_ai_ci) stored_collisions
FROM target t ORDER BY t.invoice_id;

ROLLBACK;
