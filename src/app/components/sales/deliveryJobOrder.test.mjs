import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire, Module} from 'node:module';
import {transformSync} from 'esbuild';
import React from 'react';
import {calculateProductionDeadline} from '../../../../shared/productionDeadline.js';

const require=createRequire(import.meta.url);
function descendants(node){
  if(!node||typeof node!=='object')return [];
  return [node,...React.Children.toArray(node.props?.children).flatMap(descendants)];
}
function render({method='AP Cargo',recorded=true,changedPaymentTerm}={}) {
  const requests=[], feedback=[];
  const quote={id:'31',status:'accepted',isCurrent:1,paymentTermCode:'NET15',timeOfDelivery:'2 weeks',deliveryMethodId:recorded?'81':null,deliveryMethodLabel:recorded?'Lalamove':null};
  const detail={id:'15',purchaseOrderId:'41',purchaseOrders:[{id:'41',acceptedQuotationId:'31'}],requests:[],quotations:[{id:'old',status:'accepted',timeOfDelivery:'1 week'},quote],
    invoices:[{id:'51',quotationId:'31',purchaseOrderId:'41'}],
    payments:[{invoiceId:'old',verificationStatus:'verified',reviewedAt:'2026-11-29T12:00:00Z'},
      {invoiceId:'51',verificationStatus:'verified',reviewedAt:'2026-11-28T10:00:00Z'}]};
  let slot=0;
  const states={3:method,4:[{id:'90071992547409931',name:'AP Cargo'},{id:'81',name:'Lalamove'},{id:'91',name:'Client Pick-up'}],5:[{inquiryItemId:'11',enterFilPN:'PN-1'}],6:[{
    inquiryItemId:'11',
    file:new File(['%PDF-1.4\nMock drawing\n%%EOF'],
      'approved-drawing.pdf',
      {type:'application/pdf'})
  }],7:{poVerified:true,specsVerified:true,termsVerified:true}};
  const hooks={...React,useEffect(){},useRef:value=>({current:value}),useState:initial=>{
    const current=slot++;
    return [Object.hasOwn(states,current)?states[current]:typeof initial==='function'?initial():initial,next=>feedback.push(next)];
  }};
  const module=new Module('delivery-jo.fixture.cjs');
  module.require=name=>{
    if(name==='../../../../shared/job-order-specifications.mjs')return {hydrateComponents:products=>products};
    if(name==='./drafts')return {inquiryDraft:()=>({products:[{id:'11'}]})};
    if(name==='react')return hooks;
    if(name==='../useSalesOrders')return {useSalesOrderDetail:()=>({data:detail})};
    if(name==='./useSalesHistorySnapshot')return {useSalesHistorySnapshot:(enabled,id)=>{assert.equal(enabled,false,'JO uses the editable detail resource, not history');assert.equal(id,'15');return {data:null,loading:false,error:'',refresh(){}};}};
    if(name==='../useSalesOrderDocuments')return {useSalesOrderDocuments:()=>({})};
    if(name==='../../api/salesOrders.js')return {
      getSalesOrder:async()=>changedPaymentTerm
        ? { ...detail, quotations: [detail.quotations[0], { ...quote, paymentTermCode: changedPaymentTerm }] }
        : detail,
      mapSalesOrder:value=>value
    };
    if(name==='../../api/salesJobOrders.js')return {createSalesJobOrders:async(orderId,body)=>requests.push({
      orderId,
      form:body,
      body:JSON.parse(body.get('payload'))
    })};
    if(name==='../../store/productionDeadline')return {calculateProductionDeadline};
    if(name==='./pipelineModel.mjs')return {readyForJobOrder:()=>true};
    if(name==='./cancellationModel.mjs')return {uncertainWrite:()=>false};
    if(name.startsWith('.'))return {};
    return require(name);
  };
  module._compile(transformSync(readFileSync(new URL('./LiveSalesActions.tsx',import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code,'delivery-jo.fixture.cjs');
  let footer,context;
  module.exports.LiveSalesModal({inquiry:{id:'15',products:[{id:'11'}],paymentTerms:'30-Day Terms',salesRecord:{}},action:'jo',onClose(){},onSaved(){},renderJO:(inquiry,receivedFooter,receivedContext)=>{
    footer=receivedFooter;context=receivedContext;return null;
  }});
  return {requests,feedback,context,footer,button:descendants(footer).find(node=>node.type==='button')};
}

test('JO submission uses final database delivery ID and automatic deadline while preserving accepted method and invoice timestamp',async()=>{
  const fixture=render();
  assert.equal(fixture.context.quotationMethod,'Lalamove');
  assert.equal(fixture.context.quotationPaymentTerms,'15-Day Terms');
  assert.equal(fixture.context.verifiedAt,'2026-11-28T10:00:00Z');
  assert.equal(fixture.button.props.disabled,false);
  assert.equal(descendants(fixture.footer).filter(node=>node.type==='input'&&node.props.type==='date').length,0);
  fixture.button.props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fixture.requests.length,1,JSON.stringify(fixture.feedback));
  assert.ok(fixture.requests[0].form instanceof FormData);
  const sketch=fixture.requests[0].form.get('sketch_11');
  assert.ok(sketch instanceof Blob);
  assert.equal(sketch.name,'approved-drawing.pdf');
  assert.equal(sketch.type,'application/pdf');
  assert.equal(await sketch.text(),'%PDF-1.4\nMock drawing\n%%EOF');
  assert.equal(fixture.requests[0].body.deliveryMethodId,'90071992547409931');
  assert.equal(fixture.requests[0].body.productionDueDate,calculateProductionDeadline('2 weeks','AP Cargo',new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Manila'}))).productionDueDate);
  assert.equal(fixture.requests[0].body.dpConfirmed,undefined);
  assert.equal(fixture.requests[0].body.paymentTermCode,undefined);
  const pickup=render({method:'Client Pick-up'});
  pickup.button.props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pickup.requests[0].body.deliveryMethodId,'91');
  assert.notEqual(pickup.requests[0].body.productionDueDate,fixture.requests[0].body.productionDueDate);
});

test('JO refresh prevents submission after the accepted payment terms change', async () => {
  const fixture = render({ changedPaymentTerm: 'NET30' });
  assert.equal(fixture.context.quotationPaymentTerms, '15-Day Terms');
  fixture.button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.requests.length, 0);
  assert.ok(fixture.feedback.some(value => typeof value === 'string' && value.includes('Accepted quotation terms changed')));
});

test('historical quotation without delivery method permits JO with a configured final method',async()=>{
  const fixture=render({recorded:false});

  assert.equal(fixture.context.quotationMethod,undefined);
  assert.equal(fixture.button.props.disabled,false);
  assert.equal(fixture.requests.length,0);

  fixture.button.props.onClick();

  await new Promise(resolve=>setImmediate(resolve));

  assert.equal(
    fixture.requests.length,1,
    JSON.stringify(fixture.feedback)
  );

  const request=fixture.requests[0].body;

  const payload=request instanceof FormData
    ? JSON.parse(request.get('payload'))
    : request;

  assert.equal(
    payload.deliveryMethodId,
    '90071992547409931'
  );

  assert.equal(
    payload.productionDueDate,
    calculateProductionDeadline(
      '2 weeks',
      'AP Cargo',
      new Date(new Date().toLocaleString(
        'en-US',{timeZone:'Asia/Manila'}
      ))
    ).productionDueDate
  );
});
