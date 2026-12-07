import {id,rows,requireThat} from './core.js';

// IDs come only from the already authorized, visibility-filtered quotation
// header read. Keep the original projections and per-quotation row ordering.
// This is response-local batching, with no cross-request state or SQL fan-out.
export async function readQuotationChildren(connection,ids,lineSql,addonSql){
 requireThat(ids.length>1&&ids.every(id)&&new Set(ids).size===ids.length,'SERVICE_UNAVAILABLE');
 const lines=new Map(ids.map(id=>[id,[]])),addons=new Map(ids.map(id=>[id,[]]));
 const lineWhere='WHERE qi.quotation_id=? ORDER BY qi.line_no';
 const addonWhere='WHERE quotation_id=? ORDER BY quotation_addon_id';
 requireThat(lineSql.includes(lineWhere)&&addonSql.includes(addonWhere),'SERVICE_UNAVAILABLE');
 const append=(target,values,selected)=>{for(const value of values){requireThat(typeof value.quotationId==='string'&&selected.has(value.quotationId),'SERVICE_UNAVAILABLE');target.get(value.quotationId).push(value);}};
 for(let offset=0;offset<ids.length;offset+=100){
  const selected=ids.slice(offset,offset+100),allowed=new Set(selected),placeholders=selected.map(()=>'?').join(',');
  append(lines,await rows(connection,lineSql.replace(lineWhere,`WHERE qi.quotation_id IN (${placeholders}) ORDER BY qi.quotation_id,qi.line_no`),selected),allowed);
  let values;
  try{values=await rows(connection,addonSql.replace(addonWhere,`WHERE quotation_id IN (${placeholders}) ORDER BY quotation_id,quotation_addon_id`),selected);}
  catch(error){if(error?.code!=='ER_NO_SUCH_TABLE')throw error;values=[];}
  append(addons,values,allowed);
 }
 return{lines,addons};
}
