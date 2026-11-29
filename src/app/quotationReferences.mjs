export const isConciseQuotationReference = value => /^qt-\d+(?:-r\d+)?$/i.test(value);

export function matchesQuotationReference(records, search) {
  if (!search || !Array.isArray(records)) return false;
  const query = search.trim().toLowerCase();
  if (!query) return false;
  const exact = isConciseQuotationReference(query);
  const normalized = value => typeof value === 'string' ? value.toLowerCase() : '';
  return records.some(record => {
    const original = normalized(record?.reference);
    return (exact ? original === query : original.includes(query)) ||
      normalized(record?.displayReference) === query ||
      normalized(record?.revisionDisplayReference) === query;
  });
}
