import { jobOrderReferenceSql } from './job-order-reference.js';
import {
  isGeneratedQuotationReference,
  quotationAliasFields,
  quotationDisplayReferences
} from './quotation-display-reference.js';
import { inquiryReferenceSql } from './inquiry-reference.js';
import { businessPurchaseOrderReferenceSql, purchaseOrderReferenceSql } from './purchase-order-reference.js';

import { progress } from './production-stage-policy.js';
export { progress } from './production-stage-policy.js';

import { ok, read, rows, one, id, text, object, requireThat, paging, date, failure } from './core.js';
import {productionMonitoringFilters} from './production-monitoring-filters.js';
import {readWarehouseSnapshot} from '../services/warehouse-read-snapshot.js';

const FROM = `job_order j JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN client cl ON cl.client_id=i.client_id
  LEFT JOIN delivery_method dm
    ON dm.delivery_method_id=j.delivery_method_id
  LEFT JOIN user_account preparer ON preparer.user_id=j.prepared_by_user_id
  LEFT JOIN document d ON d.document_id=p.po_document_id`;

const HEADER = `
  CAST(j.jo_id AS CHAR) id,
  ${jobOrderReferenceSql()} reference,
  j.jo_no legacyReference,
  CAST(j.po_id AS CHAR) purchaseOrderId,
  ${businessPurchaseOrderReferenceSql()} purchaseOrderReference,
  p.po_no legacyPurchaseOrderReference,
  p.received_date poReceivedAt,
  CAST(q.quotation_id AS CHAR) acceptedQuotationId,
  q.quotation_no acceptedQuotationReference,
  CAST(i.inquiry_id AS CHAR) orderId,
  CAST(i.client_id AS CHAR) clientId,
  cl.company_name clientName,
  ${inquiryReferenceSql()} inquiryReference,
  i.inquiry_no legacyInquiryReference,
  j.status,
  j.created_at createdAt,
  DATE_FORMAT(j.jo_date,'%Y-%m-%d') jobDate,
  DATE_FORMAT(j.due_date,'%Y-%m-%d') productionDueDate,
  DATE_FORMAT(i.required_by_date,'%Y-%m-%d') requestedDeliveryDate,
  CAST(j.delivery_method_id AS CHAR) deliveryMethodId,
  dm.method_name deliveryMethodLabel,
  j.completed_at completedAt,
  j.payment_terms paymentTermCode,
  CAST(j.prepared_by_user_id AS CHAR) createdBy,
  NULLIF(TRIM(preparer.full_name), '') preparedByName,
  j.po_verified poVerified,
  j.specs_verified specsVerified,
  j.terms_verified termsVerified,
  d.storage_status poDocumentStatus,
  (SELECT SUM(ji.quantity) FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id) quantity,
  (SELECT COUNT(*) FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id) itemCount,
  (SELECT ji.item_name FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id
    ORDER BY ji.line_no,ji.jo_item_id LIMIT 1) firstItemName,
  EXISTS(SELECT 1 FROM production_plan pp
    WHERE pp.jo_id=j.jo_id AND pp.source='rush') rush,
  (SELECT COUNT(*) FROM material_shortage_report ms
    WHERE ms.jo_id=j.jo_id AND ms.status='pending') pendingShortageCount,
  (SELECT COUNT(*) FROM material_shortage_report ms
    WHERE ms.jo_id=j.jo_id
    AND NOT (ms.status='resolved' AND ms.resolved_at IS NOT NULL)
  ) unresolvedShortageCount
`;

async function loadStages(c, ids) {
  if (!ids.length) return [];
  return rows(c, `
    SELECT CAST(js.jo_id AS CHAR) jobOrderId,
      CAST(js.jo_stage_id AS CHAR) id,
      CAST(js.stage_id AS CHAR) stageId,
      s.stage_name label,
      s.is_active active,
      s.stage_order-1 position,
      js.status,
      js.started_at startedAt,
      js.completed_at completedAt,
      CAST(js.marked_by_user_id AS CHAR) markedBy,
      js.reverted_count revertedCount,
      latest.action latestStageAction,
      latest.reason latestStageReason,
      latest.occurred_at latestStageOccurredAt,
      CAST(latest.performed_by_user_id AS CHAR) latestStageActor
    FROM job_order_stage js JOIN production_stage s
      ON s.stage_id=js.stage_id
    LEFT JOIN production_stage_event latest
      ON latest.stage_event_id=(
        SELECT e.stage_event_id
        FROM production_stage_event e
        WHERE e.jo_stage_id=js.jo_stage_id
        ORDER BY e.occurred_at DESC,e.stage_event_id DESC
        LIMIT 1
      )
    WHERE js.jo_id IN (${ids.map(() => '?').join(',')})
    ORDER BY js.jo_id,s.stage_order
  `, ids);
}

export function presentManualHold(job, stages) {
  const empty = {
    manualHold:false,
    manualHoldStageId:null,
    manualHoldSince:null,
    manualHoldReason:null,
    manualHoldBy:null
  };

  if (!['prepared','in_production'].includes(job.status)) {
    return empty;
  }

  const held = stages.filter(
    stage => stage.latestStageAction === 'held'
  );

  if (!held.length) return empty;

  requireThat(
    job.status === 'in_production' &&
    held.length === 1 &&
    held[0].status === 'in_progress' &&
    progress(stages).stageCoverage === 'valid' &&
    Number(held[0].position) ===
      progress(stages).currentStageCursor,
    'SERVICE_UNAVAILABLE'
  );

  const stage = held[0];

  requireThat(
    id(stage.id) &&
    id(stage.latestStageActor) &&
    stage.latestStageOccurredAt != null &&
    typeof stage.latestStageReason === 'string' &&
    stage.latestStageReason.trim().length > 0,
    'SERVICE_UNAVAILABLE'
  );

  return {
    manualHold:true,
    manualHoldStageId:stage.id,
    manualHoldSince:stage.latestStageOccurredAt,
    manualHoldReason:stage.latestStageReason,
    manualHoldBy:stage.latestStageActor
  };
}

function present(job, stages) {
  const itemCount = Number(job.itemCount);
  const { poDocumentStatus, firstItemName, ...record } = job;

  return {
    ...record,
    itemCount,
    firstItemName: firstItemName ?? null,
    filterName: itemCount === 1 ? firstItemName : null,
    productSummary: itemCount > 1
      ? `${itemCount} product lines`
      : firstItemName ?? null,
    filterTypeCode: null,
    poDocumentAvailable: poDocumentStatus === 'available',
    pendingShortageCount: Number(job.pendingShortageCount),
    paused: job.unresolvedShortageCount == null
      ? null
      : Number(job.unresolvedShortageCount) > 0,
    pauseReason: Number(job.unresolvedShortageCount) > 0
      ? 'Unresolved material shortage'
      : null,
    ...progress(stages),
    ...presentManualHold(job,stages),
    stages
  };
}

export function createProductionReadMethods(db) {
  return {
    list: async (query = {}) => {
      const monitoring=query.view!==undefined;
      let options;
      try {
        options=monitoring?productionMonitoringFilters(query):null;
        if(!monitoring)object(query, ['q', 'status', 'page', 'pageSize', 'limit', 'dueFrom', 'dueTo']);
      } catch(error) {return failure(error);}
      const work=async c => {
      const { page, pageSize, offset } = paging(monitoring?{...query,pageSize:query.pageSize??6}:query);
      const where = ['j.archived_at IS NULL'];
      const params = [];

      if (query.q) {
        const search = `%${text(query.q, 254)}%`;
        where.push(`(j.jo_no LIKE ? OR ${jobOrderReferenceSql()} LIKE ? OR i.inquiry_no LIKE ?
          OR ${inquiryReferenceSql()} LIKE ?
          OR cl.company_name LIKE ? OR p.po_no LIKE ?
          OR ${purchaseOrderReferenceSql()} LIKE ? OR ${businessPurchaseOrderReferenceSql('q.inquiry_id')} LIKE ?
          OR EXISTS(SELECT 1 FROM job_order_item ji
            WHERE ji.jo_id=j.jo_id AND ji.item_name LIKE ?))`);
        params.push(search, search, search, search, search, search, search, search, search);
      }

      if (query.status && query.status !== 'all') {
        requireThat(['jo','prepared','in_production',
          'ready_for_dispatch','delivered','cancelled'].includes(query.status));
        where.push('j.status=?');
        params.push(query.status === 'jo' ? 'prepared' : query.status);
      }

      const hasDueFrom = query.dueFrom !== undefined;
      const hasDueTo = query.dueTo !== undefined;

      if (hasDueFrom || hasDueTo) {
        requireThat(hasDueFrom && hasDueTo);

        const dueFrom = date(query.dueFrom);
        const dueTo = date(query.dueTo);

        requireThat(dueFrom <= dueTo);

        const rangeDays = (
          Date.parse(dueTo + 'T00:00:00Z') -
          Date.parse(dueFrom + 'T00:00:00Z')
        ) / 86400000;

        requireThat(rangeDays <= 366);

        where.push('j.due_date >= ? AND j.due_date <= ?');
        params.push(dueFrom, dueTo);
      }

      if(options){where.push(...options.where);params.push(...options.params);}
      const filter = where.join(' AND ');
      const from=FROM+(options?.join??'');
      const prefix=options?.prefix??'';
      const count = await one(c,
        `${prefix}SELECT COUNT(${monitoring?'DISTINCT j.jo_id':'*'}) total FROM ${from} WHERE ${filter}`, params);
      const total=Number(count.total);
      requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');
      const resultPage=monitoring?Math.min(page,Math.max(1,Math.ceil(total/pageSize))):page;

      const jobs = await rows(c,
        `${prefix}SELECT ${HEADER} FROM ${from} WHERE ${filter}
         ORDER BY ${options?.order??'rush DESC,j.due_date,j.jo_id'} LIMIT ? OFFSET ?`,
        [...params, String(pageSize), String(monitoring?(resultPage-1)*pageSize:offset)]);

      const stages = await loadStages(c, jobs.map(job => job.id));

      return ok({
        items: jobs.map(job => present(job,
          stages.filter(s => s.jobOrderId === job.id))),
        total,
        page:resultPage,
        pageSize
      });
      };
      if(!monitoring)return read(db,work);
      try {return await readWarehouseSnapshot(db,work);}catch(error){return failure(error);}
    },

    detail: target => read(db, async c => {
      requireThat(id(target));

      const job = await one(c,
        `SELECT ${HEADER} FROM ${FROM}
         WHERE j.jo_id=? AND j.archived_at IS NULL`, [target]);

      requireThat(job, 'NOT_FOUND');

      const items = await rows(c, `
        SELECT CAST(jo_item_id AS CHAR) id,
          CAST(quotation_item_id AS CHAR) quotationItemId,
          line_no lineNumber,item_name itemName,quantity,
          item_code itemCode,enterfil_pn enterFilPN,
          od1_mm od1,od2_mm od2,id1_mm id1,id2_mm id2,
          height_mm height,overall_height_mm overallHeight,
          filter_media media,inner_core innerCore,outer_core outerCore,
          end_cap endCap,o_ring oring,gasket,oem_pn oemPartNumber,
          brand,other_specs others,
          template_specifications_snapshot templateSpecifications,
          CAST(final_sketch_document_id AS CHAR) sketchDocumentId
        FROM job_order_item WHERE jo_id=? ORDER BY line_no
      `, [target]);

      const stages = await loadStages(c, [target]);

      const history = await rows(c, `
        SELECT CAST(e.stage_event_id AS CHAR) id,
          CAST(e.jo_stage_id AS CHAR) stageId,
          ps.stage_name stageLabel,ps.stage_order-1 stagePosition,
          e.action,e.reason,e.occurred_at occurredAt,
          CAST(e.performed_by_user_id AS CHAR) performedBy,
          NULLIF(TRIM(operator.full_name), '') performedByName
        FROM production_stage_event e
        LEFT JOIN user_account operator
          ON operator.user_id=e.performed_by_user_id
        JOIN job_order_stage js ON js.jo_stage_id=e.jo_stage_id
        JOIN production_stage ps ON ps.stage_id=js.stage_id
        WHERE js.jo_id=?
        ORDER BY e.occurred_at DESC,e.stage_event_id DESC
      `, [target]);

      const events = history.map(event => ({
        ...event,
        recordedAction: event.action,
        action: event.action === 'completed' ? 'done' : event.action
      }));

      const plans = await rows(c, `
        SELECT CAST(plan_id AS CHAR) id,plan_code reference,
          source,planned_qty quantity,
          week_start_date weekStartDate,week_end_date weekEndDate
        FROM production_plan WHERE jo_id=?
        ORDER BY week_start_date,plan_id
      `, [target]);

      const shortages = await rows(c, `
        SELECT CAST(r.report_id AS CHAR) id,
          CAST(r.jo_stage_id AS CHAR) stageId,
          CAST(r.raw_material_id AS CHAR) materialId,
          m.material_name materialName,u.abbreviation unit,r.qty_needed quantityNeeded,
          r.description,r.status,r.reported_at reportedAt,
          EXISTS(SELECT 1 FROM stock_movement sm
            WHERE sm.operation_key=CONCAT('shortage-supply:',r.report_id)
            AND sm.jo_id=r.jo_id
            AND sm.raw_material_id=r.raw_material_id) supplied,
          r.resolved_at resolvedAt
        FROM material_shortage_report r
        JOIN raw_material m ON m.material_id=r.raw_material_id
        JOIN unit_of_measure u ON u.uom_id=m.uom_id
        WHERE r.jo_id=? ORDER BY r.report_id
      `, [target]);

      const aliases = isGeneratedQuotationReference(
        job.acceptedQuotationReference
      ) ? await quotationDisplayReferences(c,{
        inquiryIds:[job.orderId]
      }) : new Map();

      const quotation = quotationAliasFields(
        aliases,job.acceptedQuotationId,
        job.acceptedQuotationReference
      );

      const result = present(job, stages);

      return ok({
        ...(items.length === 1 ? items[0] : {}),
        ...result,
        preparedByName: job.preparedByName ?? null,
        requestedDeliveryDate: job.requestedDeliveryDate ?? null,
        deliveryMethodLabel: job.deliveryMethodLabel ?? null,
        orderItemId: items.length === 1 ? items[0].id : null,
        items,events,productionEvents: events,plans,shortages,
        paymentTermLabel: {
          NET15: '15-Day Terms',
          NET30: '30-Day Terms'
        }[job.paymentTermCode] ?? null,
        trace: {
          acceptedQuotationId: job.acceptedQuotationId,
          acceptedQuotationReference: job.acceptedQuotationReference,
          ...(quotation.revisionDisplayReference ? {
            acceptedQuotationDisplayReference: quotation.revisionDisplayReference
          } : {}),
          purchaseOrderId: job.purchaseOrderId,
          purchaseOrderReference: job.purchaseOrderReference,
          legacyPurchaseOrderReference: job.legacyPurchaseOrderReference,
          poDocumentAvailable: result.poDocumentAvailable,
          createdBy: job.createdBy,
          createdAt: job.createdAt
        },
        purchaseOrder: {
          id: job.purchaseOrderId,
          reference: job.purchaseOrderReference,
          legacyReference: job.legacyPurchaseOrderReference,
          receivedAt: job.poReceivedAt
        }
      });
    })
  };
}
