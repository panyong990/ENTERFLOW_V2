import {api,queryString} from './client';
export interface OperationsShipmentItem{itemId:string;name:string;quantity:string;itemCode:string|null;enterFilPN:string|null}
export interface OperationsShipment{
  id:string;jobOrderId:string;jo:string;waybillId:string|null;waybill:string|null;client:string;methodId:string;method:string;status:string;
  handedOffAt:string|null;dispatchDate:string|null;completionDate:string|null;completedAt:string|null;completedBy:string|null;
  itemSummary:string|null;quantity:string|null;items:OperationsShipmentItem[];
}
export interface OperationsShipmentDocument{id:string|null;kind:'receipt'|'signed-receipt';reference:string;filename:string|null;mimeType:string|null;available:boolean}
export interface OperationsShipmentDetail extends OperationsShipment{
  po:string;invoiceReferences:{reference:string;legacyReference:string|null}[];receivedBy:string|null;driverName:string|null;driverPhone:string|null;
  vehiclePlate:string|null;trackingLink:string|null;deliveryAddress:string|null;dispatchedBy:string|null;
  events:{id:string;action:string;occurredAt:string;employee:string|null;status:string|null}[];documents:OperationsShipmentDocument[];
}
export interface OperationsLogisticsFilters{tab:'active'|'history';q:string;method:string;status:string;dateFilter:string;page:number;pageSize:number}
export interface OperationsLogisticsPage{metrics:{activeDeliveries:string;pendingDelivery:string;delivered:string};total:string;page:number;pageSize:number;methods:{id:string;name:string}[];items:OperationsShipment[]}
const id=(v:unknown)=>typeof v==='string'&&/^[1-9]\d{0,19}$/.test(v)&&BigInt(v)<=18446744073709551615n;
const nullable=(v:unknown)=>v===null||typeof v==='string';
const count=(v:unknown)=>typeof v==='string'&&/^\d+$/.test(v);
const record=(r:OperationsShipment)=>r&&id(r.id)&&id(r.jobOrderId)&&typeof r.jo==='string'&&nullable(r.waybill)&&
  (r.waybillId===null||id(r.waybillId))&&typeof r.client==='string'&&id(r.methodId)&&typeof r.method==='string'&&['pending','in_transit','delivered','picked_up'].includes(r.status)&&
  [r.handedOffAt,r.dispatchDate,r.completionDate,r.completedAt,r.completedBy,r.itemSummary].every(nullable)&&
  (r.quantity===null||typeof r.quantity==='string'&&/^\d+(?:\.\d+)?$/.test(r.quantity))&&Array.isArray(r.items)&&r.items.every(i=>i&&id(i.itemId)&&typeof i.name==='string'&&typeof i.quantity==='string'&&/^\d+(?:\.\d{1,4})?$/.test(i.quantity)&&nullable(i.itemCode)&&nullable(i.enterFilPN));
export async function listOperationsLogistics(filters:OperationsLogisticsFilters,signal?:AbortSignal){
  const result=await api<OperationsLogisticsPage>('/api/operations/logistics?'+queryString(Object.fromEntries(Object.entries(filters).filter(([,v])=>v!==''))),{signal});
  if(!result||!result.metrics||![result.metrics.activeDeliveries,result.metrics.pendingDelivery,result.metrics.delivered,result.total].every(count)||
    result.page!==filters.page||result.pageSize!==filters.pageSize||!Array.isArray(result.items)||!result.items.every(record)||result.items.length>filters.pageSize||
    new Set(result.items.map(r=>r.id)).size!==result.items.length||BigInt(result.total)<BigInt(result.items.length)||
    !Array.isArray(result.methods)||!result.methods.every(m=>m&&id(m.id)&&typeof m.name==='string'))throw Error('Invalid Operations Logistics response.');
  return result;
}
export async function getOperationsShipment(value:string,signal?:AbortSignal){
  const result=await api<OperationsShipmentDetail>(`/api/operations/logistics/${encodeURIComponent(value)}`,{signal});
  if(!record(result)||result.id!==value||typeof result.po!=='string'||!Array.isArray(result.invoiceReferences)||!result.invoiceReferences.every(i=>i&&typeof i.reference==='string'&&nullable(i.legacyReference))||
    ![result.receivedBy,result.driverName,result.driverPhone,result.vehiclePlate,result.trackingLink,result.deliveryAddress,result.dispatchedBy].every(nullable)||
    !Array.isArray(result.events)||!result.events.every(e=>e&&id(e.id)&&typeof e.action==='string'&&typeof e.occurredAt==='string'&&nullable(e.employee)&&nullable(e.status))||
    !Array.isArray(result.documents)||!result.documents.every(d=>d&&['receipt','signed-receipt'].includes(d.kind)&&(d.id===null||id(d.id))&&typeof d.reference==='string'&&nullable(d.filename)&&nullable(d.mimeType)&&typeof d.available==='boolean'))throw Error('Invalid Operations shipment details.');
  return result;
}
