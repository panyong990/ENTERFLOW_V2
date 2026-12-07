const departments=new Set(['sales','production','warehouse','logistics','payments','system']);
const clientFacingDepartments=new Set(['sales','logistics','payments']);
const notificationCategoriesByRole=Object.freeze({
  sales:Object.freeze(['sales','payments','warehouse']),
  accounting:Object.freeze(['payments','logistics']),
  warehouse:Object.freeze(['sales','production','warehouse']),
  production:Object.freeze(['production','warehouse']),
  logistics:Object.freeze(['warehouse','logistics']),
  owner:Object.freeze(['sales','production','warehouse','logistics','payments']),
  operations:Object.freeze(['sales','production','warehouse','logistics','payments']),
  default:Object.freeze(['sales','production','warehouse','logistics','payments','system']),
});
/** @returns {readonly ('sales'|'production'|'warehouse'|'logistics'|'payments'|'system')[]} */
export function notificationCategoriesForRole(role) {
  return notificationCategoriesByRole[role]??notificationCategoriesByRole.default;
}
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
export function notificationLink(dept,role,title) {
  if(role==='client')return ({sales:'orders',payments:'accounting',production:'status',warehouse:'status',logistics:'logistics'})[dept];
  if(role==='accounting')return ({payments:'accounting',logistics:'delivery-receipts'})[dept];
  if(role==='sales')return ['sales','payments','warehouse'].includes(dept)?'sales':undefined;
  if(role==='warehouse'&&dept==='sales')return 'inventory';
  if(role==='warehouse'&&dept==='production')return 'inventory';
  if(role==='production'&&dept==='warehouse')return 'production';
  if(role==='logistics'&&['warehouse','logistics'].includes(dept))return 'logistics';
  if(role==='owner'&&['sales','production','warehouse','logistics','payments'].includes(dept))return 'analytics';
  if(role==='operations') {
    if(dept==='sales')return 'sales';
    if(dept==='production')return title==='Completed JO ready for Warehouse'?'waybill':'production';
    if(dept==='warehouse')return title==='Completed JO ready for Warehouse'?'waybill':'inventory';
    if(dept==='logistics')return 'logistics';
    return undefined;
  }
  if(dept==='production'&&role==='production')return 'production';
  if(dept==='warehouse'&&role==='warehouse')return 'inventory';
  return undefined;
}
export function ownerAnalyticsViewForCategory(dept) {
  return ({sales:'sales',production:'production',warehouse:'inventory',logistics:'logistics',payments:'payments'})[dept];
}
const ownerToastTitles=new Set([
  'New inquiry','Purchase Order received','Invoice issued','Payment verified',
  'Delivery ready for Receipt','Delivery Receipt ready for issuance',
  'Signed Delivery Receipt received','All manufacturing stages completed',
  'Completed JO ready for Warehouse','Production stage reverted'
]);
export function shouldToastNotification(role,title) {
  if(role==='operations')return true;
  if(role==='owner')return ownerToastTitles.has(title);
  return ['sales','accounting','warehouse','production','logistics'].includes(role);
}
export function notificationTargetId(notification) {
  return notification.stockRequestId ?? notification.materialShortageId ?? notification.inquiryId ?? notification.jobOrderId ?? notification.deliveryId ?? notification.invoiceId;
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
