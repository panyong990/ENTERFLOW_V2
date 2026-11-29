import { rows } from './core.js';

export async function loadJobOrderMaterials(c, jobOrderId) {
    return rows(c, `
        SELECT DISTINCT
            CAST(m.material_id AS CHAR) id,
            m.material_name name,
            m.item_code itemCode,
            u.abbreviation unit
        FROM raw_material m
        JOIN unit_of_measure u ON u.uom_id=m.uom_id
        WHERE m.is_active=1
          AND (
            EXISTS (
                SELECT 1
                FROM stock_movement sm
                WHERE sm.jo_id=?
                  AND sm.raw_material_id=m.material_id
                  AND sm.item_type='raw_material'
                  AND sm.qty_change<0
                  AND sm.operation_key=CONCAT(
                    'jo-consumption:',sm.jo_id,':',sm.raw_material_id
                  )
            )
            OR (
                NOT EXISTS (
                    SELECT 1
                    FROM stock_movement sm
                    WHERE sm.jo_id=?
                      AND sm.item_type='raw_material'
                      AND sm.operation_key=CONCAT(
                        'jo-consumption:',sm.jo_id,':',sm.raw_material_id
                      )
                )
                AND EXISTS (
                    SELECT 1
                    FROM job_order_item ji
                    JOIN cost_estimate ce
                      ON ce.quotation_item_id=ji.quotation_item_id
                      AND ce.estimate_id=(
                        SELECT MAX(cx.estimate_id)
                        FROM cost_estimate cx
                        WHERE cx.quotation_item_id=ji.quotation_item_id
                      )
                    JOIN cost_estimate_material cm
                      ON cm.estimate_id=ce.estimate_id
                    WHERE ji.jo_id=?
                      AND cm.raw_material_id=m.material_id
                      AND cm.qty_per_filter>0
                )
            )
          )
        ORDER BY m.material_name,id
    `, [jobOrderId,jobOrderId,jobOrderId]);
}
