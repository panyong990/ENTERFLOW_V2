import {id,object,text,date,paging,requireThat,ok,rows,one,failure} from './core.js';
import {invoiceFrom,invoiceDisplay} from './reads.js';
import {accountingInvoiceColumns,accountingPaymentColumns,accountingPaymentFrom} from './accounting-read-projections.js';
import {presentInvoiceQuotationReferences} from './quotation-display-reference.js';
import {readWarehouseSnapshot} from '../services/warehouse-read-snapshot.js';

export function validateLedgerQuery(query) {
  object(query,['section','q','status','from','to','page','pageSize']);
  requireThat(['downpayment','active-cycle','fulfillment','history'].includes(query.section));
  const status=query.status??'ALL';
  requireThat((['fulfillment','history'].includes(query.section)?['ALL']:query.section==='downpayment'?['ALL','AWAITING VERIFICATION','VERIFIED','REJECTED']:['ALL','AWAITING VERIFICATION','REJECTED','PAID/COMPLETED']).includes(status));
  for(const key of ['page','pageSize'])requireThat(query[key]===undefined||typeof query[key]==='string'&&/^[1-9]\d*$/.test(query[key]));
  const page=paging({...query,pageSize:query.pageSize??'10'});
  const q=query.q===undefined?'':text(query.q,254,false);
  const from=query.from?date(query.from):null,to=query.to?date(query.to):null;
  requireThat(!from||!to||from<=to);
  return {...page,section:query.section,status,q,from,to};
}

export function ledgerFilter(q) {
  const paid="(e.status='paid' AND e.outstandingAmount=0 AND e.hasPendingProof=0)";
  const cycle="EXISTS(SELECT 1 FROM ledger_payments lp WHERE lp.invoiceId=e.id AND lp.paymentType IN ('BALANCE_PAYMENT','FULL_PAYMENT'))";
  const where=[q.section==='history'?paid:q.section==='fulfillment'?"e.fulfillmentStatus='completed' AND e.signedDeliveryReceiptReceivedAt IS NOT NULL":q.section==='downpayment'?`NOT ${cycle}`:cycle];
  // Active ledger excludes fully settled invoices. The existing cycle filter
  // PAID/COMPLETED therefore remains empty here; history is a separate view.
  if(!['fulfillment','history'].includes(q.section))where.push(`NOT ${paid}`);
  const params=[];
  if(q.q){where.push("(LOCATE(?,e.reference)>0 OR LOCATE(?,e.legacyInvoiceReference)>0 OR LOCATE(?,e.businessPurchaseOrderReference)>0 OR LOCATE(?,e.legacyPurchaseOrderReference)>0 OR LOCATE(?,e.companyName)>0 OR LOCATE(?,e.orderReference)>0)");params.push(...Array(6).fill(q.q));}
  if(q.from){where.push('e.issuedOn>=?');params.push(q.from);}
  if(q.to){where.push('e.issuedOn<=?');params.push(q.to);}
  if(q.status!=='ALL'){
    if(q.status==='PAID/COMPLETED')where.push(paid);
    else{
      const status={'AWAITING VERIFICATION':'pending',VERIFIED:'verified',REJECTED:'rejected'}[q.status];
      where.push(`EXISTS(SELECT 1 FROM ledger_payments fp WHERE fp.invoiceId=e.id AND fp.verificationStatus=?${q.section==='downpayment'?" AND fp.paymentType='DOWNPAYMENT'":''})`);params.push(status);
    }
  }
  return {sql:where.join(' AND '),params};
}

export function createAccountingLedgerRead({db}) {
  return async(actor,query={})=>{
    try{
      requireThat(actor?.roleCode==='accounting'&&actor.accountType==='employee'&&id(actor.userId),'FORBIDDEN');
      const q=validateLedgerQuery(query),filter=ledgerFilter(q);
      return await readWarehouseSnapshot(db,async c=>{
        const prefix=`WITH ledger_payments AS (SELECT ${accountingPaymentColumns} FROM ${accountingPaymentFrom}),
          ledger_invoices AS (SELECT ${accountingInvoiceColumns} FROM ${invoiceFrom} JOIN client c ON c.client_id=i.client_id) `;
        const count=await one(c,`${prefix}SELECT COUNT(DISTINCT e.id) total FROM ledger_invoices e WHERE ${filter.sql}`,filter.params);
        const total=Number(count.total);requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');
        const page=Math.min(q.page,Math.max(1,Math.ceil(total/q.pageSize)));
        const invoices=await rows(c,`${prefix}SELECT e.* FROM ledger_invoices e WHERE ${filter.sql} ORDER BY e.issuedOn DESC,CAST(e.id AS UNSIGNED) DESC LIMIT ? OFFSET ?`,[...filter.params,String(q.pageSize),String((page-1)*q.pageSize)]);
        const ids=invoices.map(r=>r.id),marks=ids.map(()=>'?').join(',');
        if(!ids.length)return ok({items:[],payments:[],proofs:[],total,page,pageSize:q.pageSize});
        const rawPayments=await rows(c,`SELECT ${accountingPaymentColumns} FROM ${accountingPaymentFrom} WHERE r.invoice_id IN (${marks}) ORDER BY r.receipt_id DESC`,ids);
        const payments=new Map();
        for(const payment of rawPayments){
          const previous=payments.get(payment.id);
          // Do not invent one type/date if historical transaction links conflict.
          requireThat(!previous||JSON.stringify(previous)===JSON.stringify(payment),'SERVICE_UNAVAILABLE');
          payments.set(payment.id,payment);
        }
        const proofs=await rows(c,`SELECT CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,q.downpayment_amount requiredDownpayment,(SELECT CAST(MIN(f.document_id) AS CHAR) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id AND d.storage_status='available' WHERE f.receipt_id=r.receipt_id) fileId FROM proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE r.invoice_id IN (${marks}) ORDER BY r.sent_at DESC,r.receipt_id DESC`,ids);
        const receipts=await rows(c,`SELECT CAST(t.invoice_id AS CHAR) invoiceId,COUNT(*) paymentCount,COUNT(t.official_receipt_document_id) linkedCount,COUNT(DISTINCT t.official_receipt_document_id) documentCount,CAST(MIN(t.official_receipt_document_id) AS CHAR) documentId,MIN(d.file_name) filename,MIN(d.uploaded_at) issuedAt,MIN(d.storage_status) storageStatus,MIN(d.mime_type) mimeType FROM payment_transaction t LEFT JOIN document d ON d.document_id=t.official_receipt_document_id WHERE t.invoice_id IN (${marks}) AND t.approval_status='approved' GROUP BY t.invoice_id`,ids);
        for(const invoice of invoices){
          invoice.officialReceiptDocumentId=null;invoice.officialReceiptReference=null;invoice.officialReceiptIssuedAt=null;invoice.officialReceiptStatus='not_issued';
          const r=receipts.find(r=>r.invoiceId===invoice.id);
          if(!Number(r?.linkedCount??0))continue;
          if(Number(r.documentCount)!==1||Number(r.linkedCount)!==Number(r.paymentCount)){invoice.officialReceiptStatus='conflict';continue;}
          if(r.storageStatus!=='available'||r.mimeType!=='application/pdf'||!/^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(r.filename??'')||!r.filename.endsWith('-'+invoice.id.padStart(4,'0')+'.pdf')){invoice.officialReceiptStatus='unavailable';continue;}
          invoice.officialReceiptDocumentId=r.documentId;invoice.officialReceiptReference=r.filename.slice(0,-4);invoice.officialReceiptIssuedAt=r.issuedAt;invoice.officialReceiptStatus='issued';
        }
        const items=await presentInvoiceQuotationReferences(c,invoices);
        return ok({items:items.map(invoiceDisplay),payments:[...payments.values()],proofs,total,page,pageSize:q.pageSize});
      });
    }catch(error){return failure(error);}
  };
}
