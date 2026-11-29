import {
  ok, read, rows, one, id, object, requireThat,
  transaction, authorize, lockInquiry, inquiryFor,
  insert, changed, audit, decimal, format, notifyRole
} from './core.js';

import { jobOrderReferenceSql } from './job-order-reference.js';

export function createWarehouseShortageService({db}) {
  return {
    list: actor => read(db, async c => {
      await authorize(c, actor, ['warehouse']);

      const reports = await rows(c, `
        SELECT CAST(r.report_id AS CHAR) id,
          CAST(r.jo_id AS CHAR) jobOrderId,
          ${jobOrderReferenceSql()} jobOrderReference,
          CAST(r.raw_material_id AS CHAR) materialId,
          m.material_name materialName,
          u.abbreviation unit,
          r.qty_needed quantityNeeded,
          CASE WHEN m.quantity_status='verified'
            AND m.is_active=1 THEN m.qty_in_stock ELSE NULL
          END availableQuantity,
          m.quantity_status quantityStatus,
          r.description,r.reported_at reportedAt,
          r.resolved_at resolvedAt,
          CASE
            WHEN r.status='resolved' AND r.resolved_at IS NOT NULL
              THEN 'resolved'
            WHEN sm.operation_key IS NOT NULL THEN 'supplied'
            ELSE r.status
          END status,
          sm.operation_key IS NOT NULL supplied,
          j.status jobStatus,
          j.archived_at archivedAt,
          j.completed_at completedAt
        FROM material_shortage_report r
        JOIN job_order j ON j.jo_id=r.jo_id
        JOIN raw_material m ON m.material_id=r.raw_material_id
        JOIN unit_of_measure u ON u.uom_id=m.uom_id
        LEFT JOIN stock_movement sm
          ON sm.operation_key=CONCAT('shortage-supply:',r.report_id)
        ORDER BY r.report_id DESC
      `);

      return ok({reports});
    }),

    supply: (actor, target, reportId, body) =>
      transaction(db, actor, ['warehouse'], async (c,a) => {
        requireThat(id(target) && id(reportId));
        object(body, ['confirmedSupply']);
        requireThat(body.confirmedSupply === true);

        const inquiryId = await inquiryFor(
          c,'job_order','jo_id',target
        );

        const inquiry = await lockInquiry(c,inquiryId);

        const job = await one(c,`
          SELECT status,archived_at,completed_at,
            jo_no reference
          FROM job_order WHERE jo_id=? FOR UPDATE
        `,[target]);

        requireThat(job,'NOT_FOUND');

        requireThat(
          job.archived_at == null &&
          job.completed_at == null &&
          (
            (job.status==='prepared' && inquiry.status==='jo') ||
            (job.status==='in_production' &&
              inquiry.status==='in_production')
          ),'INVALID_STATE'
        );

        const delivery = await one(c,`
          SELECT delivery_id FROM delivery
          WHERE jo_id=? AND status<>'cancelled'
          LIMIT 1 FOR UPDATE
        `,[target]);

        requireThat(!delivery,'INVALID_STATE');

        const report = await one(c,`
          SELECT CAST(raw_material_id AS CHAR) materialId,
            qty_needed quantityNeeded,status,resolved_at resolvedAt
          FROM material_shortage_report
          WHERE report_id=? AND jo_id=? FOR UPDATE
        `,[reportId,target]);

        requireThat(report,'NOT_FOUND');

        requireThat(
          report.status==='pending' &&
          report.resolvedAt == null,'INVALID_STATE'
        );

        const operationKey = 'shortage-supply:'+reportId;

        const previous = await one(c,`
          SELECT operation_key FROM stock_movement
          WHERE operation_key=? FOR UPDATE
        `,[operationKey]);

        if (previous) {
          return ok({
            id:reportId,
            status:'supplied',
            alreadySupplied:true
          });
        }

        const material = await one(c,`
          SELECT material_name materialName,
            qty_in_stock quantity,quantity_status quantityStatus,
            CAST(uom_id AS CHAR) unitId,is_active active
          FROM raw_material
          WHERE material_id=? FOR UPDATE
        `,[report.materialId]);

        requireThat(
          material && Number(material.active)===1 &&
          material.quantityStatus==='verified' &&
          material.quantity != null,
          'INVENTORY_UNAVAILABLE'
        );

        const needed = decimal(report.quantityNeeded);
        const before = decimal(material.quantity);

        requireThat(needed>0n);
        requireThat(before>=needed,'INVENTORY_UNAVAILABLE');

        const after = before-needed;

        await changed(c,`
          UPDATE raw_material SET qty_in_stock=?
          WHERE material_id=? AND qty_in_stock=?
            AND quantity_status='verified'
            AND is_active=1 AND uom_id=?
        `,[
          format(after),report.materialId,
          format(before),material.unitId
        ]);

        await insert(c,`
          INSERT INTO stock_movement(
            item_type,raw_material_id,movement_reason,
            quantity_status_before,qty_before,qty_after,
            qty_change,uom_id,reference_no,jo_id,
            performed_by_user_id,operation_key
          ) VALUES (
            'raw_material',?,'Production shortage supply',
            'verified',?,?,?,?,?,?,?,?
          )
        `,[
          report.materialId,format(before),format(after),
          format(-needed),material.unitId,
          job.reference,target,a.userId,operationKey
        ]);

        await audit(
          c,a,'material.shortage_supplied',
          'material_shortage_report',reportId,
          {status:'pending',quantity:format(before)},
          {
            status:'supplied',
            jobOrderId:target,
            materialId:report.materialId,
            suppliedQuantity:format(needed),
            remainingInventory:format(after)
          }
        );

        await notifyRole(
          c,'production','Shortage materials supplied',
          job.reference+': '+material.materialName+
          ' - '+format(needed)+
          ' supplied. Confirm physical receipt.',
          'production'
        );

        return ok({
          id:reportId,
          jobOrderId:target,
          status:'supplied',
          suppliedQuantity:format(needed),
          remainingInventory:format(after)
        });
      })
  };
}
