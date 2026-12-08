import type { CompanyAddressProfile } from "../components/CompanyAddressFields";
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public errors?: Record<string,string>, public requestId?: string) { super(message); }
}
let realRequestsEnabled = false;
export function enableRealRequests(enabled: boolean) { realRequestsEnabled = enabled; }
export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; public?: boolean; idempotencyKey?: string; timeoutMs?: number } = {}): Promise<T> {
  if (!options.public && !realRequestsEnabled) throw new ApiError(403, 'Real API access is unavailable in Demo Preview.');
  if (!path.startsWith('/api/')) throw new Error('Only same-origin API paths are permitted.');
  let response: Response;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15000);
  try {
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    response = await fetch(path, {method:options.method ?? 'GET',credentials:'same-origin',cache:'no-store',
      headers:{ Accept:'application/json', ...(options.body!==undefined && !isFormData ? {'Content-Type':'application/json'} : {}), ...(options.idempotencyKey ? {'Idempotency-Key':options.idempotencyKey} : {}) },
      ...(options.body===undefined?{}:{body:isFormData ? options.body as FormData : JSON.stringify(options.body)}),signal: options.signal ? AbortSignal.any([timeout,options.signal]) : timeout});
  } catch { throw new ApiError(0, 'The request could not be confirmed. Refresh before retrying any change.', 'NETWORK_ERROR'); }
  const responseRequestId = response.headers.get('X-Request-ID');
  const requestId = responseRequestId && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(responseRequestId) ? responseRequestId : undefined;
  let result: {success?:boolean;data:T;message?:string;code?:string;errors?:Record<string,string>};
  try { result=await response.json(); } catch { throw new ApiError(response.status,'The service returned an invalid response. Refresh before retrying.','INVALID_RESPONSE',undefined,requestId); }
  if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.success !== 'boolean') {
    throw new ApiError(response.status,'The service returned an invalid response. Refresh before retrying.','INVALID_RESPONSE',undefined,requestId);
  }
  if (!response.ok || result.success!==true) {
    if(response.status===401 && !options.public) window.dispatchEvent(new Event('enterflow:session-expired'));
    if(response.status===403 && !options.public && result.code !== 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event('enterflow:session-recheck'));
    throw new ApiError(response.status,result.message ?? 'Request failed.',result.code,result.errors,requestId);
  }
  return result.data;
}
export function adminChanged() { window.dispatchEvent(new Event('enterflow:admin-changed')); }
export function queryString(values: Record<string,string|number>) { return new URLSearchParams(Object.entries(values).map(([k,v])=>[k,String(v)])).toString(); }
export interface RealIdentity { userId:string;roleCode:import('../components/Login').Role;accountType:'employee'|'client';displayName:string;mustChangePassword:boolean }
export interface DirectoryRow extends CompanyAddressProfile { id:string;name?:string;companyName?:string;industry?:string|null;employeeId?:string;department?:string;jobTitle?:string;email:string;username:string|null;phone:string|null;roleCode?:string;active:boolean|null;accountId?:string|null;joinedOn:string|null;createdAt:string;revision:string }
export interface DirectoryResult { items:DirectoryRow[];total:number;page:number;pageSize:number;summary?:{total:number;active:number;departments:string[]} }
export interface OwnerEmployeeDirectoryRow { id:string;employeeId:string|null;name:string;department:string|null;jobTitle:string|null;email:string|null;phone:string|null;roleCode:string|null;active:boolean|null }
export interface OwnerEmployeeDirectoryResult { items:OwnerEmployeeDirectoryRow[];total:number;page:number;pageSize:number;summary:{total:number;active:number;departments:string[]} }
export function accountFromRow(row:DirectoryRow, type:'employee'|'client') {
  return {...row,type,name:row.name??row.companyName??'',email:row.email??'',username:row.username??'',phone:row.phone??'',
    role:(type==='client'?'client':row.roleCode) as import('../store/accounts').AccountRole,active:row.active===true,
    joined:row.joinedOn??row.createdAt?.slice(0,10)??''};
}
