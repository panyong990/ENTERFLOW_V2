import { loadJobOrderMaterials } from './production-job-materials.js';
import { notifyProductionEvent } from './production-notifications.js';
import { createProductionTransitionMethods } from './production-transitions.js';
import { readProductionDashboard } from './production-dashboard.js';
import { createProductionReadMethods } from './production-read.js';
import { ok, read, rows, one, id, text, object, requireThat, paging, transaction, lockInquiry, inquiryFor, insert, changed, audit, date, decimal, format } from './core.js';
export function createProductionJobOrdersService({
  db
}) {
  return {
    ...createProductionReadMethods(db),
    dashboard: () => readProductionDashboard(db),
    ...createProductionTransitionMethods(db),
    schedule: (actor, body) => transaction(db, actor, ['production', 'admin'], async (c, a) => {
      object(body, ['jobOrderId', 'planCode', 'quantity', 'weekStartDate', 'weekEndDate', 'rush']);
      requireThat(id(body.jobOrderId) && Number.isInteger(body.quantity) && body.quantity > 0);
      date(body.weekStartDate);
      date(body.weekEndDate);
      requireThat(body.weekEndDate >= body.weekStartDate);
      requireThat(body.rush === undefined || typeof body.rush === 'boolean');
      const inquiryId = await inquiryFor(c, 'job_order', 'jo_id', body.jobOrderId),
        i = await lockInquiry(c, inquiryId);
      const j = await one(c, 'SELECT status FROM job_order WHERE jo_id=? FOR UPDATE', [body.jobOrderId]);
      requireThat(!['completed', 'delivered', 'cancelled'].includes(j.status), 'INVALID_STATE');
      const capacity = await one(c, 'SELECT (SELECT COALESCE(SUM(quantity),0) FROM job_order_item WHERE jo_id=?) ordered,(SELECT COALESCE(SUM(planned_qty),0) FROM production_plan WHERE jo_id=?) planned', [body.jobOrderId, body.jobOrderId]);
      requireThat(BigInt(body.quantity) + BigInt(capacity.planned) <= BigInt(capacity.ordered), 'INVALID_STATE');
      const plan = await insert(c, 'INSERT INTO production_plan(plan_code,client_id,jo_id,source,planned_qty,week_start_date,week_end_date,created_by_user_id) VALUES (?,?,?,?,?,?,?,?)', [text(body.planCode, 60), i.clientId, body.jobOrderId, body.rush === true ? 'rush' : 'scheduled', body.quantity, body.weekStartDate, body.weekEndDate, a.userId]);
      await audit(c, a, 'production.scheduled', 'production_plan', plan, null, {
        jobOrderId: body.jobOrderId,
        quantity: body.quantity,
        rush: body.rush === true
      });
      return ok({
        id: plan
      });
    }),
    resolveShortage: (actor, target, reportId, body) =>
      transaction(db, actor, ['production','admin'], async (c,a) => {
        requireThat(id(target) && id(reportId));

        object(body, ['confirmedReceived','reason']);
        requireThat(body.confirmedReceived === true);

        const reason = text(body.reason,500);

        // Serialize against stage changes and shortage reporting.
        const inquiryId = await inquiryFor(
          c,'job_order','jo_id',target
        );

        const inquiry = await lockInquiry(c,inquiryId);

        const job = await one(c,`
          SELECT status,archived_at,completed_at,jo_no reference
          FROM job_order
          WHERE jo_id=? FOR UPDATE
        `,[target]);

        requireThat(job,'NOT_FOUND');

        requireThat(
          ['prepared','in_production'].includes(job.status) &&
          job.archived_at == null &&
          job.completed_at == null,
          'INVALID_STATE'
        );

        requireThat(
          (job.status === 'prepared' && inquiry.status === 'jo') ||
          (job.status === 'in_production' && inquiry.status === 'in_production'),
          'INVALID_STATE'
        );

        const delivery = await one(c,`
          SELECT delivery_id FROM delivery
          WHERE jo_id=? AND status<>'cancelled'
          LIMIT 1 FOR UPDATE
        `,[target]);

        requireThat(!delivery,'INVALID_STATE');

        const report = await one(c,`
          SELECT CAST(report_id AS CHAR) id,
            CAST(raw_material_id AS CHAR) materialId,
            qty_needed quantityNeeded,
            status,resolved_at resolvedAt
          FROM material_shortage_report
          WHERE report_id=? AND jo_id=?
          FOR UPDATE
        `,[reportId,target]);

        requireThat(report,'NOT_FOUND');

        requireThat(
          report.status === 'pending' &&
          report.resolvedAt == null,
          'INVALID_STATE'
        );

        const supplied = await one(c,`
          SELECT operation_key FROM stock_movement
          WHERE operation_key=? AND jo_id=? AND raw_material_id=?
          FOR UPDATE
        `,['shortage-supply:'+reportId,target,report.materialId]);
        requireThat(supplied,'INVALID_STATE');

        await changed(c,`
          UPDATE material_shortage_report
          SET status='resolved',resolved_at=UTC_TIMESTAMP(3)
          WHERE report_id=? AND jo_id=?
            AND status='pending' AND resolved_at IS NULL
        `,[reportId,target]);

        const remaining = await one(c,`
          SELECT COUNT(*) total
          FROM material_shortage_report
          WHERE jo_id=?
            AND NOT (status='resolved' AND resolved_at IS NOT NULL)
        `,[target]);

        const unresolvedCount = Number(remaining?.total);

        requireThat(
          Number.isSafeInteger(unresolvedCount) &&
          unresolvedCount >= 0,
          'SERVICE_UNAVAILABLE'
        );

        await audit(
          c,a,'material.shortage_resolved',
          'material_shortage_report',reportId,
          {
            jobOrderId:target,
            materialId:report.materialId,
            quantityNeeded:report.quantityNeeded,
            status:report.status
          },
          {
            jobOrderId:target,
            materialId:report.materialId,
            status:'resolved',
            confirmedReceived:true,
            unresolvedCount
          },
          reason
        );

        if (unresolvedCount === 0) {
          await notifyProductionEvent(
            c,'shortages_resolved',
            `${job.reference ?? `JO ID ${target}`}: Material shortage report ${reportId}. All material shortages resolved. Production may resume.`,
            {excludeUserId:a.userId,excludeRole:a.roleCode}
          );
        }

        return ok({
          id:reportId,
          jobOrderId:target,
          status:'resolved',
          unresolvedCount,
          paused:unresolvedCount > 0
        });
      }),

    shortage: (actor, body) => transaction(db, actor, ['production', 'admin'], async (c, a) => {
      object(body, ['jobOrderId', 'stageId', 'materialId', 'quantity', 'description']);
      requireThat(id(body.jobOrderId) && id(body.materialId));
      const inquiryId = await inquiryFor(c, 'job_order', 'jo_id', body.jobOrderId);
      const inquiry = await lockInquiry(c, inquiryId);
      const shortageJob = await one(c,
        'SELECT status,archived_at,completed_at,jo_no reference FROM job_order WHERE jo_id=? FOR UPDATE',
        [body.jobOrderId]);
      requireThat(shortageJob &&
        ['prepared','in_production'].includes(shortageJob.status) &&
        shortageJob.archived_at == null &&
        shortageJob.completed_at == null, 'INVALID_STATE');

      requireThat(
        (shortageJob.status === 'prepared' && inquiry.status === 'jo') ||
        (shortageJob.status === 'in_production' && inquiry.status === 'in_production'),
        'INVALID_STATE'
      );

      const delivery = await one(c,`
        SELECT delivery_id FROM delivery
        WHERE jo_id=? AND status<>'cancelled'
        LIMIT 1 FOR UPDATE
      `,[body.jobOrderId]);

      requireThat(!delivery,'INVALID_STATE');

      const material = await one(c,
        'SELECT material_id FROM raw_material WHERE material_id=? AND is_active=1 FOR SHARE',
        [body.materialId]);

      requireThat(material,'MATERIAL_NOT_FOUND');

      const jobMaterials = await loadJobOrderMaterials(
        c,body.jobOrderId
      );

      requireThat(
        jobMaterials.some(row => row.id === body.materialId),
        'VALIDATION_ERROR'
      );

      const needed = decimal(body.quantity);
      requireThat(needed > 0n);
      const qty = format(needed);
      if (body.stageId != null) requireThat(id(body.stageId) && (await one(c, 'SELECT jo_stage_id FROM job_order_stage WHERE jo_stage_id=? AND jo_id=?', [body.stageId, body.jobOrderId])), 'NOT_FOUND');
      const report = await insert(c, "INSERT INTO material_shortage_report(jo_id,jo_stage_id,raw_material_id,qty_needed,description,status,reported_by_user_id) VALUES (?,?,?,?,?,'pending',?)", [body.jobOrderId, body.stageId ?? null, body.materialId, qty, text(body.description), a.userId]);
      await audit(c, a, 'material.shortage_reported', 'material_shortage_report', report, null, {
        jobOrderId: body.jobOrderId,
        materialId: body.materialId,
        quantity: qty
      });
      await notifyProductionEvent(
        c,'shortage_reported',
        `${shortageJob.reference ?? `JO ID ${body.jobOrderId}`}: Material shortage report ${report}. Production is on hold.`
      );

      return ok({
        id: report
      });
    })
  };
}
