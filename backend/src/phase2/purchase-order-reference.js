// Display only: po_id remains the database-allocated identity of one submission.
// Keep po_no unchanged for legacy integrations; never number by inquiry or count.
export function purchaseOrderReference(value) {
  const id = typeof value === 'bigint' ? value.toString() : value;
  if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/u.test(id) || BigInt(id) > 18446744073709551615n) {
    throw new Error('Invalid purchase order identity');
  }
  return `PO-${id.padStart(3, '0')}`;
}

export function purchaseOrderReferenceSql(column = 'p.po_id') {
  if (!/^[a-z_]+(?:\.[a-z_]+)?$/u.test(column)) throw new Error('Invalid purchase order column');
  return `CONCAT('PO-',LPAD(CAST(${column} AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(${column} AS CHAR))),'0'))`;
}

export function businessPurchaseOrderReferenceSql(inquiryColumn = 'q.inquiry_id') {
  if (!/^[a-z_]+\.[a-z_]+$/u.test(inquiryColumn)) throw new Error('Invalid inquiry column');
  return `(SELECT ${purchaseOrderReferenceSql('first_po.po_id')}
    FROM purchase_order first_po JOIN quotation first_q ON first_q.quotation_id=first_po.quotation_id
    WHERE first_q.inquiry_id=${inquiryColumn} ORDER BY first_po.po_id LIMIT 1)`;
}

export function publicPurchaseOrder(row) {
  return { ...row, legacyReference: row.legacyReference ?? row.reference, reference: purchaseOrderReference(row.id) };
}

const legacyToken = /\bPO-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/giu;
// Resolve only references already present in the recipient's returned messages.
// No stored notification or audit text is rewritten.
export async function presentPurchaseOrderReferences(connection, records, fields = ['title', 'message']) {
  const tokens = [...new Set(records.flatMap(record => fields.flatMap(field =>
    typeof record[field] === 'string' ? record[field].match(legacyToken) ?? [] : [])))];
  if (!tokens.length) return records;
  const references = new Map();
  for (let offset = 0; offset < tokens.length; offset += 100) {
    const batch = tokens.slice(offset, offset + 100);
    const [rows] = await connection.execute(
      `SELECT CAST(p.po_id AS CHAR) id,p.po_no legacyReference,${businessPurchaseOrderReferenceSql()} businessReference FROM purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id WHERE p.po_no IN (${batch.map(() => '?').join(',')})`, batch);
    for (const row of rows) references.set(row.legacyReference.toLowerCase(), row.businessReference ?? purchaseOrderReference(row.id));
  }
  return records.map(record => ({ ...record, ...Object.fromEntries(fields.filter(field => typeof record[field] === 'string')
    .map(field => [field, record[field].replace(legacyToken, token => references.get(token.toLowerCase()) ?? token)])) }));
}
