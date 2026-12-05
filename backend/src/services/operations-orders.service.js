import {readWarehouseSnapshot} from './warehouse-read-snapshot.js';
import {validateOperationsNavigation,operationsNavigationWhere} from './operations-orders-navigation.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { purchaseOrderReferenceSql } from '../phase2/purchase-order-reference.js';
import {
  quotationDisplayReferences,
  quotationAliasFields
} from '../phase2/quotation-display-reference.js';

import {
  ok, read, rows, one, requireThat, failure
} from '../phase2/core.js';

import {
  inquiryReferenceSql
} from '../phase2/inquiry-reference.js';

import {
  validateSalesOrderListQuery
} from '../validation/sales.validation.js';

const authorized = actor =>
  actor?.accountType === 'employee' &&
  actor?.roleCode === 'operations';

const denied = () => ({
  success: false,
  code: 'FORBIDDEN'
});

const readinessSql = `CASE WHEN i.status='po'
              AND (
                SELECT COUNT(*)
                FROM purchase_order cp
                JOIN quotation cq
                  ON cq.quotation_id=cp.quotation_id
                WHERE cq.inquiry_id=i.inquiry_id
              )=1
              AND NOT EXISTS (
                SELECT 1
                FROM job_order j
                JOIN purchase_order p ON p.po_id=j.po_id
                JOIN quotation sq
                  ON sq.quotation_id=p.quotation_id
                WHERE sq.inquiry_id=i.inquiry_id
              )
              AND EXISTS (
                SELECT 1
                FROM purchase_order p
                JOIN quotation sq
                  ON sq.quotation_id=p.quotation_id
                WHERE sq.inquiry_id=i.inquiry_id
                  AND sq.status='accepted'
                  AND sq.is_current=1
                  AND p.received_date IS NOT NULL
                  AND p.po_id=(
                    SELECT MAX(lp.po_id)
                    FROM purchase_order lp
                    JOIN quotation lq
                      ON lq.quotation_id=lp.quotation_id
                    WHERE lq.inquiry_id=i.inquiry_id
                  )
                  AND EXISTS (
                    SELECT 1
                    FROM audit_event ae
                    WHERE ae.subject_type='purchase_order'
                      AND ae.subject_id=p.po_id
                      AND ae.action='purchase_order.validated'
                      AND ae.occurred_at IS NOT NULL
                      AND ae.audit_event_id=(
                        SELECT MAX(le.audit_event_id)
                        FROM audit_event le
                        WHERE le.subject_type='purchase_order'
                          AND le.subject_id=p.po_id
                          AND le.action IN (
                            'purchase_order.validated',
                            'purchase_order.rejected'
                          )
                      )
                  )
                  AND EXISTS (
                    SELECT 1
                    FROM sales_invoice v
                    WHERE v.po_id=p.po_id
                  )
                  AND NOT EXISTS (
                    SELECT 1
                    FROM sales_invoice v
                    JOIN purchase_order ip
                      ON ip.po_id=v.po_id
                    JOIN quotation iq
                      ON iq.quotation_id=ip.quotation_id
                    WHERE iq.inquiry_id=i.inquiry_id
                      AND (
                        v.po_id<>p.po_id
                        OR v.status IS NULL
                        OR v.status NOT IN (
                          'issued','partially_paid','paid'
                        )
                        OR v.total_amount IS NULL
                        OR v.total_amount<=0
                        OR sq.downpayment_amount IS NULL
                        OR sq.downpayment_amount<0
                        OR NOT EXISTS (
                          SELECT 1 FROM audit_event ie
                          WHERE ie.subject_type='sales_invoice'
                            AND ie.subject_id=v.invoice_id
                            AND ie.action='invoice.issued'
                            AND ie.occurred_at IS NOT NULL
                        )
                        OR (
                          sq.downpayment_amount>0
                          AND COALESCE((
                            SELECT SUM(t.amount)
                            FROM payment_transaction t
                            WHERE t.invoice_id=v.invoice_id
                              AND t.transaction_type='DOWNPAYMENT'
                              AND t.approval_status='approved'
                          ),0)<sq.downpayment_amount
                        )
                        OR COALESCE((
                          SELECT SUM(t.amount)
                          FROM payment_transaction t
                          JOIN proof_of_payment r
                            ON r.receipt_id=t.client_receipt_id
                            AND r.invoice_id=v.invoice_id
                          WHERE t.invoice_id=v.invoice_id
                            AND t.approval_status='approved'
                            AND r.review_status='verified'
                        ),0)<
                          CASE
                            WHEN sq.downpayment_amount>0
                            THEN sq.downpayment_amount
                            ELSE v.total_amount
                          END
                      )
                  )
              )
              THEN 1 ELSE 0
            END`;

const quotationStatusSql = `(
              SELECT sq.status
              FROM quotation sq
              WHERE sq.inquiry_id=i.inquiry_id
                AND sq.is_current=1
              LIMIT 1
            )`;

const hasJobOrderSql = `EXISTS (
              SELECT 1 FROM job_order j
              JOIN purchase_order p ON p.po_id=j.po_id
              JOIN quotation sq
                ON sq.quotation_id=p.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
                AND j.archived_at IS NULL
                AND j.status<>'cancelled'
            )`;

const pendingRevisionSql = `EXISTS (
              SELECT 1
              FROM quotation_revision_request rr
              JOIN quotation sq
                ON sq.quotation_id=rr.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
                AND rr.status='pending'
            )`;

const latestPOStatusSql = `(
              SELECT COALESCE(
                (
                  SELECT CASE
                    WHEN e.action='purchase_order.validated'
                      AND e.occurred_at IS NOT NULL
                      THEN 'validated'
                    WHEN e.action='purchase_order.rejected'
                      THEN 'rejected'
                    ELSE 'pending'
                  END
                  FROM audit_event e
                  WHERE e.subject_type='purchase_order'
                    AND e.subject_id=p.po_id
                    AND e.action IN (
                      'purchase_order.validated',
                      'purchase_order.rejected'
                    )
                  ORDER BY e.audit_event_id DESC
                  LIMIT 1
                ),
                'pending'
              )
              FROM purchase_order p
              JOIN quotation sq
                ON sq.quotation_id=p.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
              ORDER BY p.po_id DESC
              LIMIT 1
            )`;

const jobOrderReferencesSql = `(
              SELECT GROUP_CONCAT(
                DISTINCT ${jobOrderReferenceSql()}
                SEPARATOR ' | '
              )
              FROM job_order j
              JOIN purchase_order p ON p.po_id=j.po_id
              JOIN quotation sq
                ON sq.quotation_id=p.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
                AND j.archived_at IS NULL
                AND j.status<>'cancelled'
            )`;

export function createOperationsOrdersService({db}) {
  return {
    async summary(actor) {
      if (!authorized(actor)) return denied();

      return read(db, async c => {
        const result = await one(c, `
          SELECT
            COALESCE(SUM(
              stageCode IN ('inquiry','quotation','po')
              AND hasJobOrder=0
            ),0) activeInquiries,

            COALESCE(SUM(
              hasJobOrder=0
              AND (
                stageCode='inquiry'
                OR (
                  stageCode='quotation'
                  AND latestQuotationStatus='draft'
                )
              )
            ),0) awaitingQuotation,

            COALESCE(SUM(
              hasJobOrder=0
              AND stageCode IN ('quotation','po')
              AND NOT (
                stageCode='quotation'
                AND COALESCE(latestQuotationStatus,'')='draft'
              )
              AND readyForJobOrder=0
            ),0) quotationSent,

            COALESCE(SUM(
              hasJobOrder=0
              AND readyForJobOrder=1
            ),0) readyForJobOrder,

            COALESCE(SUM(hasJobOrder=1),0) jobOrders

          FROM (
            SELECT
              i.inquiry_id,
              i.status stageCode,

              (
                SELECT sq.status
                FROM quotation sq
                WHERE sq.inquiry_id=i.inquiry_id
                  AND sq.is_current=1
                LIMIT 1
              ) latestQuotationStatus,

              EXISTS (
                SELECT 1
                FROM job_order j
                JOIN purchase_order p ON p.po_id=j.po_id
                JOIN quotation sq
                  ON sq.quotation_id=p.quotation_id
                WHERE sq.inquiry_id=i.inquiry_id
                  AND j.archived_at IS NULL
                  AND j.status<>'cancelled'
              ) hasJobOrder,

              ${readinessSql} readyForJobOrder

            FROM inquiry i
            WHERE i.status NOT IN (
              'rejected','archived','cancelled'
            )
          ) eligible
        `);

        return ok({
          activeInquiries: Number(result.activeInquiries),
          awaitingQuotation: Number(result.awaitingQuotation),
          quotationSent: Number(result.quotationSent),
          readyForJobOrder: Number(result.readyForJobOrder),
          jobOrders: Number(result.jobOrders)
        });
      });
    },

    async detail(actor, inquiryId) {
      if (!authorized(actor)) return denied();

      const id = String(inquiryId ?? '');

      if (!/^[1-9]\d{0,19}$/.test(id)) {
        return {
          success: false,
          code: 'VALIDATION_ERROR'
        };
      }

      return read(db, async c => {
        const inquiry = await one(c, `
          SELECT
            CAST(i.inquiry_id AS CHAR) id,
            ${inquiryReferenceSql()} reference,
            c.company_name companyName,
            i.contact_person contactPerson,
            i.status stageCode,
            i.required_by_date requestedDeliveryDate,
            i.created_at submittedAt,
            i.updated_at updatedAt
          FROM inquiry i
          JOIN client c ON c.client_id=i.client_id
          WHERE i.inquiry_id=?
            AND i.status NOT IN ('rejected','archived')
        `, [id]);

        requireThat(inquiry, 'NOT_FOUND');

        const items = await rows(c, `
          SELECT
            CAST(ii.inquiry_item_id AS CHAR) id,
            ii.line_no lineNumber,
            ft.filter_type_name filterTypeCode,
            ii.filter_name filterName,
            ii.quantity,
            ii.od1_mm od1,
            ii.od2_mm od2,
            ii.id1_mm id1,
            ii.id2_mm id2,
            ii.height_mm height,
            ii.overall_height_mm overallHeight,
            ii.filter_media media,
            ii.inner_core innerCore,
            ii.outer_core outerCore,
            ii.o_ring oring,
            ii.gasket,
            ii.filtration_rating filtrationRating,
            ii.template_specifications templateSpecifications
          FROM inquiry_item ii
          JOIN filter_type ft
            ON ft.filter_type_id=ii.filter_type_id
          WHERE ii.inquiry_id=?
          ORDER BY ii.line_no
        `, [id]);

        const quotations = await rows(c, `
          SELECT
            CAST(quotation_id AS CHAR) id,
            quotation_no reference,
            revision_no revisionNumber,
            is_current isCurrent,
            status,
            quotation_date issuedOn,
            valid_until validUntil,
            sent_at sentAt,
            time_of_delivery timeOfDelivery,
            place_of_delivery placeOfDelivery
          FROM quotation
          WHERE inquiry_id=?
          ORDER BY revision_no,quotation_id
        `, [id]);

        const aliases = quotations.length
          ? await quotationDisplayReferences(c, {
              inquiryIds: [id]
            })
          : new Map();

        const purchaseOrders = await rows(c, `
          SELECT
            CAST(p.po_id AS CHAR) id,
            ${purchaseOrderReferenceSql("p.po_id")} reference,
            CAST(p.quotation_id AS CHAR) quotationId,
            p.received_date receivedAt,
            (
              SELECT CAST(d.document_id AS CHAR)
              FROM document d
              WHERE d.document_id=p.po_document_id
                AND d.storage_status='available'
                AND d.mime_type IN (
                  'application/pdf',
                  'image/jpeg',
                  'image/png'
                )
            ) documentId,
            (
              SELECT e.action
              FROM audit_event e
              WHERE e.subject_type='purchase_order'
                AND e.subject_id=p.po_id
                AND e.action IN (
                  'purchase_order.validated',
                  'purchase_order.rejected'
                )
              ORDER BY e.audit_event_id DESC
              LIMIT 1
            ) latestDecision,
            (
              SELECT e.occurred_at
              FROM audit_event e
              WHERE e.subject_type='purchase_order'
                AND e.subject_id=p.po_id
                AND e.action IN (
                  'purchase_order.validated',
                  'purchase_order.rejected'
                )
              ORDER BY e.audit_event_id DESC
              LIMIT 1
            ) decidedAt
          FROM purchase_order p
          JOIN quotation q
            ON q.quotation_id=p.quotation_id
          WHERE q.inquiry_id=?
          ORDER BY p.po_id DESC
        `, [id]);

        const jobOrders = await rows(c, `
          SELECT
            CAST(j.jo_id AS CHAR) id,
            CAST(j.po_id AS CHAR) purchaseOrderId,
            ${jobOrderReferenceSql()} reference,
            j.status,
            j.jo_date createdOn,
            j.due_date dueDate,
            j.completed_at completedAt
          FROM job_order j
          JOIN purchase_order p ON p.po_id=j.po_id
          JOIN quotation q
            ON q.quotation_id=p.quotation_id
          WHERE q.inquiry_id=?
            AND j.archived_at IS NULL
          ORDER BY j.jo_id
        `, [id]);

        return ok({
          id: inquiry.id,
          reference: inquiry.reference,
          companyName: inquiry.companyName,
          contactPerson: inquiry.contactPerson,
          stageCode: inquiry.stageCode,
          requestedDeliveryDate:
            inquiry.requestedDeliveryDate,
          submittedAt: inquiry.submittedAt,
          updatedAt: inquiry.updatedAt,

          items: items.map(item => ({
            id: item.id,
            lineNumber: item.lineNumber,
            filterTypeCode: item.filterTypeCode,
            filterName: item.filterName,
            quantity: Number(item.quantity),
            od1: item.od1,
            od2: item.od2,
            id1: item.id1,
            id2: item.id2,
            height: item.height,
            overallHeight: item.overallHeight,
            media: item.media,
            innerCore: item.innerCore,
            outerCore: item.outerCore,
            oring: item.oring,
            gasket: item.gasket,
            filtrationRating: item.filtrationRating,
            templateSpecifications:
              item.templateSpecifications
          })),

          quotations: quotations.map(q => ({
            id: q.id,
            reference: quotationAliasFields(
              aliases, q.id, q.reference
            ).revisionDisplayReference || q.reference,
            revisionNumber: q.revisionNumber,
            isCurrent: Boolean(Number(q.isCurrent)),
            status: q.status,
            issuedOn: q.issuedOn,
            validUntil: q.validUntil,
            sentAt: q.sentAt,
            timeOfDelivery: q.timeOfDelivery,
            placeOfDelivery: q.placeOfDelivery
          })),

          purchaseOrders: purchaseOrders.map(p => ({
            id: p.id,
            reference: p.reference,
            quotationId: p.quotationId,
            receivedAt: p.receivedAt,
            documentId: p.documentId ?? null,
            status:
              p.latestDecision === 'purchase_order.validated'
                && p.decidedAt
                ? 'validated'
                : p.latestDecision === 'purchase_order.rejected'
                  ? 'rejected'
                  : 'pending',
            clearedAt:
              p.latestDecision === 'purchase_order.validated'
                ? p.decidedAt
                : null
          })),

          jobOrders: jobOrders.map(j => ({
            id: j.id,
            purchaseOrderId: j.purchaseOrderId,
            reference: j.reference,
            status: j.status,
            createdOn: j.createdOn,
            dueDate: j.dueDate,
            completedAt: j.completedAt
          }))
        });
      });
    },

    async list(actor, query = {}) {
      if (!authorized(actor)) return denied();

      const navigation=query.section!==undefined;
      const checked = navigation?validateOperationsNavigation(query):validateSalesOrderListQuery(query);
      if (!checked.success) return checked;

      const work = async c => {
        const q = checked.data;
        const where = [
          "i.status NOT IN ('rejected','archived')"
        ];
        const values = [];

        if (q.status === 'open') {
          where.push("i.status <> 'cancelled'");
        }

        if (q.status === 'archived') {
          where.push("i.status = 'cancelled'");
        }

        if (q.stage !== 'all') {
          where.push('i.status = ?');
          values.push(q.stage);
        }

        if (q.q && !navigation) {
          where.push(`(
            LOCATE(?,i.inquiry_no)>0 OR
            LOCATE(?,${inquiryReferenceSql()})>0 OR
            LOCATE(?,c.company_name)>0 OR
            EXISTS (
              SELECT 1 FROM quotation sq
              WHERE sq.inquiry_id=i.inquiry_id
                AND LOCATE(?,sq.quotation_no)>0
            ) OR
            EXISTS (
              SELECT 1 FROM purchase_order sp
              JOIN quotation sq
                ON sq.quotation_id=sp.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
                AND LOCATE(?,sp.po_no)>0
            )
          )`);

          values.push(...Array(5).fill(q.q));
        }

        if(navigation) {
          where.push("i.status <> 'cancelled'");
          const filters=operationsNavigationWhere(q,{hasJobOrder:hasJobOrderSql,quotationStatus:quotationStatusSql,ready:readinessSql,poStatus:latestPOStatusSql,pendingRevision:pendingRevisionSql});
          where.push(...filters.where);values.push(...filters.values);
          if(q.q){
            where.push(`(LOCATE(?,i.inquiry_no)>0 OR LOCATE(?,${inquiryReferenceSql()})>0 OR LOCATE(?,c.company_name)>0 OR LOCATE(?,i.contact_person)>0
              OR EXISTS(SELECT 1 FROM quotation search_q WHERE search_q.inquiry_id=i.inquiry_id AND LOCATE(?,search_q.quotation_no)>0)
              OR EXISTS(SELECT 1 FROM inquiry_item si WHERE si.inquiry_id=i.inquiry_id AND LOCATE(?,si.filter_name)>0)
              OR EXISTS(SELECT 1 FROM purchase_order sp JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id AND (LOCATE(?,sp.po_no)>0 OR LOCATE(?,${purchaseOrderReferenceSql('sp.po_id')})>0))
              OR EXISTS(SELECT 1 FROM job_order sj JOIN purchase_order sp ON sp.po_id=sj.po_id JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id AND (LOCATE(?,sj.jo_no)>0 OR LOCATE(?,${jobOrderReferenceSql('sj')})>0)))`);
            values.push(...Array(10).fill(q.q));
          }
        }

        if (q.cancellationStatus !== undefined) {
          const status = q.cancellationStatus;

          where.push(`EXISTS (
            SELECT 1 FROM cancellation_request cr
            WHERE cr.inquiry_id=i.inquiry_id
            ${status === 'all' ? '' : 'AND cr.status=?'}
          )`);

          if (status !== 'all') {
            values.push(
              status === 'declined' ? 'rejected' : status
            );
          }
        }

        const from = `
          inquiry i
          JOIN client c ON c.client_id=i.client_id
        `;

        const filter = where.join(' AND ');

        const count = await one(c, `
          SELECT COUNT(${navigation?'DISTINCT i.inquiry_id':'*'}) total
          FROM ${from}
          WHERE ${filter}
        `, values);

        const total = Number(count.total);
        requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');

        const page = Math.min(
          q.page,
          Math.max(1, Math.ceil(total / q.pageSize))
        );

        const sort = navigation && q.section==='jobs' ? `(SELECT MAX(nj.created_at) FROM job_order nj JOIN purchase_order np ON np.po_id=nj.po_id JOIN quotation nq ON nq.quotation_id=np.quotation_id WHERE nq.inquiry_id=i.inquiry_id AND nj.archived_at IS NULL AND nj.status<>'cancelled') DESC,i.inquiry_id DESC` : {
          'submitted-asc': 'i.created_at ASC,i.inquiry_id ASC',
          'submitted-desc': 'i.created_at DESC,i.inquiry_id DESC',
          'client-asc': 'c.company_name ASC,i.inquiry_id ASC',
          'client-desc': 'c.company_name DESC,i.inquiry_id DESC',
          'id-asc': 'i.inquiry_id ASC',
          'id-desc': 'i.inquiry_id DESC'
        }[q.sort];

        requireThat(sort, 'VALIDATION_ERROR');

        const items = await rows(c, `
          SELECT
            CAST(i.inquiry_id AS CHAR) id,
            ${inquiryReferenceSql()} reference,
            c.company_name companyName,
            i.contact_person contactPerson,
            i.status stageCode,
            i.required_by_date requestedDeliveryDate,
            i.created_at submittedAt,
            i.updated_at updatedAt,
            (
              SELECT COUNT(*)
              FROM inquiry_item ii
              WHERE ii.inquiry_id=i.inquiry_id
            ) itemCount,
            (
              SELECT COALESCE(SUM(ii.quantity),0)
              FROM inquiry_item ii
              WHERE ii.inquiry_id=i.inquiry_id
            ) totalQuantity,
            ${quotationStatusSql} latestQuotationStatus,
            EXISTS (
              SELECT 1 FROM cancellation_request cr
              WHERE cr.inquiry_id=i.inquiry_id
                AND cr.status='pending'
            ) pendingCancellation,
            ${hasJobOrderSql} hasJobOrder,
            ${readinessSql} readyForJobOrder,
            (
              SELECT GROUP_CONCAT(
                DISTINCT ii.filter_name SEPARATOR ' | '
              )
              FROM inquiry_item ii
              WHERE ii.inquiry_id=i.inquiry_id
            ) productNames,
            (
              SELECT GROUP_CONCAT(
                DISTINCT ${purchaseOrderReferenceSql("p.po_id")}
                SEPARATOR ' | '
              )
              FROM purchase_order p
              JOIN quotation sq
                ON sq.quotation_id=p.quotation_id
              WHERE sq.inquiry_id=i.inquiry_id
            ) purchaseOrderReferences,
            ${navigation && q.section==='jobs' ? "''" : jobOrderReferencesSql} jobOrderReferences,
            ${pendingRevisionSql} pendingRevision,
            ${latestPOStatusSql} latestPOStatus
          FROM ${from}
          WHERE ${filter}
          ORDER BY ${sort}
          LIMIT ? OFFSET ?
        `, [
          ...values,
          String(q.pageSize),
          String((page - 1) * q.pageSize)
        ]);

        if(navigation && q.section==='jobs' && items.length){
          const references=await rows(c,`SELECT CAST(sq.inquiry_id AS CHAR) inquiryId,CAST(j.jo_id AS CHAR) id,${jobOrderReferenceSql()} reference
            FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation sq ON sq.quotation_id=p.quotation_id
            WHERE sq.inquiry_id IN (${items.map(()=>'?').join(',')}) AND j.archived_at IS NULL AND j.status<>'cancelled'
            ORDER BY j.created_at DESC,j.jo_id DESC`,items.map(item=>item.id));
          for(const item of items){item.jobOrders=references.filter(row=>String(row.inquiryId)===String(item.id)).map(({id,reference})=>({id,reference}));item.jobOrderReferences=item.jobOrders.map(row=>row.reference).join(' | ');}
        }

        return ok({
          items: items.map(item => ({
            ...(navigation && q.section==='jobs'?{jobOrders:item.jobOrders??[]}:{}),
            id: item.id,
            reference: item.reference,
            companyName: item.companyName,
            contactPerson: item.contactPerson,
            requestedDeliveryDate: item.requestedDeliveryDate,
            submittedAt: item.submittedAt,
            updatedAt: item.updatedAt,
            latestQuotationStatus: item.latestQuotationStatus,
            stageCode:
              item.stageCode === 'quotation' &&
              item.latestQuotationStatus === 'draft'
                ? 'inquiry'
                : item.stageCode,
            itemCount: Number(item.itemCount),
            totalQuantity: Number(item.totalQuantity ?? 0),
            productNames: item.productNames ?? '',
            purchaseOrderReferences: item.purchaseOrderReferences ?? '',
            jobOrderReferences: item.jobOrderReferences ?? '',
            pendingRevision: Boolean(Number(item.pendingRevision)),
            latestPOStatus: item.latestPOStatus ?? null,
            pendingCancellation:
              Boolean(Number(item.pendingCancellation)),
            hasJobOrder: Boolean(Number(item.hasJobOrder)),
            readyForJobOrder: Boolean(Number(item.readyForJobOrder)),
            pipelineColumn:
              item.stageCode === 'inquiry' ||
              (item.stageCode === 'quotation' &&
               item.latestQuotationStatus === 'draft')
                ? 'inquiry'
                : ['quotation','po'].includes(item.stageCode)
                  ? Number(item.readyForJobOrder) === 1
                    ? 'ready'
                    : 'quotation'
                  : 'other'
          })),
          total,
          page,
          pageSize: q.pageSize
        });
      };
      if(!navigation)return read(db,work);
      try{return await readWarehouseSnapshot(db,work);}catch(error){return failure(error);}
    }
  };
}
