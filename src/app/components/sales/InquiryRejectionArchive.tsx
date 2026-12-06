import { useState } from 'react';
import { useSalesReadResource } from './useSalesReadResource';
import { listInquiryRejections } from '../../api/salesOrders.js';

export function InquiryRejectionRecord({row}:{row:{id:string;reference:string;companyName:string;archivedAt:string;archiveNote:string}}) {
  return <article className="my-4 rounded border p-4"><b>{row.reference} · {row.companyName}</b><p>{row.archivedAt}</p><p className="whitespace-pre-wrap">{row.archiveNote}</p></article>;
}

export function InquiryRejectionArchive() {
  const [page,setPage]=useState(1);
  const state=useSalesReadResource<any>(`sales-rejections:${page}`,true,signal=>listInquiryRejections(page,signal));
  return <main className="flex-1 overflow-auto p-8"><h1 className="text-2xl font-bold">Rejected Inquiries</h1>
    <p>Read-only rejection history. No Sales actions are available here.</p>
    {state.loading&&<p role="status">Loading rejection history…</p>}
    {state.error&&<p role="alert">{state.error}<button onClick={()=>void state.refresh()}>Retry</button></p>}
    {state.data&&<><p>{state.data.total} rejected inquiries</p>
      {state.data.items.map((row:any)=><InquiryRejectionRecord key={row.id} row={row} />)}
      {!state.data.items.length&&<p>No rejected inquiries.</p>}
      <button disabled={state.data.page<=1} onClick={()=>setPage(state.data.page-1)}>Previous</button>
      <span> Page {state.data.page} </span>
      <button disabled={state.data.page*state.data.pageSize>=state.data.total} onClick={()=>setPage(state.data.page+1)}>Next</button>
    </>}
  </main>;
}
