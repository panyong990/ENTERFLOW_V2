import { ok, failure, rows } from '../phase2/core.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { logisticsHandoffPredicate } from '../phase2/logistics.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';

const validId = value =>
  typeof value === 'string' &&
  /^[1-9]\d{0,19}$/.test(value) &&
  BigInt(value) <= 18446744073709551615n;

const completedFrom = `
  FROM job_order j
  JOIN job_order_item ji ON ji.jo_id=j.jo_id
  JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN quotation_item qi
    ON qi.quotation_item_id=ji.quotation_item_id
    AND qi.quotation_id=q.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN inquiry_item ii
    ON ii.inquiry_item_id=qi.inquiry_item_id
    AND ii.inquiry_id=i.inquiry_id
`;

const eligible = `
  j.completed_at IS NOT NULL
  AND j.archived_at IS NULL
  AND j.status IN ('ready_for_dispatch','delivered')
  AND i.status NOT IN ('archived','rejected','cancelled')
`;

const normalize = value =>
  String(value ?? '').trim().toLocaleLowerCase();

function matchesProduct(a, b) {
  return String(a.clientId) === String(b.clientId) &&
    (normalize(a.enterFilPN)
      ? normalize(a.enterFilPN) === normalize(b.enterFilPN)
      : !normalize(b.enterFilPN) &&
        normalize(a.itemName) === normalize(b.itemName));
}

function units(value) {
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(String(value));
  if (!match) throw new Error('Invalid fulfillment quantity');
  return BigInt(match[1]) * 10000n +
    BigInt((match[2] ?? '').padEnd(4, '0'));
}

function display(value) {
  const whole = value / 10000n;
  const fraction = String(value % 10000n)
    .padStart(4, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export function summarizeFinishedGoods(lines) {
  const totals = {
    manufactured: 0n,
    awaitingDispatch: 0n,
    handedOffPending: 0n,
    inTransit: 0n,
    delivered: 0n
  };

  const jobs = new Map();
  const seen = new Set();

  for (const line of lines) {
    if (seen.has(String(line.id))) {
      throw new Error('Duplicate production item');
    }

    seen.add(String(line.id));

    const manufactured = units(line.manufactured);
    const handedOffPending = units(line.handedOffPending);
    const inTransit = units(line.inTransit);
    const delivered = units(line.delivered);
    const fulfilled = handedOffPending + inTransit + delivered;

    if (fulfilled > manufactured) {
      throw new Error('Fulfillment exceeds manufactured quantity');
    }

    const values = {
      manufactured,
      awaitingDispatch: manufactured - fulfilled,
      handedOffPending,
      inTransit,
      delivered
    };

    const key = String(line.jobId);
    const job = jobs.get(key) ?? {
      id: key,
      reference: line.jobReference,
      completedOn: line.completedOn,
      manufactured: 0n,
      awaitingDispatch: 0n,
      handedOffPending: 0n,
      inTransit: 0n,
      delivered: 0n
    };

    for (const name of Object.keys(totals)) {
      totals[name] += values[name];
      job[name] += values[name];
    }

    jobs.set(key, job);
  }

  const serialize = value => Object.fromEntries(
    Object.entries(value).map(([key, entry]) =>
      [key, typeof entry === 'bigint' ? display(entry) : entry]
    )
  );

  return {
    totals: serialize(totals),
    jobs: [...jobs.values()].map(serialize)
  };
}

export function createOperationsFinishedGoodsDetailService({ db, accessRole = 'operations' }) {
  return {
    async detail(actor, source, id, query = {}) {
      if (
        actor?.accountType !== 'employee' ||
        actor.roleCode !== accessRole || !['operations', 'warehouse'].includes(accessRole)
      ) {
        return { success: false, code: 'FORBIDDEN' };
      }

      if (
        !['catalog', 'completed-job'].includes(source) ||
        !validId(id) ||
        !query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        Object.keys(query).length
      ) {
        return { success: false, code: 'VALIDATION_ERROR' };
      }

      try {
        return await readWarehouseSnapshot(db, async c => {
          const products = source === 'catalog'
            ? await rows(c, `
                SELECT CAST(f.client_id AS CHAR) clientId,
                  f.enterfil_pn enterFilPN,
                  f.item_name itemName
                FROM finished_good f
                WHERE f.finished_good_id=?
                  AND f.is_active=1
              `, [id])
            : await rows(c, `
                SELECT CAST(i.client_id AS CHAR) clientId,
                  ji.enterfil_pn enterFilPN,
                  ji.item_name itemName
                ${completedFrom}
                WHERE ${eligible} AND ji.jo_item_id=?
              `, [id]);

          if (products.length !== 1) {
            return { success: false, code: 'NOT_FOUND' };
          }

          const product = products[0];

          const shipmentQuantity = statuses => `
            COALESCE((
              SELECT SUM(di.quantity)
              FROM delivery_item di
              JOIN delivery d ON d.delivery_id=di.delivery_id
              WHERE di.jo_item_id=ji.jo_item_id
                AND d.jo_id=j.jo_id
                AND d.status IN (${statuses})
                AND ${logisticsHandoffPredicate}
            ),0)
          `;

          const candidates = await rows(c, `
            SELECT
              CAST(ji.jo_item_id AS CHAR) id,
              CAST(j.jo_id AS CHAR) jobId,
              ${jobOrderReferenceSql()} jobReference,
              DATE_FORMAT(
                j.completed_at + INTERVAL 8 HOUR,
                '%Y-%m-%d'
              ) completedOn,
              CAST(i.client_id AS CHAR) clientId,
              ji.enterfil_pn enterFilPN,
              ji.item_name itemName,
              CAST(ji.quantity AS CHAR) manufactured,
              CAST(${shipmentQuantity("'pending'")} AS CHAR)
                handedOffPending,
              CAST(${shipmentQuantity("'in_transit'")} AS CHAR)
                inTransit,
              CAST(${shipmentQuantity("'delivered','picked_up'")} AS CHAR)
                delivered
            ${completedFrom}
            WHERE ${eligible} AND i.client_id=?
            ORDER BY j.completed_at DESC,j.jo_id DESC,ji.jo_item_id
          `, [product.clientId]);

          const fulfillment = summarizeFinishedGoods(
            candidates.filter(line => matchesProduct(product, line))
          );

          return ok({
            source,
            id,
            ...fulfillment
          });
        });
      } catch (error) {
        return failure(error);
      }
    }
  };
}
