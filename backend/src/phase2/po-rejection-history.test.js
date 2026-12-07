import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase2Reads } from './reads.js';
import { createSalesOrdersService } from './workflows.js';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';

function submission(id, reason, status = 'rejected') {
  return { id, reference: `PO-legacy-${id}`, acceptedQuotationId: `30${id}`, fileId: `70${id}`, documentStatus: 'available',
    originalFilename: `submission-${id}.pdf`, mimeType: 'application/pdf', uploadedAt: '2026-11-28T01:00:00Z',
    decisionEvents: status === 'received' ? [] : [{ sequence: id, action: `purchase_order.${status}`, reason, decidedAt: '2026-11-28T02:00:00Z' }],
    actorUserId: 'PRIVATE_ACTOR', objectKey: 'PRIVATE_STORAGE', before_value: 'PRIVATE_AUDIT' };
}
async function readSubmissions(records, clientId = '29') {
  const h = fixture({ handler(sql, params) {
    if (sql.includes('FROM inquiry i JOIN client')) {
      if (clientId) assert.deepEqual(params, ['19', clientId]);
      return [{ id: '19', reference: 'INQ-legacy' }];
    }
    if (sql.includes('FROM purchase_order p JOIN quotation')) {
      assert.deepEqual(params, ['19']);
      assert.match(sql, /e.subject_type='purchase_order' AND e.subject_id=p.po_id/);
      assert.match(sql, /JSON_ARRAYAGG\(JSON_OBJECT\('sequence'/);
      assert.match(sql, /WHERE q.inquiry_id=\? ORDER BY p.po_id DESC$/);
      assert.doesNotMatch(sql, /q.is_current=1|q.status='accepted'/);
      return records;
    }
  }});
  return { value: result(await createPhase2Reads({ ...h, clientId }).purchaseOrder('19')), h };
}

test('Client and Sales receive the authoritative rejection reason with safe, submission-scoped metadata', async () => {
  for (const clientId of [null, '29']) {
    const { value, h } = await readSubmissions([submission('15', '  Missing signature.  ')], clientId);
    assert.equal(value.id, '15'); assert.equal(value.status, 'rejected'); assert.equal(value.decisionReason, 'Missing signature.');
    assert.equal(value.businessReference, 'PO-015'); assert.equal(value.files[0].purchaseOrderId, '15');
    assert.deepEqual(value.decisions, [{ status: 'rejected', reason: 'Missing signature.', decidedAt: '2026-11-28T02:00:00Z' }]);
    for (const secret of ['PRIVATE_ACTOR', 'PRIVATE_STORAGE', 'PRIVATE_AUDIT', 'sequence', 'audit_event_id']) assert(!JSON.stringify(value).includes(secret));
    assert(h.calls.every(call => call.sql === 'RELEASE' || call.sql.startsWith('SELECT')));
  }
});

test('legacy missing or blank reasons remain null, without inventing a reason', async () => {
  for (const reason of [null, '', '   ']) {
    const { value } = await readSubmissions([submission('15', reason)]);
    assert.equal(value.status, 'rejected'); assert.equal(value.decisionReason, null);
  }
  const row = submission('15', null); delete row.decisionEvents; row.decisionAction = 'purchase_order.rejected';
  const { value } = await readSubmissions([row]); assert.equal(value.status, 'rejected'); assert.equal(value.decisionReason, null);
});

test('multiple corrections retain original business reference and all previous reasons without leaking them onto the latest PO', async () => {
  const first = submission('15', 'Incorrect total.');
  const second = submission('16', 'Missing signature.');
  const third = submission('17', null, 'received');
  for (const records of [[first], [second, first], [third, first, second]]) {
    const before = JSON.stringify(records);
    const { value } = await readSubmissions(records);
    assert.equal(value.businessReference, 'PO-015');
    assert(value.submissions.every(po => po.businessReference === 'PO-015'));
    assert.equal(value.submissions[0].decisionReason, 'Incorrect total.');
    if (records.length >= 2) assert.equal(value.submissions[1].decisionReason, 'Missing signature.');
    if (records.length === 3) {
      assert.equal(value.id, '17'); assert.equal(value.status, 'received'); assert.equal(value.decisionReason, null);
      assert.deepEqual(value.submissions.map(po => po.reference), ['PO-015', 'PO-016', 'PO-017']);
      assert.deepEqual(value.submissions.map(po => [po.id, po.files[0].id, po.files[0].purchaseOrderId]), [['15','7015','15'],['16','7016','16'],['17','7017','17']]);
    }
    assert.equal(JSON.stringify(records), before);
  }
  const approved = { ...third, decisionEvents: JSON.stringify([{ sequence: '100', action: 'purchase_order.validated', reason: null, decidedAt: '2026-11-28T03:00:00Z' }]) };
  const { value } = await readSubmissions([first, second, approved]);
  assert.equal(value.businessReference, 'PO-015'); assert.equal(value.status, 'validated'); assert.equal(value.decisionReason, null);
  assert.equal(value.submissions[0].decisionReason, 'Incorrect total.'); assert.equal(value.submissions[1].decisionReason, 'Missing signature.');
});

test('all existing decisions remain ordered while the current reason follows the latest decision on that PO only', async () => {
  const po = submission('15', 'Old rejection.');
  po.decisionEvents = [{ sequence: '200', action: 'purchase_order.validated', reason: null, decidedAt: null }, ...po.decisionEvents];
  const { value } = await readSubmissions([po]);
  assert.equal(value.status, 'validated'); assert.equal(value.decisionReason, null);
  assert.equal(value.decisions[0].reason, 'Old rejection.'); assert.equal(value.decisions[1].status, 'validated');
});

test('Sales list retains the latest submission reference and separately exposes the original business reference', async () => {
  const h=fixture({handler(sql,params){
    if(sql.startsWith('SELECT CAST(inquiry_id AS CHAR) orderId,CAST(quotation_id AS CHAR)')){assert.deepEqual(params,['19']);return [];}
    if(sql.includes('FROM cancellation_request WHERE inquiry_id IN')){assert.deepEqual(params,['19','19']);return [];}
    if(sql.startsWith('SELECT COUNT'))return [{total:1}];
    if(sql.includes('FROM inquiry i JOIN client'))return [{id:'19',reference:'INQ-legacy',purchaseOrderId:'17',businessPurchaseOrderId:'15'}];
  }});
  const order=result(await createPhase2Reads(h).list({})).items[0];
  assert.equal(order.id,'19');assert.equal(order.purchaseOrderId,'17');
  assert.equal(order.purchaseOrderReference,'PO-017');assert.equal(order.businessPurchaseOrderReference,'PO-015');
  assert.match(h.calls.find(call=>call.sql.startsWith('SELECT CAST(i.inquiry_id')).sql,/ORDER BY bp.po_id ASC LIMIT 1/);
});

function decisionFixture() {
  const submissions = [{ po_id: '17', quotation_id: '301', delivery_method_id:'82', quoteStatus: 'accepted', documentStatus: 'available' }];
  const decisions = new Map();
  const h = fixture({ handler(sql, params) {
    if (sql.includes('FROM delivery_method WHERE')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if (sql.includes('FROM quotation_addon qa')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if (sql.startsWith('SELECT p.*,q.status')) {
      assert.match(sql, /LEFT JOIN document .*WHERE q.inquiry_id=\? ORDER BY p.po_id DESC LIMIT 1 FOR UPDATE$/);
      assert.deepEqual(params, ['19']);
      return submissions.slice(-1);
    }
    if (sql.startsWith('SELECT action FROM audit_event')) return decisions.has(params[0]) ? [{ action: decisions.get(params[0]) }] : [];
    if (sql.startsWith('INSERT INTO audit_event')) decisions.set(params[3], params[1]);
  }});
  h.state.inquiry.status = 'po';
  return { ...h, service: createSalesOrdersService(h), submissions };
}
test('rejection notification includes the actual reason and retains duplicate-decision protection', async () => {
  const h = decisionFixture();
  result(await h.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '17', decision: 'rejected', reason: '  Missing signature.  ' }));
  const audit = h.wrote('audit_event')[0], notification = h.wrote('notification')[0];
  assert.equal(audit.params[3], '17'); assert.equal(audit.params[6], 'Missing signature.');
  assert.equal(notification.params[0], '39'); assert.equal(notification.params[1], 'Purchase order decision');
  assert.equal(notification.params[2], 'Purchase Order rejected. Reason: Missing signature.');
  assert(!notification.params[2].includes('17')); assert(!notification.params[2].includes('audit'));
  result(await h.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '17', decision: 'rejected', reason: 'Another reason.' }), 'PURCHASE_ORDER_ALREADY_DECIDED');
  result(await h.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '17', decision: 'validated' }), 'PURCHASE_ORDER_ALREADY_DECIDED');
  assert.equal(h.wrote('notification').length, 1);
});
test('empty rejection remains invalid and approval notification never includes an old rejection', async () => {
  const invalid = decisionFixture();
  result(await invalid.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '17', decision: 'rejected', reason: '   ' }), 'VALIDATION_ERROR');
  assert.equal(invalid.wrote('notification').length, 0);
  const accepted = decisionFixture();
  result(await accepted.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '17', decision: 'validated' }));
  assert.equal(accepted.wrote('notification')[0].params[2], 'validated');
});

test('a stale decision cannot target a resubmission and an unavailable latest upload never falls back to an older PO', async () => {
  const h = decisionFixture();
  const decide = (purchaseOrderId, decision = 'validated') =>
    h.service.processPurchaseOrder('19', actor('sales'), { purchaseOrderId, decision, reason: 'Offline review' });
  result(await decide('17', 'rejected'));
  const corrected = { ...h.submissions[0], po_id: '9007199254740993', documentStatus: 'pending' };
  h.submissions.push(corrected);
  result(await decide('17'), 'STALE_RECORD');
  result(await decide(corrected.po_id), 'PURCHASE_ORDER_NOT_FOUND');
  result(await decide('999'), 'STALE_RECORD');
  result(await decide(undefined), 'VALIDATION_ERROR');
  assert.equal(h.wrote('audit_event').length, 1);
  assert.equal(h.wrote('notification').length, 1);
  corrected.documentStatus = 'available';
  assert.equal(result(await decide(corrected.po_id)).id, corrected.po_id);
  assert.equal(h.wrote('audit_event')[1].params[3], corrected.po_id);
  result(await decide(corrected.po_id, 'rejected'), 'PURCHASE_ORDER_ALREADY_DECIDED');
  assert.equal(h.wrote('notification').length, 2);
});
