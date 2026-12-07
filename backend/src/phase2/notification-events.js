// Fill MAIN event gaps at committed business transitions. Called on the existing
// transaction connection after audit insertion; no polling or UI action emits events.
import {inquiryReference,inquiryReferenceSql} from './inquiry-reference.js';
import {jobOrderReference} from './job-order-reference.js';
const policies={
  'inquiry.submitted':{roles:['owner','operations','sales'],title:'New inquiry',type:'inquiry'},
  'job_order.created':{roles:['owner','operations','production'],title:'Job order prepared',type:'production'},
  'quotation.accepted':{roles:['sales'],title:'Quotation accepted',type:'quotation',column:'quotation_no',clientDecision:true},
  'quotation.rejected':{roles:['sales'],title:'Quotation rejected',type:'quotation',column:'quotation_no',clientDecision:true},
  'purchase_order.received':{roles:['owner','operations','sales'],client:true,title:'Purchase Order received',type:'purchase_order',table:'purchase_order',column:'po_no'},
  'payment.proof_submitted':{roles:['owner','operations','accounting'],title:'Payment proof submitted',type:'payment',table:'proof_of_payment'},
  'quotation.sent':{roles:['owner','operations'],title:'Quotation sent',type:'quotation',table:'quotation',column:'quotation_no'},
  'invoice.issued':{roles:['owner','operations','accounting'],title:'Invoice issued',type:'invoice',table:'sales_invoice'},
  'payment.proof_verified':{roles:['owner','operations','sales','accounting'],title:'Payment verified',type:'payment',table:'proof_of_payment'},
  'delivery.created':{roles:['owner','operations','accounting'],title:'Delivery ready for Receipt',type:'delivery'},
  'delivery_receipt.signed':{roles:['owner','operations','accounting'],title:'Signed Delivery Receipt received',type:'delivery'},
};

export async function dispatchNotificationEvent(c,{action,subject,after,actorRole}) {
  if(action==='stock_request.created') {
    // A Sales-created request is actionable for Warehouse. Keep the event
    // recipient and category scoped here rather than exposing it by UI filter.
    if(actorRole!=='sales')return;
    const [[request]]=await c.execute(`SELECT ${inquiryReferenceSql('i.inquiry_id')} inquiryReference
      FROM stock_request sr JOIN inquiry i ON i.inquiry_id=sr.inquiry_id
      WHERE sr.stock_request_id=?`,[subject]);
    if(!request)return;
    const [recipients]=await c.execute(`SELECT CAST(u.user_id AS CHAR) id FROM user_account u
      JOIN role r ON r.role_id=u.role_id WHERE LOWER(r.role_name)='warehouse'
      AND u.status='active' AND NOT EXISTS(SELECT 1 FROM client_user cu WHERE cu.client_user_id=u.user_id)`);
    const message=`SR-${subject}: ${request.inquiryReference}. Sales submitted a stock request for Warehouse review.`;
    for(const {id:userId} of recipients)await c.execute('INSERT INTO notification(user_id,title,message,notification_type) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM notification WHERE user_id=? AND title=? AND message=? AND notification_type=?)',
      [userId,'Sales stock request received',message,'sales',userId,'Sales stock request received',message,'sales']);
    return;
  }
  if(action==='stock_request.processed') {
    const [[request]]=await c.execute(`SELECT CAST(u.user_id AS CHAR) userId,${inquiryReferenceSql('i.inquiry_id')} inquiryReference,sr.status
      FROM stock_request sr JOIN inquiry i ON i.inquiry_id=sr.inquiry_id
      JOIN user_account u ON u.user_id=sr.requested_by_user_id JOIN role r ON r.role_id=u.role_id
      WHERE sr.stock_request_id=? AND u.status='active' AND LOWER(r.role_name)='sales'
        AND NOT EXISTS(SELECT 1 FROM client_user cu WHERE cu.client_user_id=u.user_id)`,[subject]);
    if(!request)return;
    const sufficient=request.status==='updated';
    const title=sufficient?'Stock Request response received':'Stock Request needs review';
    const lineCount=Array.isArray(after?.observations)?after.observations.length:0;
    const message=`SR-${subject}: ${request.inquiryReference}. ${sufficient
      ? 'Warehouse confirmed the requested materials are sufficient.'
      : 'Warehouse reported insufficient or unverified stock; review the latest quantities.'} ${lineCount} material lines reviewed.`;
    await c.execute('INSERT INTO notification(user_id,title,message,notification_type) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM notification WHERE user_id=? AND title=? AND message=? AND notification_type=?)',
      [request.userId,title,message,'stock_request',request.userId,title,message,'stock_request']);
    return;
  }
  const handoverReady=action==='delivery.created'&&after?.warehouseHandover===true;
  const policy=handoverReady
    ? {...policies[action],title:'Delivery Receipt ready for issuance'}
    : policies[action];
  if(!policy||policy.clientDecision&&actorRole!=='client')return;
  const [recipients]=await c.execute(`SELECT CAST(u.user_id AS CHAR) id FROM user_account u JOIN role r ON r.role_id=u.role_id WHERE LOWER(r.role_name) IN (${policy.roles.map(()=>'?').join(',')}) AND u.status='active' AND NOT EXISTS(SELECT 1 FROM client_user cu WHERE cu.client_user_id=u.user_id)`,policy.roles);
  const ids=new Set(recipients.map(row=>row.id));
  if(policy.client&&after?.inquiryId) {
    const [clients]=await c.execute('SELECT CAST(cu.client_user_id AS CHAR) id FROM client_user cu JOIN inquiry i ON i.client_id=cu.client_id JOIN user_account u ON u.user_id=cu.client_user_id WHERE i.inquiry_id=? AND u.status=\'active\'',[after.inquiryId]);
    for(const row of clients)ids.add(row.id);
  }
  if(!ids.size)return;
  let reference,details;
  if(action==='inquiry.submitted')reference=inquiryReference(subject);
  else if(action==='job_order.created') {
    const [[row]]=await c.execute('SELECT YEAR(jo_date) referenceYear FROM job_order WHERE jo_id=?',[subject]);
    if(!row)throw new Error('Notification job order identity unavailable');
    reference=jobOrderReference(subject,row.referenceYear);
  }
  else if(action==='purchase_order.received')reference=`PO-${subject.padStart(3,'0')}`;
  else if(action==='invoice.issued')reference=`INV-${subject.padStart(3,'0')}`;
  else if(action==='delivery.created') {
    const query=handoverReady
      ? `SELECT CAST(j.jo_id AS CHAR) jobId,YEAR(j.jo_date) referenceYear,dm.method_name deliveryMethod,
          (SELECT COUNT(*) FROM delivery_item di WHERE di.delivery_id=d.delivery_id) itemLines
          FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id
          JOIN delivery_method dm ON dm.delivery_method_id=d.delivery_method_id WHERE d.delivery_id=?`
      : 'SELECT CAST(j.jo_id AS CHAR) jobId,YEAR(j.jo_date) referenceYear FROM delivery d JOIN job_order j ON j.jo_id=d.jo_id WHERE d.delivery_id=?';
    const [[row]]=await c.execute(query,[subject]);
    if(!row)throw new Error('Notification delivery identity unavailable');
    details=row;
    reference=jobOrderReference(row.jobId,row.referenceYear);
    if(handoverReady) reference=`Delivery #${subject}: ${reference}`;
  }
  else if(action==='delivery_receipt.signed') {
    const [[row]]=await c.execute('SELECT CAST(d.delivery_id AS CHAR) deliveryId,CAST(j.jo_id AS CHAR) jobId,YEAR(j.jo_date) referenceYear FROM signed_delivery_receipt sr JOIN delivery_receipt dr ON dr.delivery_receipt_id=sr.delivery_receipt_id JOIN delivery d ON d.delivery_id=dr.delivery_id JOIN job_order j ON j.jo_id=d.jo_id WHERE sr.signed_dr_id=?',[subject]);
    if(!row)throw new Error('Notification signed receipt identity unavailable');
    details=row;
    reference=`Delivery #${row.deliveryId}: ${jobOrderReference(row.jobId,row.referenceYear)}`;
  }
  else if(policy.column) {
    const [[row]]=await c.execute('SELECT quotation_no reference FROM quotation WHERE quotation_id=?',[subject]);
    if(!row)throw new Error('Notification quotation identity unavailable');
    reference=row.reference;
  } else {
    const [[row]]=await c.execute('SELECT CAST(invoice_id AS CHAR) invoiceId FROM proof_of_payment WHERE receipt_id=?',[subject]);
    if(!row)throw new Error('Notification payment identity unavailable');
    reference=`INV-${row.invoiceId.padStart(3,'0')}`;
  }
  // Subject identity makes independent proof uploads distinct even on one invoice.
  const message=handoverReady
    ? `${reference}: Delivery Receipt ready for issuance. Production handed over to Warehouse; ${details.itemLines} item lines via ${details.deliveryMethod}.`
    : policy.type==='payment'?`${reference}: ${policy.title} (submission ${subject}).`:`${reference}: ${policy.title}.`;
  for(const userId of ids) {
    // Same subject transitions already hold business locks. Keep retries and
    // duplicate event dispatch idempotent without altering historical messages.
    await c.execute('INSERT INTO notification(user_id,title,message,notification_type) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM notification WHERE user_id=? AND title=? AND message=? AND notification_type=?)',
      [userId,policy.title,message,policy.type,userId,policy.title,message,policy.type]);
  }
}
