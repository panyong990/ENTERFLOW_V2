import { ok, failure, rows, one, object, paging, text, decimal, format } from '../phase2/core.js';
import { logisticsHandoffPredicate } from '../phase2/logistics.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { progress } from '../phase2/production-stage-policy.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { canReadLogisticsSummary } from './logistics-summary-policy.js';

const PREVIEW = 20;
const DELIVERY_FROM = `delivery d JOIN job_order j ON j.jo_id=d.jo_id
  JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id JOIN client c ON c.client_id=i.client_id
  JOIN delivery_method dm ON dm.delivery_method_id=d.delivery_method_id`;
const JOB_FROM = `job_order j JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN client c ON c.client_id=i.client_id`;
const ACTIVE_JOBS = `j.archived_at IS NULL AND (
  j.status IN ('prepared','in_production')
  OR (
    j.status = 'ready_for_dispatch'
    AND EXISTS (
      SELECT 1 FROM job_order_item pending_item
      WHERE pending_item.jo_id = j.jo_id
        AND pending_item.quantity > COALESCE((
          SELECT SUM(fulfilled_item.quantity)
          FROM delivery_item fulfilled_item
          JOIN delivery d ON d.delivery_id = fulfilled_item.delivery_id
          WHERE d.jo_id = j.jo_id
            AND fulfilled_item.jo_item_id = pending_item.jo_item_id
            AND d.status IN ('pending','in_transit','delivered','picked_up')
            AND ${logisticsHandoffPredicate}
        ), 0)
    )
  )
)`;

export function assembleShipmentCounts(groups) {
  let active = 0n, transit = 0n, delivered = 0n;
  const methods = new Map();
  for (const row of groups) {
    if (!['pending','in_transit','delivered','picked_up'].includes(row.status)) continue;
    const count = BigInt(row.total);
    if (count < 0n) throw Error('Invalid count');
    if (['pending','in_transit'].includes(row.status)) active += count;
    if (row.status === 'in_transit') transit += count;
    if (['delivered','picked_up'].includes(row.status)) delivered += count;
    const key = String(row.methodId);
    const method = methods.get(key) ?? { id: key, label: row.methodLabel, count: 0n };
    method.count += count;
    methods.set(key, method);
  }
  return { metrics: { activeDeliveries: String(active), inTransit: String(transit), delivered: String(delivered) },
    deliveryMethods: [...methods.values()].map(m => ({ ...m, count: String(m.count) })) };
}

export function attachShipmentItems(shipments, lines) {
  const grouped = new Map();
  for (const line of lines) {
    const key = String(line.deliveryId);
    const group = grouped.get(key) ?? { seen: new Set(), names: [], quantity: 0n, valid: true };
    if (!group.seen.has(String(line.id))) {
      group.seen.add(String(line.id));
      if (line.ownedItemId == null) group.valid = false;
      else {
        group.names.push(line.itemName);
        group.quantity += decimal(line.quantity, 4);
      }
    }
    grouped.set(key, group);
  }
  return shipments.map(row => {
    const group = grouped.get(String(row.id));
    const valid = group?.valid && group.seen.size > 0;
    return { ...row, itemSummary: valid ? `${group.names[0]}${group.names.length > 1 ? ` +${group.names.length - 1} more` : ''}` : null,
      quantity: valid ? format(group.quantity, 4).replace(/\.?0+$/, '') : null };
  });
}

export function presentLogisticsJobs(jobs, stages) {
  const byJob = new Map();
  for (const stage of stages) {
    const group = byJob.get(String(stage.jobOrderId)) ?? [];
    group.push(stage); byJob.set(String(stage.jobOrderId), group);
  }
  // Allowlist: do not return raw headers, status codes, stage events or financials.
  return jobs.map(job => {
    const state = progress(byJob.get(String(job.id)) ?? []);
    const count = Number(job.itemCount);
    return { id: String(job.id), reference: job.reference, client: job.client,
      itemSummary: count > 1 ? `${job.firstItemName} +${count - 1} more` : job.firstItemName ?? null,
      currentStage: job.jobStatus === 'ready_for_dispatch'
        ? 'In Warehouse'
        : job.jobStatus === 'prepared'
          ? 'Prepared'
          : job.jobStatus === 'in_production'
            ? (state.stageCoverage === 'valid' && state.currentStageLabel === 'Quality / Product Inspection'
                ? 'Quality Inspection' : 'In Production')
            : null,
      dueOn: job.dueOn ?? null };
  });
}

export function logisticsJobsQuery(query = {}) {
  object(query, ['q', 'page', 'pageSize']);
  const q = query.q == null ? '' : text(query.q, 200, false).trim();
  return { q, ...paging({ page: query.page ?? 1, pageSize: query.pageSize ?? 20 }) };
}

async function loadJobs(c, filters) {
  const params = [];
  let where = ACTIVE_JOBS;
  if (filters.q) {
    where += ` AND (${jobOrderReferenceSql()} LIKE ? OR j.jo_no LIKE ? OR c.company_name LIKE ?
      OR EXISTS(SELECT 1 FROM job_order_item search_item WHERE search_item.jo_id=j.jo_id AND search_item.item_name LIKE ?))`;
    params.push(...Array(4).fill(`%${filters.q}%`));
  }
  const count = await one(c, `SELECT COUNT(DISTINCT j.jo_id) total FROM ${JOB_FROM} WHERE ${where}`, params);
  const jobs = await rows(c, `SELECT CAST(j.jo_id AS CHAR) id,${jobOrderReferenceSql()} reference,
    c.company_name client, j.status jobStatus, DATE_FORMAT(j.due_date,'%Y-%m-%d') dueOn,
    (SELECT COUNT(*) FROM job_order_item ji WHERE ji.jo_id=j.jo_id) itemCount,
    (SELECT ji.item_name FROM job_order_item ji WHERE ji.jo_id=j.jo_id ORDER BY ji.line_no,ji.jo_item_id LIMIT 1) firstItemName
    FROM ${JOB_FROM} WHERE ${where} ORDER BY j.due_date IS NULL,j.due_date,j.jo_id LIMIT ? OFFSET ?`,
    [...params, String(filters.pageSize), String(filters.offset)]);
  const stages = jobs.length ? await rows(c, `SELECT CAST(js.jo_id AS CHAR) jobOrderId,
    ps.stage_name label,ps.stage_order-1 position,js.status
    FROM job_order_stage js JOIN production_stage ps ON ps.stage_id=js.stage_id
    WHERE js.jo_id IN (${jobs.map(() => '?').join(',')}) ORDER BY js.jo_id,ps.stage_order`, jobs.map(j => j.id)) : [];
  return { items: presentLogisticsJobs(jobs, stages), total: String(count.total), page: filters.page, pageSize: filters.pageSize };
}

export function createLogisticsDashboardService({ db, permissionChecker, now = () => new Date() }) {
  const run = async (actor, resource, work, validate = () => undefined) => {
    if (!canReadLogisticsSummary(actor, resource, permissionChecker)) return { success: false, code: 'FORBIDDEN' };
    try { const filters = validate(); return await readWarehouseSnapshot(db, async c => ok(await work(c, filters))); }
    catch (error) { return failure(error); }
  };
  return {
    dashboard: (actor, query = {}) => run(actor, 'logistics-dashboard', async c => {
      const groups = await rows(c, `SELECT CAST(d.delivery_method_id AS CHAR) methodId,
        dm.method_name methodLabel,d.status,COUNT(DISTINCT d.delivery_id) total FROM ${DELIVERY_FROM}
        WHERE ${logisticsHandoffPredicate} AND d.status IN ('pending','in_transit','delivered','picked_up')
        GROUP BY d.delivery_method_id,dm.method_name,d.status ORDER BY dm.method_name,d.delivery_method_id,d.status`);
      const result = assembleShipmentCounts(groups);
      const shipments = await rows(c, `SELECT CAST(d.delivery_id AS CHAR) id,${jobOrderReferenceSql()} jobReference,
        c.company_name client,dm.method_name method,d.status FROM ${DELIVERY_FROM}
        WHERE ${logisticsHandoffPredicate} AND d.status IN ('pending','in_transit')
        ORDER BY d.created_at DESC,d.delivery_id DESC LIMIT ?`, [String(PREVIEW)]);
      const lines = shipments.length ? await rows(c, `SELECT CAST(di.delivery_item_id AS CHAR) id,
        CAST(di.delivery_id AS CHAR) deliveryId,CAST(ji.jo_item_id AS CHAR) ownedItemId,
        ji.item_name itemName,CAST(di.quantity AS CHAR) quantity
        FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id
        LEFT JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id
        WHERE di.delivery_id IN (${shipments.map(() => '?').join(',')}) ORDER BY di.delivery_id,ji.line_no,di.delivery_item_id`, shipments.map(s => s.id)) : [];
      const jobs = await loadJobs(c, logisticsJobsQuery());
      return { ...result, metrics: { ...result.metrics, activeJobs: jobs.total },
        activeDeliveries: attachShipmentItems(shipments, lines), activeJobs: jobs.items,
        previews: { deliveryLimit: PREVIEW, jobsLimit: PREVIEW }, asOf: now().toISOString() };
    }, () => object(query, [])),
    activeJobs: (actor, query = {}) => run(actor, 'logistics-active-job-summaries', (c, filters) => loadJobs(c, filters), () => logisticsJobsQuery(query))
  };
}
