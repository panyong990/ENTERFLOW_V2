import {invoiceColumns} from './reads.js';
import {inquiryReferenceSql} from './inquiry-reference.js';
import {businessPurchaseOrderReferenceSql} from './purchase-order-reference.js';

// Shared read projections; existing payment-type and verified-amount rules.
export const accountingInvoiceColumns = `${invoiceColumns}, ${inquiryReferenceSql()} orderReference, c.company_name companyName,
      i.contact_person contactPerson, q.downpayment_percent downpaymentPercent, q.place_of_delivery placeOfDelivery,
      ${businessPurchaseOrderReferenceSql()} businessPurchaseOrderReference,
      CASE WHEN EXISTS(SELECT 1 FROM delivery_receipt dr JOIN document dd ON dd.document_id=dr.document_id AND dd.storage_status='available'
        WHERE dr.delivery_id IN (SELECT d.delivery_id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id WHERE j.po_id=v.po_id))
        THEN 'generated' ELSE 'not_generated' END deliveryReceiptStatus,
      CASE WHEN EXISTS(SELECT 1 FROM delivery_receipt dr JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
        JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available'
        WHERE dr.delivery_id IN (SELECT d.delivery_id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id WHERE j.po_id=v.po_id))
        THEN 'received' WHEN EXISTS(SELECT 1 FROM delivery_receipt dr JOIN document dd ON dd.document_id=dr.document_id AND dd.storage_status='available'
        WHERE dr.delivery_id IN (SELECT d.delivery_id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id WHERE j.po_id=v.po_id))
        THEN 'awaiting_signature' ELSE 'not_generated' END signedDeliveryReceiptStatus,
      (SELECT DATE_FORMAT(sr.received_at,'%Y-%m-%dT%H:%i:%s.%fZ') FROM signed_delivery_receipt sr
        JOIN delivery_receipt dr ON dr.delivery_receipt_id=sr.delivery_receipt_id
        JOIN delivery d ON d.delivery_id=dr.delivery_id JOIN job_order j ON j.jo_id=d.jo_id
        JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available'
        WHERE j.po_id=v.po_id ORDER BY sr.received_at DESC,sr.signed_dr_id DESC LIMIT 1) signedDeliveryReceiptReceivedAt,
      (SELECT u.full_name FROM signed_delivery_receipt sr JOIN user_account u ON u.user_id=sr.submitted_by_user_id
        JOIN delivery_receipt dr ON dr.delivery_receipt_id=sr.delivery_receipt_id JOIN delivery d ON d.delivery_id=dr.delivery_id
        JOIN job_order j ON j.jo_id=d.jo_id JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available'
        WHERE j.po_id=v.po_id ORDER BY sr.received_at DESC,sr.signed_dr_id DESC LIMIT 1) signedDeliveryReceiptSubmittedBy,
      CASE WHEN EXISTS(SELECT 1 FROM job_order jx WHERE jx.po_id=v.po_id)
        THEN CASE WHEN NOT EXISTS(SELECT 1 FROM job_order jx WHERE jx.po_id=v.po_id AND (
          NOT EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=jx.jo_id)
          OR EXISTS(SELECT 1 FROM job_order_item missing WHERE missing.jo_id=jx.jo_id AND missing.quantity>COALESCE((
            SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery dx ON dx.delivery_id=di.delivery_id
            WHERE di.jo_item_id=missing.jo_item_id AND dx.jo_id=jx.jo_id AND dx.status IN ('delivered','picked_up')
              AND EXISTS(SELECT 1 FROM delivery_receipt drx JOIN signed_delivery_receipt srx ON srx.delivery_receipt_id=drx.delivery_receipt_id
                JOIN document sdx ON sdx.document_id=srx.document_id AND sdx.storage_status='available' WHERE drx.delivery_id=dx.delivery_id)
          ),0)))) THEN 'completed' ELSE 'incomplete' END ELSE 'unavailable' END fulfillmentStatus,
      CASE WHEN EXISTS(SELECT 1 FROM job_order jx WHERE jx.po_id=v.po_id)
        AND NOT EXISTS(SELECT 1 FROM job_order jx WHERE jx.po_id=v.po_id AND (
          NOT EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=jx.jo_id)
          OR EXISTS(SELECT 1 FROM job_order_item missing WHERE missing.jo_id=jx.jo_id AND missing.quantity>COALESCE((
            SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery dx ON dx.delivery_id=di.delivery_id
            WHERE di.jo_item_id=missing.jo_item_id AND dx.jo_id=jx.jo_id AND dx.status IN ('delivered','picked_up')
              AND EXISTS(SELECT 1 FROM delivery_receipt drx JOIN signed_delivery_receipt srx ON srx.delivery_receipt_id=drx.delivery_receipt_id
                JOIN document sdx ON sdx.document_id=srx.document_id AND sdx.storage_status='available' WHERE drx.delivery_id=dx.delivery_id)
          ),0))))
        THEN (SELECT MAX(sr.received_at) FROM job_order jx JOIN delivery dx ON dx.jo_id=jx.jo_id AND dx.status IN ('delivered','picked_up')
          JOIN delivery_receipt dr ON dr.delivery_id=dx.delivery_id JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
          JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available' WHERE jx.po_id=v.po_id)
        ELSE NULL END fulfillmentCompletedAt,
      EXISTS(SELECT 1 FROM proof_of_payment rp WHERE rp.invoice_id=v.invoice_id AND rp.review_status='pending') hasPendingProof,
      (SELECT rp.review_status FROM proof_of_payment rp WHERE rp.invoice_id=v.invoice_id ORDER BY rp.receipt_id DESC LIMIT 1) latestProofStatus,
      (SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(ii.filter_name,''),qi.description) SEPARATOR ', ') FROM quotation_item qi
        LEFT JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id WHERE qi.quotation_id=q.quotation_id) itemNames`;
const paymentColumns = paymentType => `CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,r.reviewed_at reviewedAt,${paymentType} paymentType,m.method_name method,r.note referenceNumber,DATE_FORMAT(pt.date_paid,'%Y-%m-%d') paidOn,CASE WHEN r.review_status='verified' THEN (SELECT SUM(t.amount) FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.invoice_id=r.invoice_id AND t.approval_status='approved') ELSE NULL END verifiedAmount,(SELECT CAST(MIN(f.document_id) AS CHAR) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id AND d.storage_status='available' WHERE f.receipt_id=r.receipt_id) proofFileId,(SELECT COUNT(*)>0 AND SUM(d.storage_status='available')=COUNT(*) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id WHERE f.receipt_id=r.receipt_id) evidenceComplete`;
const recordedPaymentType = `CASE WHEN pt.transaction_type='BALANCE' THEN 'BALANCE_PAYMENT' ELSE pt.transaction_type END`;
export const accountingLedgerPaymentColumns = paymentColumns(recordedPaymentType);
export const accountingPaymentColumns = paymentColumns(`COALESCE(${recordedPaymentType}, CASE
  WHEN (SELECT COALESCE(SUM(t.amount),0) FROM payment_transaction t WHERE t.invoice_id=r.invoice_id AND t.approval_status='approved') < q.downpayment_amount
  THEN 'DOWNPAYMENT' ELSE 'BALANCE_PAYMENT' END)`);
export const accountingPaymentFrom = `proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN payment_method m ON m.payment_method_id=r.payment_method_id LEFT JOIN payment_transaction pt ON pt.client_receipt_id=r.receipt_id AND pt.invoice_id=r.invoice_id AND pt.approval_status='approved'`;
