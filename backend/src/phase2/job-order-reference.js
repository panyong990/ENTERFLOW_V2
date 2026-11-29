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
