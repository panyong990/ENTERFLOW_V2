import { api } from './client';

export async function listWarehouseShortages(signal) {
  const result = await api('/api/phase2/warehouse/shortages', {signal});
  if (!result || !Array.isArray(result.reports)) {
    throw new Error('Invalid material shortage response.');
  }
  return result.reports;
}

export function supplyWarehouseShortage(jobOrderId, reportId) {
  return api(
    '/api/phase2/warehouse/job-orders/' +
    encodeURIComponent(jobOrderId) +
    '/shortages/' + encodeURIComponent(reportId) + '/supply',
    {method: 'POST', body: {confirmedSupply: true}}
  );
}
