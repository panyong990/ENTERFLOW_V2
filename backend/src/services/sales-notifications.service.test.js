import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesNotificationsService } from './sales-notifications.service.js';

function database({ rows = [], total = rows.length } = {}) {
  const calls = [];
  const connection = {
    async execute(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ total }]];
      return [rows];
    },
    release() {}
  };
  return { db: { async getConnection() { return connection; } }, calls };
}

const rows = [
  { id: '9007199254740993', category: 'sales', title: 'New inquiry', message: 'INQ-1', type: 'sales', orderId: '8', clientId: '4', createdAt: '2026-01-01T00:00:00.000000Z', readAt: null, isRead: 0 },
  { id: '9007199254740994', category: 'sales', title: 'Quotation sent', message: 'Q-1', type: 'sales', orderId: null, clientId: null, createdAt: '2026-01-02T00:00:00.000000Z', readAt: '2026-01-02T00:00:00.000000Z', isRead: 1 }
];

test('notification list is user-scoped, uses the per-user table, preserves IDs, and returns read state', async () => {
  const h = database({ rows });
  const result = await createSalesNotificationsService(h).list('71', { status: 'all', sort: 'created-desc', pageSize: '10' });
  assert.equal(result.success, true);
  assert.equal(result.data.items[0].id, '9007199254740993');
  assert.equal(result.data.items[0].isRead, false);
  assert.equal(result.data.items[1].isRead, true);
  assert.match(h.calls[0].sql, /user_id=\?/);
  assert.doesNotMatch(h.calls[0].sql,/notification_recipients|dismissed_at/);
  assert.doesNotMatch(h.calls[0].sql, /notification_roles/);
  assert.deepEqual(h.calls[0].params, ['71']);
});

test('notification list supports filtering, stable pagination, sorting, and duplicate-free joins', async () => {
  const h = database({ rows: [rows[0]], total: 25 });
  const result = await createSalesNotificationsService(h).list('71', { q: 'inquiry', status: 'unread', sort: 'created-asc', page: '2', pageSize: '10' });
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.total, 25);
  assert.equal(result.data.page, 2);
  assert.deepEqual(h.calls[1].params.slice(-2), ['10', '10']);
  assert.match(h.calls[1].sql, /ORDER BY n\.created_at ASC,n\.notification_id ASC/);
  assert.doesNotMatch(h.calls[1].sql, /JOIN notification_roles/);
});

test('Client notification reads restrict returned totals and rows to client-facing categories', async () => {
  const h = database({ rows: [rows[0]], total: 1 });
  const result = await createSalesNotificationsService(h).list('71', { status: 'all' }, { clientFacingOnly: true });
  assert.equal(result.success, true);
  assert.match(h.calls[0].sql, /user_id=\?/);
  assert.match(h.calls[0].sql, /notification_type IN \('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill'\)/);
  assert.match(h.calls[1].sql, /notification_type IN/);
  assert.deepEqual(h.calls[0].params, ['71']);
});

test('invoice reminder links resolve through the authenticated client membership', async () => {
  const h = database({ rows: [{ ...rows[0], invoiceId: '91', invoiceOrderId: '8' }], total: 1 });
  const result = await createSalesNotificationsService(h).list('71', { status: 'all' }, { clientFacingOnly: true });
  const select = h.calls[1];
  assert.equal(result.data.items[0].invoiceId, '91');
  assert.equal(result.data.items[0].orderId, '8');
  assert.match(select.sql, /EXISTS\(SELECT 1 FROM client_user cu WHERE cu\.client_id=ii\.client_id AND cu\.client_user_id=\?\)/);
  assert.deepEqual(select.params.slice(0, 3), ['71', '71', '71']);
});

test('Warehouse handover notifications expose the matching delivery ID for record navigation',async()=>{
  const h=database({rows:[{...rows[0],title:'Delivery Receipt ready for issuance',type:'delivery',category:'logistics',deliveryId:'9007199254740993'}],total:1});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{accountingFacingOnly:true});
  assert.equal(result.data.items[0].deliveryId,'9007199254740993');
  const select=h.calls[1].sql;
  assert.match(select,/n\.title IN \('Delivery Receipt ready for issuance','Signed Delivery Receipt received'\)/);
  assert.match(select,/CONCAT\('Delivery #',CAST\(d\.delivery_id AS CHAR\),':'\)/);
  assert.match(select,/notification_type IN \('payment','payments','receipt','invoice','delivery','logistics'\)/);
});

test('signed receipt notifications expose the exact Delivery Receipts navigation target',async()=>{
  const h=database({rows:[{...rows[0],title:'Signed Delivery Receipt received',type:'delivery',category:'logistics',deliveryId:'44'}],total:1});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{accountingFacingOnly:true});
  assert.equal(result.data.items[0].deliveryId,'44');
  assert.match(h.calls[1].sql,/Signed Delivery Receipt received/);
});

test('Accounting notification totals and rows share payment and logistics category scope', async () => {
  const h = database({ rows: [rows[0]], total: 1 });
  await createSalesNotificationsService(h).list('71', { status: 'all' }, { accountingFacingOnly: true });
  for (const call of h.calls) assert.match(call.sql, /notification_type IN \('payment','payments','receipt','invoice','delivery','logistics'\)/);
});

test('Sales notification totals and rows exclude routine Production and Logistics categories',async()=>{
  const h=database({rows:[rows[0]],total:1});
  await createSalesNotificationsService(h).list('71',{status:'all'},{salesFacingOnly:true});
  const filter="notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory')";
  assert.match(h.calls[0].sql,new RegExp(filter.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.match(h.calls[1].sql,/stockRequestId/);
  assert.match(h.calls[1].sql,/inquiryOrderId/);
  assert.doesNotMatch(filter,/production|logistics/);
});

test('Sales Warehouse response rows expose exact stock request and inquiry identities',async()=>{
  const h=database({rows:[{...rows[0],title:'Stock Request response received',message:'SR-31: INQ-008. Warehouse confirmed the requested materials are sufficient.',type:'stock_request',category:'warehouse',stockRequestId:'31',stockRequestOrderId:'8'}],total:1});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{salesFacingOnly:true});
  assert.equal(result.data.items[0].category,'warehouse');
  assert.equal(result.data.items[0].stockRequestId,'31');
  assert.equal(result.data.items[0].orderId,'8');
});

test('Warehouse notification API scopes categories and projects exact dispatch and shortage targets',async()=>{
  const records=[
    {...rows[0],title:'Completed JO ready for Warehouse',message:'JO-2026-0008: Production completed.',type:'production',jobOrderId:'88',warehouseInquiryId:'8'},
    {...rows[0],title:'Production material shortage reported',message:'JO-2026-0008: Material shortage report 91. Production is on hold.',type:'production',materialShortageId:'91'},
    {...rows[0],title:'Production material shortages resolved',message:'JO-2026-0008: Material shortage report 92. All material shortages resolved.',type:'production',materialShortageId:'92'}
  ];
  const h=database({rows:records,total:3});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{warehouseFacingOnly:true});
  assert.deepEqual(result.data.items.map(item=>item.category),['production','production','production']);
  assert.equal(result.data.items[0].jobOrderId,'88');assert.equal(result.data.items[0].inquiryId,'8');
  assert.equal(result.data.items[1].materialShortageId,'91');
  assert.equal(result.data.items[2].materialShortageId,'92');
  for(const call of h.calls.slice(0,2))assert.match(call.sql,/notification_type IN \('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production'\)/);
  assert.match(h.calls[1].sql,/CONCAT\('JO-',YEAR\(j\.jo_date\)/);
});

test('Warehouse Sales stock request notifications expose an actionable exact request ID',async()=>{
  const h=database({rows:[{...rows[0],title:'Sales stock request received',message:'SR-31: INQ-008. Sales submitted a stock request for Warehouse review.',type:'sales',stockRequestId:'31',stockRequestOrderId:'8'}],total:1});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{warehouseFacingOnly:true});
  assert.equal(result.data.items[0].category,'sales');
  assert.equal(result.data.items[0].stockRequestId,'31');
  assert.match(h.calls[1].sql,/stockRequestId/);
});

test('Production notification API scopes categories and resolves exact Job Order and shortage targets',async()=>{
  const h=database({rows:[
    {...rows[0],title:'Job order prepared',message:'JO-2026-0008: Job order prepared.',type:'production',productionJobOrderId:'88',productionInquiryId:'8'},
    {...rows[0],title:'Production material shortages resolved',message:'JO-2026-0008: Material shortage report 92. All material shortages resolved.',type:'production',productionJobOrderId:'88',productionInquiryId:'8',productionShortageId:'92'}
  ],total:2});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{productionFacingOnly:true});
  assert.equal(result.data.items[0].category,'production');
  assert.equal(result.data.items[0].jobOrderId,'88');assert.equal(result.data.items[0].inquiryId,'8');
  assert.equal(result.data.items[1].materialShortageId,'92');
  for(const call of h.calls.slice(0,2))assert.match(call.sql,/notification_type IN \('production','warehouse'\)/);
  assert.match(h.calls[1].sql,/productionJobOrderId|productionInquiryId|productionShortageId/);
});

test('Logistics notifications are recipient scoped and project exact delivery IDs',async()=>{
  const h=database({rows:[{...rows[0],title:'Delivery handed off',message:'Delivery #9007199254740999: Ready for Logistics dispatch.',type:'delivery',deliveryId:'9007199254740999'}],total:1});
  const result=await createSalesNotificationsService(h).list('71',{status:'all'},{logisticsFacingOnly:true});
  assert.equal(result.data.items[0].category,'logistics');
  assert.equal(result.data.items[0].deliveryId,'9007199254740999');
  assert.match(h.calls[0].sql,/user_id=\? AND notification_type IN \('delivery','logistics','waybill','warehouse'\)/);
  assert.match(h.calls[1].sql,/n\.title='Delivery handed off'/);
});

test('Accounting mark-read is restricted to the same payment and logistics categories', async () => {
  const calls = [];
  const db = { async getConnection() { return { release() {}, async execute(sql, params) { calls.push({ sql, params }); return [{ affectedRows: 0 }]; } }; } };
  const result = await createSalesNotificationsService({ db }).markRead('71', '9007199254740993', { accountingFacingOnly: true });
  assert.equal(result.code, 'NOT_FOUND');
  assert.match(calls[0].sql, /notification_type IN \('payment','payments','receipt','invoice','delivery','logistics'\)/);
});

test('Sales mark-read remains scoped to recipient and Sales-relevant categories',async()=>{
  const calls=[];const db={async getConnection(){return {release(){},async execute(sql,params){calls.push({sql,params});return [{affectedRows:1}]}}}};
  const result=await createSalesNotificationsService({db}).markRead('71','31',{salesFacingOnly:true});
  assert.equal(result.success,true);assert.match(calls[0].sql,/notification_id=\? AND user_id=\?/);
  assert.match(calls[0].sql,/stock_request/);assert.deepEqual(calls[0].params,['31','71']);
});

test('Warehouse mark-read remains scoped to authenticated Warehouse categories',async()=>{
  const calls=[];const db={async getConnection(){return {release(){},async execute(sql,params){calls.push({sql,params});return [{affectedRows:1}]}}}};
  await createSalesNotificationsService({db}).markRead('71','31',{warehouseFacingOnly:true});
  assert.match(calls[0].sql,/notification_id=\? AND user_id=\?/);
  assert.match(calls[0].sql,/notification_type IN \('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production'\)/);
});

test('Production mark-read remains scoped to authenticated Production categories',async()=>{
  const calls=[];const db={async getConnection(){return {release(){},async execute(sql,params){calls.push({sql,params});return [{affectedRows:1}]}}}};
  await createSalesNotificationsService({db}).markRead('71','31',{productionFacingOnly:true});
  assert.match(calls[0].sql,/notification_id=\? AND user_id=\?/);
  assert.match(calls[0].sql,/notification_type IN \('production','warehouse'\)/);
});

test('Logistics individual and bulk mark-read stay scoped to delivery categories and recipient',async()=>{
  const calls=[];const db={async getConnection(){return {release(){},async execute(sql,params){calls.push({sql,params});return [{affectedRows:1}]}}}};
  const service=createSalesNotificationsService({db});
  await service.markRead('71','9007199254740999',{logisticsFacingOnly:true});
  await service.markAllRead('71',{logisticsFacingOnly:true});
  assert.match(calls[0].sql,/notification_id=\? AND user_id=\?.*notification_type IN \('delivery','logistics','waybill','warehouse'\)/);
  assert.deepEqual(calls[0].params,['9007199254740999','71']);
  assert.match(calls[1].sql,/WHERE user_id=\? AND is_read=0.*notification_type IN \('delivery','logistics','waybill','warehouse'\)/);
  assert.deepEqual(calls[1].params,['71']);
});

test('Sales mark-all updates unread rows only for the authenticated user and relevant categories',async()=>{
  const calls=[];const db={async getConnection(){return {release(){},async execute(sql,params){calls.push({sql,params});return [{affectedRows:3}]}}}};
  const result=await createSalesNotificationsService({db}).markAllRead('71',{salesFacingOnly:true});
  assert.deepEqual(result,{success:true,data:{isRead:true,updatedCount:3}});
  assert.match(calls[0].sql,/WHERE user_id=\? AND is_read=0/);assert.match(calls[0].sql,/stock_request/);assert.deepEqual(calls[0].params,['71']);
});

test('empty notification results are safe and reads never issue mutations', async () => {
  const h = database({ rows: [], total: 0 });
  const result = await createSalesNotificationsService(h).list('71', {});
  assert.deepEqual(result.data.items, []);
  assert.equal(h.calls.some(call => /\b(INSERT|UPDATE|DELETE)\b/i.test(call.sql)), false);
});

test('invalid authenticated IDs and unsupported query fields fail before SQL', async () => {
  const h = database();
  assert.equal((await createSalesNotificationsService(h).list('0', {})).code, 'FORBIDDEN');
  assert.equal((await createSalesNotificationsService(h).list('71', { userId: '8' })).code, 'VALIDATION_ERROR');
  assert.equal(h.calls.length, 0);
});

test('markRead updates only the authenticated user recipient and preserves existing read state', async () => {
  const calls = [];
  const db = { async getConnection() {
    return {
      async execute(sql, params) {
        calls.push({ sql, params });
        if (sql.startsWith('SELECT notification_id')) return [[{ notification_id: '9007199254740993' }]];
        return [{ affectedRows: 1 }];
      },
      release() {}
    };
  } };
  const result = await createSalesNotificationsService({ db }).markRead('71', '9007199254740993');
  assert.deepEqual(result, { success: true, data: { notificationId: '9007199254740993', isRead: true } });
  assert.match(calls[0].sql, /notification_id=\? AND user_id=\?/);
  assert.match(calls[0].sql,/read_at=COALESCE/);
  assert.deepEqual(calls[0].params, ['9007199254740993', '71']);
  assert.doesNotMatch(calls[0].sql, /dismissed_at/);
});

test('markRead returns not found for another user or missing recipient without updating', async () => {
  const calls = [];
  const db = { async getConnection() {
    return { async execute(sql, params) { calls.push({ sql, params }); return [[]]; }, release() {} };
  } };
  const result = await createSalesNotificationsService({ db }).markRead('72', '9007199254740993');
  assert.deepEqual(result, { success: false, code: 'NOT_FOUND' });
  assert.equal(calls.length, 1);
});
