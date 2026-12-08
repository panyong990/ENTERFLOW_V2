import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {transformSync} from 'esbuild';
import React from 'react';
import {validatePhase2Quotation} from '../../../../backend/src/validation/phase2-quotation.validation.js';

const require=createRequire(import.meta.url);
function compile(file,stubs={}){
  const module=new Module('quotation-edit.fixture.cjs');
  module.require=name=>Object.hasOwn(stubs,name)?stubs[name]:require(name);
  module._compile(transformSync(readFileSync(new URL(file,import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code,'quotation-edit.fixture.cjs');
  return module.exports;
}
function descendants(node){
  if(!node||typeof node!=='object')return [];
  return [node,...React.Children.toArray(node.props?.children).flatMap(descendants)];
}

async function exerciseQuotation(scenario = "unchanged", action = 'draft') {
  const requests=[],saved=[],errors=[],reads=[];
  const history=[{id:'301',reference:'QT-existing',status:'draft',revisionNumber:1,
    issuedOn:'2026-11-28',validUntil:'2099-12-31',paymentTermCode:'NET15',timeOfDelivery:'14 days',placeOfDelivery:'  Client site\nReceiving Dock  ',
    deliveryMethodLabel:'AP Cargo',addons:[{kind:'shipping',label:'AP Cargo',quantity:1,unitPrice:30,includeInUnitPrice:0}],
    downpaymentPercent:'20.00',note:'Saved terms',noteHighlighted:false,discountPercent:'0',
    costing:[{orderItemId:'11',laborCost:'5.0000',markupPercent:'10.0000',vatType:'Exclusive',vatRate:'12.0000',
      includeLabor:1,applyMarkup:1,applyVat:1,materials:[{rawMaterialId:'61',qtyPerFilter:'0.1250',uomId:'2'}]}],
    lines:[{orderItemId:'11',unitPrice:'30.8000'}]}];
  const detail={id:'19',reference:'INQ-019',legacyReference:'INQ-c84fd8f6-9789-48a8-b735-876094446799',
    companyName:'Client',registeredCompanyAddress:'Current registered address',stageCode:'inquiry',paymentTermLabel:'15-Day Terms',items:[{id:'11',quantity:3,filterName:'Filter'}]};
  const api=compile('../../api/salesOrders.js',{'./client':{api:async(path,options)=>{
    if (!options.method || options.method === "GET") {
      reads.push(path);
      assert.equal(path, "/api/sales/orders/19");

      if (scenario === "read-failure") {
        throw new Error("Synthetic connection failure");
      }

      if (scenario === "changed-order") {
        return {
          ...detail,
          items: detail.items.map(item => ({
            ...item,
            quantity: item.quantity + 1
          }))
        };
      }

      if (scenario === "changed-quotation") {
        return {
          ...detail,
          latestQuotationRevision: 2
        };
      }
      if (scenario === 'changed-profile') return {...detail,registeredCompanyAddress:'Updated registered address'};

      return structuredClone(detail);
    }

    requests.push({path,...options});
    return {id:'302',status:options.body.status};
  }}});
  const restored=compile('./quotationDraft.js').restoreQuotationInputs(history,detail.items);
  let phase='outer',index=0;
  const hooks={...React,useMemo:fn=>fn(),useEffect(){},useRef:value=>({current:value}),useState:initial=>{
    const n=index++;
    let value=typeof initial==='function'?initial():initial;
    if(phase==='outer'&&n===0)value=history;
    if(phase==='form'&&n===3)value=[{id:'4',name:'AP Cargo'}];
    if(phase==='form'&&n===4)value='1'; // Loaded reference-data unit.
    if(phase==='form'&&n===5)value=false;
    return [value,next=>{if(phase==='form'&&typeof next==='string')errors.push(next);}];
  }};
  const drafts=compile('./drafts.ts',{'sonner':{toast:{}}});
  const {RealQuotationPreparation}=compile('./RealQuotationPreparation.tsx',{
    react:hooks,'../../store/inventoryModel.js':{},'../../api/salesOrders.js':api,
    '../../api/client':{ApiError:class extends Error{}},
    '../useSalesOrders':{useSalesStockAvailability:()=>({loading:false,error:'',refresh(){}})},
    '../CostEstimationPanel':{CostEstimationPanel:'CostEstimationPanel'},'../QuotationBuilder':{QuotationBuilder:'QuotationBuilder'},
    '../../store/materials':{useMaterials:()=>({rawMaterials:[{id:'material-61',databaseId:'61',source:'database',uomId:'2',category:'media'}]})},
    './SalesDocumentSections':{ItemCard:'ItemCard'}, './QuotationModalShell':{ModalShell:'ModalShell'},'./OriginalSalesForms':{InquiryDetailsTab:'InquiryDetailsTab'},
    './drafts':drafts,'../../api/salesOrderDocuments.js':{listSalesQuotations:async()=>history},
    './quotationDraft.js':{restoreQuotationInputs:()=>restored},'./cancellationModel.mjs':{uncertainWrite:()=>false},
    './quotationWriteSafety.mjs':{quotationWriteBlocked:()=>false,quarantineQuotationWrite(){throw new Error('Unexpected uncertainty');}},
    '../../api/referenceData':{getReferenceData:async()=>({units:[]})}
  });
  const form=RealQuotationPreparation({orderId:detail.id,detail,onClose(){},onSaved:(...args)=>saved.push(args)});
  phase='form';index=0;
  const tree=form.type(form.props);
  const quotation=descendants(tree).find(node=>node.type==='QuotationBuilder');
  assert(quotation);
  assert.equal(quotation.props.serverPreparation.registeredCompanyAddress,detail.registeredCompanyAddress);
  const editedDocument = {
    ...restored.document,
    note: 'Edited terms'
  };

  if (action === 'sent') quotation.props.serverPreparation.onSendToClient(editedDocument);
  else quotation.props.serverPreparation.onSaveDraft(editedDocument);

  if (scenario === "duplicate-click") {
    quotation.props.serverPreparation.onSaveDraft(editedDocument);
  }

  await new Promise(resolve=>setImmediate(resolve));

  return {requests,saved,errors,reads,detail};
}

test('editing a restored draft under a short inquiry reference uses internal inquiry/item/quotation IDs',async()=>{
  const {requests,saved,errors,reads,detail} =
    await exerciseQuotation();

  assert.deepEqual(reads, ["/api/sales/orders/19"]);
  assert.equal(requests.length,1,JSON.stringify(errors));
  assert.equal(requests[0].path,'/api/sales/orders/19/quotations');
  assert.equal(requests[0].body.baseQuotationId,'301');
  assert.equal(requests[0].body.costing[0].orderItemId,'11');
  assert.equal(requests[0].body.costing[0].uomId,'1');
  assert.deepEqual(requests[0].body.costing[0].materials,[{rawMaterialId:'61',qtyPerFilter:0.125,uomId:'2'}]);
  assert.equal(requests[0].body.costing[0].laborCost,5);
  assert.equal(requests[0].body.costing[0].markupPercent,10);
  assert.equal(requests[0].body.status,'draft');assert.equal(requests[0].body.intent,'save_draft');
  assert.equal(requests[0].body.note,'Edited terms');
  assert.equal(requests[0].body.placeOfDelivery,'  Client site\nReceiving Dock  ');
  assert.equal(validatePhase2Quotation(requests[0].body).success,true);
  assert.equal(validatePhase2Quotation({...requests[0].body,baseQuotationId:detail.reference}).success,false);
  assert.equal(saved[0][0],'draft');
  assert(!JSON.stringify(requests).includes(detail.reference));
  assert(!JSON.stringify(requests).includes(detail.legacyReference));
});

test('send retains the destination from the reopened quotation exactly',async()=>{
  const {requests,errors}=await exerciseQuotation('changed-profile','sent');
  assert.equal(requests.length,1,JSON.stringify(errors));
  assert.equal(requests[0].body.intent,'send_to_client');
  assert.equal(requests[0].body.placeOfDelivery,'  Client site\nReceiving Dock  ');
  assert.equal(requests[0].body.deliveryMethodId,'4');
  assert.equal(validatePhase2Quotation(requests[0].body).success,true);
});


test("changed order prevents quotation mutation", async () => {
  const {requests,saved,reads,errors} =
    await exerciseQuotation("changed-order");

  assert.equal(reads.length, 1);
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 0);
  assert(errors.some(message => /changed/i.test(message)));
});

test("changed quotation revision prevents mutation", async () => {
  const {requests,saved,reads,errors} =
    await exerciseQuotation("changed-quotation");

  assert.equal(reads.length, 1);
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 0);
  assert(errors.some(message => /changed/i.test(message)));
});

test("failed verification read prevents quotation mutation", async () => {
  const {requests,saved,reads,errors} =
    await exerciseQuotation("read-failure");

  assert.equal(reads.length, 1);
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 0);
  assert(errors.some(message => /could not be verified/i.test(message)));
});

test("duplicate clicks during verification produce one mutation", async () => {
  const {requests,saved,reads} =
    await exerciseQuotation("duplicate-click");

  assert.equal(reads.length, 1);
  assert.equal(requests.length, 1);
  assert.equal(saved.length, 1);
});
