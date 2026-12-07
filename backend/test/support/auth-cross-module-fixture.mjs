import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createLocalDocumentStorage} from '../../src/storage/document-storage.js';

export const sketchBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64');

// Persist an already issued transaction to exercise reads. Registration and
// profile mutations go through the real application, not through this fixture.
export async function seedAuthCrossModuleOrder(db,{runId,storageDir,username}) {
  const [users] = await db.execute('SELECT CAST(user_id AS CHAR) id,username FROM user_account WHERE username IN (?,?,?,?)',
    [username,`sales_${runId}`,`accounting_${runId}`,`warehouse_${runId}`]);
  const user = name => {const id=users.find(r=>r.username===name)?.id;assert.ok(id);return id;};
  const buyer = user(username);
  const sales = user(`sales_${runId}`);
  const accounting = user(`accounting_${runId}`);
  const warehouse = user(`warehouse_${runId}`);
  const [[profile]]=await db.execute('SELECT CAST(c.client_id AS CHAR) clientId,c.contact_person contact,c.address_line1 address FROM client c JOIN client_user cu USING(client_id) WHERE cu.client_user_id=?',[buyer]);
  const deliveryAddress = 'Synthetic delivery address frozen on quotation';
  const itemName = 'Synthetic registration workflow filter';
  const insert = async (sql,args=[]) => {
    const [row]=await db.execute(sql,args);
    assert.equal(row.affectedRows,1);
    return String(row.insertId);
  };
  const storage = createLocalDocumentStorage({rootDir:storageDir});
  const fileName = 'auth-sketch.png';
  const mimeType = 'image/png';
  const {generation} = await storage.put({objectKey:fileName,buffer:sketchBytes,mimeType});
  const doc = await insert("INSERT INTO document(file_name,storage_bucket,storage_key,object_generation,mime_type,size_bytes,sha256,storage_status,uploaded_by_user_id) VALUES (?,'local',?,?,?,?,?,'available',?)",
    [fileName,fileName,generation,mimeType,sketchBytes.length,createHash('sha256').update(sketchBytes).digest('hex'),buyer]);
  const filter = await insert("INSERT INTO filter_type(filter_type_name,template_group) VALUES ('OILFIL','oil')");
  const unit = await insert("INSERT INTO unit_of_measure(uom_name,abbreviation) VALUES ('Piece','pc')");
  const method = await insert("INSERT INTO delivery_method(method_name) VALUES ('Company Vehicle')");
  const inquiry = await insert("INSERT INTO inquiry(inquiry_no,client_id,contact_person,payment_terms,source,submitted_by_client_user_id,status) VALUES (?,?,?,'NET30','portal',?,'jo')",
    [`AUTH-${runId}`,profile.clientId,profile.contact,buyer]);
  const inquiryItem = await insert('INSERT INTO inquiry_item(inquiry_id,line_no,filter_type_id,filter_name,quantity,sketch_document_id) VALUES (?,1,?,?,2,?)',
    [inquiry,filter,itemName,doc]);
  const quotation = await insert("INSERT INTO quotation(quotation_no,inquiry_id,revision_no,quotation_date,valid_until,terms_of_payment,time_of_delivery,place_of_delivery,vat_type,downpayment_percent,downpayment_amount,subtotal,addons_total,total_amount,status,prepared_by_user_id,approved_by_user_id,sent_at) VALUES (?,?,1,UTC_DATE(),DATE_ADD(UTC_DATE(),INTERVAL 30 DAY),'NET30','2 weeks',?,'VAT',20,40,200,0,200,'accepted',?,?,UTC_TIMESTAMP(3))",
    [`AUTH-QUO-${runId}`,inquiry,deliveryAddress,sales,sales]);
  await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id,after_value) VALUES (?,'quotation.sent','quotation',?,JSON_OBJECT('inquiryId',?,'totalAmount','200.00'))",
    [sales,quotation,inquiry]);
  await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id) VALUES (?,'quotation.accepted','quotation',?)",
    [buyer,quotation]);
  const quoteItem = await insert('INSERT INTO quotation_item(quotation_id,inquiry_item_id,line_no,description,quantity,uom_id,unit_price) VALUES (?,?,1,?,2,?,100)',
    [quotation,inquiryItem,itemName,unit]);
  const po = await insert("INSERT INTO purchase_order(po_no,quotation_id,po_document_id,received_date,payment_terms,delivery_method_id,recorded_by_user_id) VALUES (?,?,?,UTC_DATE(),'NET30',?,?)",
    [`AUTH-PO-${runId}`,quotation,doc,method,sales]);
  for(const [actor,action] of [[buyer,'purchase_order.received'],[sales,'purchase_order.validated']]) {
    await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id,after_value) VALUES (?,?,'purchase_order',?,JSON_OBJECT('inquiryId',?,'quotationId',?,'documentId',?))",
      [actor,action,po,inquiry,quotation,doc]);
  }
  const invoice = await insert("INSERT INTO sales_invoice(invoice_no,po_id,invoice_date,payment_terms,total_amount,status,issued_by_user_id) VALUES (?,?,UTC_DATE(),'NET30',200,'issued',?)",
    [`AUTH-SI-${runId}`,po,sales]);
  await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id,after_value) VALUES (?,'invoice.issued','sales_invoice',?,JSON_OBJECT('inquiryId',?,'totalAmount','200.00'))",
    [sales,invoice,inquiry]);
  const jo = await insert("INSERT INTO job_order(jo_no,po_id,jo_date,due_date,status,payment_terms,delivery_method_id,po_verified,specs_verified,terms_verified,prepared_by_user_id,completed_at) VALUES (?,?,UTC_DATE(),DATE_ADD(UTC_DATE(),INTERVAL 14 DAY),'ready_for_dispatch','NET30',?,1,1,1,?,UTC_TIMESTAMP(3))",
    [`AUTH-JO-${runId}`,po,method,sales]);
  const joItem = await insert('INSERT INTO job_order_item(jo_id,quotation_item_id,line_no,item_name,quantity,final_sketch_document_id) VALUES (?,?,1,?,2,?)',[jo,quoteItem,itemName,doc]);
  const delivery = await insert("INSERT INTO delivery(jo_id,delivery_method_id,status,estimated_delivery_date) VALUES (?,?,'pending',DATE_ADD(UTC_DATE(),INTERVAL 5 DAY))",[jo,method]);
  await insert('INSERT INTO delivery_item(delivery_id,jo_item_id,quantity) VALUES (?,?,2)',[delivery,joItem]);
  const waybill = await insert('INSERT INTO waybill(delivery_id,waybill_no,qr_identifier,generated_by_user_id,printed_at) VALUES (?,?,?,?,UTC_TIMESTAMP(3))',
    [delivery,`AUTH-WB-${runId}`,`SYN-${runId}`,warehouse]);
  await insert('INSERT INTO delivery_receipt(delivery_id,dr_no,generated_by_user_id,document_id) VALUES (?,?,?,?)',
    [delivery,`AUTH-DR-${runId}`,accounting,doc]);
  await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id) VALUES (?,'delivery.handed_off','delivery',?)",[accounting,delivery]);
  await insert("INSERT INTO audit_event(actor_user_id,action,subject_type,subject_id) VALUES (?,'waybill.scan_verified','waybill',?)",[warehouse,waybill]);
  const noticeTitle='Synthetic quotation ready';
  const notice = await insert("INSERT INTO notification(user_id,title,message,notification_type) VALUES (?,?,?,'quotation')",
    [buyer,noticeTitle,`AUTH-QUO-${runId}`]);
  return {...profile,buyer,deliveryAddress,itemName,doc,fileName,inquiry,inquiryItem,quotation,po,invoice,jo,delivery,notice,noticeTitle};
}
