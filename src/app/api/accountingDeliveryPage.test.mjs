import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
const source=readFileSync(new URL('./accountingDeliveryReceipts.ts',import.meta.url),'utf8');
function fixture(data){const calls=[],module={exports:{}};new Function('require','module','exports',transformSync(source,{loader:'ts',format:'cjs'}).code)(()=>({queryString:q=>new URLSearchParams(q).toString(),api:async(path,options)=>{calls.push({path,options});return data;}}),module,module.exports);return {adapter:module.exports,calls};}
const page={items:[{id:'9007199254740993'}],total:1,page:1,pageSize:6,summary:{ready:0,generated:137,signed:50,fulfilled:3}};
test('Accounting page adapter sends bounded server filters, sort, search, page and AbortSignal',async()=>{
  const h=fixture(page),signal=new AbortController().signal,r=await h.adapter.getAccountingDeliveryPage({page:3,q:'PO & special',filter:'signed',sort:'oldest'},signal);assert.equal(r,page);assert.equal(r.items[0].id,'9007199254740993');const url=new URL(h.calls[0].path,'http://offline');assert.deepEqual(Object.fromEntries(url.searchParams),{page:'3',q:'PO & special',filter:'signed',sort:'oldest',view:'page',pageSize:'6'});assert.equal(h.calls[0].options.signal,signal);
});
test('adapter rejects invalid or duplicate page metadata and unavailable KPI values',async()=>{
  for(const bad of [{...page,items:[...page.items,...page.items],total:2},{...page,pageSize:100},{...page,total:-1},{...page,page:0},{...page,page:2},{...page,total:100},{...page,summary:null},{...page,summary:{...page.summary,fulfilled:null}}])await assert.rejects(fixture(bad).adapter.getAccountingDeliveryPage({page:1,q:'',filter:'all',sort:'newest'}),/Invalid delivery/);
});
test('legacy list, authorized mutations and encoded document paths keep existing contracts',async()=>{
  const h=fixture([]);await h.adapter.listAccountingDeliveryReceipts();await h.adapter.getAccountingDeliveryReceipt('12');await h.adapter.generateAccountingDeliveryReceipt('12');await h.adapter.sendAccountingDeliveryReceipt('12');assert.match(h.calls[0].path,/limit=100/);assert.match(h.calls[1].path,/delivery-receipts\/12$/);assert.deepEqual(h.calls[2].options,{method:'POST',body:{}});assert.deepEqual(h.calls[3].options,{method:'POST',body:{confirmed:true}});assert.equal(h.adapter.accountingReceiptDocumentPath('12','34'),'/api/phase2/documents/deliveries/12/files/34');
});
