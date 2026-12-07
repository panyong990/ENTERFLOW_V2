// Synthetic HTTP fixture pagination. Never imports a database or application server.
import {dispatchMatches} from '../../../src/app/api/warehouseDispatch.js';
export function pendingPage(records,request){
  const query=new URL(request.url()).searchParams;
  if(!query.has('page'))return records;
  const rows=records.filter(r=>dispatchMatches(r,{search:query.get('q')??''})&&(!query.get('from')||(r.dispatchedAt??r.estimatedDeliveryDate??'').slice(0,10)>=query.get('from'))&&(!query.get('to')||!!(r.dispatchedAt??r.estimatedDeliveryDate)&&(r.dispatchedAt??r.estimatedDeliveryDate).slice(0,10)<=query.get('to')));
  const total=rows.length,pageSize=12,page=Math.min(Number(query.get('page')),Math.max(1,Math.ceil(total/pageSize)));
  return {items:rows.slice((page-1)*pageSize,page*pageSize),total,page,pageSize};
}
