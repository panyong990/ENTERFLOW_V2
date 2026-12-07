export const ledgerInvoiceStatuses = ['issued', 'partially_paid', 'paid'];
export const ledgerInvoiceStatusSql = ledgerInvoiceStatuses.map(status => `'${status}'`).join(',');
export const ledgerSettledSql = "(e.status='paid' AND e.outstandingAmount=0 AND e.hasPendingProof=0)";

export const ledgerStatuses = {
  downpayment: ['AWAITING DOWNPAYMENT', 'AWAITING VERIFICATION', 'VERIFIED', 'REJECTED'],
  'active-cycle': ['PAYMENT REQUIRED', 'PARTIAL', 'OVERDUE', 'AWAITING VERIFICATION', 'REJECTED']
};

// Corroborate Logistics' stored UTC start date with signed delivery evidence
// from that day. The latest matching receipt bounds proof relevance when
// several receipts match; it is not presented as the activation timestamp.
export const ledgerActivationColumns = `,
  (SELECT MAX(sr.received_at)
    FROM job_order j JOIN delivery d ON d.jo_id=j.jo_id
    JOIN delivery_receipt dr ON dr.delivery_id=d.delivery_id
    JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
    JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available'
    WHERE j.po_id=v.po_id AND d.status IN ('delivered','picked_up')
      AND DATE(sr.received_at)=v.delivered_date
      AND sr.received_at<=clock.ledgerAsOf) ledgerMatchingReceiptThrough,
  (SELECT p.sent_at FROM proof_of_payment p WHERE p.invoice_id=v.invoice_id
    ORDER BY p.sent_at DESC,p.receipt_id DESC LIMIT 1) ledgerLatestProofAt,
  (SELECT p.review_status FROM proof_of_payment p WHERE p.invoice_id=v.invoice_id
    ORDER BY p.sent_at DESC,p.receipt_id DESC LIMIT 1) ledgerLatestProofStatus`;

export const ledgerLifecycleSql = `CASE
  WHEN ${ledgerSettledSql} THEN 'history'
  WHEN e.status IN ('issued','partially_paid') AND e.outstandingAmount>0
    AND e.paymentTermCode IN ('NET15','NET30') AND e.ledgerMatchingReceiptThrough IS NOT NULL
    AND e.paymentCycleStartedAt>=e.issuedOn
    AND e.dueOn=DATE_ADD(e.paymentCycleStartedAt,INTERVAL IF(e.paymentTermCode='NET15',15,30) DAY)
    THEN 'active-cycle'
  ELSE 'downpayment' END`;

// A rejected proof has no recorded transaction type. Only the latest
// submission during the relevant obligation can determine the current badge.
export const ledgerBadgeSql = `CASE
  WHEN e.ledgerSection='history' THEN 'PAID'
  WHEN e.hasPendingProof=1 THEN 'AWAITING VERIFICATION'
  WHEN e.ledgerSection='active-cycle' THEN CASE
    WHEN e.ledgerLatestProofStatus='rejected' AND e.ledgerLatestProofAt>=e.ledgerMatchingReceiptThrough THEN 'REJECTED'
    WHEN e.dueOn<e.ledgerToday THEN 'OVERDUE'
    WHEN e.verifiedAmount>0 THEN 'PARTIAL'
    ELSE 'PAYMENT REQUIRED' END
  WHEN e.status='paid' OR e.outstandingAmount<=0 THEN 'UNAVAILABLE'
  WHEN e.requiredDownpayment>0 AND e.verifiedDownpaymentAmount>=e.requiredDownpayment THEN 'VERIFIED'
  WHEN e.ledgerLatestProofStatus='rejected' AND e.ledgerLatestProofAt IS NOT NULL
    AND (e.paymentCycleStartedAt IS NULL OR e.ledgerLatestProofAt<e.paymentCycleStartedAt)
    THEN 'REJECTED'
  WHEN e.requiredDownpayment>e.verifiedDownpaymentAmount THEN 'AWAITING DOWNPAYMENT'
  ELSE 'UNAVAILABLE' END`;
