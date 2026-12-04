import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import React from 'react';

const require=createRequire(import.meta.url);
function builder(rawMaterials = []){
  const module=new Module('quotation-builder.fixture.cjs');
  const hooks={...React,useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useMemo:fn=>fn(),useEffect:()=>{}};
  module.require=name=>{
    if(name.startsWith('../../../shared/') || name === '../workflowTimestamps.mjs') return require('../' + name);
    if(name==='react')return hooks;
    if(name==='../store/materials')return {useMaterials:()=>({rawMaterials})};
    if(name==='../store/orders')return {useOrders:()=>({generateQuotationNumber:()=>{throw new Error('Demo numbering used');}})};
    if(name==='../store/stockRequests')return {useStockRequests:()=>({requests:[]})};
    if(name==='../store/session')return {useSession:()=>({name:'Sales'})};
    if(name==='../store/productionDeadline')return {getDeliveryTransitEstimate:()=>null,formatDeliveryTransitEstimate:()=>'',DELIVERY_TRANSIT_ESTIMATE_NOTICE:''};
    if(name==='./QuotationPreviewModal')return {QuotationPreviewModal:()=>null};
    return require(name);
  };
  module._compile(transformSync(readFileSync(new URL('../QuotationBuilder.tsx',import.meta.url),'utf8'),
    {loader:'tsx',format:'cjs',jsx:'automatic'}).code,'quotation-builder.fixture.cjs');
  return module.exports.QuotationBuilder;
}
function nodes(element){
  if(!element||typeof element!=='object')return [];
  return [element,...React.Children.toArray(element.props?.children).flatMap(nodes)];
}
function label(element){
  return React.Children.toArray(element.props?.children).map(child=>typeof child==='string'?child:typeof child==='object'?label(child):'').join('');
}

test('actual quotation buttons keep Save Draft and Preview separate from explicit Send to Client',()=>{
  const QuotationBuilder=builder();
  const actions=[];
  const inquiry={id:'19',clientName:'Client',products:[{id:'11',type:'AIRFIL',filterName:'Air Filter',qty:3}],paymentTerms:'15-Day Terms',
    quotationDoc:{deliveryMethod:'AP Cargo',shipping:{label:'AP Cargo',amount:30,includeInUnit:false},quotationNo:'QT-19',validUntil:'2099-12-31',placeOfDelivery:'Client site',timeOfDelivery:'14 days',downpaymentPercent:20,note:'Keep note',
      lineItems:[{no:1,qty:3,unit:'pcs',description:'Air Filter',unitPrice:12.5}]}};
  const tree=QuotationBuilder({inquiry,manufacturingUnitCost:12.5,onSendToClient(){throw new Error('Demo send used');},
    serverPreparation:{busy:false,onSaveDraft:doc=>actions.push(['draft',doc]),onSendToClient:doc=>actions.push(['sent',doc])}});
  const buttons=nodes(tree).filter(node=>node.type==='button');
  const preview=buttons.find(node=>label(node).includes('Preview Quotation'));
  const save=buttons.find(node=>label(node)==='Save draft');
  const send=buttons.find(node=>label(node).includes('Send to Client'));
  for(const button of [preview,save,send])assert.equal(button.props.type,'button');
  assert.equal(actions.length,0); // Reviewing/rendering has no persistence side effect.
  preview.props.onClick();assert.equal(actions.length,0);
  save.props.onClick();assert.deepEqual(actions.map(([action])=>action),['draft']);
  assert.equal(actions[0][1].sentAt,undefined);
  assert.equal(actions[0][1].note,'Keep note');
  assert.equal(actions[0][1].deliveryMethod,'AP Cargo');
  assert.equal(actions[0][1].shipping.amount,30);
  assert.equal(actions[0][1].lineItems[0].unitPrice,12.5);
  send.props.onClick();assert.deepEqual(actions.map(([action])=>action),['draft','sent']);
});


test('the builder estimate extends the precise unit cost before rounding and includes separate freight', () => {
  const actions = [];
  const materials = [{ id: '73', databaseId: '73', source: 'database', category: 'packaging', name: 'Fixture package', referenceUnitPrice: 18 }];
  const inquiry = { id: '19', clientName: 'Client', paymentTerms: '30-Day Terms',
    products: [{ id: '11', type: 'Separation Filter', qty: 10 }],
    quotationDoc: { deliveryMethod: 'Lalamove', timeOfDelivery: '1–2 weeks', placeOfDelivery: 'Client site',
      packaging: { materialId: '73', qty: 1, includeInUnit: true },
      shipping: { label: 'Lalamove', amount: 30, includeInUnit: false },
      downpaymentPercent: 20,
      lineItems: [{ no: 1, description: 'Separation Filter', qty: 10, unit: 'pcs', unitPrice: 42455.504 }] }
  };
  const tree = builder(materials)({ inquiry, serverPreparation: { busy: false, onSaveDraft: doc => actions.push(doc) } });
  nodes(tree).find(node => node.type === 'button' && label(node) === 'Save draft').props.onClick();
  assert.equal(actions[0].lineItems[0].unitPrice, 42457.304);
  assert.equal(actions[0].lineItems[0].lineTotal, 424573.04);
  assert.equal(actions[0].total, 424603.04);
  assert.equal(actions[0].downpaymentAmount, 84920.61);
});

test('send requires a method even with free shipping; draft preserves an empty selection',()=>{
  const actions=[];
  const inquiry={id:'19',clientName:'Client',products:[{id:'11',type:'AIRFIL',qty:3}],paymentTerms:'15-Day Terms',
    quotationDoc:{quotationNo:'QT-19',validUntil:'2099-12-31',placeOfDelivery:'Client site',timeOfDelivery:'14 days',downpaymentPercent:20,
      lineItems:[{no:1,qty:3,unit:'pcs',description:'Air Filter',unitPrice:12.5}]}};
  const tree=builder()({inquiry,manufacturingUnitCost:12.5,onSendToClient(){throw new Error('Demo send used');},
    serverPreparation:{busy:false,onSaveDraft:doc=>actions.push(['draft',doc]),onSendToClient:doc=>actions.push(['sent',doc])}});
  const buttons=nodes(tree).filter(node=>node.type==='button');
  buttons.find(node=>label(node).includes('Send to Client')).props.onClick();
  assert.deepEqual(actions,[]);
  buttons.find(node=>label(node)==='Save draft').props.onClick();
  assert.equal(actions[0][0],'draft');
  assert.equal(actions[0][1].deliveryMethod,undefined);
  const methods=nodes(tree).filter(node=>node.type==='select').flatMap(node=>React.Children.toArray(node.props.children))
    .filter(node=>['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'].includes(node.props?.value));
  assert.equal(methods.length,5);
});
