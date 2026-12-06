import {productionTimeliness} from '../../../src/app/components/ownerProductionTimeliness.mjs';
import {productionStatus} from '../../../src/app/components/productionCalendarModel.mjs';

export function check(value, message='Incomplete or inconsistent report data') {
  if(!value) throw Error(message);
}
export function cents(value){
  check(typeof value==='string' && /^\d+(\.\d{1,2})?$/.test(value));
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
export const sumMoney=(rows,key)=>rows.reduce((sum,row)=>sum+cents(row[key]),0n);
export function money(value){
  if(value==null)return 'N/A';
  cents(value);
  const [whole,fraction='']=value.split('.');
  return '\u20B1'+whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+fraction.padEnd(2,'0');
}
export const label=value=>value==null?'N/A':String(value).replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
export const percent=value=>value==null?'N/A':Number(value).toFixed(1)+'%';
export function dateTime(value){
  if(value==null)return 'N/A';
  const date=new Date(value);
  check(Number.isFinite(date.getTime()));
  return new Date(date.getTime()+28800000).toISOString().slice(0,19).replace('T',' ')+' PHT';
}
export function duration(value){
  if(value==null)return 'N/A';
  check(Number.isFinite(value) && value>=0);
  let seconds=Math.round(value/1000);
  const days=Math.floor(seconds/86400); seconds%=86400;
  const hours=Math.floor(seconds/3600); seconds%=3600;
  const minutes=Math.floor(seconds/60); seconds%=60;
  return [days?days+'d':'',hours?hours+'h':'',minutes?minutes+'m':'',seconds?seconds+'s':''].filter(Boolean).join(' ')||'0s';
}
export function stageDuration(ms){
  if(ms==null)return 'N/A';
  check(Number.isFinite(ms) && ms>=0);
  if(ms===0)return '0 ms';
  if(ms<1000)return Number(ms.toFixed(2))+' ms';
  if(ms<60000)return Number((ms/1000).toFixed(2))+' sec';
  if(ms<3600000)return Number((ms/60000).toFixed(2))+' min';
  return Number((ms/3600000).toFixed(2))+' hrs';
}
export const note=text=>({kind:'note',text});
export function table(title,columns,rows,extra={}){
  check(Array.isArray(rows) && rows.length<=50000);
  return {kind:'table',title,columns:columns.map(c=>typeof c==='string'?{label:c}:c),rows,...extra};
}
export const chart=(type,columns,extra={})=>({type,columns,...extra});
export function document(title,report,sections){
  const month=report.period?.month??report.month??report.schedule?.month;
  check(/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) && Number.isFinite(Date.parse(report.generatedAt)));
  return {title,month,generatedAt:report.generatedAt,sections,compact:true};
}
export function financialBasis(report){
  const p=report.period;
  check(p.timezone==='Asia/Manila' && report.calculationBasis.invoice==='issuance_timestamp' &&
    report.calculationBasis.payment==='approval_timestamp' && report.calculationBasis.historicalAdjustments==='unsupported');
  return note('Philippine time. Reporting cutoff: '+dateTime(new Date(Date.parse(p.endExclusiveAt)-1).toISOString())+
    '. '+(p.monthToDate?'Current month to date. ':'Completed calendar month. ')+
    'Billings use verified invoice issuance timestamps; collections use Accounting approval timestamps, not payment submission dates. '+
    'Historical adjustments are unsupported; unverifiable financial history fails generation. Due dates require verified delivery-cycle evidence; unverified dates are not classified as overdue.');
}

function completeDailySeries(r){
  const start=Date.parse(r.period.startAt),end=Date.parse(r.period.endExclusiveAt);
  check(Number.isFinite(start) && Number.isFinite(end) && end>start &&
    r.dailySeries.length===Math.ceil((end-start)/86400000) &&
    r.dailySeries.every((row,i)=>row.date===new Date(start+i*86400000+28800000).toISOString().slice(0,10)));
}

export function buildOwnerRevenueDocument(r){
  const s=r.summary, records=r.records;
  completeDailySeries(r);
  check(Array.isArray(records?.items) && records.items.length===records.total && records.total===s.invoiceCount);
  check(sumMoney(records.items,'billed')===cents(s.invoicedSales));
  check(sumMoney(r.dailySeries,'invoicedSales')===cents(s.invoicedSales) &&
    r.dailySeries.reduce((n,row)=>n+row.invoiceCount,0)===s.invoiceCount);
  check(sumMoney(r.clientContribution,'invoicedSales')===cents(s.invoicedSales) && r.clientContribution.length===s.clientCount);
  const annual=r.series.filter(row=>row.month.startsWith(r.period.month.slice(0,4)+'-'));
  check(annual.length===Number(r.period.month.slice(5)) && sumMoney(annual,'invoicedSales')===cents(s.yearToDateInvoicedSales));
  let cumulative=0n;
  const cumulativeRows=annual.map(row=>{
    cumulative+=cents(row.invoicedSales);
    const amount=String(cumulative/100n)+'.'+String(cumulative%100n).padStart(2,'0');
    return [row.month+(row.monthToDate?' (MTD)':''),money(row.invoicedSales),money(amount),row.invoiceCount];
  });
  const sections=[financialBasis(r),
    table('Revenue KPIs',['Metric','Value'],[
      ['Invoiced Sales',money(s.invoicedSales)],['Year-to-Date Invoiced Sales',money(s.yearToDateInvoicedSales)],
      ['Invoices Issued',s.invoiceCount],['Average Invoice Value',money(s.averageInvoiceValue)]
    ]),
    table('Daily Invoiced Sales',['Date','Invoiced Sales','Invoices','Partial Day'],
      r.dailySeries.map(row=>[row.date,money(row.invoicedSales),row.invoiceCount,row.partial?'Today to date':'No']),
      {chart:chart('line',[1],{money:true})}),
    table('Cumulative Invoiced Sales - Calendar Year',['Month','Monthly Sales','Cumulative Sales','Invoices'],cumulativeRows,
      {chart:chart('line',[2],{money:true})})
  ];
  check(r.customComparison?.mode==='recorded_totals');
  {
    const c=r.customComparison;
    const difference=c.salesDifference.startsWith('-')?'-'+money(c.salesDifference.slice(1)):money(c.salesDifference);
    sections.push(note('Revenue comparison uses the dashboard default: recorded totals. Base: '+dateTime(c.base.startAt)+' to '+dateTime(c.base.endExclusiveAt)+' (exclusive). Target: '+dateTime(c.target.startAt)+' to '+dateTime(c.target.endExclusiveAt)+' (exclusive). '+(c.equalDuration?'Equal reporting duration.':'Unequal reporting durations; current-month totals are month to date.')),
      table('Revenue Comparison',['Period','Invoiced Sales','Invoices','Sales Growth'],[
        [c.base.month,money(c.base.invoicedSales),c.base.invoiceCount,'N/A'],
        [c.target.month,money(c.target.invoicedSales),c.target.invoiceCount,percent(c.percentageChange)]
      ],{chart:chart('bar',[1],{money:true})}),note('Target minus base invoiced sales: '+difference+'. Percentage change is N/A when the base is zero.'));
  }
  sections.push(table('Client Contribution',['Client ID',{label:'Client',weight:2},'Invoiced Sales','Invoices','Contribution'],
    r.clientContribution.map(row=>[row.clientId,row.clientName,money(row.invoicedSales),row.invoiceCount,percent(row.contributionPercentage)])),
    table('Invoice Records - Issued in Selected Month',['Invoice','Client ID',{label:'Client',weight:1.7},'Issued (PHT)','Billed','Collected at Cutoff','Outstanding at Cutoff','Payment Status'],
      records.items.map(row=>['INV-'+row.invoiceId.padStart(3,'0'),row.clientId,row.clientName,row.issuedDatePHT,money(row.billed),money(row.paid),money(row.remaining),label(row.paymentStatus)])));
  return document('Revenue Report',r,sections);
}

export function salesPipeline(r){
  const p=r.pipeline;
  check(p.basis==='inquiry_creation_cohort' && p.inquiries===r.summary.inquiries &&
    p.confirmed<=p.poReceived && p.poReceived<=p.quoted && p.quoted<=p.inquiries);
  return [
    note('Sales conversion follows inquiries created in the selected month, with verified events before the reporting cutoff. Activity totals may include older inquiry cohorts. Current record status is not a historical status snapshot.'),
    table('Sales Conversion Pipeline',['Stage','Inquiries in Cohort'],[
      ['Inquiries',p.inquiries],['Quoted',p.quoted],['PO Received',p.poReceived],['Confirmed',p.confirmed]
    ],{chart:chart('bar',[1])}),
    table('Conversion Rates',['Metric','Rate'],[
      ['Inquiry to Quotation',percent(p.inquiryToQuotation)],['Quotation to PO',percent(p.quotationToPO)],['Overall Conversion',percent(p.overallConversion)]
    ])
  ];
}
export function buildOwnerSalesDocument(r){
  const s=r.summary, records=r.records;
  completeDailySeries(r);
  const annual=r.annualActivity;
  check(annual?.period?.month?.startsWith(r.period.month.slice(0,4)+'-') &&
    Array.isArray(annual.series) && annual.series.length===Number(annual.period.month.slice(5)) &&
    annual.series.every((row,i)=>row.month===r.period.month.slice(0,4)+'-'+String(i+1).padStart(2,'0')));
  check(records.inquiries.length===s.inquiries && records.quotations.length===s.quotationsSent);
  const confirmed=records.purchaseOrders.filter(row=>row.validatedInPeriod);
  check(confirmed.length===s.confirmedOrders && sumMoney(confirmed,'amount')===cents(s.confirmedOrderValue));
  check(records.purchaseOrders.filter(row=>row.receivedInPeriod).length===s.purchaseOrdersReceived &&
    records.purchaseOrders.filter(row=>row.rejectedInPeriod).length===s.purchaseOrdersRejected);
  const keys=['inquiries','quotationsSent','purchaseOrdersReceived','confirmedOrders'];
  for(const key of keys) check(r.dailySeries.reduce((n,row)=>n+row[key],0)===s[key]);
  check(sumMoney(r.dailySeries,'confirmedOrderValue')===cents(s.confirmedOrderValue));
  return document('Sales Report',r,[
    note('Reporting activity: '+dateTime(r.period.startAt)+' to '+dateTime(r.period.endExclusiveAt)+' (exclusive). Inquiries use creation timestamps, quotations use verified sending timestamps, and confirmations use PO validation events. Confirmed value is the gross validated quotation amount.'),
    table('Sales KPIs',['Metric','Value'],[['Inquiries',s.inquiries],['Quotations Sent',s.quotationsSent],['Confirmed Orders',s.confirmedOrders],['Confirmed Order Value',money(s.confirmedOrderValue)]]),
    ...salesPipeline(r),
    table('Daily Sales Activity',['Date','Inquiries','Quotations Sent','POs Received','Confirmed Orders','Confirmed Order Value'],
      r.dailySeries.map(row=>[row.date,...keys.map(key=>row[key]),money(row.confirmedOrderValue)]),{chart:chart('bar',[1,2,3,4])}),
    note('Annual activity follows the Sales dashboard year view through '+annual.period.month+'; it is independent of the selected-month activity and creation-cohort pipeline. Cutoff: '+dateTime(annual.period.endExclusiveAt)+' (exclusive).'),
    table('Sales Activity - Calendar Year',['Month','Inquiries','Quotations Sent','POs Received','Confirmed Orders','Confirmed Order Value'],
      annual.series.map(row=>[row.month+(row.monthToDate?' (MTD)':''),...keys.map(key=>row[key]),money(row.confirmedOrderValue)]),{chart:chart('bar',[1,2,3,4])}),
    table('Inquiry Records',['Inquiry','Client ID',{label:'Client',weight:2},'Submitted (PHT)','Current Status'],
      records.inquiries.map(row=>[row.inquiryReference,row.clientId,row.clientName,dateTime(row.submittedAt),label(row.currentStatus)])),
    table('Quotation Records',['Quotation','Inquiry',{label:'Client',weight:1.7},'Revision','Sent (PHT)','Amount','Current Status'],
      records.quotations.map(row=>[row.quotationReference,row.inquiryReference,row.clientName,row.revisionNumber??'N/A',dateTime(row.sentAt),money(row.amount),label(row.currentStatus)])),
    table('Purchase Order Records',['PO','Quotation',{label:'Client',weight:1.6},'Received (PHT)','Validated (PHT)','Rejected (PHT)','Amount','Decision / Current Status'],
      records.purchaseOrders.map(row=>[row.purchaseOrderReference,row.quotationReference,row.clientName,dateTime(row.receivedAt),dateTime(row.validatedAt),dateTime(row.rejectedAt),money(row.amount),label(row.decisionStatus)+' / '+label(row.currentStatus)]))
  ]);
}

export function productionTotals(schedule){
  return schedule.buckets.reduce((s,row)=>{
    for(const key of ['completed','inProgress','pending','overdue']) s[key]+=row[key];
    return s;
  },{completed:0,inProgress:0,pending:0,overdue:0});
}
export function buildOwnerProductionDocument(r){
  const s=r.schedule, p=r.performance, totals=productionTotals(s);
  check(s.month===p.month && s.chartTotal+s.exceptions.length===s.scheduled);
  const jobs=s.buckets.flatMap(bucket=>bucket.jobs.map(row=>({...row,bucket:bucket.label,exception:null})));
  jobs.push(...s.exceptions.map(row=>({...row,category:null,bucket:'Schedule exception',exception:row.reason})));
  check(jobs.length===s.scheduled && new Set(jobs.map(row=>row.job.id)).size===s.scheduled);
  check(p.stages.reduce((n,row)=>n+row.completedStages,0)===p.completedStages &&
    p.stages.every(row=>row.records.length===row.completedStages &&
      row.records.filter(record=>record.eligible).length===row.measuredStages &&
      row.unavailableStages===row.completedStages-row.measuredStages) &&
    p.stages.reduce((n,row)=>n+row.measuredStages,0)===p.measuredStages &&
    p.stages.reduce((n,row)=>n+row.unavailableStages,0)===p.unavailableStages);
  return document('Production Report',r,[
    note('Schedule basis: production due month '+s.month+'. Status and overdue classification are live as of '+s.today+'. Weekend deadlines and unverifiable statuses remain schedule exceptions, as on the CEO dashboard; they are not reassigned to weekday chart buckets.'),
    table('Production KPIs',['Metric','Count'],[['Scheduled Job Orders',s.scheduled],['Completed',totals.completed],['In Progress',totals.inProgress],['Overdue',totals.overdue]]),
    table('Production Schedule Monitoring',['Week','Start','End','Completed','In Progress','Pending','Overdue','On Hold'],
      s.buckets.map(row=>[row.label,row.start,row.end,row.completed,row.inProgress,row.pending,row.overdue,row.onHold]),{chart:chart('stacked',[3,4,5,6])}),
    note('On-hold jobs are included under their underlying status; overdue jobs remain overdue. Completion timeliness uses the verified Philippine completion date against the production due date.'),
    table('Scheduled Job Order Records',['JO',{label:'Client',weight:1.6},'Production Due','Completion (PHT)','Timeliness','Category','On Hold / Reason','Schedule Bucket'],
      jobs.map(({job,category,bucket,exception})=>{
        const time=productionTimeliness(job,productionStatus(job,s.today)==='completed'?'completed':category);
        return [job.reference,job.clientName,job.productionDueDate,time.completedDate??'N/A',label(time.status),exception?'Schedule Exception / '+label(job.status):label(category),
          exception?label(exception):(job.manualHold||job.paused?label(job.manualHoldReason??job.pauseReason??'On hold'):'No'),bucket];
      })),
    note('Stage performance basis: stages completed in '+p.month+' (Philippine time), independently of the JO due month. Net duration subtracts the union of recorded manual holds and material-shortage intervals; overlapping holds are counted once. Unverifiable durations remain unavailable.'),
    table('Stage Performance KPIs',[{label:'Metric',weight:1.5},{label:'Value'}],[['Job Orders Covered',p.jobOrdersCovered],['Completed Stages',p.completedStages],['Measured Stages',p.measuredStages],['Unavailable Stages',p.unavailableStages],['Recorded Hold Duration',stageDuration(p.totalHoldMs)],['Longest Average Stage',p.longestAverageStages.map(row=>row.stageName).join(', ')||'N/A'],['Unassigned Completion Dates',p.unassignedCompletionDates]],{layout:'summary-grid',keepTogether:true}),
    table('Average Net Duration by Stage',['Stage',{label:'Average Net (ms)',format:'decimal-2'},'Completed','Measured','Unavailable','Total Elapsed','Total Hold','Total Net'],
      p.stages.map(row=>[row.stageName,row.averageNetMs,row.completedStages,row.measuredStages,row.unavailableStages,stageDuration(row.totalElapsedMs),stageDuration(row.totalHoldMs),stageDuration(row.totalNetMs)]),{chart:chart('bar',[1])}),
    table('Completed Stage Records',['Stage','JO','Started (PHT)','Completed (PHT)','Elapsed','Manual Hold','Shortage Hold','Combined Hold','Net / Unavailable Reason'],
      p.stages.flatMap(stage=>stage.records.map(row=>[stage.stageName,row.reference??row.jobOrderId,dateTime(row.startedAt),dateTime(row.completedAt),stageDuration(row.elapsedMs),stageDuration(row.manualHoldMs),stageDuration(row.shortageHoldMs),stageDuration(row.holdMs),row.eligible?stageDuration(row.netMs):label(row.reason)]))),
    note('Stage averages are expressed in milliseconds. PDF averages display up to two decimal places; CSV retains the source average precision. Stage durations preserve milliseconds using the same adaptive ms/sec/min/hrs presentation as the dashboard.')
  ]);
}

export function buildOwnerInventoryDocument(r){
  const s=r.stock,m=r.movements,h=r.shortages;
  check(m.month===r.month && h.month===r.month && s.materials.length===s.total && s.categories.reduce((n,row)=>n+row.total,0)===s.total);
  for(const status of ['healthy','low','out','unknown']){
    check(s.materials.filter(row=>row.status===status).length===s.counts[status] &&
      s.categories.reduce((n,row)=>n+row[status],0)===s.counts[status]);
  }
  const movements=m.weeks.flatMap(row=>row.records);
  check(movements.length===m.totals.stockIn+m.totals.stockOut && movements.length+m.totals.excluded===m.totalRecords);
  for(const key of ['stockIn','stockOut','excluded']) check(m.weeks.reduce((n,row)=>n+row[key],0)===m.totals[key]);
  for(const key of ['pending','supplied','resolved']) check(h.records[key].length===h.counts[key]);
  // Match RealOwnerInventoryMovements: only weeks that have started by the
  // source generation date are observed. Do not turn upcoming weeks into zero
  // activity, or alter the service's event counts / reporting cutoff.
  const movementDay=new Date(Date.parse(m.generatedAt)+28800000).toISOString().slice(0,10);
  const movementTrend=m.weeks.map(row=>{
    const upcoming=row.start>movementDay;
    if(upcoming)check(row.stockIn===0 && row.stockOut===0 && row.excluded===0 && row.records.length===0);
    return [row.label+(upcoming?' (Upcoming)':''),row.start,row.end,
      upcoming?null:row.stockIn,upcoming?null:row.stockOut,upcoming?null:row.excluded,
      upcoming?'Upcoming':row.end>=movementDay?'Week to date':'Elapsed'];
  });
  return document('Inventory Report',r,[
    note('Stock levels and category distribution are live snapshots generated '+dateTime(r.generatedAt)+', not historical month-end inventory. The selected month applies to stock movements and resolved shortages. Unverified quantities and thresholds remain N/A. No inventory valuation is calculated.'),
    table('Stock Status - Live',['Metric','Materials'],[['Total Materials',s.total],['In Stock',s.counts.healthy],['Low Stock',s.counts.low],['Out of Stock',s.counts.out],['Not Recorded',s.counts.unknown]]),
    table('Material Category Distribution - Live',['Category','Materials','In Stock','Low Stock','Out of Stock','Not Recorded'],
      s.categories.map(row=>[row.label,row.total,row.healthy,row.low,row.out,row.unknown]),{chart:chart('stacked',[2,3,4,5])}),
    table('Stock Movement Trends - Event Counts',['Week','Start','End','Stock In','Stock Out','Excluded','Reporting Basis'],
      movementTrend,{chart:chart('line',[3,4])}),
    note('Upcoming weeks after '+movementDay+' have not been observed: they have no plotted values and counts are N/A in PDF / blank in CSV. Started weeks retain actual event counts, including genuine zero activity; the current week is week to date. Stock movement charts count verified movement events, not quantities across different units. Supplier restocks are Stock In; JO consumption and shortage supply are Stock Out. '+m.totals.excluded+' opening observations, corrections or unverifiable movements are excluded from the trend and supporting verified records.'),
    table('Material Stock Records - Live',[
      {label:'Material ID',weight:0.5},{label:'Item Code',weight:1.1},{label:'Material',weight:3},
      {label:'Category',weight:1},{label:'Quantity',weight:0.7},{label:'Unit',weight:0.5},
      {label:'Threshold',weight:0.7},{label:'Stock Status',weight:0.85}],
      s.materials.map(row=>[row.id,row.itemCode??'N/A',row.name,row.categoryLabel,row.quantity===null?'N/A':String(row.qtyInStock),row.unit,row.verifiedThreshold===null?'N/A':String(row.threshold),({healthy:'In Stock',low:'Low Stock',out:'Out of Stock',unknown:'Not Recorded'})[row.status]])),
    table('Verified Stock Movement Records',['Movement ID',{label:'Material',weight:1.5},'Recorded (PHT)','Category',
      {label:'Previous Qty',csvType:'decimal-4'},{label:'Change',csvType:'decimal-4'},
      {label:'New Qty',csvType:'decimal-4'},'Unit','JO / Reference'],
      movements.map(row=>[row.id,row.material,dateTime(row.recordedAt),label(row.category),row.previousQty,row.quantityChange,row.newQty,row.unit,row.jobOrderReference??row.reference??'N/A'])),
    table('Material Shortage KPIs',['Metric','Value','Basis'],[['Pending',h.counts.pending,'Awaiting supply - Live'],['Supplied',h.counts.supplied,'Awaiting receipt - Live'],['Resolved',h.counts.resolved,'Selected resolution month'],['Affected Active JOs',h.affectedActiveJobOrders,'Live'],['Average Resolution Time',duration(h.averageResolutionMs),'Selected resolution month']]),
    ...['pending','supplied','resolved'].map(key=>table(label(key)+' Shortage Records'+(key==='resolved'?' - Selected Month':' - Live'),
      ['Shortage ID','JO',{label:'Material / Description',weight:2},'Required Qty','Unit','Reported (PHT)','Supplied (PHT)','Resolved (PHT)','Supply Duration','Resolution / Elapsed'],
      h.records[key].map(row=>[row.id,row.jobOrderReference,row.material+(row.description?' / '+row.description:''),row.quantityNeeded,row.unit,dateTime(row.reportedAt),dateTime(row.suppliedAt),dateTime(row.resolvedAt),duration(row.supplyDurationMs),duration(row.resolutionDurationMs??row.elapsedMs)])))
  ]);
}

export function buildOwnerPaymentsDocument(r){
  const m=r.monthlySummary,o=r.overallPosition,a=r.receivables;
  check(cents(m.previousUnpaidBalance)+cents(m.newInvoices)-cents(m.paymentsApplied)===cents(m.remainingInvoiceBalance));
  check(cents(o.totalBilled)-cents(o.totalPaid)===cents(o.remainingBalance) && o.remainingBalance===m.remainingInvoiceBalance);
  check(r.invoiceRecords.length===o.invoiceCount && r.clientAccounts.length===o.clientCount && r.paymentTransactions.length===m.paymentCount);
  for(const [key,total] of [['billed','totalBilled'],['paid','totalPaid'],['remaining','remainingBalance']]){
    check(sumMoney(r.invoiceRecords,key)===cents(o[total]) && sumMoney(r.clientAccounts,key)===cents(o[total]));
  }
  check(sumMoney(r.paymentTransactions,'amount')===cents(m.paymentsApplied));
  check(['notYetDue','overdue','awaitingDueDate','unverified'].reduce((n,key)=>n+cents(a[key]),0n)===cents(o.remainingBalance));
  check(Object.values(r.invoiceStatus).reduce((n,v)=>n+v,0)===o.invoiceCount);
  return document('Payments Report',r,[financialBasis(r),
    table('Monthly Account Summary',['Metric','Amount'],[['Opening Balance',money(m.previousUnpaidBalance)],['New Billings',money(m.newInvoices)],['Collections',money(m.paymentsApplied)],['Closing Balance',money(m.remainingInvoiceBalance)]]),
    table('Overall Receivables - At Reporting Cutoff',['Metric','Value'],[['Total Billed',money(o.totalBilled)],['Total Collected',money(o.totalPaid)],['Outstanding',money(o.remainingBalance)],['Collection Progress',percent(o.paidPercentage)],['Invoices',o.invoiceCount],['Client Accounts',o.clientCount]]),
    table('Collection Progress',['Position','Amount'],[['Collected',money(o.totalPaid)],['Outstanding',money(o.remainingBalance)]],{chart:chart('bar',[1],{money:true})}),
    table('Receivables Breakdown',['Classification','Outstanding','Invoices'],[
      ['Not Yet Due',money(a.notYetDue),a.notYetDueCount],['Overdue',money(a.overdue),a.overdueCount],['Awaiting Due Date',money(a.awaitingDueDate),a.awaitingDueDateCount],['Unverified',money(a.unverified),a.unverifiedCount]
    ],{chart:chart('bar',[1],{money:true})}),
    table('Invoice Status Distribution',['Status','Invoices'],[['Fully Paid',r.invoiceStatus.fullyPaid],['Partially Paid',r.invoiceStatus.partiallyPaid],['Unpaid',r.invoiceStatus.unpaid]],{chart:chart('bar',[1])}),
    table('Client Account Records',['Client ID',{label:'Client',weight:2},'Billed','Collected','Outstanding','Invoices'],
      r.clientAccounts.map(row=>[row.clientId,row.clientName,money(row.billed),money(row.paid),money(row.remaining),row.invoiceCount])),
    table('Invoice Records - Issued Through Cutoff',[
      {label:'Invoice',weight:0.9},{label:'PO ID',weight:0.5},{label:'Client ID',weight:0.75},
      {label:'Client',weight:1.4},{label:'Issued (PHT)',weight:1},
      {label:'Billed',weight:1.3,noWrap:true},{label:'Collected',weight:1.3,noWrap:true},
      {label:'Outstanding',weight:1.3,noWrap:true},{label:'Payment Status',weight:1.05},
      {label:'Verified Due Date',weight:1},{label:'Receivable Status',weight:1.15}],
      r.invoiceRecords.map(row=>['INV-'+row.invoiceId.padStart(3,'0'),row.purchaseOrderId,row.clientId,row.clientName,row.issuedDatePHT,money(row.billed),money(row.paid),money(row.remaining),label(row.paymentStatus),row.dueOn??'N/A',label(row.receivableStatus)])),
    table('Verified Payment History - Approved in Selected Month',['Payment ID','Invoice','PO ID','Client ID',{label:'Client',weight:1.8},'Accounting Approval (PHT)','Type','Amount'],
      r.paymentTransactions.map(row=>[row.paymentId,'INV-'+row.invoiceId.padStart(3,'0'),row.purchaseOrderId,row.clientId,row.clientName,dateTime(row.approvedAt),label(row.paymentType),money(row.amount)])),
    note('Client and invoice balances include all verified invoices issued through the reporting cutoff and payments approved before that cutoff. Payment history lists approvals in the selected month. Historical balances do not reconstruct unsupported adjustments or unverified due-date histories.')
  ]);
}
