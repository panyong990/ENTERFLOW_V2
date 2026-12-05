import { resolvePaymentPeriod } from './owner-payments-calculation.js';

const DAY=86400000;
const PHT=8*3600000;

function requireValid(condition,message) {
  if (!condition) throw new Error(message);
}

function identity(value) {
  requireValid(
    typeof value==='string' &&
    /^[1-9]\d{0,19}$/.test(value) &&
    BigInt(value)<=18446744073709551615n,
    'Invalid sales identity'
  );

  return value;
}

function instant(value) {
  requireValid(
    typeof value==='string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value),
    'Invalid sales timestamp'
  );

  const result=Date.parse(value);

  requireValid(
    Number.isFinite(result),
    'Invalid sales timestamp'
  );

  const normalized=value.includes('.')
    ? value
    : value.replace('Z','.000Z');

  requireValid(
    new Date(result).toISOString()===normalized,
    'Invalid calendar timestamp'
  );

  return result;
}

function cents(value) {
  requireValid(
    typeof value==='string' &&
    /^\d+(?:\.\d{1,2})?$/.test(value),
    'Invalid sales amount'
  );

  const [whole,fraction='']=value.split('.');

  return BigInt(whole)*100n+
    BigInt(fraction.padEnd(2,'0'));
}

function money(value) {
  return String(value/100n)+'.'+
    String(value%100n).padStart(2,'0');
}

function percentage(numerator,denominator) {
  return denominator===0
    ? null
    : Number(
        (numerator/denominator*100).toFixed(1)
      );
}

function uniqueMap(records) {
  const map=new Map();

  for (const record of records) {
    const id=identity(record.id);

    requireValid(
      !map.has(id),
      'Duplicate sales record'
    );

    map.set(id,record);
  }

  return map;
}

function shiftMonth(month,offset) {
  const date=new Date(month+'-01T00:00:00Z');

  date.setUTCMonth(
    date.getUTCMonth()+offset
  );

  return date.toISOString().slice(0,7);
}

function eventIndex(events,now) {
  const map=new Map();
  const ids=new Set();

  const supported={
    inquiry:[
      'inquiry.submitted',
      'inquiry.rejected'
    ],
    quotation:[
      'quotation.drafted',
      'quotation.sent',
      'quotation.accepted',
      'quotation.rejected'
    ],
    purchase_order:[
      'purchase_order.received',
      'purchase_order.validated',
      'purchase_order.rejected'
    ]
  };

  for (const event of events) {
    const id=identity(event.id);

    requireValid(
      !ids.has(id),
      'Duplicate sales audit event'
    );

    ids.add(id);

    identity(event.subjectId);

    requireValid(
      supported[event.subjectType]
        ?.includes(event.action),
      'Unsupported sales event'
    );

    requireValid(
      instant(event.occurredAt)<=now,
      'Future sales event'
    );

    const key=[
      event.subjectType,
      event.subjectId,
      event.action
    ].join(':');

    requireValid(
      !map.has(key),
      'Duplicate sales lifecycle event'
    );

    map.set(key,event);
  }

  return map;
}

export function buildOwnerSalesReport({
  includeRecords=false,
  month,
  months=6,
  now,
  inquiries,
  quotations,
  purchaseOrders,
  events
}) {
  requireValid(
    now instanceof Date &&
    Number.isFinite(now.getTime()),
    'Invalid reporting clock'
  );

  requireValid(
    [3,6,12].includes(months),
    'Invalid trend range'
  );

  requireValid(
    [inquiries,quotations,purchaseOrders,events]
      .every(Array.isArray),
    'Invalid sales source'
  );

  const clock=now.getTime();

  const period=resolvePaymentPeriod(month,now);

  const inquiryMap=uniqueMap(inquiries);
  const quoteMap=uniqueMap(quotations);
  const poMap=uniqueMap(purchaseOrders);

  const maps={
    inquiry:inquiryMap,
    quotation:quoteMap,
    purchase_order:poMap
  };

  const index=eventIndex(events,clock);

  function event(type,id,action) {
    return index.get(
      [type,id,action].join(':')
    )??null;
  }

  for (const row of events) {
    requireValid(
      maps[row.subjectType].has(row.subjectId),
      'Orphan sales audit event'
    );
  }

  const inquiryRows=[];

  for (const row of inquiries) {
    identity(row.clientId);

    requireValid(
      typeof row.clientName==='string' &&
      row.clientName.trim().length>0,
      'Missing inquiry client'
    );

    const created=instant(row.createdAt);

    requireValid(
      created<=clock,
      'Future inquiry creation'
    );

    const submitted=event(
      'inquiry',
      row.id,
      'inquiry.submitted'
    );

    if (submitted) {
      requireValid(
        instant(submitted.occurredAt)>=created,
        'Invalid inquiry submission sequence'
      );
    }

    inquiryRows.push({
      ...row,
      created
    });
  }

  const inquiryTimes=new Map(
    inquiryRows.map(row=>[row.id,row.created])
  );

  const quoteRows=[];

  for (const row of quotations) {

    const inquiry=inquiryMap.get(
      identity(row.inquiryId)
    );

    requireValid(
      inquiry,
      'Orphan quotation'
    );

    const sent=event(
      'quotation',
      row.id,
      'quotation.sent'
    );

    const drafted=event(
      'quotation',
      row.id,
      'quotation.drafted'
    );

    const accepted=event(
      'quotation',
      row.id,
      'quotation.accepted'
    );

    const rejected=event(
      'quotation',
      row.id,
      'quotation.rejected'
    );

    const amount=cents(row.amount);

    requireValid(
      Boolean(sent)===Boolean(row.sentAt),
      'Missing quotation sending evidence'
    );

    requireValid(
      !(accepted && rejected),
      'Conflicting quotation decisions'
    );

    if (!sent) {
      requireValid(
        !accepted && !rejected &&
        !['sent','accepted','rejected'].includes(row.status),
        'Quotation decision without sending'
      );

      continue;
    }

    const sentAt=instant(row.sentAt);
    const sentEventAt=instant(sent.occurredAt);

    requireValid(
      sentAt>=inquiryTimes.get(inquiry.id) &&
      sentAt<=sentEventAt &&
      sentEventAt<=clock,
      'Invalid quotation sending sequence'
    );

    // Directly sent quotations carry totalAmount.
    // Draft-then-send may carry the amount only
    // in the earlier draft event.

    const evidence=sent.amount??drafted?.amount;

    requireValid(
      evidence!=null &&
      cents(evidence)===amount,
      'Unverified quotation amount'
    );

    if (sent.inquiryId!=null) {
      requireValid(
        sent.inquiryId===row.inquiryId,
        'Quotation inquiry mismatch'
      );
    }

    if (drafted) {
      requireValid(
        instant(drafted.occurredAt)>=
          inquiryTimes.get(inquiry.id) &&
        instant(drafted.occurredAt)<=sentEventAt,
        'Invalid quotation draft sequence'
      );

      if (drafted.inquiryId!=null) {
        requireValid(
          drafted.inquiryId===row.inquiryId,
          'Draft inquiry mismatch'
        );
      }
    }

    const acceptedAt=accepted
      ? instant(accepted.occurredAt)
      : null;

    const rejectedAt=rejected
      ? instant(rejected.occurredAt)
      : null;

    requireValid(
      acceptedAt===null ||
      acceptedAt>=sentEventAt,
      'Invalid quotation acceptance sequence'
    );

    requireValid(
      rejectedAt===null ||
      rejectedAt>=sentEventAt,
      'Invalid quotation rejection sequence'
    );

    requireValid(
      row.status!=='accepted' || acceptedAt!==null,
      'Missing quotation acceptance evidence'
    );

    quoteRows.push({
      ...row,
      clientId:inquiry.clientId,
      clientName:inquiry.clientName,
      sent:sentAt,
      sentEventAt,
      acceptedAt,
      amountCents:amount
    });
  }

  const sentQuotes=new Map(
    quoteRows.map(row=>[row.id,row])
  );

  const poRows=[];
  const validatedInquiries=new Set();

  for (const row of purchaseOrders) {

    const quote=sentQuotes.get(
      identity(row.quotationId)
    );

    requireValid(
      quote && quote.acceptedAt!==null,
      'PO has no accepted quotation evidence'
    );

    const received=event(
      'purchase_order',
      row.id,
      'purchase_order.received'
    );

    const validated=event(
      'purchase_order',
      row.id,
      'purchase_order.validated'
    );

    const rejected=event(
      'purchase_order',
      row.id,
      'purchase_order.rejected'
    );

    requireValid(
      received,
      'Missing PO receipt evidence'
    );

    requireValid(
      !(validated && rejected),
      'Conflicting PO decisions'
    );

    for (const evidence of [
      received,validated,rejected
    ].filter(Boolean)) {

      requireValid(
        evidence.inquiryId===quote.inquiryId &&
        evidence.quotationId===quote.id,
        'PO audit relationship mismatch'
      );
    }

    const receivedAt=instant(
      received.occurredAt
    );

    requireValid(
      receivedAt>=quote.acceptedAt,
      'Invalid PO receipt sequence'
    );

    const validatedAt=validated
      ? instant(validated.occurredAt)
      : null;

    const rejectedAt=rejected
      ? instant(rejected.occurredAt)
      : null;

    requireValid(
      validatedAt===null ||
      validatedAt>=receivedAt,
      'Invalid PO validation sequence'
    );

    requireValid(
      rejectedAt===null ||
      rejectedAt>=receivedAt,
      'Invalid PO rejection sequence'
    );

    if (validatedAt!==null) {
      requireValid(
        !validatedInquiries.has(quote.inquiryId),
        'Multiple validated POs for one inquiry'
      );

      validatedInquiries.add(quote.inquiryId);
    }

    poRows.push({
      ...row,
      inquiryId:quote.inquiryId,
      clientId:quote.clientId,
      clientName:quote.clientName,
      receivedAt,
      validatedAt,
      rejectedAt,
      amountCents:quote.amountCents
    });
  }

  function within(value,bounds) {
    return value!==null &&
      value>=bounds.start &&
      value<bounds.end;
  }

  function activity(bounds) {

    const submitted=inquiryRows.filter(row=>
      within(row.created,bounds)
    );

    const sent=quoteRows.filter(row=>
      within(row.sent,bounds)
    );

    const received=poRows.filter(row=>
      within(row.receivedAt,bounds)
    );

    const confirmed=poRows.filter(row=>
      within(row.validatedAt,bounds)
    );

    const rejected=poRows.filter(row=>
      within(row.rejectedAt,bounds)
    );

    const total=confirmed.reduce(
      (sum,row)=>sum+row.amountCents,
      0n
    );

    return {
      inquiries:submitted.length,
      quotationsSent:sent.length,
      purchaseOrdersReceived:received.length,
      confirmedOrders:confirmed.length,
      purchaseOrdersRejected:rejected.length,
      confirmedOrderValue:money(total)
    };
  }

  const summary = activity(period);
  const dailySeries = [];

  for (
    let start = period.start;
    start < period.end;
    start += DAY
  ) {
    const end = Math.min(start + DAY, period.end);

    dailySeries.push({
      date: new Date(start + PHT)
        .toISOString().slice(0, 10),
      partial: end < start + DAY,
      ...activity({start, end})
    });
  }

  // Daily counts must reconcile with monthly activity.

  for (const key of [
    'inquiries',
    'quotationsSent',
    'purchaseOrdersReceived',
    'confirmedOrders',
    'purchaseOrdersRejected'
  ]) {
    requireValid(
      dailySeries.reduce(
        (total, row) => total + row[key], 0
      ) === summary[key],
      'Daily Sales count reconciliation failed: ' + key
    );
  }

  requireValid(
    dailySeries.reduce(
      (total, row) =>
        total + cents(row.confirmedOrderValue),
      0n
    ) === cents(summary.confirmedOrderValue),
    'Daily confirmed value reconciliation failed'
  );

  const members=inquiryRows.filter(row=>
    within(row.created,period)
  );

  const quoted=new Set();
  const received=new Set();
  const confirmed=new Set();

  const cohortIds=new Set(
    members.map(row=>row.id)
  );

  for (const row of quoteRows) {
    if (
      cohortIds.has(row.inquiryId) &&
      row.sent<period.end
    ) {
      quoted.add(row.inquiryId);
    }
  }

  for (const row of poRows) {

    if (
      quoted.has(row.inquiryId) &&
      row.receivedAt<period.end
    ) {
      received.add(row.inquiryId);
    }

    if (
      received.has(row.inquiryId) &&
      row.validatedAt!==null &&
      row.validatedAt<period.end
    ) {
      confirmed.add(row.inquiryId);
    }
  }

  const pipeline={
    basis:'inquiry_creation_cohort',
    inquiries:members.length,
    quoted:quoted.size,
    poReceived:received.size,
    confirmed:confirmed.size,

    inquiryToQuotation:percentage(
      quoted.size,members.length
    ),

    quotationToPO:percentage(
      received.size,quoted.size
    ),

    overallConversion:percentage(
      confirmed.size,members.length
    )
  };

  const series=[];

  for (let offset=1-months;offset<=0;offset++) {
    const selected=shiftMonth(
      period.month,offset
    );

    if (selected<'2000-01') continue;

    const bounds=resolvePaymentPeriod(
      selected,now
    );

    series.push({
      month:selected,
      monthToDate:bounds.monthToDate,
      ...activity(bounds)
    });
  }

  return {
    period:{
      month:period.month,
      monthToDate:period.monthToDate,
      startAt:new Date(period.start).toISOString(),
      endExclusiveAt:new Date(period.end).toISOString(),
      timezone:'Asia/Manila'
    },
    generatedAt:now.toISOString(),
    months,
    calculationBasis:{
      inquiry:'creation_timestamp',
      quotation:'verified_sending_timestamp',
      confirmation:'po_validation_event',
      value:'gross_validated_quotation_amount',
      pipeline:'inquiries_created_in_selected_month'
    },
    summary,
    pipeline,
    series,
    dailySeries,

    ...(includeRecords ? {
      recordCollections:{

        inquiries:inquiryRows
          .filter(row=>within(row.created,period))
          .map(row=>({
            id:row.id,
            clientId:row.clientId,
            clientName:row.clientName,
            submittedAt:new Date(row.created).toISOString(),
            currentStatus:row.status??null
          })),

        quotations:quoteRows
          .filter(row=>within(row.sent,period))
          .map(row=>({
            id:row.id,
            inquiryId:row.inquiryId,
            clientId:row.clientId,
            clientName:row.clientName,
            revisionNumber:row.revisionNumber??null,
            storedReference:row.storedReference??null,
            sentAt:new Date(row.sent).toISOString(),
            amount:money(row.amountCents),
            currentStatus:row.status??null
          })),

        purchaseOrders:poRows
          .filter(row=>
            within(row.receivedAt,period) ||
            within(row.validatedAt,period) ||
            within(row.rejectedAt,period)
          )
          .map(row=>({
            id:row.id,
            quotationId:row.quotationId,
            inquiryId:row.inquiryId,
            clientId:row.clientId,
            clientName:row.clientName,

            storedQuotationReference:
              sentQuotes.get(row.quotationId)
                .storedReference??null,

            receivedAt:
              new Date(row.receivedAt).toISOString(),

            validatedAt:row.validatedAt===null
              ? null
              : new Date(row.validatedAt).toISOString(),

            rejectedAt:row.rejectedAt===null
              ? null
              : new Date(row.rejectedAt).toISOString(),

            receivedInPeriod:
              within(row.receivedAt,period),

            validatedInPeriod:
              within(row.validatedAt,period),

            rejectedInPeriod:
              within(row.rejectedAt,period),

            amount:money(row.amountCents),

            decisionStatus:row.validatedAt!==null
              ? 'validated'
              : row.rejectedAt!==null
                ? 'rejected'
                : 'pending',

            currentStatus:row.status??null
          }))
      }
    } : {})
  };
}
