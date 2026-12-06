import { ok, failure, rows, decimal, format } from '../phase2/core.js';
import { PO_RECEIPTS_SQL } from '../phase2/po-receipts.js';
import { verifiedReceiptRows } from '../phase2/sales-dashboard-calculation.js';
import { readOwnerFinancialSource } from '../phase2/financial-report-source.js';
import { buildOwnerPaymentReport } from '../phase2/owner-payments-calculation.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';

// Approved Sales definition: PO volume and approved cash receipts are independent
// aggregates. Never join payment rows to PO items, JOs or deliveries.
export function buildSalesTopClients({clients, receipts, source, now}) {
  const today = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0,10);
  const end = new Date(today + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + 1);
  const start = new Date(end);
  start.setUTCDate(1); start.setUTCFullYear(start.getUTCFullYear() - 1);
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
  start.setUTCDate(Math.min(end.getUTCDate(),lastDay));
  const period = {startDate:start.toISOString().slice(0,10),endExclusive:end.toISOString().slice(0,10),timeZone:'Asia/Manila'};
  const inPeriod = date => date >= period.startDate && date < period.endExclusive;
  const orders = new Map(), revenue = new Map();
  for (const row of verifiedReceiptRows(receipts,now)) {
    if (!inPeriod(row.date)) continue;
    if (typeof row.clientId !== 'string' || !/^[1-9]\d*$/.test(row.clientId)) throw Error('Missing PO client');
    const item = orders.get(row.clientId) ?? {totalOrders:0,lastOrder:row.date};
    item.totalOrders++; if (row.date > item.lastOrder) item.lastOrder = row.date;
    orders.set(row.clientId,item);
  }
  // Each month's transactions are vetted by the SAME calculator as CEO and Sales
  // collections. The extra first month supports the rolling partial-month bound.
  const currentMonth = today.slice(0,7);
  const cursor = new Date(period.startDate.slice(0,7) + '-01T00:00:00Z');
  while (cursor.toISOString().slice(0,7) <= currentMonth) {
    const report = buildOwnerPaymentReport({...source,now,month:cursor.toISOString().slice(0,7)});
    for (const payment of report.paymentTransactions) {
      if (!inPeriod(payment.approvedDatePHT)) continue;
      revenue.set(payment.clientId,(revenue.get(payment.clientId) ?? 0n) + decimal(payment.amount,2));
    }
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const clientMap = new Map(clients.map(row=>[row.clientId,row]));
  if ([...orders.keys()].some(id => !clientMap.has(id))) throw Error('Missing ranked client');
  // Preserve database collation for ties; clients arrive in name/ID order.
  const items = clients.filter(client => orders.has(client.clientId)).map(client=>{
    return {...client,...orders.get(client.clientId),revenue:format(revenue.get(client.clientId) ?? 0n,2)};
  });
  items.sort((a,b)=>b.totalOrders-a.totalOrders);
  return {period,items:items.map((row,index)=>({...row,rank:index+1})),total:items.length};
}

export async function loadSalesTopClients(connection, now = new Date()) {
  const clients = await rows(connection, 'SELECT CAST(client_id AS CHAR) clientId, company_name client, status FROM client ORDER BY company_name, client_id');
  const receipts = await rows(connection, PO_RECEIPTS_SQL);
  const source = await readOwnerFinancialSource(connection);
  return buildSalesTopClients({clients,receipts,source,now});
}

export function createSalesTopClientsService({ db, clock = () => new Date() }) {
  return {
    async list(actor, query = {}) {
      if (actor?.accountType !== 'employee' || actor.roleCode !== 'sales') return { success: false, code: 'FORBIDDEN' };
      if (Object.keys(query).length) return { success: false, code: 'VALIDATION_ERROR' };
      try { return await readWarehouseSnapshot(db, async connection => ok(await loadSalesTopClients(connection, clock()))); }
      catch (error) { return failure(error); }
    }
  };
}
