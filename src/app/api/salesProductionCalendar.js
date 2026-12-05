import { api, queryString } from './client';

export function salesProductionCalendarPath(filters = {}) {
  return `/api/sales/production-calendar?${queryString(filters)}`;
}

export function listSalesProductionCalendarJobs(filters = {}, signal) {
  return api(salesProductionCalendarPath(filters), { signal });
}
