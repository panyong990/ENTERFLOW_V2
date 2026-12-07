
import {
  readWorkflowInquiryRecords,
  workflowStatusIds
} from './owner-workflow-records.js';

import { ok, fail, read, rows, failure } from './core.js';

import {
  validateSalesRecordsQuery,
  presentOwnerSalesRecords
} from './owner-sales-records.js';

import {
  quotationDisplayReferences
} from './quotation-display-reference.js';

import {
  resolvePaymentPeriod
} from './owner-payments-calculation.js';

import {
  buildOwnerSalesReport
} from './owner-sales-calculation.js';

import { readOwnerInquirySummary } from './owner-inquiry-summary.js';

const MAX_SOURCE_ROWS=50000;

// Use one SQL statement to retrieve a consistent
// snapshot of all relevant Sales records.

const SALES_SOURCE_SQL=[
  "SELECT 'inquiry' kind, JSON_OBJECT(",
  "  'id',CAST(i.inquiry_id AS CHAR),",
  "  'clientId',CAST(i.client_id AS CHAR),",
  "  'clientName',c.company_name,",
  "  'status',i.status,",
  "  'createdAt',CAST(i.created_at AS CHAR)",
  ") payload",
  "FROM inquiry i",
  "LEFT JOIN client c ON c.client_id=i.client_id",

  "UNION ALL",

  "SELECT 'quotation',JSON_OBJECT(",
  "  'id',CAST(q.quotation_id AS CHAR),",
  "  'inquiryId',CAST(q.inquiry_id AS CHAR),",
  "  'revisionNumber',q.revision_no,",
  "  'storedReference',q.quotation_no,",
  "  'status',q.status,",
  "  'amount',CAST(q.total_amount AS CHAR),",
  "  'sentAt',CAST(q.sent_at AS CHAR)",
  ")",
  "FROM quotation q",

  "UNION ALL",

  "SELECT 'purchase_order',JSON_OBJECT(",
  "  'id',CAST(p.po_id AS CHAR),",
  "  'quotationId',CAST(p.quotation_id AS CHAR)",
  ")",
  "FROM purchase_order p",

  "UNION ALL",

  "SELECT 'event',JSON_OBJECT(",
  "  'id',CAST(a.audit_event_id AS CHAR),",
  "  'subjectType',a.subject_type,",
  "  'subjectId',CAST(a.subject_id AS CHAR),",
  "  'action',a.action,",
  "  'occurredAt',CAST(a.occurred_at AS CHAR),",
  "  'inquiryId',NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.after_value,'$.inquiryId')),'null'),",
  "  'quotationId',NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.after_value,'$.quotationId')),'null'),",
  "  'amount',NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.after_value,'$.totalAmount')),'null')",
  ")",
  "FROM audit_event a",
  "WHERE a.subject_type IN (",
  "  'inquiry','quotation','purchase_order'",
  ")",

  "LIMIT 50001"
].join('\n');

function requireValid(condition,message) {
  if (!condition) throw new Error(message);
}

function utc(value) {

  requireValid(
    typeof value==='string',
    'Invalid database timestamp'
  );

  const match=
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z?$/
      .exec(value);

  requireValid(
    match,
    'Invalid database timestamp format'
  );

  const result=
    match[1]+'T'+match[2]+'.'+
    (match[3]??'').padEnd(3,'0')+'Z';

  const time=Date.parse(result);

  requireValid(
    Number.isFinite(time) &&
    new Date(time).toISOString()===result,
    'Invalid database calendar timestamp'
  );

  return result;
}

function decodePayload(value) {

  if (Buffer.isBuffer(value)) {
    value=value.toString('utf8');
  }

  if (typeof value==='string') {
    value=JSON.parse(value);
  }

  requireValid(
    value &&
    typeof value==='object' &&
    !Array.isArray(value),
    'Invalid sales source payload'
  );

  return {...value};
}

export function decodeOwnerSalesRows(records) {

  requireValid(
    Array.isArray(records) &&
    records.length<=MAX_SOURCE_ROWS,
    'Sales source exceeds reporting limit'
  );

  const source={
    inquiries:[],
    quotations:[],
    purchaseOrders:[],
    events:[]
  };

  for (const record of records) {

    const row=decodePayload(record.payload);

    switch (record.kind) {

      case 'inquiry':
        row.createdAt=utc(row.createdAt);
        source.inquiries.push(row);
        break;

      case 'quotation':
        row.sentAt=row.sentAt===null
          ? null
          : utc(row.sentAt);

        source.quotations.push(row);
        break;

      case 'purchase_order':
        source.purchaseOrders.push(row);
        break;

      case 'event':
        row.occurredAt=utc(row.occurredAt);
        source.events.push(row);
        break;

      default:
        throw new Error(
          'Unknown sales source record'
        );
    }
  }

  return source;
}

export function validateOwnerSalesQuery(
  query={},
  now=new Date()
) {

  try {

    if (
      !query ||
      typeof query!=='object' ||
      Array.isArray(query) ||
      ![Object.prototype,null].includes(
        Object.getPrototypeOf(query)
      )
    ) return null;

    const descriptors=
      Object.getOwnPropertyDescriptors(query);

    if (
      !Reflect.ownKeys(descriptors).every(key=>
        typeof key==='string' &&
        ['month','months'].includes(key) &&
        Object.hasOwn(descriptors[key],'value')
      )
    ) return null;

    const latest=new Date(
      now.getTime()+8*3600000
    ).toISOString().slice(0,7);

    const month=query.month===undefined
      ? latest
      : query.month;

    const months=query.months===undefined
      ? '6'
      : query.months;

    if (
      typeof month!=='string' ||
      !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
      month>latest ||
      !['3','6','12'].includes(months)
    ) return null;

    resolvePaymentPeriod(month,now);

    return {
      month,
      months:Number(months)
    };

  } catch {
    return null;
  }
}

export async function readOwnerSalesSource(
  connection
) {

  const records=await rows(
    connection,
    SALES_SOURCE_SQL,
    []
  );

  return decodeOwnerSalesRows(records);
}


export function validateOwnerSalesRecordsQuery(
  query={},
  now=new Date()
) {

  try {

    if (
      !query ||
      typeof query!=='object' ||
      Array.isArray(query) ||
      ![Object.prototype,null].includes(
        Object.getPrototypeOf(query)
      )
    ) return null;

    const descriptors=
      Object.getOwnPropertyDescriptors(query);

    if (!Reflect.ownKeys(descriptors).every(key=>
      typeof key==='string' &&
      [
        'month','months','section',
        'page','pageSize','search'
      ].includes(key) &&
      Object.hasOwn(descriptors[key],'value')
    )) return null;

    const {
      month,
      months,
      ...recordsQuery
    }=query;

    const reporting=validateOwnerSalesQuery(
      {month,months},now
    );

    const records=validateSalesRecordsQuery(
      recordsQuery
    );

    if (!reporting || !records) {
      return null;
    }

    return {
      ...reporting,
      ...records
    };

  } catch {

    return null;
  }
}

export async function readSalesRecordsSnapshot(
  db,
  work
) {

  let connection;
  let started=false;
  let discard=false;

  try {

    connection=await db.getConnection();

    // Apply isolation to the next transaction only.
    // Do not change the pool's persistent settings.

    await connection.query(
      'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'
    );

    await connection.query(
      'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
    );

    started=true;

    const result=await work(connection);

    await connection.rollback();

    started=false;

    return result;

  } catch(error) {

    // Discard on uncertainty about transaction state.
    discard=true;

    return failure(error);

  } finally {

    if (connection && started) {

      try {
        await connection.rollback();
      } catch {
        discard=true;
      }
    }

    if (connection) {

      if (discard) {
        connection.destroy();
      } else {
        connection.release();
      }
    }
  }
}

export function createOwnerSalesService({
  db,
  clock=()=>new Date()
}) {

  return {

    workflowRecords(query={}) {
      if (
        !query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        ![Object.prototype,null].includes(
          Object.getPrototypeOf(query)
        )
      ) return Promise.resolve(fail('VALIDATION_ERROR'));

      const descriptors =
        Object.getOwnPropertyDescriptors(query);

      if (!Reflect.ownKeys(descriptors).every(key =>
        typeof key === 'string' &&
        Object.hasOwn(descriptors[key], 'value')
      )) return Promise.resolve(fail('VALIDATION_ERROR'));

      const {status, ...baseQuery} = query;

      const now = clock();
      const filters =
        validateOwnerSalesRecordsQuery(baseQuery, now);

      if (
        !filters ||
        filters.section !== 'inquiries' ||
        (status !== undefined &&
          !workflowStatusIds.includes(status))
      ) {
        return Promise.resolve(fail('VALIDATION_ERROR'));
      }

      return readSalesRecordsSnapshot(
        db, async connection => {
          const source =
            await readOwnerSalesSource(connection);

          const report = buildOwnerSalesReport({
            month: filters.month,
            months: filters.months,
            now,
            includeRecords: true,
            ...source
          });

          return ok(await readWorkflowInquiryRecords({
            connection,
            report,
            source,
            filters: {...filters, status}
          }));
        }
      );
    },

    inquirySummary(inquiryId) {
      return readSalesRecordsSnapshot(
        db, connection =>
          readOwnerInquirySummary(connection, inquiryId)
      );
    },

    records(query={}) {

      const filters=validateOwnerSalesRecordsQuery(
        query,clock()
      );

      if (!filters) {
        return Promise.resolve(
          fail('VALIDATION_ERROR')
        );
      }

      return readSalesRecordsSnapshot(
        db,async connection=>{

          const source=await readOwnerSalesSource(
            connection
          );

          const report=buildOwnerSalesReport({
            month:filters.month,
            months:filters.months,
            now:clock(),
            includeRecords:true,
            ...source
          });

          const candidates=
            report.recordCollections[filters.section];

          const aliases=new Map();

          if (filters.section!=='inquiries') {

            const inquiryIds=[
              ...new Set(
                candidates.map(row=>row.inquiryId)
              )
            ];

            // Bound the number of SQL parameters.
            // Every batch uses the same read snapshot.

            for (
              let offset=0;
              offset<inquiryIds.length;
              offset+=200
            ) {

              const batch=await quotationDisplayReferences(
                connection,{
                  inquiryIds:inquiryIds.slice(
                    offset,offset+200
                  )
                }
              );

              for (const [id,alias] of batch) {
                aliases.set(id,alias);
              }
            }
          }

          return ok(
            presentOwnerSalesRecords(
              report,filters,aliases
            )
          );
        }
      );
    },

    report(query={}) {

      const filters=validateOwnerSalesQuery(
        query,clock()
      );

      if (!filters) {
        return Promise.resolve(
          fail('VALIDATION_ERROR')
        );
      }

      return read(db,async connection=>{

        const source=
          await readOwnerSalesSource(connection);

        const report=buildOwnerSalesReport({
          ...filters,
          now:clock(),
          ...source
        });

        return ok(report);
      });
    }
  };
}
