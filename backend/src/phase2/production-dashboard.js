import { jobOrderReferenceSql } from './job-order-reference.js';
import { ok, read, rows } from './core.js';
import { progress } from './production-read.js';

const SQL = `
WITH metrics AS (
  SELECT
    CAST(COUNT(CASE WHEN status IN ('prepared','in_production')
      THEN 1 END) AS CHAR) activeJobs,
    CAST(COUNT(CASE WHEN status='in_production'
      THEN 1 END) AS CHAR) inProgress,
    CAST(COUNT(CASE WHEN status IN ('prepared','in_production')
      AND due_date < DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
      THEN 1 END) AS CHAR) overdue,
    CAST(COUNT(CASE WHEN status<>'cancelled'
      AND completed_at >=
        CAST(DATE_FORMAT(
          UTC_TIMESTAMP() + INTERVAL 8 HOUR,'%Y-%m-01'
        ) AS DATETIME) - INTERVAL 8 HOUR
      AND completed_at <= UTC_TIMESTAMP(3)
      THEN 1 END) AS CHAR) completedThisMonth
  FROM job_order
  WHERE archived_at IS NULL
),
preview AS (
  SELECT
    j.jo_id,
    ${jobOrderReferenceSql()} reference,
    cl.company_name clientName,
    DATE_FORMAT(j.due_date,'%Y-%m-%d') productionDueDate,
    j.status,
    (SELECT COUNT(*) FROM job_order_item ji
      WHERE ji.jo_id=j.jo_id) itemCount,
    (SELECT ji.item_name FROM job_order_item ji
      WHERE ji.jo_id=j.jo_id
      ORDER BY ji.line_no,ji.jo_item_id LIMIT 1) firstItemName,
    EXISTS(SELECT 1 FROM production_plan pp
      WHERE pp.jo_id=j.jo_id AND pp.source='rush') rush
  FROM job_order j
  JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN client cl ON cl.client_id=i.client_id
  WHERE j.archived_at IS NULL
    AND j.status IN ('prepared','in_production')
  ORDER BY rush DESC,j.due_date,j.jo_id
  LIMIT 20
)
SELECT m.*,
  CAST(p.jo_id AS CHAR) id,
  p.reference,p.clientName,p.productionDueDate,
  p.status,p.itemCount,p.firstItemName,p.rush,
  CAST(js.jo_stage_id AS CHAR) stageRowId,
  s.stage_name stageLabel,
  s.stage_order-1 stagePosition,
  js.status stageStatus
FROM metrics m
LEFT JOIN preview p ON 1=1
LEFT JOIN job_order_stage js ON js.jo_id=p.jo_id
LEFT JOIN production_stage s ON s.stage_id=js.stage_id
ORDER BY p.rush DESC,p.productionDueDate,p.jo_id,s.stage_order
`;

const RECENTLY_COMPLETED_SQL = `
WITH recent AS (
  SELECT j.jo_id,j.jo_date,j.status,j.completed_at,cl.company_name clientName
  FROM job_order j
  JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN client cl ON cl.client_id=i.client_id
  WHERE j.archived_at IS NULL
    AND j.status IN ('ready_for_dispatch','delivered')
    AND j.completed_at IS NOT NULL
    AND j.completed_at <= UTC_TIMESTAMP(3)
  ORDER BY j.completed_at DESC,j.jo_id DESC
  LIMIT 5
)
SELECT CAST(j.jo_id AS CHAR) id,
  ${jobOrderReferenceSql()} reference,j.clientName,j.status,
  DATE_FORMAT(j.completed_at,'%Y-%m-%dT%H:%i:%s.%fZ') completedAt,
  (SELECT CAST(SUM(ji.quantity) AS CHAR) FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id) quantity,
  (SELECT COUNT(*) FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id) itemCount,
  (SELECT ji.item_name FROM job_order_item ji
    WHERE ji.jo_id=j.jo_id
    ORDER BY ji.line_no,ji.jo_item_id LIMIT 1) firstItemName
FROM recent j
ORDER BY j.completed_at DESC,j.jo_id DESC
`;

function productPresentation(row) {
  const itemCount = Number(row.itemCount);
  const firstItemName = row.firstItemName ?? null;
  return {
    itemCount,
    firstItemName,
    productSummary: itemCount > 1 ? `${itemCount} product lines` : firstItemName
  };
}

export function readProductionDashboard(db) {
  return read(db, async c => {
    // One statement keeps totals and preview on the same read snapshot.
    const records = await rows(c, SQL);
    if (!records.length) throw new Error('Missing dashboard aggregate');

    const first = records[0];
    const jobs = new Map();

    for (const row of records) {
      if (row.id == null) continue;

      if (!jobs.has(row.id)) {
        jobs.set(row.id, {
          id: row.id,
          reference: row.reference,
          clientName: row.clientName,
          productionDueDate: row.productionDueDate,
          status: row.status,
          ...productPresentation(row),
          rush: Number(row.rush) === 1,
          stages: []
        });
      }

      if (row.stageRowId != null) {
        jobs.get(row.id).stages.push({
          position: row.stagePosition,
          label: row.stageLabel,
          status: row.stageStatus
        });
      }
    }

    const recentlyCompleted = await rows(c, RECENTLY_COMPLETED_SQL);
    return ok({
      activeJobs: String(first.activeJobs),
      inProgress: String(first.inProgress),
      overdue: String(first.overdue),
      completedThisMonth: String(first.completedThisMonth),
      previewLimit: 20,
      items: [...jobs.values()].map(({ stages, ...job }) => ({
        ...job,
        ...progress(stages)
      })),
      recentlyCompleted: recentlyCompleted.map(row => ({ ...row, ...productPresentation(row) }))
    });
  });
}

export function readOperationsProductionSummary(db) {
  return read(db, async c => {
    const records = await rows(c, `
      SELECT
        COUNT(CASE
          WHEN status IN ('prepared','in_production')
          THEN 1 END) activeJobs,
        COUNT(CASE
          WHEN status='in_production'
          THEN 1 END) inProgress,
        COUNT(CASE
          WHEN status IN ('prepared','in_production')
            AND due_date < DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)
          THEN 1 END) overdue,
        COUNT(CASE
          WHEN status <> 'cancelled'
            AND completed_at IS NOT NULL
            AND completed_at <= UTC_TIMESTAMP(3)
          THEN 1 END) completedJobs
      FROM job_order
      WHERE archived_at IS NULL
    `);

    if (records.length !== 1) {
      throw new Error('Missing Operations production aggregate');
    }

    const result = {};

    for (const key of [
      'activeJobs', 'inProgress', 'overdue', 'completedJobs'
    ]) {
      const value = Number(records[0][key]);

      if (records[0][key] == null ||
          !Number.isSafeInteger(value) || value < 0) {
        throw new Error('Invalid Operations production aggregate');
      }

      result[key] = value;
    }

    return ok(result);
  });
}
