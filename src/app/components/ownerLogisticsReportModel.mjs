
export const OWNER_LOGISTICS_METHODS=[
  "Company Vehicle","Lalamove","AP Cargo",
  "Fast Cargo","Client Pick-up"
];

const groups={
  pending:["pending"],
  inTransit:["in_transit"],
  completed:["delivered","picked_up"]
};

const fields=[
  "id","jobOrderId","jobOrderReference","client",
  "method","status","estimatedDate","dispatchDate",
  "completedDate","timeliness"
];

function requireValid(condition){
  if(!condition) throw Error("Invalid CEO Logistics report");
}

function id(value){
  return typeof value==="string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value)<=18446744073709551615n;
}

function date(value){
  if(typeof value!=="string" ||
     !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const parsed=new Date(value+"T00:00:00Z");
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0,10)===value;
}

function timestamp(value){
  return typeof value==="string" &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:[.][0-9]{1,3})?Z$/.test(value) &&
    date(value.slice(0,10)) &&
    Number.isFinite(Date.parse(value));
}

export function validateOwnerLogisticsReport(report,month){
  requireValid(report && report.month===month &&
    date(month+"-01") &&
    report.timezone==="Asia/Manila" &&
    timestamp(report.generatedAt));

  const today=new Date(
    Date.parse(report.generatedAt)+28800000
  ).toISOString().slice(0,10);

  requireValid(month<=today.slice(0,7));

  const ids=new Set();

  for(const [key,statuses] of Object.entries(groups)){
    const rows=report.records?.[key];
    const count=report.metrics?.[key];

    requireValid(Array.isArray(rows) &&
      Number.isSafeInteger(count) && count>=0 &&
      rows.length===count);

    for(const row of rows){
      requireValid(row && id(row.id) && id(row.jobOrderId) &&
        !ids.has(row.id) &&
        typeof row.jobOrderReference==="string" &&
        row.jobOrderReference.trim().length>0 &&
        typeof row.client==="string" &&
        row.client.trim().length>0 &&
        OWNER_LOGISTICS_METHODS.includes(row.method) &&
        statuses.includes(row.status));

      ids.add(row.id);

      requireValid(
        [row.estimatedDate,row.dispatchDate,row.completedDate]
          .every(value=>value===null || date(value))
      );

      requireValid(row.dispatchDate===null || row.dispatchDate<=today);

      if(key==="completed"){
        requireValid(date(row.completedDate) &&
          row.completedDate.startsWith(month+"-") &&
          row.completedDate<=today);

        const expected=row.method==="Client Pick-up"?null:
          row.estimatedDate===null?"unavailable":
          row.completedDate<=row.estimatedDate?"on_time":"late";

        requireValid(row.timeliness===expected);
      }else{
        requireValid(row.completedDate===null &&
          row.timeliness===null);
      }
    }
  }

  requireValid(Array.isArray(report.deliveryMethods) &&
    report.deliveryMethods.length===OWNER_LOGISTICS_METHODS.length);

  for(const method of OWNER_LOGISTICS_METHODS){
    const matches=report.deliveryMethods.filter(
      group=>group?.method===method
    );

    requireValid(matches.length===1);

    const group=matches[0];
    const expected=report.records.completed.filter(
      row=>row.method===method
    );

    requireValid(group.count===expected.length &&
      Array.isArray(group.records) &&
      group.records.length===expected.length);

    const expectedById=new Map(expected.map(row=>[row.id,row]));
    const seen=new Set();

    for(const row of group.records){
      const canonical=expectedById.get(row?.id);

      requireValid(canonical && !seen.has(row.id) &&
        fields.every(field=>row[field]===canonical[field]));

      seen.add(row.id);
    }
  }

  requireValid(Number.isSafeInteger(report.undatedCompleted) &&
    report.undatedCompleted>=0);

  return report;
}
