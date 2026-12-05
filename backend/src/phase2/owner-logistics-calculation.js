export const DELIVERY_METHODS=[
  "Company Vehicle",
  "Lalamove",
  "AP Cargo",
  "Fast Cargo",
  "Client Pick-up"
];

function validDate(value){
  if(typeof value!=="string" ||
     !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))return false;

  const date=new Date(value+"T00:00:00Z");

  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10)===value;
}

function isCompleted(status){
  return ["delivered","picked_up"].includes(status);
}

export function deliveryTimeliness(row){
  if(!isCompleted(row.status))return null;
  if(row.method==="Client Pick-up")return null;

  if(!validDate(row.estimatedDate) ||
     !validDate(row.completedDate))return "unavailable";

  return row.completedDate<=row.estimatedDate
    ?"on_time"
    :"late";
}

export function buildLogisticsReport(month,rows,today){
  if(!validDate(month+"-01") ||
     !validDate(today))throw Error("Invalid reporting period");

  const pending=[];
  const inTransit=[];
  const completed=[];
  const seen=new Set();
  let undatedCompleted=0;

  for(const row of rows){
    const id=String(row.id);

    if(row.id==null || seen.has(id))
      throw Error("Invalid or duplicate shipment");

    seen.add(id);

    if(!row.handoffEligible ||
       row.status==="cancelled")continue;

    if(!DELIVERY_METHODS.includes(row.method))
      throw Error("Unknown delivery method");

    const record={
      ...row,
      id,
      timeliness:deliveryTimeliness(row)
    };

    if(row.status==="pending"){
      pending.push(record);
    }else if(row.status==="in_transit"){
      inTransit.push(record);
    }else if(isCompleted(row.status)){
      if(!validDate(row.completedDate)){
        undatedCompleted++;
        continue;
      }

      if(row.completedDate.startsWith(month+"-") &&
         row.completedDate<=today){
        completed.push(record);
      }
    }else{
      throw Error("Unknown shipment status");
    }
  }

  const deliveryMethods=DELIVERY_METHODS.map(method=>{
    const records=completed.filter(row=>row.method===method);

    return {
      method,
      count:records.length,
      records
    };
  });

  return {
    month,
    metrics:{
      pending:pending.length,
      inTransit:inTransit.length,
      completed:completed.length
    },
    records:{pending,inTransit,completed},
    deliveryMethods,
    undatedCompleted
  };
}
