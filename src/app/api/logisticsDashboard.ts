import { api, queryString } from './client';

export interface LogisticsJobSummary {
  id: string; reference: string; client: string; itemSummary: string | null;
  currentStage: string | null; dueOn: string | null;
}
export interface LogisticsDashboardData {
  metrics: { activeDeliveries: string; inTransit: string; delivered: string; activeJobs: string };
  activeDeliveries: { id: string; jobReference: string; client: string; itemSummary: string | null; quantity: string | null; method: string; status: 'pending' | 'in_transit' }[];
  deliveryMethods: { id: string; label: string; count: string }[];
  activeJobs: LogisticsJobSummary[];
  previews: { deliveryLimit: number; jobsLimit: number }; asOf: string;
}
export interface LogisticsJobsPage { items: LogisticsJobSummary[]; total: string; page: number; pageSize: number }

const count = (v: unknown) =>
  typeof v === 'string' && /^[0-9]+$/.test(v);

const id = (v: unknown) =>
  typeof v === 'string' &&
  /^[1-9][0-9]{0,19}$/.test(v) &&
  BigInt(v) <= 18446744073709551615n;

const nullableText = (v: unknown) =>
  v === null || typeof v === 'string';

function validDate(v: unknown): boolean {
  if(typeof v !== 'string' ||
     !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return false;
  const date=new Date(v+'T00:00:00Z');
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10)===v;
}

function positiveQuantity(v: unknown): boolean {
  return typeof v === 'string' &&
    /^[0-9]+(?:[.][0-9]{1,4})?$/.test(v) &&
    BigInt(v.replace('.',''))>0n;
}

const job = (r: LogisticsJobSummary) =>
  r && id(r.id) &&
  typeof r.reference === 'string' &&
  typeof r.client === 'string' &&
  nullableText(r.itemSummary) &&
  nullableText(r.currentStage) &&
  (r.dueOn === null || validDate(r.dueOn));

const uniqueIds = (rows: {id:string}[]) =>
  new Set(rows.map(r=>r.id)).size===rows.length;

function expectedLength(total: bigint, limit: number): bigint {
  return total<BigInt(limit)?total:BigInt(limit);
}

export async function getLogisticsDashboard(
  signal?: AbortSignal
): Promise<LogisticsDashboardData> {
  const r=await api<LogisticsDashboardData>(
    '/api/logistics/dashboard',{signal}
  );

  const invalid=()=>new Error('Invalid Logistics dashboard response.');

  if(!r || !r.metrics ||
    !['activeDeliveries','inTransit','delivered','activeJobs']
      .every(key=>count(r.metrics[key as keyof typeof r.metrics])) ||
    !Array.isArray(r.activeJobs) ||
    !r.activeJobs.every(job) ||
    !uniqueIds(r.activeJobs) ||
    !Array.isArray(r.activeDeliveries) ||
    !r.activeDeliveries.every(s=>
      s && id(s.id) &&
      typeof s.jobReference==='string' &&
      typeof s.client==='string' &&
      nullableText(s.itemSummary) &&
      (s.quantity===null || positiveQuantity(s.quantity)) &&
      (s.quantity===null)===(s.itemSummary===null) &&
      typeof s.method==='string' &&
      ['pending','in_transit'].includes(s.status)
    ) ||
    !uniqueIds(r.activeDeliveries) ||
    !Array.isArray(r.deliveryMethods) ||
    !r.deliveryMethods.every(m=>
      m && id(m.id) && typeof m.label==='string' && count(m.count)
    ) ||
    !uniqueIds(r.deliveryMethods) ||
    !Number.isSafeInteger(r.previews?.deliveryLimit) ||
    r.previews.deliveryLimit<1 ||
    !Number.isSafeInteger(r.previews?.jobsLimit) ||
    r.previews.jobsLimit<1 ||
    typeof r.asOf!=='string' ||
    !Number.isFinite(Date.parse(r.asOf))) throw invalid();

  const active=BigInt(r.metrics.activeDeliveries);
  const transit=BigInt(r.metrics.inTransit);
  const completed=BigInt(r.metrics.delivered);
  const activeJobs=BigInt(r.metrics.activeJobs);

  const methodTotal=r.deliveryMethods.reduce(
    (sum,row)=>sum+BigInt(row.count),0n
  );

  const previewTransit=BigInt(
    r.activeDeliveries.filter(s=>s.status==='in_transit').length
  );

  const previewPending=BigInt(
    r.activeDeliveries.filter(s=>s.status==='pending').length
  );

  if(transit>active ||
     methodTotal!==active+completed ||
     BigInt(r.activeDeliveries.length)!==
       expectedLength(active,r.previews.deliveryLimit) ||
     BigInt(r.activeJobs.length)!==
       expectedLength(activeJobs,r.previews.jobsLimit) ||
     previewTransit>transit ||
     previewPending>active-transit) throw invalid();

  const availableMethods=new Map<string,bigint>();

  for(const method of r.deliveryMethods){
    availableMethods.set(method.label,
      (availableMethods.get(method.label)??0n)+BigInt(method.count));
  }

  for(const shipment of r.activeDeliveries){
    const remaining=availableMethods.get(shipment.method)??0n;
    if(remaining<1n) throw invalid();
    availableMethods.set(shipment.method,remaining-1n);
  }

  return r;
}

export async function getLogisticsJobs(
  filters:{q:string;page:number;pageSize:number},
  signal?:AbortSignal
):Promise<LogisticsJobsPage>{
  const r=await api<LogisticsJobsPage>(
    '/api/logistics/active-jobs?'+queryString(filters),{signal}
  );

  const invalid=()=>new Error('Invalid Logistics job summary response.');

  if(!r || !Array.isArray(r.items) ||
     !r.items.every(job) || !uniqueIds(r.items) ||
     !count(r.total) ||
     !Number.isSafeInteger(r.page) || r.page<1 ||
     !Number.isSafeInteger(r.pageSize) || r.pageSize<1 ||
     r.page!==filters.page || r.pageSize!==filters.pageSize)
     throw invalid();

  const remaining=BigInt(r.total)-
    (BigInt(r.page)-1n)*BigInt(r.pageSize);

  const expected=expectedLength(
    remaining>0n?remaining:0n,r.pageSize
  );

  if(BigInt(r.items.length)!==expected) throw invalid();

  return r;
}
