export const structuredAddressColumns = Object.freeze({
  province: 'province', cityMunicipality: 'city_municipality', barangay: 'barangay',
});

export function structuredAddressProjection(alias = '') {
  return Object.entries(structuredAddressColumns).map(([field, column]) => `,${alias}${column} ${field}`).join('');
}

export function currentCompanyAddressSql(alias, structured) {
  const value = column => `NULLIF(TRIM(${alias}${column}),'')`;
  // A legacy Line 1 can already end with the same ZIP that someone entered separately.
  const legacyZip = `CASE WHEN REGEXP_LIKE(${value('zip_code')},'^[0-9]{4}$') AND REGEXP_SUBSTR(${value('address_line1')},'[[:space:][:punct:]][0-9]{4}$') IS NOT NULL AND RIGHT(${value('address_line1')},4)=${value('zip_code')} THEN NULL ELSE ${value('zip_code')} END`;
  const legacy = `NULLIF(CONCAT_WS(', ',${value('address_line1')},${value('address_line2')},${value('city_province')},${legacyZip}),'')`;
  if (!structured) return legacy;
  return `CASE WHEN ${value('province')} IS NOT NULL AND ${value('city_municipality')} IS NOT NULL AND ${value('barangay')} IS NOT NULL THEN
    NULLIF(CONCAT_WS(', ',${value('address_line1')},${value('barangay')},${value('city_municipality')},CONCAT_WS(' ',${value('province')},${value('zip_code')})),'')
    ELSE ${legacy} END`;
}

export async function readWithCompanyAddress(read) {
  try { return await read(true); }
  catch (error) {
    const column = /Unknown column '(?:\w+\.)?(\w+)' in 'field list'/.exec(error?.sqlMessage ?? error?.message)?.[1];
    if (error?.code !== 'ER_BAD_FIELD_ERROR' || ![...Object.values(structuredAddressColumns), 'address_components'].includes(column)) throw error;
    return read(false);
  }
}

// The caller supplies the client ID read from the authorized inquiry. A ZIP or
// locality alone is not a deliverable address when the primary address is missing.
export async function readRegisteredQuotationAddress(connection, clientId, { lock = false } = {}) {
  const [[client]] = await readWithCompanyAddress(structured => connection.execute(
    `SELECT c.address_line1 addressLine1,${currentCompanyAddressSql('c.', structured)} companyAddress
     FROM client c WHERE c.client_id=?${lock ? ' FOR SHARE' : ''}`, [clientId]
  ));
  const destination = client?.companyAddress;
  return client?.addressLine1?.trim() && typeof destination === 'string' &&
    destination.length <= 2000 && destination.isWellFormed() && destination.trim()
    ? destination.trim() : null;
}
