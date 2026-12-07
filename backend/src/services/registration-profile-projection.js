const representativeColumns = {
  representative_first_name: 'representativeFirstName',
  representative_middle_name: 'representativeMiddleName',
  representative_last_name: 'representativeLastName',
};

export const representativeProfileFields = Object.values(representativeColumns);

export function representativeProjection(qualifier = '') {
  return Object.entries(representativeColumns)
    .map(([column, field]) => `, ${qualifier}${column} AS ${field}`)
    .join('');
}

export async function readWithRegistrationProfile(connection, statement, parameters) {
  try {
    return await connection.execute(statement(true), parameters);
  } catch (error) {
    // Legacy databases can still read a credential-free projection of these rows.
    // Retry only the optional columns added by Migration 009, never a write.
    const column = /Unknown column '(?:\w+\.)?(\w+)' in 'field list'/.exec(error?.sqlMessage ?? error?.message)?.[1];
    if (error?.code !== 'ER_BAD_FIELD_ERROR' ||
      (column !== 'company_address' && !Object.hasOwn(representativeColumns, column))) throw error;
    return connection.execute(statement(false), parameters);
  }
}
