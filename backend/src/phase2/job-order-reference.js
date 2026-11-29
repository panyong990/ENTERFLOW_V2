export function jobOrderReference(value, year) {
  const id = typeof value === 'bigint' ? value.toString() : value;
  if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id) || BigInt(id)>18446744073709551615n) {
    throw new Error('Invalid Job Order identity');
  }
  if (!/^\d{4}$/.test(String(year))) throw new Error('Invalid JO year');
  return `JO-${year}-${id.padStart(4,'0')}`;
}

export function jobOrderReferenceSql(alias='j') {
  if (!/^[a-z_]+$/.test(alias)) throw new Error('Invalid JO alias');
  return `CONCAT('JO-',YEAR(${alias}.jo_date),'-',LPAD(CAST(${alias}.jo_id AS CHAR),GREATEST(4,CHAR_LENGTH(CAST(${alias}.jo_id AS CHAR))),'0'))`;
}


const legacyToken = /\bJO-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/giu;

// Resolve only references already visible to the authenticated recipient.
// Keep historical notification and audit records unchanged.
export async function presentJobOrderReferences(connection, records, fields = ['title', 'message']) {
  const tokens = [...new Set(records.flatMap(record => fields.flatMap(field =>
    typeof record[field] === 'string' ? record[field].match(legacyToken) ?? [] : []))
    .map(token => token.toLowerCase()))];

  if (!tokens.length) return records;

  const references = new Map();

  for (let offset = 0; offset < tokens.length; offset += 100) {
    const batch = tokens.slice(offset, offset + 100);

    const [rows] = await connection.execute(
      `SELECT CAST(jo_id AS CHAR) id,YEAR(jo_date) referenceYear,jo_no legacyReference FROM job_order WHERE jo_no IN (${batch.map(() => '?').join(',')})`,
      batch
    );

    for (const row of rows) {
      references.set(
        row.legacyReference.toLowerCase(),
        jobOrderReference(row.id,row.referenceYear)
      );
    }
  }

  return records.map(record => ({
    ...record,
    ...Object.fromEntries(
      fields.filter(field => typeof record[field] === 'string')
        .map(field => [
          field,
          record[field].replace(legacyToken, token =>
            references.get(token.toLowerCase()) ?? token)
        ])
    )
  }));
}
