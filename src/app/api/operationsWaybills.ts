import { api, queryString } from './client';
export interface OperationsWaybillItem { itemId:string; name:string; quantity:string; itemCode:string|null; enterFilPN:string|null }
export interface OperationsWaybillRecord {
  id:string;jobOrderId:string;jo:string;waybillId:string|null;waybill:string|null;client:string;
  methodId:string;method:string;shipmentStatus:string;jobStatus:string;po:string;contact:string|null;
  createdAt:string;processedAt:string|null;processedBy:string|null;items:OperationsWaybillItem[];
}
export interface OperationsWaybillFilters {tab:'ready'|'history';q:string;dateFilter:string;from?:string;to?:string;method:string;page:number;pageSize:number}
export interface OperationsWaybillPage {items:OperationsWaybillRecord[];counts:{ready:string;history:string};methods:{id:string;name:string}[];total:string;page:number;pageSize:number}
const id=(v:unknown)=>typeof v==='string'&&/^[1-9]\d{0,19}$/.test(v)&&BigInt(v)<=18446744073709551615n;
const count=(v:unknown)=>typeof v==='string'&&/^\d+$/.test(v);
const nullable=(v:unknown)=>v===null||typeof v==='string';
const timestamp=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const record=(r:OperationsWaybillRecord)=>r&&id(r.id)&&id(r.jobOrderId)&&typeof r.jo==='string'&&nullable(r.waybill)&&
  (r.waybillId===null||id(r.waybillId))&&typeof r.client==='string'&&id(r.methodId)&&typeof r.method==='string'&&
  typeof r.shipmentStatus==='string'&&typeof r.jobStatus==='string'&&typeof r.po==='string'&&nullable(r.contact)&&
  timestamp(r.createdAt)&&(r.processedAt===null||timestamp(r.processedAt))&&nullable(r.processedBy)&&Array.isArray(r.items)&&r.items.every(i=>
    i&&id(i.itemId)&&typeof i.name==='string'&&typeof i.quantity==='string'&&/^\d+(?:\.\d{1,4})?$/.test(i.quantity)&&nullable(i.itemCode)&&nullable(i.enterFilPN));
export async function listOperationsWaybills(filters:OperationsWaybillFilters,signal?:AbortSignal) {
  const params=Object.fromEntries(Object.entries(filters).filter(([,v])=>v!==''&&v!==undefined));
  const result=await api<OperationsWaybillPage>('/api/operations/waybills?'+queryString(params),{signal});
  if(!result||!Array.isArray(result.items)||!result.items.every(record)||!count(result.counts?.ready)||!count(result.counts?.history)||
    !count(result.total)||result.page!==filters.page||result.pageSize!==filters.pageSize||result.items.length>filters.pageSize||BigInt(result.total)<BigInt(result.items.length)||
    new Set(result.items.map(r=>r.id)).size!==result.items.length||
    !Array.isArray(result.methods)||!result.methods.every(m=>m&&id(m.id)&&typeof m.name==='string'))throw Error('Invalid waybill monitoring response.');
  return result;
}
export async function getOperationsWaybill(id:string,signal?:AbortSignal) {
  const result=await api<OperationsWaybillRecord>(`/api/operations/waybills/${encodeURIComponent(id)}`,{signal});
  if(!record(result)||result.id!==id)throw Error('Invalid waybill detail response.');return result;
}
export function operationsShipmentQuantity(items:OperationsWaybillItem[]) {
  if(!items.length)return 'Not recorded';
  const units=items.reduce((sum,item)=>{const[w,f='']=item.quantity.split('.');return sum+BigInt(w)*10000n+BigInt(f.padEnd(4,'0'));},0n);
  const fraction=String(units%10000n).padStart(4,'0').replace(/0+$/,'');
  return `${units/10000n}${fraction?'.'+fraction:''}`;
}
