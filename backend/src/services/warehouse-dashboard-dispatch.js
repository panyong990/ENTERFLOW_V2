import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { rows } from '../phase2/core.js';

export async function loadReadyForDispatch(
  connection,
  queryRows = rows
) {
  const records = await queryRows(connection, `
    WITH eligible AS (
      SELECT
        j.jo_id,
        j.jo_no,
        j.jo_date,
        j.po_id,
        j.status,
        j.completed_at,
        COUNT(*) OVER() AS total
      FROM job_order j
      WHERE j.status = 'ready_for_dispatch'
        AND j.archived_at IS NULL
        AND (
          EXISTS (
            SELECT 1
            FROM job_order_item ji
            WHERE ji.jo_id = j.jo_id
              AND ji.quantity > COALESCE((
                SELECT SUM(di.quantity)
                FROM delivery_item di
                JOIN delivery d ON d.delivery_id = di.delivery_id
                WHERE di.jo_item_id = ji.jo_item_id
                  AND d.jo_id = j.jo_id
                  AND d.status <> 'cancelled'
              ), 0)
          )
          OR EXISTS (
            SELECT 1 FROM delivery d
            WHERE d.jo_id = j.jo_id AND d.status = 'pending'
              AND EXISTS (SELECT 1 FROM delivery_item di WHERE di.delivery_id = d.delivery_id)
              AND NOT EXISTS (
                SELECT 1 FROM waybill w
                WHERE w.delivery_id = d.delivery_id AND w.printed_at IS NOT NULL
              )
          )
        )
    ),
    preview AS (
      SELECT *
      FROM eligible
      ORDER BY completed_at DESC, jo_id DESC
      LIMIT ?
    ),
    prepared AS (
      SELECT d.jo_id, di.jo_item_id, SUM(di.quantity) AS quantity
      FROM preview p
      JOIN delivery d ON d.jo_id = p.jo_id
      JOIN delivery_item di ON di.delivery_id = d.delivery_id
      WHERE d.status <> 'cancelled' AND EXISTS (
        SELECT 1 FROM waybill w
        WHERE w.delivery_id = d.delivery_id AND w.printed_at IS NOT NULL
      )
      GROUP BY d.jo_id, di.jo_item_id
    )
    SELECT
      CAST(p.jo_id AS CHAR) AS id,
      ${jobOrderReferenceSql('p')} AS joNumber,
      p.status,
      CAST(p.total AS CHAR) AS total,
      p.completed_at AS completedAt,
      MAX(c.company_name) AS client,
      (
        SELECT first_item.item_name
        FROM job_order_item first_item
        WHERE first_item.jo_id = p.jo_id
        ORDER BY first_item.line_no, first_item.jo_item_id
        LIMIT 1
      ) AS product,
      CAST(SUM(GREATEST(CAST(ji.quantity AS DECIMAL(30,4)) - COALESCE(prepared.quantity, 0), 0)) AS CHAR) AS totalQuantity
    FROM preview p
    LEFT JOIN job_order_item ji
      ON ji.jo_id = p.jo_id
    LEFT JOIN prepared
      ON prepared.jo_id = p.jo_id AND prepared.jo_item_id = ji.jo_item_id
    LEFT JOIN purchase_order po
      ON po.po_id = p.po_id
    LEFT JOIN quotation q
      ON q.quotation_id = po.quotation_id
    LEFT JOIN inquiry i
      ON i.inquiry_id = q.inquiry_id
    LEFT JOIN client c
      ON c.client_id = i.client_id
    GROUP BY
      p.jo_id,
      p.jo_no,
      p.jo_date,
      p.status,
      p.completed_at,
      p.total
    ORDER BY p.completed_at DESC, p.jo_id DESC
  `, [5]);

  return {
    total: records.length
      ? String(records[0].total)
      : '0',

    items: records.map(({ total, ...item }) => item)
  };
}

const EVENT_TITLES = {
  generated: 'Waybill generated',
  printed: 'Waybill printed',
  'printed-record': 'Waybill printed',
  verified: 'Waybill QR verified'
};

export async function loadWaybillActivity(
  connection,
  queryRows = rows
) {
  const records = await queryRows(connection, `
    SELECT
      CAST(e.eventId AS CHAR) AS id,
      e.kind,
      e.eventDate AS date,
      e.waybillNumber,
      e.joNumber,
      CAST(e.actorId AS CHAR) AS actorId,
      employee.full_name AS actorName
    FROM (
      SELECT
        w.waybill_id AS eventId,
        'generated' AS kind,
        w.generated_at AS eventDate,
        w.waybill_no AS waybillNumber,
        ${jobOrderReferenceSql()} AS joNumber,
        w.generated_by_user_id AS actorId
      FROM waybill w
      JOIN delivery d
        ON d.delivery_id = w.delivery_id
      JOIN job_order j
        ON j.jo_id = d.jo_id

      UNION ALL

      SELECT
        a.audit_event_id AS eventId,
        CASE
          WHEN a.action = 'waybill.printed'
            THEN 'printed'
          ELSE 'verified'
        END AS kind,
        a.occurred_at AS eventDate,
        w.waybill_no AS waybillNumber,
        ${jobOrderReferenceSql()} AS joNumber,
        a.actor_user_id AS actorId
      FROM audit_event a
      JOIN waybill w
        ON w.waybill_id = a.subject_id
      JOIN delivery d
        ON d.delivery_id = w.delivery_id
      JOIN job_order j
        ON j.jo_id = d.jo_id
      WHERE a.subject_type = 'waybill'
        AND a.action IN (
          'waybill.printed',
          'waybill.scan_verified'
        )

      UNION ALL

      SELECT
        w.waybill_id AS eventId,
        'printed-record' AS kind,
        w.printed_at AS eventDate,
        w.waybill_no AS waybillNumber,
        ${jobOrderReferenceSql()} AS joNumber,
        NULL AS actorId
      FROM waybill w
      JOIN delivery d
        ON d.delivery_id = w.delivery_id
      JOIN job_order j
        ON j.jo_id = d.jo_id
      WHERE w.printed_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM audit_event a
          WHERE a.subject_type = 'waybill'
            AND a.subject_id = w.waybill_id
            AND a.action = 'waybill.printed'
        )
    ) e
    LEFT JOIN user_account employee
      ON employee.user_id = e.actorId AND e.kind = 'verified'
    ORDER BY
      e.eventDate DESC,
      e.eventId DESC,
      e.kind ASC
    LIMIT ?
  `, [6]);

  return records.map(record => ({
    id: `waybill-${record.kind}-${record.id}`,
    date: record.date,
    kind: 'dispatch',
    title: EVENT_TITLES[record.kind],
    subject: record.joNumber,
    description: record.waybillNumber,
    actorId: record.actorId,
    actorName: record.actorName ?? null
  }));
}

function timestamp(value) {
  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value !== 'string') return NaN;

  const sqlDate =
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/;

  return Date.parse(
    sqlDate.test(value)
      ? value.replace(' ', 'T') + 'Z'
      : value
  );
}

export function mergeRecentActivity(...groups) {
  return groups
    .flat()
    .map(entry => ({
      entry,
      time: timestamp(entry.date)
    }))
    .filter(({ time }) => Number.isFinite(time))
    .sort((a, b) => b.time - a.time)
    .slice(0, 6)
    .map(({ entry, time }) => ({ ...entry, date: new Date(time).toISOString() }));
}

export async function loadJOHandoverActivity(
  connection,
  queryRows = rows
) {
  const records = await queryRows(connection, `
    SELECT
      CAST(j.jo_id AS CHAR) AS id,
      ${jobOrderReferenceSql()} AS joNumber,
      j.completed_at AS date,
      (
        SELECT ji.item_name
        FROM job_order_item ji
        WHERE ji.jo_id = j.jo_id
        ORDER BY ji.line_no, ji.jo_item_id
        LIMIT 1
      ) AS product,
      (
        SELECT CAST(a.actor_user_id AS CHAR)
        FROM audit_event a
        WHERE a.subject_type = 'job_order' AND a.subject_id = j.jo_id
          AND a.action = 'production.job_order_completed'
        ORDER BY a.occurred_at DESC, a.audit_event_id DESC
        LIMIT 1
      ) AS actorId
    FROM job_order j
    WHERE j.completed_at IS NOT NULL
      AND j.archived_at IS NULL
      AND j.status <> 'cancelled'
    ORDER BY j.completed_at DESC, j.jo_id DESC
    LIMIT ?
  `, [6]);

  return records.map(record => ({
    id: `handover-${record.id}`,
    date: record.date,
    kind: 'dispatch',
    title: 'Job order handed over to Warehouse',
    subject: record.joNumber,
    description: record.product ?? null,
    actorId: record.actorId
  }));
}
