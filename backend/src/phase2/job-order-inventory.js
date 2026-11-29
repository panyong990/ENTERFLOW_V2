import {
  rows, one, insert, changed,
  requireThat, decimal, format
} from './core.js';

export async function planJobOrderInventory(c, quotationId, lines) {
  const requirements = await rows(c, `
    SELECT
      CAST(qi.quotation_item_id AS CHAR) quotationItemId,
      CAST(cm.raw_material_id AS CHAR) materialId,
      CAST(cm.uom_id AS CHAR) uomId,
      cm.qty_per_filter quantityPerFilter,
      qi.quantity orderedQuantity
    FROM quotation_item qi
    LEFT JOIN cost_estimate ce
      ON ce.quotation_item_id=qi.quotation_item_id
      AND ce.estimate_id=(
        SELECT MAX(cx.estimate_id)
        FROM cost_estimate cx
        WHERE cx.quotation_item_id=qi.quotation_item_id
      )
    LEFT JOIN cost_estimate_material cm
      ON cm.estimate_id=ce.estimate_id
    WHERE qi.quotation_id=?
    ORDER BY qi.quotation_item_id,cm.raw_material_id
  `, [quotationId]);

  const expected = new Map(
    lines.map(line => [
      String(line.quotation_item_id),
      decimal(line.quotationQuantity)
    ])
  );

  requireThat(
    expected.size > 0 && expected.size === lines.length,
    'INVENTORY_UNAVAILABLE'
  );

  const covered = new Set();
  const totals = new Map();

  for (const row of requirements) {
    requireThat(
      expected.has(row.quotationItemId) &&
      row.materialId && row.uomId &&
      row.quantityPerFilter !== null,
      'INVENTORY_UNAVAILABLE'
    );

    const perFilter = decimal(row.quantityPerFilter);
    const quantity = decimal(row.orderedQuantity);

    requireThat(
      perFilter > 0n &&
      quantity > 0n &&
      quantity === expected.get(row.quotationItemId),
      'INVENTORY_UNAVAILABLE'
    );

    covered.add(row.quotationItemId);

    const existing = totals.get(row.materialId);

    requireThat(
      !existing || existing.uomId === row.uomId,
      'INVENTORY_UNAVAILABLE'
    );

    totals.set(row.materialId, {
      materialId: row.materialId,
      uomId: row.uomId,
      required: (existing?.required ?? 0n) +
        perFilter * quantity
    });
  }

  requireThat(
    covered.size === expected.size && totals.size > 0,
    'INVENTORY_UNAVAILABLE'
  );

  const plan = [];

  const ordered = [...totals.values()].sort((a, b) =>
    BigInt(a.materialId) < BigInt(b.materialId) ? -1 :
    BigInt(a.materialId) > BigInt(b.materialId) ? 1 : 0
  );

  for (const material of ordered) {
    const stock = await one(c, `
      SELECT
        CAST(material_id AS CHAR) materialId,
        CAST(uom_id AS CHAR) uomId,
        qty_in_stock quantityOnHand,
        quantity_status quantityStatus,
        is_active isActive
      FROM raw_material
      WHERE material_id=?
      FOR UPDATE
    `, [material.materialId]);

    requireThat(
      stock &&
      Number(stock.isActive) === 1 &&
      stock.quantityStatus === 'verified' &&
      stock.quantityOnHand !== null &&
      stock.uomId === material.uomId,
      'INVENTORY_UNAVAILABLE'
    );

    const before = decimal(stock.quantityOnHand);

    // Match existing availability rounding.
    const required = (material.required + 9999n) / 10000n;

    requireThat(
      required > 0n && before >= required,
      'INVENTORY_UNAVAILABLE'
    );

    plan.push({
      materialId: material.materialId,
      uomId: material.uomId,
      before: format(before),
      after: format(before - required),
      change: format(-required)
    });
  }

  return plan;
}

export async function applyJobOrderInventory(
  c, actor, joId, reference, plan
) {
  requireThat(plan.length > 0, 'INVENTORY_UNAVAILABLE');

  for (const material of plan) {
    await insert(c, `
      INSERT INTO stock_movement(
        item_type,raw_material_id,movement_reason,
        quantity_status_before,qty_before,qty_after,
        qty_change,uom_id,reference_no,jo_id,
        performed_by_user_id,operation_key
      ) VALUES (
        'raw_material',?,?,
        'verified',?,?,?,?,?,?,?,?
      )
    `, [
      material.materialId,
      'Job Order material consumption',
      material.before,
      material.after,
      material.change,
      material.uomId,
      reference,
      joId,
      actor.userId,
      'jo-consumption:' + joId + ':' + material.materialId
    ]);

    await changed(c, `
      UPDATE raw_material
      SET qty_in_stock=?
      WHERE material_id=?
        AND qty_in_stock=?
        AND quantity_status='verified'
        AND is_active=1
        AND uom_id=?
    `, [
      material.after,
      material.materialId,
      material.before,
      material.uomId
    ]);
  }
}
