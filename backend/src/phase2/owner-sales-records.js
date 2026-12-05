import { inquiryReference } from './inquiry-reference.js';
import { purchaseOrderReference } from './purchase-order-reference.js';

import {
  quotationAliasFields
} from './quotation-display-reference.js';

const sections=[
  'inquiries',
  'quotations',
  'purchaseOrders'
];

function positiveInteger(value,fallback,max) {

  if (value===undefined) return fallback;

  if (
    typeof value!=='string' ||
    !/^[1-9]\d*$/.test(value)
  ) return null;

  const parsed=Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed<=max
      ? parsed
      : null;
}

export function validateSalesRecordsQuery(query={}) {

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
    ['section','page','pageSize','search'].includes(key) &&
    Object.hasOwn(descriptors[key],'value')
  )) return null;

  const section=query.section===undefined
    ? 'inquiries'
    : query.section;

  if (!sections.includes(section)) return null;

  const page=positiveInteger(
    query.page,1,1000000
  );

  const pageSize=positiveInteger(
    query.pageSize,15,100
  );

  if (
    page===null ||
    pageSize===null
  ) return null;

  if (
    query.search!==undefined &&
    (
      typeof query.search!=='string' ||
      query.search.length>100 ||
      !query.search.trim() ||
      !query.search.isWellFormed()
    )
  ) return null;

  return {
    section,
    page,
    pageSize,

    ...(query.search!==undefined
      ? {search:query.search.trim()}
      : {})
  };
}

function quoteReference(aliases,id,storedReference) {

  if (
    typeof storedReference!=='string' ||
    !storedReference.trim()
  ) {
    throw new Error(
      'Missing stored quotation reference'
    );
  }

  const fields=quotationAliasFields(
    aliases,id,storedReference
  );

  return {
    quotationReference:
      fields.revisionDisplayReference ??
      storedReference,

    quotationBaseReference:
      fields.displayReference ?? null
  };
}

function compareIdDescending(a,b) {

  const left=BigInt(a.id);
  const right=BigInt(b.id);

  return left>right
    ? -1
    : left<right
      ? 1
      : 0;
}

function recordTime(record,section) {

  if (section==='inquiries') {
    return record.submittedAt;
  }

  if (section==='quotations') {
    return record.sentAt;
  }

  const timestamps=[
    record.receivedInPeriod
      ? record.receivedAt : null,

    record.validatedInPeriod
      ? record.validatedAt : null,

    record.rejectedInPeriod
      ? record.rejectedAt : null
  ].filter(Boolean);

  return timestamps.sort().at(-1);
}

export function presentOwnerSalesRecords(
  report,
  filters,
  aliases=new Map()
) {

  const {
    recordCollections,
    ...summary
  }=report;

  if (!recordCollections) {
    throw new Error(
      'Verified Sales record collections required'
    );
  }

  let records=recordCollections[
    filters.section
  ].map(row=>{

    if (filters.section==='inquiries') {
      return {
        ...row,
        inquiryReference:
          inquiryReference(row.id)
      };
    }

    if (filters.section==='quotations') {

      const {
        storedReference,
        ...data
      }=row;

      return {
        ...data,
        inquiryReference:
          inquiryReference(row.inquiryId),

        ...quoteReference(
          aliases,row.id,storedReference
        )
      };
    }

    const {
      storedQuotationReference,
      ...data
    }=row;

    return {
      ...data,
      purchaseOrderReference:
        purchaseOrderReference(row.id),

      inquiryReference:
        inquiryReference(row.inquiryId),

      ...quoteReference(
        aliases,
        row.quotationId,
        storedQuotationReference
      )
    };
  });

  const unfilteredTotal=records.length;

  if (filters.search!==undefined) {

    const term=filters.search.toLowerCase();

    records=records.filter(row=>
      [
        row.clientName,
        row.inquiryReference,
        row.quotationReference,
        row.quotationBaseReference,
        row.purchaseOrderReference,
        row.currentStatus,
        row.decisionStatus
      ].some(value=>
        String(value??'')
          .toLowerCase()
          .includes(term)
      )
    );
  }

  records.sort((a,b)=>{

    const aTime=recordTime(a,filters.section);
    const bTime=recordTime(b,filters.section);

    return bTime.localeCompare(aTime) ||
      compareIdDescending(a,b);
  });

  const offset=
    (filters.page-1)*filters.pageSize;

  return {
    ...summary,

    records:{
      section:filters.section,

      ...(filters.search!==undefined
        ? {search:filters.search}
        : {}),

      total:records.length,
      unfilteredTotal,
      page:filters.page,
      pageSize:filters.pageSize,

      statusBasis:'current_status',

      items:records.slice(
        offset,
        offset+filters.pageSize
      )
    }
  };
}
