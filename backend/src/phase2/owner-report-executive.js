import {buildOwnerLogisticsDocument} from './owner-report-logistics.js';
import {
  check, money, document, note, table, chart, percent, productionTotals,
  buildOwnerRevenueDocument, buildOwnerSalesDocument, buildOwnerProductionDocument,
  buildOwnerInventoryDocument, buildOwnerPaymentsDocument
} from './owner-report-departments.js';

export function buildOwnerExecutiveDocument(r){
  // Validate every departmental source, then select only the dashboard's
  // management metrics and charts. Detailed records stay in department reports.
  const builders={revenue:buildOwnerRevenueDocument,sales:buildOwnerSalesDocument,
    production:buildOwnerProductionDocument,inventory:buildOwnerInventoryDocument,
    payments:buildOwnerPaymentsDocument,logistics:buildOwnerLogisticsDocument};
  for(const [key,build] of Object.entries(builders)){
    const model=build(r[key]);
    check(model.month===r.month && model.generatedAt===r.generatedAt);
  }
  check(r.snapshotBasis==='single_read_only_repeatable_read_transaction');
  const revenue=r.revenue, sales=r.sales, payments=r.payments,
    production=r.production.schedule, inventory=r.inventory.stock, logistics=r.logistics;
  const totals=productionTotals(production);
  const annual=revenue.series.filter(row=>row.month.startsWith(r.month.slice(0,4)+'-'));
  return {...document('Executive Summary Report',r,[
    note('Management overview using the same metrics as All Analytics. Generated from one read-only repeatable-read transaction with one reporting clock. Separate departmental report generations are separate snapshots. Detailed records are available in the departmental reports.'),
    table('Executive KPIs',['Metric','Value','Basis'],[
      ['Invoiced Sales',money(revenue.summary.invoicedSales),'Selected month - verified invoice issuance'],
      ['Collections',money(payments.monthlySummary.paymentsApplied),'Selected month - Accounting approvals'],
      ['Outstanding Receivables',money(payments.overallPosition.remainingBalance),'All invoices through reporting cutoff'],
      ['Confirmed Orders',sales.summary.confirmedOrders,'Selected month - PO validation'],
      ['Confirmed Order Value',money(sales.summary.confirmedOrderValue),'Selected month - gross validated quotation amount'],
      ['Completed Shipments',logistics.metrics.completed,'Selected month - verified completion date']
    ]),
    table('Revenue Trend - Calendar Year',['Month','Invoiced Sales'],annual.map(row=>[row.month+(row.monthToDate?' (MTD)':''),money(row.invoicedSales)]),{chart:chart('line',[1],{money:true}),layout:'series-grid'}),
    table('Sales Conversion - Inquiry Creation Cohort',['Stage','Inquiries','Conversion Rate / Basis'],[
      ['Inquiries',sales.pipeline.inquiries,'Inquiries created in selected month'],
      ['Quoted',sales.pipeline.quoted,'Inquiry to Quotation: '+percent(sales.pipeline.inquiryToQuotation)],
      ['PO Received',sales.pipeline.poReceived,'Quotation to PO: '+percent(sales.pipeline.quotationToPO)],
      ['Confirmed',sales.pipeline.confirmed,'Overall Conversion: '+percent(sales.pipeline.overallConversion)]
    ],{chart:chart('bar',[1])}),
    table('Operational Overview',['Department','Metric','Count','Basis'],[
      ['Production','Scheduled JOs',production.scheduled,'Selected due-month schedule'],
      ['Production','Completed',totals.completed,'Selected due-month schedule'],
      ['Production','In Progress',totals.inProgress,'Selected due-month schedule; live status'],
      ['Production','Overdue',totals.overdue,'Selected due-month schedule; live status'],
      ['Inventory','Total Materials',inventory.total,'Live stock condition'],
      ['Inventory','Low Stock',inventory.counts.low,'Live stock condition'],
      ['Inventory','Out of Stock',inventory.counts.out,'Live stock condition'],
      ['Logistics','Pending Shipments',logistics.metrics.pending,'Live'],
      ['Logistics','In Transit',logistics.metrics.inTransit,'Live'],
      ['Logistics','Completed Shipments',logistics.metrics.completed,'Selected month']
    ]),
    note('Production statuses are current as of '+production.today+'. Due-month schedule totals include '+production.exceptions.length+' exceptions outside chart buckets. They are not historical completion-month totals.'),
    note('Inventory is live at generation, not historical month-end stock. '+inventory.counts.unknown+' material(s) have unverified stock classification.'),
    {...table('Delivery Method Distribution',['Delivery Method','Completed Shipments'],logistics.deliveryMethods.map(row=>[row.method,row.count])),chart:'donut'},
    note('Financial reporting cutoff: '+payments.period.endExclusiveAt+' (exclusive), Philippine calendar. Current-month figures are month to date. Financial history uses verified issuance and approval events; historical adjustments are unsupported. Unverified delivery-cycle due dates are not treated as overdue. Logistics excludes '+logistics.undatedCompleted+' completed shipment(s) with unverified completion dates.')
  ]),compact:true,orientation:'portrait'};
}
