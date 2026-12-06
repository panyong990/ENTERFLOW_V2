const departments=new Set(['sales','production','warehouse','logistics','payments','system']);
const clientFacingDepartments=new Set(['sales','logistics','payments']);
export function notificationListState(totalCount,visibleCount) {
  if(totalCount===0)return 'empty-history';
  return visibleCount===0?'filtered-empty':'records';
}
export function notificationListSummary(visibleCount,totalCount) {
  return `Showing ${visibleCount} of ${totalCount} notifications`;
}
export function notificationDepartment(type) {
  if(departments.has(type))return type;
  if(['inquiry','quotation','purchase_order','cancellation'].includes(type))return 'sales';
  if(['payment','receipt','invoice'].includes(type))return 'payments';
  if(['delivery','waybill'].includes(type))return 'logistics';
  if(['inventory','stock_request'].includes(type))return 'warehouse';
  return 'system';
}
export function isClientFacingNotification(type) { return clientFacingDepartments.has(notificationDepartment(type)); }
export function notificationTime(value, now=Date.now()) {
  const timestamp=Date.parse(value);
  if(!Number.isFinite(timestamp))return value;
  const minutes=Math.max(0,Math.floor((now-timestamp)/60000));
  if(minutes<1)return 'just now';
  if(minutes<60)return `${minutes} min ago`;
  if(minutes<1440)return `${Math.floor(minutes/60)} hr ago`;
  return new Date(timestamp).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'});
}
export function notificationLink(dept,role) {
  if(role==='client')return ({sales:'orders',payments:'accounting',production:'status',warehouse:'status',logistics:'logistics'})[dept];
  if(role==='accounting')return ({payments:'accounting',logistics:'delivery-receipts'})[dept];
  if(role==='sales')return dept==='sales'?'sales':undefined;
  if(dept==='production'&&['production','operations','owner'].includes(role))return 'production';
  if(dept==='warehouse'&&role==='warehouse')return 'inventory';
  return undefined;
}
export function notificationTargetId(notification) {
  return notification.deliveryId ?? notification.invoiceId ?? notification.inquiryId;
}
// Validate complete pagination before replacing a snapshot. Never silently
// truncate, duplicate records across pages, or use Demo data on a failed read.
export async function loadNotificationPages(read,signal) {
  const records=[],seen=new Set();
  for(let page=1;!signal.aborted;page++) {
    const result=await read(page,signal);
    if(signal.aborted)return;
    if(!Array.isArray(result.items)||result.page!==page||!Number.isSafeInteger(result.total)||result.total<0)throw new Error('Invalid notification response.');
    for(const row of result.items) {
      if(typeof row.id!=='string'||!/^[1-9]\d{0,19}$/.test(row.id)||BigInt(row.id)>18446744073709551615n||
        typeof row.title!=='string'||typeof row.message!=='string'||typeof row.createdAt!=='string'||
        !Number.isFinite(Date.parse(row.createdAt))||typeof row.isRead!=='boolean'||seen.has(row.id))throw new Error('Notification records are incomplete. Refresh to retry.');
      seen.add(row.id);records.push(row);
    }
    if(records.length>=result.total)return records;
    if(!result.items.length)throw new Error('Notification records are incomplete. Refresh to retry.');
  }
}
export function watchNotificationRefresh(refresh,windowTarget=window,documentTarget=document) {
  const update=()=>{if(documentTarget.visibilityState!=='hidden')refresh();};
  const interval=windowTarget.setInterval(update,30000);
  windowTarget.addEventListener('focus',update);
  documentTarget.addEventListener('visibilitychange',update);
  windowTarget.addEventListener('enterflow:notifications-refresh',update);
  return ()=>{
    windowTarget.clearInterval(interval);
    windowTarget.removeEventListener('focus',update);
    documentTarget.removeEventListener('visibilitychange',update);
    windowTarget.removeEventListener('enterflow:notifications-refresh',update);
  };
}
