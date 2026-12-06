import {manilaToday} from "./productionCalendarModel.mjs";

function validDay(value){
  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;

  const date=new Date(value+"T00:00:00Z");

  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10)===value;
}

export function productionTimeliness(job,category){
  if(category!=="completed"){
    return {completedDate:null,status:"not_completed"};
  }

  const value=job.completedAt;

  const validTimestamp=typeof value==="string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    validDay(value.slice(0,10));

  const date=validTimestamp?new Date(value):null;

  if(!date || !Number.isFinite(date.getTime())){
    return {completedDate:null,status:"unavailable"};
  }

  const completedDate=manilaToday(date);

  if(!validDay(job.productionDueDate)){
    return {completedDate,status:"unavailable"};
  }

  return {
    completedDate,
    status:completedDate<=job.productionDueDate
      ?"on_time":"late"
  };
}
