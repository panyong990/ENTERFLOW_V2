import {id,object,text,date,paging,requireThat,ok,rows,one,failure} from './core.js';
import {invoiceFrom,termDisplay} from './reads.js';
import {accountingInvoiceColumns,accountingLedgerPaymentColumns,accountingPaymentColumns,accountingPaymentFrom} from './accounting-read-projections.js';
import {presentInvoiceQuotationReferences} from './quotation-display-reference.js';
import {readWarehouseSnapshot} from '../services/warehouse-read-snapshot.js';
import {ledgerActivationColumns,ledgerBadgeSql,ledgerInvoiceStatusSql,ledgerLifecycleSql,ledgerSettledSql,ledgerStatuses} from './accounting-ledger-policy.js';
import {manilaDate} from '../../../shared/quotationValidity.mjs';

const fulfillment = "e.fulfillmentStatus='completed' AND e.signedDeliveryReceiptReceivedAt IS NOT NULL";
const order = 'e.issuedOn DESC,CAST(e.id AS UNSIGNED) DESC';

export function validateLedgerQuery(query) {
  object(query,['section','q','status','from','to','page','pageSize','downpaymentStatus','cycleStatus']);
  requireThat(['downpayment','active-cycle','fulfillment','history','reminder-preview'].includes(query.section));
  const status=query.status??'ALL';
  requireThat(status==='ALL'||ledgerStatuses[query.section]?.includes(status));
  const {downpaymentStatus,cycleStatus}=query;
  if(query.section==='reminder-preview'){
    requireThat((downpaymentStatus===undefined||['ALL',...ledgerStatuses.downpayment].includes(downpaymentStatus)) &&
      (cycleStatus===undefined||['ALL',...ledgerStatuses['active-cycle']].includes(cycleStatus)));
  }else requireThat(downpaymentStatus===undefined&&cycleStatus===undefined);
  for(const key of ['page','pageSize'])requireThat(query[key]===undefined||typeof query[key]==='string'&&/^[1-9]\d*$/.test(query[key]));
  const page=paging({...query,pageSize:query.pageSize??'10'});
  const q=query.q===undefined?'':text(query.q,254,false);
  const from=query.from?date(query.from):null,to=query.to?date(query.to):null;
  requireThat(!from||!to||from<=to);
  return {...page,section:query.section,status,q,from,to,downpaymentStatus,cycleStatus};
}

function invoiceScope(q) {
  const where=[];
  const params=[];
  if(q.q){where.push("(LOCATE(?,e.reference)>0 OR LOCATE(?,e.legacyInvoiceReference)>0 OR LOCATE(?,e.businessPurchaseOrderReference)>0 OR LOCATE(?,e.legacyPurchaseOrderReference)>0 OR LOCATE(?,e.companyName)>0 OR LOCATE(?,e.orderReference)>0)");params.push(...Array(6).fill(q.q));}
  if(q.from){where.push('e.issuedOn>=?');params.push(q.from);}
  if(q.to){where.push('e.issuedOn<=?');params.push(q.to);}
  return {where,params};
}

export function ledgerFilter(q) {
  if(q.section==='reminder-preview')return {sql:'e.id IN (SELECT id FROM reminder_invoices)',params:[]};
  const {where,params}=invoiceScope(q);
  if(q.section==='fulfillment')where.push(fulfillment);
  else{
    where.push(`e.status IN (${ledgerInvoiceStatusSql})`,'e.ledgerSection=?');
    params.push(q.section);
    if(q.status!=='ALL'){where.push('e.ledgerStatus=?');params.push(q.status);}
  }
  return {sql:where.join(' AND '),params};
}

// Preserve the exact three former preview scopes for the existing reminder
// dialog only. The payment ledger itself never uses these legacy predicates.
function reminderPreview(q) {
  const {where,params}=invoiceScope(q);
  const balanceProof="EXISTS(SELECT 1 FROM legacy_payments p WHERE p.invoiceId=e.id AND p.paymentType IN ('BALANCE_PAYMENT','FULL_PAYMENT'))";
  const statusFor={'AWAITING VERIFICATION':'pending',VERIFIED:'verified',REJECTED:'rejected'};
  const preview=(stage,status,downpayment)=>{
    const statusClause=statusFor[status]
      ? [`EXISTS(SELECT 1 FROM legacy_payments p WHERE p.invoiceId=e.id AND p.verificationStatus=?${downpayment?" AND p.paymentType='DOWNPAYMENT'":''})`] : [];
    return {
      sql:`SELECT e.id FROM ledger_invoices e WHERE ${[...where,stage,...statusClause].join(' AND ')} ORDER BY ${order} LIMIT 5`,
      params:[...params,...(statusClause.length?[statusFor[status]]:[])]
    };
  };
  const scopes=[preview(`NOT ${ledgerSettledSql} AND NOT ${balanceProof}`,q.downpaymentStatus,true),
    preview(`NOT ${ledgerSettledSql} AND ${balanceProof}`,q.cycleStatus,false),preview(fulfillment)];
  return {sql:`, legacy_payments AS (SELECT ${accountingPaymentColumns} FROM ${accountingPaymentFrom}),
    reminder_invoices AS (${scopes.map(({sql},i)=>`SELECT id FROM (${sql}) preview_${i}`).join(' UNION ')})`,
    params:scopes.flatMap(scope=>scope.params)};
}

export function createAccountingLedgerRead({db,now=()=>new Date()}) {
  return async(actor,query={})=>{
    try{
      requireThat(actor?.roleCode==='accounting'&&actor.accountType==='employee'&&id(actor.userId),'FORBIDDEN');
      const q=validateLedgerQuery(query),filter=ledgerFilter(q);
      return await readWarehouseSnapshot(db,async c=>{
        const preview=q.section==='reminder-preview'?reminderPreview(q):{sql:'',params:[]};
        const cutoff=now();
        const prefix=`WITH ledger_clock AS (SELECT CAST(? AS DATETIME(3)) ledgerAsOf, CAST(? AS DATE) ledgerToday),
          invoice_evidence AS (SELECT ${accountingInvoiceColumns}${ledgerActivationColumns}, clock.ledgerToday
          FROM ${invoiceFrom} JOIN client c ON c.client_id=i.client_id CROSS JOIN ledger_clock clock),
          invoice_lifecycle AS (SELECT e.*, ${ledgerLifecycleSql} ledgerSection FROM invoice_evidence e),
          ledger_invoices AS (SELECT e.*, ${ledgerBadgeSql} ledgerStatus FROM invoice_lifecycle e)${preview.sql} `;
        const params=[cutoff.toISOString().slice(0,23).replace('T',' '),manilaDate(cutoff),...preview.params,...filter.params];
        const count=await one(c,`${prefix}SELECT COUNT(DISTINCT e.id) total FROM ledger_invoices e WHERE ${filter.sql}`,params);
        const total=Number(count.total);requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');
        const page=Math.min(q.page,Math.max(1,Math.ceil(total/q.pageSize)));
        const invoices=await rows(c,`${prefix}SELECT e.* FROM ledger_invoices e WHERE ${filter.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,[...params,String(q.pageSize),String((page-1)*q.pageSize)]);
        const ids=invoices.map(r=>r.id),marks=ids.map(()=>'?').join(',');
        if(!ids.length)return ok({items:[],payments:[],proofs:[],total,page,pageSize:q.pageSize});
        const rawPayments=await rows(c,`SELECT ${accountingLedgerPaymentColumns} FROM ${accountingPaymentFrom}
          WHERE r.invoice_id IN (${marks}) ORDER BY r.receipt_id DESC`,ids);
        const payments=new Map();
        for(const payment of rawPayments){
          const previous=payments.get(payment.id);
          // A proof can have several historical transaction links. Keep the
          // proof reviewable and expose only type/date values that agree.
          payments.set(payment.id, previous ? {
            ...previous,
            paymentType: previous.paymentType === payment.paymentType ? previous.paymentType : null,
            paidOn: previous.paidOn === payment.paidOn ? previous.paidOn : null
          } : payment);
        }
        const proofs=await rows(c,`SELECT CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,CAST(q.inquiry_id AS CHAR) orderId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,q.downpayment_amount requiredDownpayment,(SELECT CAST(MIN(f.document_id) AS CHAR) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id AND d.storage_status='available' WHERE f.receipt_id=r.receipt_id) fileId,(SELECT COUNT(*)>0 AND SUM(d.storage_status='available')=COUNT(*) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id WHERE f.receipt_id=r.receipt_id) evidenceComplete FROM proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE r.invoice_id IN (${marks}) ORDER BY r.sent_at DESC,r.receipt_id DESC`,ids);
        const receipts=await rows(c,`SELECT CAST(t.invoice_id AS CHAR) invoiceId,COUNT(*) paymentCount,COUNT(t.official_receipt_document_id) linkedCount,COUNT(DISTINCT t.official_receipt_document_id) documentCount,CAST(MIN(t.official_receipt_document_id) AS CHAR) documentId,MIN(d.file_name) filename,MIN(d.uploaded_at) issuedAt,MIN(d.storage_status) storageStatus,MIN(d.mime_type) mimeType FROM payment_transaction t LEFT JOIN document d ON d.document_id=t.official_receipt_document_id WHERE t.invoice_id IN (${marks}) AND t.approval_status='approved' GROUP BY t.invoice_id`,ids);
        for(const invoice of invoices){
          invoice.officialReceiptDocumentId=null;invoice.officialReceiptReference=null;invoice.officialReceiptIssuedAt=null;invoice.officialReceiptStatus='not_issued';
          const r=receipts.find(r=>r.invoiceId===invoice.id);
          if(!Number(r?.linkedCount??0))continue;
          if(Number(r.documentCount)!==1||Number(r.linkedCount)!==Number(r.paymentCount)){invoice.officialReceiptStatus='conflict';continue;}
          if(r.storageStatus!=='available'||r.mimeType!=='application/pdf'||!/^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(r.filename??'')||!r.filename.endsWith('-'+invoice.id.padStart(4,'0')+'.pdf')){invoice.officialReceiptStatus='unavailable';continue;}
          invoice.officialReceiptDocumentId=r.documentId;invoice.officialReceiptReference=r.filename.slice(0,-4);invoice.officialReceiptIssuedAt=r.issuedAt;invoice.officialReceiptStatus='issued';
        }
        // Invoice balances count every approved transaction, including records without a proof.
        const transactions=await rows(c,`SELECT CAST(t.payment_id AS CHAR) id,CAST(t.invoice_id AS CHAR) invoiceId,
          CAST(t.client_receipt_id AS CHAR) proofId,t.transaction_type paymentType,t.amount verifiedAmount,
          DATE_FORMAT(t.date_paid,'%Y-%m-%d') paidOn,m.method_name method,r.note referenceNumber
          FROM payment_transaction t LEFT JOIN payment_method m ON m.payment_method_id=t.payment_method_id
          LEFT JOIN proof_of_payment r ON r.receipt_id=t.client_receipt_id AND r.invoice_id=t.invoice_id
          WHERE t.invoice_id IN (${marks}) AND t.approval_status='approved'
          ORDER BY t.date_paid,t.payment_id`,ids);
        for(const invoice of invoices) invoice.verifiedTransactions=transactions.filter(t=>t.invoiceId===invoice.id)
          .map(t=>({...t,paymentType:t.paymentType==='BALANCE'?'BALANCE_PAYMENT':t.paymentType}));
        const items=await presentInvoiceQuotationReferences(c,invoices);
        return ok({items:items.map(({ledgerMatchingReceiptThrough,ledgerLatestProofAt,ledgerLatestProofStatus,ledgerToday,...invoice})=>({
          ...termDisplay(invoice), isOverdue:invoice.ledgerSection==='active-cycle'&&invoice.dueOn<manilaDate(cutoff)
        })),payments:[...payments.values()],proofs,total,page,pageSize:q.pageSize});
      });
    }catch(error){return failure(error);}
  };
}
