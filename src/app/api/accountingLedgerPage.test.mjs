import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
const source=readFileSync(new URL('./accounting.ts',import.meta.url),'utf8');
function fixture(data){
  const calls=[],module={exports:{}};
  new Function('require','module','exports',transformSync(source,{loader:'ts',format:'cjs'}).code)(name=>{
    assert.equal(name,'./client');return {queryString:values=>new URLSearchParams(Object.entries(values).map(([k,v])=>[k,String(v)])).toString(),api:async(path,options)=>{calls.push({path,options});return data;}};
  },module,module.exports);
  return {calls,adapter:module.exports};
}
const query={section:'downpayment',q:'PO-123',status:'ALL',from:'',to:'',page:1,pageSize:5};
const page={items:[{id:'9007199254740993',orderId:'9007199254740994',amount:'9007199254740993.25'}],payments:[{id:'71',invoiceId:'9007199254740993',orderId:'9007199254740994'}],proofs:[{id:'71',invoiceId:'9007199254740993',orderId:'9007199254740994'}],total:1,page:1,pageSize:5};
test('ledger page adapter preserves decimal strings and IDs, uses bounded server query and cancellation signal',async()=>{
  const h=fixture(page),signal=new AbortController().signal,result=await h.adapter.getAccountingLedgerPage(query,signal);assert.equal(result.items[0].amount,'9007199254740993.25');assert.equal(result.items[0].id,'9007199254740993');assert.match(h.calls[0].path,/\/api\/accounting\/ledger-page\?/);assert.match(h.calls[0].path,/pageSize=5/);assert.equal(h.calls[0].options.signal,signal);
});
test('ledger adapter rejects duplicate invoices, inconsistent totals and out-of-range metadata',async()=>{
  for(const bad of [{...page,total:-1},{...page,page:0},{...page,pageSize:10},{...page,page:2},{...page,total:10},{...page,items:[...page.items,...page.items],total:2}])await assert.rejects(fixture(bad).adapter.getAccountingLedgerPage(query),/Invalid payment section/);
});
test('ledger adapter rejects cross-invoice/order proofs, duplicate proofs and oversized identities',async()=>{
  for(const bad of [{...page,proofs:[{...page.proofs[0],orderId:'12'}]},{...page,payments:[{...page.payments[0],invoiceId:'12'}]},{...page,proofs:[...page.proofs,...page.proofs]},{...page,items:[{...page.items[0],id:'18446744073709551616'}]}])await assert.rejects(fixture(bad).adapter.getAccountingLedgerPage(query),/Invalid payment section/);
});
test('ledger adapter preserves exact transaction identities and rejects foreign or duplicate transactions',async()=>{
  const transaction={id:'9007199254740995',invoiceId:page.items[0].id,proofId:null,verifiedAmount:'9007199254740993.25'};
  const valid={...page,items:[{...page.items[0],verifiedTransactions:[transaction]}]};
  assert.deepEqual((await fixture(valid).adapter.getAccountingLedgerPage(query)).items[0].verifiedTransactions,[transaction]);
  for(const transactions of [[{...transaction,invoiceId:'12'}],[transaction,transaction],[{...transaction,id:'18446744073709551616'}]]){
    await assert.rejects(fixture({...page,items:[{...page.items[0],verifiedTransactions:transactions}]}).adapter.getAccountingLedgerPage(query),/Invalid payment section/);
  }
});
