import { createMockDocumentStorage } from '../storage/document-storage.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';
import { createSalesOrdersService } from './workflows.js';
import { quotationDeliveryMethod } from './delivery-method.js';
import { calculateProductionDeadline } from '../../../shared/productionDeadline.js';

test('deadline retains Main next-business-day rule and final-method transit deductions', () => {
  const friday = new Date(2026, 10, 27);
  assert.equal(calculateProductionDeadline('7 days', 'AP Cargo', friday).productionDueDate, '2026-12-01');
  assert.equal(calculateProductionDeadline('7 days', 'Client Pick-up', friday).productionDueDate, '2026-12-08');
  assert.equal(calculateProductionDeadline('3 days', 'AP Cargo', friday), undefined);
  assert.equal(calculateProductionDeadline('9007199254740991 days', 'Client Pick-up', friday), undefined);
  assert.equal(calculateProductionDeadline('999999999 weeks', 'Lalamove', friday), undefined);
  assert.equal(calculateProductionDeadline('unknown', 'Lalamove', friday), undefined);
  assert.equal(calculateProductionDeadline('9007199254740991 days', 'Lalamove', friday), undefined);
  assert.equal(calculateProductionDeadline('999999999999 weeks', 'AP Cargo', friday), undefined);
});

test('current deadline calculation reproduces the reported calendar-to-working-day extension', () => {
  const reportedAnchor = new Date(2026, 11, 4);
  const result = calculateProductionDeadline('3–4 weeks', 'AP Cargo', reportedAnchor);
  assert.deepEqual(result, {
    quotationCalendarDays: 28, maximumTransitCalendarDays: 5, productionCalendarDays: 23,
    productionDueDate: '2027-01-06'
  });
  assert.equal(calculateProductionDeadline('1 week', 'Client Pick-up', new Date(2026, 11, 31)).productionDueDate, '2027-01-11');
  assert.equal(calculateProductionDeadline('5 calendar days', 'AP Cargo', reportedAnchor), undefined);
});

test('ambiguous or missing historical quotation method fails closed', async () => {
  for (const found of [[], [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}, {deliveryMethodId:'83',deliveryMethodLabel:'AP Cargo'}]]) {
    const c={execute:async sql=>[sql.includes('FROM audit_event') ? [] : found]};
    await assert.rejects(quotationDeliveryMethod(c,'25'), {code:'DELIVERY_METHOD_REQUIRED'});
    assert.equal((await quotationDeliveryMethod(c,'25',false)).deliveryMethodId,null);
  }
});

test('revision audit preserves free delivery without an addon table and missing history stays missing', async () => {
  let snapshot = {deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'};
  const c={async execute(sql) {
    if(sql.includes('FROM audit_event')) return [snapshot ? [snapshot] : []];
    if(sql.includes('FROM delivery_method WHERE')) return [[{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}]];
    if(sql.includes('FROM quotation_addon')) throw Object.assign(new Error('Absent optional extension'),{code:'ER_NO_SUCH_TABLE'});
    throw new Error('Unexpected SQL');
  }};
  assert.deepEqual(await quotationDeliveryMethod(c,'25'),snapshot);
  snapshot=null;
  assert.deepEqual(await quotationDeliveryMethod(c,'25',false),{deliveryMethodId:null,deliveryMethodLabel:null});
  await assert.rejects(quotationDeliveryMethod(c,'25'),{code:'DELIVERY_METHOD_REQUIRED'});
});

function joFixture() {
  let serial=100;
  const h=fixture({handler(sql,p) {
    if(sql.includes('FROM user_account u JOIN role r') && !sql.includes('FOR SHARE')) return [];
    if(sql.includes('FROM purchase_order p JOIN quotation')) return [{po_id:'20',quotation_id:'25',delivery_method_id:'82',payment_terms:'NET30',quotationPaymentTermCode:'NET15',time_of_delivery:'14 days',downpayment_percent:20,downpayment_amount:'20.00',total_amount:'100.00'}];
    if(sql.includes("action='purchase_order.validated'")) return [{audit_event_id:'30'}];
    if(sql.includes('FROM sales_invoice')) return [{invoice_id:'31'}];
    if(sql.includes('SUM(amount)')) return [{amount:'20.00'}];
    if(sql.includes('FROM quotation_addon qa')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if(sql.includes('FROM delivery_method WHERE')) return p[0]==='82' ? [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}] : [{deliveryMethodId:'83',deliveryMethodLabel:'AP Cargo'}];
    if(sql.includes('FROM production_stage')) return [
      'Molding',
      'Cutting of Steel Plate',
      'Spotting of Filter Core',
      'Assembling',
      'Inserting of Filter Media',
      'Trimming',
      'Top/Bottom Cap Sealing (Heating)',
      'Gasket / O-Ring Fitting',
      'Quality / Product Inspection'
    ].map((stage_name,k)=>({
      stage_id:String(k+1),
      stage_order:k+1,
      stage_name,
      is_active:1
    }));
    if(sql.includes('SELECT jo_id FROM job_order')) return [];
    if(sql.includes('FROM quotation_item qi') &&
       sql.includes('quantityPerFilter')) {
      assert.deepEqual(p,['25']);
      return [{
        quotationItemId:'26',
        materialId:'1',
        uomId:'11',
        quantityPerFilter:'1.0000',
        orderedQuantity:'1.0000'
      }];
    }
    if(sql.includes('FROM raw_material') &&
       sql.includes('FOR UPDATE')) {
      return [{
        materialId:'1',
        uomId:'11',
        quantityOnHand:'14.0000',
        quantityStatus:'verified',
        isActive:1
      }];
    }
    if(sql.trimStart().startsWith('INSERT INTO stock_movement')) {
      return {
        affectedRows:1,
        insertId:String(++serial)
      };
    }
    if(sql.trimStart().startsWith('UPDATE raw_material')) {
      return {affectedRows:1};
    }
    if(sql.includes('FROM quotation_item qi')) return [{quotation_item_id:'26',inquiry_item_id:'11',inquiry_id:'19',quantity:1,quotationQuantity:1,line_no:1,filter_name:'Filter'}];
    if(sql.startsWith('INSERT INTO document')) return {affectedRows:1,insertId:String(++serial)};
    if(sql.startsWith('UPDATE document')) return {affectedRows:1};
    if(sql.startsWith('INSERT INTO job_order')) return {affectedRows:1,insertId:String(++serial)};
  }});
  h.state.inquiry.status='po';
  return {...h,sales:createSalesOrdersService({...h,storage:createMockDocumentStorage(),logger:{error(){}}})};
}

test('JO persists final method separately from accepted quote and validates calculated date', async () => {
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date());
  const part=key=>Number(parts.find(p=>p.type===key).value);
  const today=new Date(part('year'),part('month')-1,part('day'));
  const due=calculateProductionDeadline('14 days','AP Cargo',today).productionDueDate;
  const body={poVerified:true,specsVerified:true,termsVerified:true,deliveryMethodId:'83',productionDueDate:due};
  const bad=joFixture();
  result(await bad.sales.createJobOrders('19',actor('sales'),{...body,productionDueDate:'2000-01-01'}),'PRODUCTION_DEADLINE_INVALID');
  assert.equal(bad.calls.some(c=>c.sql.startsWith('INSERT INTO job_order')),false);
  const override = joFixture();
  result(await override.sales.createJobOrders('19', actor('sales'), { ...body, paymentTermCode: 'NET30' }), 'VALIDATION_ERROR');
  assert.equal(override.calls.some(c=>c.sql.startsWith('INSERT INTO job_order')),false);
  const good=joFixture();
  const saved=result(await good.sales.createJobOrders('19',actor('sales'),body,{
    sketchFiles:[{
      fieldName:'sketch_11',
      filename:'approved-drawing.pdf',
      mimeType:'application/pdf',
      buffer:Buffer.from('%PDF-1.4\nMock drawing\n%%EOF')
    }]
  }));
  const insert=good.calls.find(c=>c.sql.startsWith('INSERT INTO job_order('));
  assert.equal(insert.params[3],'NET15');
  assert.equal(insert.params[4],'83');
  assert.equal(insert.params[2],due);
  assert.equal(saved.jobOrders[0].deliveryMethodLabel,'AP Cargo');
  assert.equal(good.calls.some(c=>
    /^UPDATE (purchase_order|quotation|inventory)/.test(c.sql)
  ),false);

  const stockUpdates=good.calls.filter(c=>
    c.sql.trimStart().startsWith('UPDATE raw_material')
  );

  assert.equal(stockUpdates.length,1);
  assert.deepEqual(stockUpdates[0].params,[
    '13.0000','1','14.0000','11'
  ]);

  const movements=good.calls.filter(c=>
    c.sql.trimStart().startsWith('INSERT INTO stock_movement')
  );

  assert.equal(movements.length,1);
  assert.equal(movements[0].params[4],'-1.0000');
  assert.equal(good.calls.some(c=>c.sql==='COMMIT'),true);
});
