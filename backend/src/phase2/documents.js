import { purchaseOrderReferenceSql as drPurchaseOrderReferenceSql } from './purchase-order-reference.js';
import { generateDeliveryReceiptPdf } from './delivery-receipt-pdf.js';
import { generateOfficialReceiptPdf } from './official-receipt-pdf.js';
import { inquiryFor } from './core.js';
import { deliveryFrom, deliveryColumns } from './reads.js';
import { logisticsHandoffPredicate } from './logistics.js';
import { quotationDeliveryMethod } from './delivery-method.js';

import { createHash, randomUUID } from 'node:crypto';
import { purchaseOrderReference } from './purchase-order-reference.js';
import {
  createLocalDocumentStorage,
  createGcsDocumentStorage,
  validateDocumentBuffer,
  objectKeyFor
} from '../storage/document-storage.js';
import { validateClientInquiry } from '../validation/client-inquiry.validation.js';
import { createAccountingService } from './accounting.js';
import { allowPurchaseOrderSubmission } from './workflows.js';
import { createPoUploadDiagnostics } from '../controllers/service-failure-log.js';
import { currentRequestId } from '../config/request-context.js';
import { ok, fail, read, rows, one, id, text, object, requireThat, paymentTerm, paging, decimal, format, transaction, authorize, lockInquiry, insert, changed, audit, reference } from './core.js';

export const validSubmissionKey = key =>
  typeof key === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key);

// Only classify a missing object after the caller has checked its record and
// ownership. Permission, transport and other storage failures stay unavailable.
async function retrieveStoredObject(objects, input) {
  try {
    return await objects.get(input);
  } catch (error) {
    requireThat(!['ENOENT', 'NOT_FOUND', 404].includes(error?.code), 'NOT_FOUND');
    throw error;
  }
}

export function createDocumentWorkflowsService({
  db,
  storage,
  bucketName = process.env.GCS_BUCKET,
  logger = console,
  operationsDeliveryRead = false
} = {}) {
  const storageDriver = process.env.DOCUMENT_STORAGE_DRIVER || 'local';

  const localStorage = createLocalDocumentStorage();
  const gcsStorage = createGcsDocumentStorage({ bucketName });

  const objects = storage ?? {
    put: args => {
      if (storageDriver === 'local') return localStorage.put(args);
      if (storageDriver === 'gcs') return gcsStorage.put(args);
      throw new Error(`Unsupported document storage driver: ${storageDriver}`);
    },

    get: args => {
      if (args.bucketName === 'local') return localStorage.get(args);
      return gcsStorage.get(args);
    },

    delete: args => {
      if (args.bucketName === 'local') return localStorage.delete(args);
      return gcsStorage.delete(args);
    }
  };

  async function store(c, a, file, kind, scope, parentId, staged, diagnostics) {
    diagnostics?.stage('document_validation');
    requireThat(
      storage ||
      storageDriver === 'local' ||
      (storageDriver === 'gcs' && bucketName),
      'STORAGE_NOT_CONFIGURED'
    );

    const valid = validateDocumentBuffer({
      ...file,
      kind
    });

    requireThat(valid.success, 'INVALID_DOCUMENT');

    const digest = createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    diagnostics?.stage('document_insert');
    const documentId = await insert(
      c,
      "INSERT INTO document(file_name,mime_type,size_bytes,sha256,storage_status,uploaded_by_user_id) VALUES (?,?,?,?,'pending',?)",
      [
        valid.data.filename,
        file.mimeType,
        file.buffer.length,
        digest,
        a.userId
      ]
    );

    const objectKey = objectKeyFor({
      scope,
      parentId,
      fileId: documentId,
      extension: valid.data.extension
    });

    const documentBucket = storage
      ? bucketName
      : storageDriver === 'local'
        ? 'local'
        : bucketName;

    const pending = {
      objectKey,
      bucketName: documentBucket,
      documentId,
      generation: null
    };

    staged.push(pending);

    diagnostics?.stage('storage_put');
    const saved = await objects.put({
      objectKey,
      buffer: file.buffer,
      mimeType: file.mimeType
    });

    requireThat(
      saved &&
      typeof saved.generation === 'string' &&
      saved.generation.length > 0 &&
      saved.generation.length <= 40,
      'DOCUMENT_UPLOAD_FAILED'
    );

    pending.generation = saved.generation;

    diagnostics?.stage('document_available');
    await changed(
      c,
      "UPDATE document SET storage_bucket=?,storage_key=?,object_generation=?,storage_status='available' WHERE document_id=? AND storage_status='pending'",
      [
        documentBucket,
        objectKey,
        saved.generation,
        documentId
      ]
    );

    return documentId;
  }

  async function withObjects(actor, roles, work, diagnostics) {
    const staged = [];

    const result = await transaction(
      db,
      actor,
      roles,
      (c, a) => work(c, a, staged, diagnostics),
      { diagnostics }
    );

    if (!result.success && result.code !== 'WRITE_OUTCOME_UNKNOWN') {
      for (const item of staged) {
        try {
          await objects.delete(item);
        } catch (error) {
          diagnostics?.error(error, 'storage_cleanup');
          await read(db, async c => {
            await audit(
              c,
              actor,
              'document.cleanup_pending',
              'document',
              item.documentId,
              null,
              {
                bucket: item.bucketName,
                key: item.objectKey,
                generation: item.generation
              }
            );

            return ok(null);
          }, diagnostics ? error => diagnostics.error(error, 'cleanup_audit') : undefined);
        }
      }
    }

    return result;
  }

  const client = (clientId, userId) => ({
    userId,
    clientId,
    roleCode: 'client',
    accountType: 'client'
  });

  const service = {
    withJobOrderSketches: (actor, work) =>
      withObjects(actor, ['sales'], (c, a, staged) =>
        work(
          c,
          a,
          (file, joId) =>
            store(c, a, file, 'sketch', 'job-order-sketches', joId, staged),
          async (file, joId, documentName) => {
            const documentId = await store(
              c, a, file, 'sketch',
              'job-order-attachments', joId, staged
            );

            await insert(c,
              'INSERT INTO job_order_document(jo_id,document_id,document_name) VALUES (?,?,?)',
              [joId, documentId, documentName]
            );

            return documentId;
          }
        )
      ),

    uploadPurchaseOrder: ({
      clientId,
      userId,
      orderId,
      file,
      documentId,
      quotationId,
      context = {}
    }) => withObjects(
      client(clientId, userId),
      ['client'],
      async (c, a, staged, diagnostics) => {
        diagnostics.stage('inquiry_lock');
        const i = await lockInquiry(c, orderId, a.clientId);

        requireThat(
          !['cancelled', 'rejected', 'archived'].includes(i.status),
          'INVALID_STATE'
        );


        diagnostics.stage('quotation_lookup');
        const q = await one(
          c,
          "SELECT CAST(quotation_id AS CHAR) id,terms_of_payment paymentTermCode FROM quotation WHERE inquiry_id=? AND is_current=1 AND status='accepted' FOR UPDATE",
          [orderId]
        );

        requireThat(
          q && (!quotationId || quotationId === q.id),
          'QUOTATION_NOT_ACCEPTED'
        );

        const delivery = await quotationDeliveryMethod(c, q.id);
        diagnostics.stage('duplicate_check');
        await allowPurchaseOrderSubmission(c, orderId);

        const doc = await store(
          c,
          a,
          file,
          'po',
          'purchase-orders',
          orderId,
          staged,
          diagnostics
        );

        diagnostics.stage('po_reference');
        const poReference = reference('PO');
        diagnostics.stage('po_insert');
        const po = await insert(
          c,
          'INSERT INTO purchase_order(po_no,quotation_id,po_document_id,received_date,payment_terms,delivery_method_id,recorded_by_user_id) VALUES (?,?,?,UTC_DATE(),?,?,?)',
          [
            poReference,
            q.id,
            doc,
            paymentTerm(q.paymentTermCode),
            delivery.deliveryMethodId,
            a.userId
          ]
        );

        diagnostics.stage('inquiry_update');
        await changed(
          c,
          "UPDATE inquiry SET status='po' WHERE inquiry_id=?",
          [orderId]
        );

        diagnostics.stage('po_audit');
        await audit(
          c,
          a,
          'purchase_order.received',
          'purchase_order',
          po,
          null,
          {
            inquiryId: orderId,
            quotationId: q.id,
            documentId: doc
          }
        );

        return ok({
          id: po,
          reference: purchaseOrderReference(po),
          legacyReference: poReference,
          fileId: doc,
          acceptedQuotationId: q.id,
          ...delivery
        });
      },
      createPoUploadDiagnostics({ logger, requestId: currentRequestId() ?? context.requestId })
    ),

    uploadPaymentProof: ({
      clientId,
      userId,
      orderId,
      invoiceId,
      amount,
      method,
      paymentMethodId,
      file,
      files,
      referenceNumber,
      note
    }) => withObjects(
      client(clientId, userId),
      ['client'],
      async (c, a, staged) => {
        const i = await lockInquiry(c, orderId, a.clientId);

        requireThat(
          !['cancelled', 'rejected', 'archived'].includes(i.status),
          'INVALID_STATE'
        );

        requireThat(id(invoiceId));

        const invoice = await one(
          c,
          'SELECT v.* FROM sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE v.invoice_id=? AND q.inquiry_id=? FOR UPDATE',
          [invoiceId, orderId]
        );

        requireThat(
          invoice && invoice.status !== 'cancelled',
          'INVOICE_NOT_ISSUED'
        );

        const sum = await one(
          c,
          "SELECT COALESCE(SUM(amount),0) amount FROM payment_transaction WHERE invoice_id=? AND approval_status='approved'",
          [invoiceId]
        );

        const value = decimal(amount, 2);

        requireThat(
          value > 0n &&
          value + decimal(sum.amount, 2) <= decimal(invoice.total_amount, 2),
          'PAYMENT_AMOUNT_EXCEEDED'
        );

        const methodId = paymentMethodId ?? method;

        requireThat(
          typeof methodId === 'string' &&
          methodId.length > 0 &&
          methodId.length <= 100,
          'REFERENCE_DATA_MISSING'
        );

        const pm = await one(
          c,
          `SELECT CAST(payment_method_id AS CHAR) id FROM payment_method WHERE ${id(methodId) ? 'payment_method_id' : 'method_name'}=? AND is_active=1`,
          [methodId]
        );

        requireThat(pm, 'REFERENCE_DATA_MISSING');

        const uploads = files ?? (file ? [file] : []);

        requireThat(
          Array.isArray(uploads) &&
          uploads.length > 0 &&
          uploads.length <= 5,
          'INVALID_DOCUMENT'
        );

        const proof = await insert(
          c,
          'INSERT INTO proof_of_payment(invoice_id,client_user_id,payment_method_id,amount_declared,note) VALUES (?,?,?,?,?)',
          [
            invoiceId,
            a.userId,
            pm.id,
            format(value, 2),
            note ?? referenceNumber ?? null
          ]
        );

        const documents = [];

        for (const upload of uploads) {
          const doc = await store(
            c,
            a,
            upload,
            'paymentProof',
            'payment-proofs',
            proof,
            staged
          );

          await rows(
            c,
            'INSERT INTO proof_of_payment_file(receipt_id,document_id) VALUES (?,?)',
            [proof, doc]
          );

          documents.push(doc);
        }

        await audit(
          c,
          a,
          'payment.proof_submitted',
          'proof_of_payment',
          proof,
          null,
          {
            invoiceId,
            amount: format(value, 2),
            documentIds: documents
          }
        );

        return ok({
          id: proof,
          paymentId: proof,
          verificationStatus: 'pending',
          fileIds: documents
        });
      }
    ),

    paymentQueue: (query = {}) => read(db, async c => {
      object(query, ['status', 'limit', 'pageSize']);

      const { pageSize } = paging({
        ...query,
        limit: query.limit ?? '100'
      });

      requireThat(
        query.status === undefined ||
        ['all', 'pending', 'verified', 'rejected'].includes(query.status)
      );

      const filter =
        query.status && query.status !== 'all'
          ? ' AND r.review_status=?'
          : '';

      const params = filter ? [query.status] : [];

      return ok(await rows(
        c,
        `SELECT CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,q.downpayment_amount requiredDownpayment,(SELECT CAST(MIN(f.document_id) AS CHAR) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id AND d.storage_status='available' WHERE f.receipt_id=r.receipt_id) fileId FROM proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE 1=1${filter} ORDER BY r.sent_at DESC,r.receipt_id DESC LIMIT ?`,
        [...params, String(pageSize)]
      ));
    }),

    reviewPayment: ({
      paymentId,
      actorId,
      actor,
      decision,
      reason,
      operationKey
    }) => createAccountingService({
      db
    }).reviewProof({
      paymentId,
      actor: actor ?? {
        userId: actorId,
        roleCode: 'accounting',
        accountType: 'employee'
      },
      decision,
      reason,
      operationKey
    }),



    issueOfficialReceipt: ({ actor, invoiceId, confirmed }) => withObjects(
      actor,
      ['accounting'],
      async (c, a, staged) => {
        requireThat(id(invoiceId));
        requireThat(confirmed === true);

        const inquiryId = await inquiryFor(
          c, 'sales_invoice', 'invoice_id', invoiceId
        );

        const inquiry = await lockInquiry(c, inquiryId);

        requireThat(
          !['cancelled', 'rejected'].includes(inquiry.status),
          'INVALID_STATE'
        );

        const invoice = await one(c,
          'SELECT CAST(invoice_id AS CHAR) id, CAST(total_amount AS CHAR) amount, status FROM sales_invoice WHERE invoice_id=? FOR UPDATE',
          [invoiceId]
        );

        requireThat(invoice, 'NOT_FOUND');
        requireThat(invoice.status === 'paid', 'INVALID_STATE');

        const proofs = await rows(c,
          'SELECT CAST(receipt_id AS CHAR) id, review_status status FROM proof_of_payment WHERE invoice_id=? FOR UPDATE',
          [invoiceId]
        );

        requireThat(
          !proofs.some(proof => proof.status === 'pending'),
          'INVALID_STATE'
        );

        const payments = await rows(c,
          "SELECT CAST(t.payment_id AS CHAR) id, CAST(t.amount AS CHAR) amount, t.approval_status approvalStatus, t.transaction_type type, DATE_FORMAT(t.date_paid,'%Y-%m-%d') datePaid, m.method_name method, CAST(t.official_receipt_document_id AS CHAR) receiptDocumentId FROM payment_transaction t JOIN payment_method m ON m.payment_method_id=t.payment_method_id WHERE t.invoice_id=? AND t.approval_status='approved' ORDER BY t.payment_id FOR UPDATE",
          [invoiceId]
        );

        requireThat(payments.length > 0, 'INVALID_STATE');

        const total = payments.reduce(
          (sum, payment) => sum + decimal(payment.amount, 2),
          0n
        );

        requireThat(
          total > 0n &&
          total === decimal(invoice.amount, 2),
          'INVALID_STATE'
        );

        const linkedIds = [...new Set(
          payments.map(payment => payment.receiptDocumentId)
            .filter(value => value !== null)
        )];

        if (linkedIds.length > 0) {
          requireThat(
            linkedIds.length === 1 &&
            payments.every(payment =>
              payment.receiptDocumentId === linkedIds[0]
            ),
            'CONFLICT'
          );

          const existing = await one(c,
            "SELECT CAST(document_id AS CHAR) documentId,file_name filename,uploaded_at issuedAt FROM document WHERE document_id=? AND storage_status='available' AND mime_type='application/pdf'",
            [linkedIds[0]]
          );

          requireThat(existing, 'INVALID_STATE');

          requireThat(
            /^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(existing.filename) &&
            existing.filename.endsWith(
              '-' + invoiceId.padStart(4, '0') + '.pdf'
            ),
            'CONFLICT'
          );

          return ok({
            invoiceId,
            documentId: existing.documentId,
            reference: existing.filename.slice(0, -4),
            issuedAt: existing.issuedAt,
            alreadyIssued: true
          });
        }

        const clientRecord = await one(c,
          'SELECT company_name companyName FROM client WHERE client_id=?',
          [inquiry.clientId]
        );

        requireThat(
          clientRecord && clientRecord.companyName,
          'INVALID_STATE'
        );

        const issueDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Manila',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(new Date());

        const orNumber = 'OR-' + issueDate.slice(0, 4) +
          '-' + invoiceId.padStart(4, '0');

        const invoiceNo = 'INV-' + invoiceId.padStart(3, '0');

        const issuer = await one(c,
          'SELECT full_name name FROM user_account WHERE user_id=?',
          [a.userId]
        );

        requireThat(
          issuer && typeof issuer.name === 'string' &&
          issuer.name.trim().length > 0,
          'INVALID_STATE'
        );

        const buffer = await generateOfficialReceiptPdf({
          orNumber,
          invoiceNo,
          clientName: clientRecord.companyName,
          issuedBy: issuer.name.trim(),
          issueDate,
          invoiceTotal: invoice.amount,
          payments: payments.map(payment => ({
            ...payment,
            type: payment.type === 'BALANCE'
              ? 'Balance Payment'
              : payment.type === 'DOWNPAYMENT'
                ? 'Downpayment'
                : payment.type
          }))
        });

        const documentId = await store(
          c,
          a,
          {
            buffer,
            filename: orNumber + '.pdf',
            mimeType: 'application/pdf',
            size: buffer.length
          },
          'officialReceipt',
          'official-receipts',
          invoiceId,
          staged
        );

        for (const payment of payments) {
          await changed(c,
            "UPDATE payment_transaction SET official_receipt_document_id=? WHERE payment_id=? AND invoice_id=? AND approval_status='approved' AND official_receipt_document_id IS NULL",
            [documentId, payment.id, invoiceId]
          );
        }

        await audit(
          c,
          a,
          'payment.official_receipt_issued',
          'sales_invoice',
          invoiceId,
          null,
          {
            documentId,
            reference: orNumber,
            invoiceReference: invoiceNo,
            amount: format(total, 2),
            paymentIds: payments.map(payment => payment.id),
            issuedByUserId: a.userId,
            issueDate
          }
        );

        return ok({
          invoiceId,
          documentId,
          reference: orNumber,
          issueDate,
          alreadyIssued: false
        });
      }
    ),

    generateAccountingReceipt: ({ actor, deliveryId }) => withObjects(
      actor,
      ['accounting'],
      async (c, a, staged) => {
        requireThat(id(deliveryId));

        const parent = await one(c,
          'SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE d.delivery_id=?',
          [deliveryId]
        );

        requireThat(parent, 'NOT_FOUND');
        await lockInquiry(c, parent.id);

        const delivery = await one(c,
          `SELECT ${deliveryColumns},
            ${drPurchaseOrderReferenceSql()} purchaseOrderReference,
            NULLIF(TRIM(q.place_of_delivery),'') clientAddress
          FROM ${deliveryFrom}
          WHERE d.delivery_id=? FOR UPDATE`,
          [deliveryId]
        );

        requireThat(delivery, 'NOT_FOUND');

        const existing = await one(c,
          'SELECT CAST(delivery_receipt_id AS CHAR) id,dr_no reference,CAST(document_id AS CHAR) documentId FROM delivery_receipt WHERE delivery_id=? FOR UPDATE',
          [deliveryId]
        );

        if (existing) {
          return ok({...existing, alreadyGenerated:true});
        }

        requireThat(delivery.status === 'pending', 'INVALID_STATE');

        const waybill = await one(c,
          'SELECT waybill_no reference FROM waybill WHERE delivery_id=? AND printed_at IS NOT NULL ORDER BY waybill_id DESC LIMIT 1 FOR UPDATE',
          [deliveryId]
        );

        requireThat(waybill, 'INVALID_STATE');

        const items = await rows(c,
          `SELECT ji.item_name name,
            ji.enterfil_pn partNumber,
            CAST(di.quantity AS CHAR) quantity,
            CAST(CASE WHEN di.quantity=qi.quantity
              THEN qi.line_total
              ELSE ROUND(di.quantity*qi.unit_price,2)
            END AS CHAR) lineAmount
          FROM delivery_item di
          JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id
          JOIN delivery d ON d.delivery_id=di.delivery_id
            AND d.jo_id=ji.jo_id
          LEFT JOIN quotation_item qi
            ON qi.quotation_item_id=ji.quotation_item_id
          WHERE di.delivery_id=?
          ORDER BY ji.line_no,di.delivery_item_id`,
          [deliveryId]
        );

        requireThat(items.length > 0, 'INVALID_STATE');

        const generatedDate = new Intl.DateTimeFormat('en-CA', {
          timeZone:'Asia/Manila',
          year:'numeric',
          month:'2-digit',
          day:'2-digit'
        }).format(new Date());

        const year = generatedDate.slice(0,4);
        const drReference = 'DR-' + year + '-' +
          String(deliveryId).padStart(4,'0');

        const buffer = await generateDeliveryReceiptPdf({
          reference:drReference,
          generatedDate,
          clientName:delivery.companyName,
          clientAddress:delivery.clientAddress,
          purchaseOrderReference:delivery.purchaseOrderReference,
          jobOrderReference:delivery.jobOrderReference,
          waybillReference:waybill.reference,
          deliveryMethod:delivery.deliveryMethodLabel,
          deliveryDate:delivery.deliveredAt,
          items
        });

        const documentId = await store(
          c,
          a,
          {
            buffer,
            filename:drReference+'.pdf',
            mimeType:'application/pdf',
            size:buffer.length
          },
          'deliveryReceipt',
          'delivery-documents',
          deliveryId,
          staged
        );

        await audit(
          c,a,'delivery.document_uploaded','document',
          documentId,null,{deliveryId}
        );

        const receiptId = await insert(c,
          'INSERT INTO delivery_receipt(delivery_id,dr_no,generated_by_user_id,document_id) VALUES (?,?,?,?)',
          [deliveryId,drReference,a.userId,documentId]
        );

        await audit(
          c,a,'delivery_receipt.created','delivery_receipt',
          receiptId,null,{
            deliveryId,
            documentId,
            reference:drReference
          }
        );

        return ok({
          id:receiptId,
          reference:drReference,
          documentId,
          alreadyGenerated:false
        });
      }
    ),

    correctAccountingReceipt: ({ actor, deliveryId, body }) => withObjects(
      actor,
      ['accounting'],
      async (c, a, staged) => {
        requireThat(id(deliveryId));
        object(body,['confirmed','expectedDocumentId','reason']);
        requireThat(body.confirmed === true);
        requireThat(id(body.expectedDocumentId));
        requireThat(typeof body.reason === 'string' &&
          body.reason.trim().length >= 10 &&
          body.reason.trim().length <= 500);

        const parent = await one(c,
          'SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE d.delivery_id=?',
          [deliveryId]
        );

        requireThat(parent, 'NOT_FOUND');
        await lockInquiry(c, parent.id);

        const delivery = await one(c,
          `SELECT ${deliveryColumns},
            ${drPurchaseOrderReferenceSql()} purchaseOrderReference,
            NULLIF(TRIM(q.place_of_delivery),'') clientAddress
          FROM ${deliveryFrom}
          WHERE d.delivery_id=? FOR UPDATE`,
          [deliveryId]
        );

        requireThat(delivery, 'NOT_FOUND');

        const existing = await one(c,
          'SELECT CAST(delivery_receipt_id AS CHAR) id,dr_no reference,CAST(document_id AS CHAR) documentId,generated_at generatedAt FROM delivery_receipt WHERE delivery_id=? FOR UPDATE',
          [deliveryId]
        );

        requireThat(existing,'NOT_FOUND');

        requireThat(
          existing.documentId === body.expectedDocumentId,
          'CONFLICT'
        );

        const handedOff = await one(c,
          "SELECT audit_event_id FROM audit_event WHERE subject_type='delivery' AND subject_id=? AND action='delivery.handed_off' LIMIT 1",
          [deliveryId]
        );

        requireThat(!handedOff,'INVALID_STATE');

        const signed = await one(c,
          'SELECT signed_dr_id FROM signed_delivery_receipt WHERE delivery_receipt_id=? LIMIT 1 FOR UPDATE',
          [existing.id]
        );

        requireThat(!signed,'INVALID_STATE');

        requireThat(delivery.status === 'pending', 'INVALID_STATE');

        const waybill = await one(c,
          'SELECT waybill_no reference FROM waybill WHERE delivery_id=? AND printed_at IS NOT NULL ORDER BY waybill_id DESC LIMIT 1 FOR UPDATE',
          [deliveryId]
        );

        requireThat(waybill, 'INVALID_STATE');

        const items = await rows(c,
          `SELECT ji.item_name name,
            ji.enterfil_pn partNumber,
            CAST(di.quantity AS CHAR) quantity,
            CAST(CASE WHEN di.quantity=qi.quantity
              THEN qi.line_total
              ELSE ROUND(di.quantity*qi.unit_price,2)
            END AS CHAR) lineAmount
          FROM delivery_item di
          JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id
          JOIN delivery d ON d.delivery_id=di.delivery_id
            AND d.jo_id=ji.jo_id
          LEFT JOIN quotation_item qi
            ON qi.quotation_item_id=ji.quotation_item_id
          WHERE di.delivery_id=?
          ORDER BY ji.line_no,di.delivery_item_id`,
          [deliveryId]
        );

        requireThat(items.length > 0, 'INVALID_STATE');

        const generatedDate = new Intl.DateTimeFormat('en-CA', {
          timeZone:'Asia/Manila',
          year:'numeric',
          month:'2-digit',
          day:'2-digit'
        }).format(new Date(existing.generatedAt));

        const drReference = existing.reference;

        const buffer = await generateDeliveryReceiptPdf({
          reference:drReference,
          generatedDate,
          clientName:delivery.companyName,
          clientAddress:delivery.clientAddress,
          purchaseOrderReference:delivery.purchaseOrderReference,
          jobOrderReference:delivery.jobOrderReference,
          waybillReference:waybill.reference,
          deliveryMethod:delivery.deliveryMethodLabel,
          deliveryDate:delivery.deliveredAt,
          items
        });

        const documentId = await store(
          c,
          a,
          {
            buffer,
            filename:drReference+'.pdf',
            mimeType:'application/pdf',
            size:buffer.length
          },
          'deliveryReceipt',
          'delivery-documents',
          deliveryId,
          staged
        );

        await audit(
          c,a,'delivery.document_uploaded','document',
          documentId,null,{deliveryId}
        );


        await changed(c,
          'UPDATE delivery_receipt SET document_id=? WHERE delivery_receipt_id=? AND document_id=?',
          [documentId,existing.id,existing.documentId]
        );

        await audit(
          c,a,'delivery_receipt.document_corrected',
          'delivery_receipt',existing.id,
          {
            deliveryId,
            documentId:existing.documentId,
            reference:drReference
          },
          {
            deliveryId,
            documentId,
            reference:drReference,
            reason:body.reason.trim()
          }
        );

        return ok({
          id:existing.id,
          reference:drReference,
          documentId,
          previousDocumentId:existing.documentId,
          corrected:true
        });
      }
    ),

    uploadDeliveryDocument: ({
      actor,
      deliveryId,
      file
    }) => withObjects(
      actor,
      ['accounting', 'logistics', 'client'],
      async (c, a, staged) => {
        requireThat(id(deliveryId));

        const parent = await one(
          c,
          'SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE d.delivery_id=?',
          [deliveryId]
        );

        requireThat(parent, 'NOT_FOUND');

        await lockInquiry(
          c,
          parent.id,
          a.roleCode === 'client' ? a.clientId : undefined
        );

        if (['client', 'logistics'].includes(a.roleCode)) {
          const eligible = await one(c,
            `SELECT r.delivery_receipt_id
              FROM delivery_receipt r
              JOIN delivery d ON d.delivery_id=r.delivery_id
              JOIN document official
                ON official.document_id=r.document_id
                AND official.storage_status='available'
              WHERE d.delivery_id=?
                AND d.status IN ('in_transit','delivered','picked_up')
                AND EXISTS(
                  SELECT 1 FROM waybill w
                  WHERE w.delivery_id=d.delivery_id
                    AND w.printed_at IS NOT NULL
                )
                AND EXISTS(
                  SELECT 1 FROM audit_event e
                  WHERE e.subject_type='delivery'
                    AND e.subject_id=d.delivery_id
                    AND e.action='delivery.handed_off'
                )
                AND EXISTS(
                  SELECT 1 FROM audit_event e
                  WHERE e.subject_type='delivery'
                    AND e.subject_id=d.delivery_id
                    AND e.action='delivery.sent_to_client'
                )
                AND NOT EXISTS(
                  SELECT 1 FROM signed_delivery_receipt s
                  WHERE s.delivery_receipt_id=r.delivery_receipt_id
                )
              FOR UPDATE`,
            [deliveryId]
          );

          requireThat(eligible, 'INVALID_STATE');
        }

        if (a.roleCode === 'logistics') {
          requireThat(
            await one(
              c,
              "SELECT audit_event_id FROM audit_event WHERE subject_type='delivery' AND subject_id=? AND action='delivery.handed_off' LIMIT 1",
              [deliveryId]
            ),
            'NOT_FOUND'
          );
        }

        const doc = await store(
          c,
          a,
          file,
          'deliveryReceipt',
          'delivery-documents',
          deliveryId,
          staged
        );

        await audit(
          c,
          a,
          'delivery.document_uploaded',
          'document',
          doc,
          null,
          { deliveryId }
        );

        return ok({ id: doc });
      }
    ),

    retrieveFile: ({
      fileId,
      actor,
      paymentId,
      purchaseOrderId,
      operationsInquiryId
    }) => read(db, async c => {
      requireThat(
        id(fileId) && Boolean(paymentId) !== Boolean(purchaseOrderId)
      );

      requireThat(id(paymentId ?? purchaseOrderId));

      const operationsAccess = operationsInquiryId !== undefined;

      if (operationsAccess) {
        requireThat(
          actor?.accountType === 'employee' &&
          actor?.roleCode === 'operations',
          'FORBIDDEN'
        );

        requireThat(
          id(operationsInquiryId) &&
          id(purchaseOrderId) &&
          !paymentId
        );
      }

      const a = await authorize(
        c,
        actor,
        operationsAccess
          ? ['operations']
          : paymentId
            ? ['client', 'accounting']
            : ['client', 'sales']
      );

      const join = paymentId
        ? 'JOIN proof_of_payment_file f ON f.document_id=d.document_id JOIN proof_of_payment r ON r.receipt_id=f.receipt_id JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id'
        : 'JOIN purchase_order p ON p.po_document_id=d.document_id';

      const doc = await one(
        c,
        `SELECT d.file_name originalFilename,d.mime_type mimeType,d.storage_bucket bucketName,d.storage_key objectKey,d.object_generation generation FROM document d ${join} JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id WHERE d.document_id=? AND ${paymentId ? 'r.receipt_id' : 'p.po_id'}=? AND d.storage_status='available'${a.accountType === 'client' ? ' AND i.client_id=?' : ''}${operationsAccess ? " AND i.inquiry_id=? AND i.status NOT IN ('rejected','archived')" : ''}`,
        [
          fileId,
          paymentId ?? purchaseOrderId,
          ...(a.accountType === 'client' ? [a.clientId] : []),
          ...(operationsAccess ? [operationsInquiryId] : [])
        ]
      );

      requireThat(doc, 'NOT_FOUND');

      const content = await retrieveStoredObject(objects, {
        bucketName: doc.bucketName,
        objectKey: doc.objectKey,
        generation: doc.generation
      });

      return ok({
        originalFilename: doc.originalFilename,
        mimeType: doc.mimeType,
        buffer: content.buffer
      });
    })
  };

  service.sketches = ({
    orderId,
    itemId,
    fileId,
    actor
  }, content = false) => read(db, async c => {
    requireThat(
      id(orderId) && id(itemId) && (!content || id(fileId))
    );

    const a = await authorize(c, actor, ['client', 'sales']);

    const doc = await one(
      c,
      `SELECT CAST(d.document_id AS CHAR) id,d.file_name originalFilename,d.mime_type mimeType,d.size_bytes sizeBytes,d.uploaded_at uploadedAt,d.storage_bucket bucketName,d.storage_key objectKey,d.object_generation generation FROM document d JOIN inquiry_item ii ON ii.sketch_document_id=d.document_id JOIN inquiry i ON i.inquiry_id=ii.inquiry_id WHERE i.inquiry_id=? AND ii.inquiry_item_id=? AND d.storage_status='available'${a.accountType === 'client' ? ' AND i.client_id=?' : ''}${content ? ' AND d.document_id=?' : ''}`,
      [
        orderId,
        itemId,
        ...(a.accountType === 'client' ? [a.clientId] : []),
        ...(content ? [fileId] : [])
      ]
    );

    if (!doc) return content ? fail('NOT_FOUND') : ok([]);

    if (!content) {
      return ok([{
        id: doc.id,
        originalFilename: doc.originalFilename,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        uploadedAt: doc.uploadedAt ?? null
      }]);
    }

    const obj = await retrieveStoredObject(objects, {
      bucketName: doc.bucketName,
      objectKey: doc.objectKey,
      generation: doc.generation
    });

    return ok({
      originalFilename: doc.originalFilename,
      mimeType: doc.mimeType,
      buffer: obj.buffer
    });
  });


  service.retrieveOfficialReceipt = ({
    invoiceId,
    fileId,
    actor
  }) => read(db, async c => {
    requireThat(id(invoiceId) && id(fileId));

    const a = await authorize(
      c,
      actor,
      ['client', 'accounting']
    );

    const inquiryId = await inquiryFor(
      c, 'sales_invoice', 'invoice_id', invoiceId
    );

    const inquiry = await one(
      c,
      'SELECT CAST(client_id AS CHAR) clientId FROM inquiry WHERE inquiry_id=?',
      [inquiryId]
    );

    requireThat(inquiry, 'NOT_FOUND');

    if (a.accountType === 'client') {
      requireThat(
        String(inquiry.clientId) === String(a.clientId),
        'NOT_FOUND'
      );
    }

    const invoice = await one(c,
      'SELECT status FROM sales_invoice WHERE invoice_id=?',
      [invoiceId]
    );

    requireThat(invoice?.status === 'paid', 'NOT_FOUND');

    const links = await one(c, `
      SELECT
        COUNT(*) paymentCount,
        COUNT(official_receipt_document_id) linkedCount,
        COUNT(DISTINCT official_receipt_document_id) documentCount,
        CAST(MIN(official_receipt_document_id) AS CHAR) documentId
      FROM payment_transaction
      WHERE invoice_id=?
        AND approval_status='approved'
    `, [invoiceId]);

    requireThat(
      Number(links?.paymentCount ?? 0) > 0 &&
      Number(links.documentCount) === 1 &&
      Number(links.linkedCount) === Number(links.paymentCount) &&
      String(links.documentId) === String(fileId),
      'NOT_FOUND'
    );

    const record = await one(c, `
      SELECT
        file_name originalFilename,
        mime_type mimeType,
        storage_bucket bucketName,
        storage_key objectKey,
        object_generation generation
      FROM document
      WHERE document_id=?
        AND storage_status='available'
        AND mime_type='application/pdf'
    `, [fileId]);

    requireThat(record, 'NOT_FOUND');

    requireThat(
      /^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(record.originalFilename) &&
      record.originalFilename.endsWith(
        '-' + String(invoiceId).padStart(4, '0') + '.pdf'
      ),
      'NOT_FOUND'
    );

    const saved = await retrieveStoredObject(objects, {
      bucketName: record.bucketName,
      objectKey: record.objectKey,
      generation: record.generation
    });

    requireThat(
      Buffer.isBuffer(saved?.buffer) &&
      saved.buffer.subarray(0,5).toString() === '%PDF-',
      'SERVICE_UNAVAILABLE'
    );

    return ok({
      originalFilename: record.originalFilename,
      mimeType: record.mimeType,
      buffer: saved.buffer
    });
  });

  service.retrieveDeliveryDocument = ({
    deliveryId,
    fileId,
    actor
  }) => read(db, async c => {
    requireThat(id(deliveryId) && id(fileId));

    const a = await authorize(
      c,
      actor,
      ['client', 'accounting', 'logistics', ...(operationsDeliveryRead ? ['operations'] : [])]
    );

    const operationsScope = a.roleCode === 'operations'
      ? ` AND dx.status IN ('pending','in_transit','delivered','picked_up') AND ${logisticsHandoffPredicate.replace(/\bd\./g,'dx.')} AND (dr.document_id=d.document_id OR (sr.document_id=d.document_id AND sr.received_at IS NOT NULL))`
      : '';

    const record = await one(
      c,
      `SELECT d.file_name originalFilename,d.mime_type mimeType,d.storage_bucket bucketName,d.storage_key objectKey,d.object_generation generation FROM document d JOIN delivery_receipt dr ON 1=1 LEFT JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id JOIN delivery dx ON dx.delivery_id=dr.delivery_id JOIN job_order j ON j.jo_id=dx.jo_id JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id WHERE d.document_id=? AND dx.delivery_id=? AND (dr.document_id=d.document_id OR sr.document_id=d.document_id) AND d.storage_status='available'${a.accountType === 'client' ? " AND i.client_id=? AND EXISTS(SELECT 1 FROM audit_event sent WHERE sent.subject_type='delivery' AND sent.subject_id=dx.delivery_id AND sent.action='delivery.sent_to_client')" : ''}${a.roleCode === 'logistics' ? " AND EXISTS(SELECT 1 FROM audit_event ae WHERE ae.subject_type='delivery' AND ae.subject_id=dx.delivery_id AND ae.action='delivery.handed_off')" : ''}${operationsScope}`,
      [
        fileId,
        deliveryId,
        ...(a.accountType === 'client' ? [a.clientId] : [])
      ]
    );

    requireThat(record, 'NOT_FOUND');

    let saved;
    try {
      saved = await objects.get({
        bucketName: record.bucketName,
        objectKey: record.objectKey,
        generation: record.generation
      });
    } catch (error) {
      if (error?.code === 'NOT_FOUND' || error?.code === 'ENOENT' || error?.code === 404) return fail('NOT_FOUND');
      throw error;
    }

    return ok({
      originalFilename: record.originalFilename,
      mimeType: record.mimeType,
      buffer: saved.buffer
    });
  });

  return service;
}
