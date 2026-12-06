import { ok, read, rows, one, id, text, paging, object, requireThat, transaction, lockInquiry, inquiryFor, decimal, format, insert, changed, audit, notifyClient } from './core.js';
import { presentInvoiceQuotationReferences } from './quotation-display-reference.js';
import { invoiceFrom, invoiceColumns, invoiceDisplay, quotationLineSpecifications } from './reads.js';
import { inquiryReferenceSql } from './inquiry-reference.js';
import { businessPurchaseOrderReferenceSql } from './purchase-order-reference.js';
export function createAccountingService({
  db
}) {
  const allowed = a => requireThat(a?.roleCode === 'accounting' && a.accountType === 'employee' && id(a.userId), 'FORBIDDEN');
  const invoice = (actor, query = {}, target = null) => read(db, async c => {
    allowed(actor);
    object(query, ['limit', 'page', 'pageSize', 'orderId']);
    const {
        pageSize
      } = paging(query),
      p = [];
    const where = ['1=1'];
    if (target) {
      requireThat(id(target));
      where.push('v.invoice_id=?');
      p.push(target);
    }
    if (query.orderId) {
      requireThat(id(query.orderId));
      where.push('i.inquiry_id=?');
      p.push(query.orderId);
    }
    const records = await rows(c, `SELECT ${invoiceColumns}, ${inquiryReferenceSql()} orderReference, c.company_name companyName,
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
        LEFT JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id WHERE qi.quotation_id=q.quotation_id) itemNames
      FROM ${invoiceFrom} JOIN client c ON c.client_id=i.client_id
      WHERE ${where.join(' AND ')} ORDER BY v.invoice_id DESC LIMIT ?`, [...p, String(pageSize)]);
    const data = await presentInvoiceQuotationReferences(c, records);

    for (const record of data) {
      const receipt = await one(c, `
        SELECT
          COUNT(*) paymentCount,
          COUNT(t.official_receipt_document_id) linkedCount,
          COUNT(DISTINCT t.official_receipt_document_id) documentCount,
          CAST(MIN(t.official_receipt_document_id) AS CHAR) documentId
        FROM payment_transaction t
        WHERE t.invoice_id=?
          AND t.approval_status='approved'
      `, [record.id]);

      record.officialReceiptDocumentId = null;
      record.officialReceiptReference = null;
      record.officialReceiptIssuedAt = null;
      record.officialReceiptStatus = 'not_issued';

      if (Number(receipt?.linkedCount ?? 0) === 0) {
        continue;
      }

      if (
        Number(receipt.documentCount) !== 1 ||
        Number(receipt.linkedCount) !== Number(receipt.paymentCount)
      ) {
        record.officialReceiptStatus = 'conflict';
        continue;
      }

      const document = await one(c, `
        SELECT
          CAST(document_id AS CHAR) documentId,
          file_name filename,
          uploaded_at issuedAt
        FROM document
        WHERE document_id=?
          AND storage_status='available'
          AND mime_type='application/pdf'
      `, [receipt.documentId]);

      if (
        !document ||
        !/^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(document.filename) ||
        !document.filename.endsWith(
          '-' + String(record.id).padStart(4, '0') + '.pdf'
        )
      ) {
        record.officialReceiptStatus = 'unavailable';
        continue;
      }

      record.officialReceiptDocumentId = document.documentId;
      record.officialReceiptReference = document.filename.slice(0,-4);
      record.officialReceiptIssuedAt = document.issuedAt;
      record.officialReceiptStatus = 'issued';
    }

    if (target && data[0]) {
      const record = data[0];
      const lines = await rows(c, `SELECT CAST(qi.quotation_item_id AS CHAR) id,qi.line_no lineNumber,qi.description,${quotationLineSpecifications},
        qi.quantity,qi.unit_price unitPrice,qi.line_total lineTotal FROM quotation_item qi
        LEFT JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id WHERE qi.quotation_id=? ORDER BY qi.line_no`, [record.quotationId]);
      return ok({ ...invoiceDisplay(record), lines });
    }
    return target ? {
      success: false,
      code: 'NOT_FOUND'
    } : ok(data.map(invoiceDisplay));
  });
  const payments = (actor, query = {}, target = null) => read(db, async c => {
    allowed(actor);
    object(query, ['limit', 'page', 'pageSize', 'status', 'invoiceId', 'orderId']);
    const {
        pageSize
      } = paging(query),
      p = [],
      where = ['1=1'];
    if (target) {
      requireThat(id(target));
      where.push('r.receipt_id=?');
      p.push(target);
    }
    if (query.status) {
      requireThat(['pending', 'verified', 'rejected'].includes(query.status));
      where.push('r.review_status=?');
      p.push(query.status);
    }
    if (query.invoiceId) {
      requireThat(id(query.invoiceId));
      where.push('r.invoice_id=?');
      p.push(query.invoiceId);
    }
    if (query.orderId) {
      requireThat(id(query.orderId));
      where.push('q.inquiry_id=?');
      p.push(query.orderId);
    }
    const data = await rows(c, `SELECT CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,r.reviewed_at reviewedAt,CASE WHEN pt.transaction_type='BALANCE' THEN 'BALANCE_PAYMENT' WHEN pt.transaction_type IS NOT NULL THEN pt.transaction_type WHEN (SELECT COALESCE(SUM(t.amount),0) FROM payment_transaction t WHERE t.invoice_id=r.invoice_id AND t.approval_status='approved') < q.downpayment_amount THEN 'DOWNPAYMENT' ELSE 'BALANCE_PAYMENT' END paymentType,m.method_name method,r.note referenceNumber,DATE_FORMAT(pt.date_paid,'%Y-%m-%d') paidOn,CASE WHEN r.review_status='verified' THEN (SELECT SUM(t.amount) FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.approval_status='approved') ELSE NULL END verifiedAmount,(SELECT CAST(MIN(document_id) AS CHAR) FROM proof_of_payment_file f WHERE f.receipt_id=r.receipt_id) proofFileId FROM proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN payment_method m ON m.payment_method_id=r.payment_method_id LEFT JOIN payment_transaction pt ON pt.client_receipt_id=r.receipt_id AND pt.approval_status='approved' WHERE ${where.join(' AND ')} ORDER BY r.receipt_id DESC LIMIT ?`, [...p, String(pageSize)]);
    return target ? data[0] ? ok(data[0]) : {
      success: false,
      code: 'NOT_FOUND'
    } : ok(data);
  });
  return {
    listInvoices: (a, q) => invoice(a, q),
    getInvoice: (a, id) => invoice(a, {}, id),
    listPayments: (a, q) => payments(a, q),
    getPayment: (a, id) => payments(a, {}, id),
    reviewProof: ({
      paymentId,
      actor,
      decision,
      reason,
      operationKey
    }) => transaction(db, actor, ['accounting'], async (c, a) => {
      requireThat(id(paymentId));
      requireThat(['verified', 'rejected'].includes(decision));
      const inquiryId = await inquiryFor(c, 'proof_of_payment', 'receipt_id', paymentId),
        inquiry = await lockInquiry(c, inquiryId);
      requireThat(!['cancelled', 'rejected'].includes(inquiry.status), 'INVALID_STATE');
      const proof = await one(c, 'SELECT * FROM proof_of_payment WHERE receipt_id=? FOR UPDATE', [paymentId]);
      requireThat(proof, 'NOT_FOUND');
      const key = operationKey ?? `proof:${paymentId}`;
      requireThat(typeof key === 'string' && /^[A-Za-z0-9:._-]{1,120}$/.test(key));
      if (proof.review_status !== 'pending') {
        const prior = await one(c, 'SELECT CAST(payment_id AS CHAR) id,amount,CAST(client_receipt_id AS CHAR) proofId FROM payment_transaction WHERE operation_key=?', [key]);
        requireThat(decision === 'verified' && proof.review_status === 'verified' && prior?.proofId === paymentId, 'PAYMENT_ALREADY_DECIDED');
        return ok({
          paymentId: prior.id,
          proofId: paymentId,
          verificationStatus: 'verified',
          verifiedAmount: prior.amount,
          idempotent: true
        });
      }
      const invoice = await one(c, 'SELECT * FROM sales_invoice WHERE invoice_id=? FOR UPDATE', [String(proof.invoice_id)]);
      requireThat(invoice && invoice.status !== 'cancelled', 'INVALID_STATE');
      const paid = await one(c, "SELECT COALESCE(SUM(amount),0) amount FROM payment_transaction WHERE invoice_id=? AND approval_status='approved'", [String(proof.invoice_id)]);
      const note = decision === 'rejected' ? text(reason, 2000) : null;
      requireThat(decision !== 'rejected' || note.length > 0);
      let paymentIdResult = null;
      if (decision === 'verified') {
        const files = await one(c, "SELECT COUNT(*) total,COALESCE(SUM(d.storage_status='available'),0) available FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id WHERE f.receipt_id=?", [paymentId]);
        requireThat(Number(files.total) > 0 && Number(files.total) === Number(files.available), 'INVALID_STATE');
        const amount = decimal(proof.amount_declared, 2);
        requireThat(amount > 0n && decimal(paid.amount, 2) + amount <= decimal(invoice.total_amount, 2), 'PAYMENT_AMOUNT_EXCEEDED');
        const quote = await one(c, 'SELECT q.downpayment_amount FROM purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id WHERE p.po_id=?', [String(invoice.po_id)]);
        const type = decimal(paid.amount, 2) < decimal(quote.downpayment_amount, 2) ? 'DOWNPAYMENT' : 'BALANCE';
        paymentIdResult = await insert(c, `INSERT INTO payment_transaction(invoice_id,payment_method_id,transaction_type,amount,date_paid,client_receipt_id,recorded_by_user_id,approved_by_user_id,approved_at,operation_key) VALUES (?,?,?,?,UTC_DATE(),?,?,?,UTC_TIMESTAMP(3),?)`, [String(proof.invoice_id), String(proof.payment_method_id), type, proof.amount_declared, paymentId, a.userId, a.userId, key]);
        const status = decimal(paid.amount, 2) + amount === decimal(invoice.total_amount, 2) ? 'paid' : 'partially_paid';
        await changed(c, 'UPDATE sales_invoice SET status=? WHERE invoice_id=?', [status, String(proof.invoice_id)]);
      }
      await changed(c, "UPDATE proof_of_payment SET review_status=?,reviewed_by_user_id=?,reviewed_at=UTC_TIMESTAMP(3),review_note=? WHERE receipt_id=? AND review_status='pending'", [decision, a.userId, note, paymentId]);
      await audit(c, a, `payment.proof_${decision}`, 'proof_of_payment', paymentId, {
        status: 'pending'
      }, {
        status: decision,
        paymentId: paymentIdResult
      }, note);
      if (paymentIdResult) await audit(c, a, 'payment.confirmed', 'payment_transaction', paymentIdResult, null, {
        proofId: paymentId,
        amount: proof.amount_declared
      });
      await notifyClient(c, inquiry.clientId, decision === 'verified' ? 'Payment verified' : 'Payment rejected', `INV-${String(proof.invoice_id).padStart(3,'0')}: Payment ${decision}.${note ? ` Reason: ${note}` : ''}`, 'payment');
      return ok({
        paymentId: paymentIdResult,
        proofId: paymentId,
        verificationStatus: decision,
        verifiedAmount: decision === 'verified' ? proof.amount_declared : null
      });
    })
  };
}
