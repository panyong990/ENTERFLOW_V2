// One row per submission, including resubmissions with different PO IDs.
// Missing, repeated or unrelated receipt evidence fails closed in the calculator.
export const PO_RECEIPTS_SQL = `
  SELECT CAST(p.po_id AS CHAR) id,
    CAST(p.quotation_id AS CHAR) quotationId,
    CAST(q.inquiry_id AS CHAR) inquiryId,
    CAST(i.client_id AS CHAR) clientId,
    CAST(e.quotationId AS CHAR) eventQuotationId,
    CAST(e.inquiryId AS CHAR) eventInquiryId,
    COALESCE(e.eventCount,0) eventCount,
    DATE_FORMAT(e.receivedAt,'%Y-%m-%dT%H:%i:%s.%fZ') receivedAt
  FROM purchase_order p
  LEFT JOIN quotation q ON q.quotation_id=p.quotation_id
  LEFT JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  LEFT JOIN (
    SELECT subject_id, COUNT(*) eventCount, MIN(occurred_at) receivedAt,
      MIN(JSON_UNQUOTE(JSON_EXTRACT(after_value,'$.quotationId'))) quotationId,
      MIN(JSON_UNQUOTE(JSON_EXTRACT(after_value,'$.inquiryId'))) inquiryId
    FROM audit_event
    WHERE subject_type='purchase_order' AND action='purchase_order.received'
    GROUP BY subject_id
  ) e ON e.subject_id=p.po_id`;
