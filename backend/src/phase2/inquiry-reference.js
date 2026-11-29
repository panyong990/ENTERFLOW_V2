// inquiry_id is the existing MySQL BIGINT UNSIGNED AUTO_INCREMENT primary key.
// Its immutable, database-allocated value is also the permanent display number.
// Never use a row count, MAX(id)+1, floating-point conversion, or a new counter.
export function inquiryReference(value) {
  const id = typeof value === 'bigint' ? value.toString() : value;
  if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/u.test(id) || BigInt(id) > 18446744073709551615n) {
    throw new Error('Invalid inquiry identity');
  }
  return `INQ-${id.padStart(3, '0')}`;
}

// Column identifiers are source constants only. LPAD must grow beyond 999;
// a fixed width of three would truncate longer IDs and create collisions.
export function inquiryReferenceSql(column = 'i.inquiry_id') {
  if (!/^[a-z_]+(?:\.[a-z_]+)?$/u.test(column)) throw new Error('Invalid inquiry column');
  return `CONCAT('INQ-',LPAD(CAST(${column} AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(${column} AS CHAR))),'0'))`;
}

const legacyToken = /\bINQ-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/giu;

// Render old notification text with current display references without changing
// the original notification/audit row. Resolve only tokens already visible to
// this authenticated recipient; no customer details are retrieved.
export async function presentInquiryReferences(connection, records, fields = ['title', 'message']) {
  const tokens = [...new Set(records.flatMap(record => fields.flatMap(field =>
    typeof record[field] === 'string' ? record[field].match(legacyToken) ?? [] : [])))];
  if (!tokens.length) return records;
  const references = new Map();
  for (let offset = 0; offset < tokens.length; offset += 100) {
    const batch = tokens.slice(offset, offset + 100);
    const [rows] = await connection.execute(
      `SELECT CAST(inquiry_id AS CHAR) id,inquiry_no legacyReference FROM inquiry WHERE inquiry_no IN (${batch.map(() => '?').join(',')})`, batch);
    for (const row of rows) references.set(row.legacyReference.toLowerCase(), inquiryReference(row.id));
  }
  return records.map(record => ({ ...record, ...Object.fromEntries(fields.filter(field => typeof record[field] === 'string')
    .map(field => [field, record[field].replace(legacyToken, token => references.get(token.toLowerCase()) ?? token)])) }));
}
