import {DELIVERY_METHODS,deliveryTimeliness} from "./owner-logistics-calculation.js";

const columns=[
  {label:"JO Reference",weight:1.15},
  {label:"Client",weight:1.5},
  {label:"Method",weight:1.2},
  {label:"Dispatch Date"},
  {label:"Estimated Delivery"},
  {label:"Completion Date"},
  {label:"Status"},
  {label:"Timeliness"}
];

const statuses={
  pending:"Pending",
  in_transit:"In Transit",
  delivered:"Delivered",
  picked_up:"Picked Up"
};

function requireValid(condition){
  if(!condition)
    throw Error("Invalid Logistics report data");
}

function validDate(value){
  if(typeof value!=="string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))
    return false;

  const date=new Date(value+"T00:00:00Z");

  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10)===value;
}

function validTimestamp(value){
  return typeof value==="string" &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:[.][0-9]{1,3})?Z$/.test(value) &&
    validDate(value.slice(0,10)) &&
    Number.isFinite(Date.parse(value));
}

function dateLabel(value){
  if(value==null)return "N/A";

  requireValid(validDate(value));
  return value;
}

function timeliness(value){
  requireValid(
    value===null ||
    ["on_time","late","unavailable"].includes(value)
  );

  if(value==="on_time")return "On Time";
  if(value==="late")return "Late";

  return "N/A";
}

function table(title,columns,rows){
  return {kind:"table",title,columns,rows};
}

function note(text){
  return {kind:"note",text};
}

export function buildOwnerLogisticsDocument(report){

  requireValid(
    report &&
    validDate(report.month+"-01") &&
    report.timezone==="Asia/Manila" &&
    validTimestamp(report.generatedAt) &&
    report.metrics &&
    report.records &&
    Array.isArray(report.deliveryMethods)
  );

  const today=new Date(
    Date.parse(report.generatedAt)+28800000
  ).toISOString().slice(0,10);

  requireValid(report.month<=today.slice(0,7));

  const seen=new Set();

  const groups=[
    {
      key:"completed",
      title:"Completed Shipment Records - Selected Month",
      statuses:["delivered","picked_up"]
    },
    {
      key:"pending",
      title:"Pending Shipment Records - Live",
      statuses:["pending"]
    },
    {
      key:"inTransit",
      title:"In-Transit Shipment Records - Live",
      statuses:["in_transit"]
    }
  ];

  const recordTables=groups.map(group=>{

    const records=report.records[group.key];
    const count=report.metrics[group.key];

    requireValid(
      Array.isArray(records) &&
      Number.isSafeInteger(count) &&
      count>=0 &&
      records.length===count
    );

    const rows=records.map(row=>{

      requireValid(
        typeof row.id==="string" &&
        row.id.length>0 &&
        !seen.has(row.id) &&
        typeof row.jobOrderReference==="string" &&
        row.jobOrderReference.trim().length>0 &&
        typeof row.client==="string" &&
        row.client.trim().length>0 &&
        DELIVERY_METHODS.includes(row.method) &&
        group.statuses.includes(row.status)
      );

      seen.add(row.id);

      requireValid(
        [row.estimatedDate,row.dispatchDate,row.completedDate]
          .every(value=>value===null || validDate(value))
      );

      requireValid(
        row.dispatchDate===null || row.dispatchDate<=today
      );

      if(group.key==="completed"){
        requireValid(
          validDate(row.completedDate) &&
          row.completedDate.startsWith(report.month+"-") &&
          row.completedDate<=today
        );
      }else{
        requireValid(row.completedDate===null);
      }

      requireValid(row.timeliness===deliveryTimeliness(row));

      return [
        row.jobOrderReference,
        row.client,
        row.method,
        dateLabel(row.dispatchDate),
        dateLabel(row.estimatedDate),
        dateLabel(row.completedDate),
        statuses[row.status],
        timeliness(row.timeliness)
      ];
    });

    return table(group.title,columns,rows);
  });

  requireValid(
    report.deliveryMethods.length===DELIVERY_METHODS.length
  );

  const distribution=DELIVERY_METHODS.map(method=>{

    const matches=report.deliveryMethods.filter(
      row=>row.method===method
    );

    requireValid(matches.length===1);

    const item=matches[0];

    const expected=report.records.completed.filter(
      row=>row.method===method
    );

    requireValid(
      item.count===expected.length &&
      Array.isArray(item.records) &&
      item.records.length===expected.length
    );

    const canonical=new Map(expected.map(row=>[row.id,row]));
    const ids=new Set();

    const fields=[
      "id","jobOrderId","jobOrderReference","client",
      "method","status","estimatedDate","dispatchDate",
      "completedDate","timeliness"
    ];

    for(const row of item.records){
      requireValid(row && !ids.has(row.id));

      const original=canonical.get(row.id);

      requireValid(original &&
        fields.every(field=>row[field]===original[field]));

      ids.add(row.id);
    }

    requireValid(ids.size===expected.length);

    return [method,item.count];
  });

  requireValid(
    distribution.reduce((sum,row)=>sum+row[1],0)
      ===report.metrics.completed
  );

  requireValid(
    Number.isSafeInteger(report.undatedCompleted) &&
    report.undatedCompleted>=0
  );

  const sections=[
    table(
      "Shipment Summary",
      [{label:"Metric"},{label:"Count"},{label:"Reporting Basis",weight:2}],
      [
        ["Pending Shipments",report.metrics.pending,"Live"],
        ["In Transit",report.metrics.inTransit,"Live"],
        ["Completed Shipments",report.metrics.completed,"Selected month"]
      ]
    ),

    {...table(
      "Delivery Method Distribution",
      [{label:"Delivery Method",weight:2},{label:"Completed Shipments"}],
      distribution
    ),chart:"donut"},

    ...recordTables,

    note(
      "Pending and in-transit shipments reflect current system status. "+
      "They are not historical month-end snapshots."
    ),

    note(
      "Completed shipments are assigned to the reporting month using "+
      "verified completion dates in Philippine time."
    ),

    note(
      "N/A indicates unavailable or not applicable information. "+
      "Timeliness is not assigned to unfinished shipments or client pickups."
    )
  ];

  if(report.undatedCompleted>0){
    sections.push(note(
      report.undatedCompleted+
      " completed shipment(s) across all historical records were excluded "+
      "from monthly totals because their completion dates could not be verified."
    ));
  }

  return {
    title:"Logistics Report",
    month:report.month,
    generatedAt:report.generatedAt,
    sections
  };
}
