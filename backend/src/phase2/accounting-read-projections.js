import {invoiceColumns} from './reads.js';
import {inquiryReferenceSql} from './inquiry-reference.js';
import {businessPurchaseOrderReferenceSql} from './purchase-order-reference.js';

// Shared read projections; existing payment-type and verified-amount rules.
export const accountingInvoiceColumns = `${invoiceColumns}, ${inquiryReferenceSql()} orderReference, c.company_name companyName,
      i.contact_person contactPerson, q.downpayment_percent downpaymentPercent, q.place_of_delivery placeOfDelivery,
      ${businessPurchaseOrderReferenceSql()} businessPurchaseOrderReference,
      EXISTS(SELECT 1 FROM proof_of_payment rp WHERE rp.invoice_id=v.invoice_id AND rp.review_status='pending') hasPendingProof,
      (SELECT rp.review_status FROM proof_of_payment rp WHERE rp.invoice_id=v.invoice_id ORDER BY rp.receipt_id DESC LIMIT 1) latestProofStatus,
      (SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(ii.filter_name,''),qi.description) SEPARATOR ', ') FROM quotation_item qi
        LEFT JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id WHERE qi.quotation_id=q.quotation_id) itemNames`;
export const accountingPaymentColumns = `CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,r.reviewed_at reviewedAt,CASE WHEN pt.transaction_type='BALANCE' THEN 'BALANCE_PAYMENT' WHEN pt.transaction_type IS NOT NULL THEN pt.transaction_type WHEN (SELECT COALESCE(SUM(t.amount),0) FROM payment_transaction t WHERE t.invoice_id=r.invoice_id AND t.approval_status='approved') < q.downpayment_amount THEN 'DOWNPAYMENT' ELSE 'BALANCE_PAYMENT' END paymentType,m.method_name method,r.note referenceNumber,DATE_FORMAT(pt.date_paid,'%Y-%m-%d') paidOn,CASE WHEN r.review_status='verified' THEN (SELECT SUM(t.amount) FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.approval_status='approved') ELSE NULL END verifiedAmount,(SELECT CAST(MIN(document_id) AS CHAR) FROM proof_of_payment_file f WHERE f.receipt_id=r.receipt_id) proofFileId`;
export const accountingPaymentFrom = `proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN payment_method m ON m.payment_method_id=r.payment_method_id LEFT JOIN payment_transaction pt ON pt.client_receipt_id=r.receipt_id AND pt.approval_status='approved'`;
