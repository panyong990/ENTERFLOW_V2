import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientInquiryService } from './client-inquiry.service.js';

function harness(profile = { representativeFirstName: ' Ana ', representativeMiddleName: ' Santos ', representativeLastName: ' Cruz ', contactPerson: 'Old Name' }) {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push('begin'); },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    async execute(sql, params) {
      calls.push({ sql, params });
      if(sql.includes('FROM user_account u JOIN role r')&&sql.includes('FOR SHARE'))return [[{userId:'9',roleCode:'client',status:'active',mustChangePassword:0,clientId:'21',clientStatus:'active'}]];
      if(sql.includes('FROM user_account u JOIN role r'))return [[]];
      if(sql.includes('SELECT contact_person contactPerson')) {
        assert.deepEqual(params, ['21']);
        return [[profile]];
      }
      if(sql.includes('FROM filter_type'))return [[{id:'1'}]];
      if(sql.startsWith('SELECT DATE_FORMAT(created_at'))return [[{submittedAt:'2026-11-22T00:00:00.000Z'}]];
      if(sql.startsWith('INSERT INTO audit_event'))return [{affectedRows:1,insertId:'1'}];
      if (sql.includes('INSERT INTO document_sequences')) return [{ affectedRows: 1 }];
      if (sql.includes('SELECT `last_value`')) return [[{ last_value: '7' }]];
      if(sql.includes('INSERT INTO inquiry('))return [{insertId:'91',affectedRows:1}];
      if (sql.includes('INSERT INTO product_specifications')) return [{ insertId: '101' }];
      if(sql.includes('INSERT INTO inquiry_item'))return [{insertId:'201',affectedRows:1}];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    release() { calls.push('release'); }
  };
  return { calls, service: createClientInquiryService({ db: { getConnection: async () => connection } }) };
}

const input = {
  contactPerson: 'Client Contact', paymentTermCode: 'NET30', requestedDeliveryDate: '2026-12-01',
  generalNotes: 'Please confirm dimensions.', products: [{ type: 'AIRFIL', filterName: 'AHU Filter', quantity: 20,
    specifications: { od1: '100', media: 'Microglass', filtrationRating: '10-micron', notes: 'Test' } }]
};

test('creates a client-owned inquiry and specification/item rows in one transaction', async () => {
  const h = harness();
  const result = await h.service.createInquiry('21', '9', input);
  assert.equal(result.success, true);
  assert.equal(result.data.id, '91');
  assert.equal(result.data.reference,'INQ-091');
  assert.match(result.data.legacyReference,/^INQ-[a-f0-9-]{36}$/);
  assert.equal(h.calls.find(call=>call.sql?.includes('INSERT INTO inquiry(')).params[0],result.data.legacyReference);
  assert.deepEqual(h.calls.find(call=>call.sql?.includes('INSERT INTO inquiry(')).params.slice(1,3), ['21', 'Ana Santos Cruz']);
  assert.equal(result.data.stageCode, 'inquiry');
  assert.equal(result.data.itemCount, 1);
  assert.equal(h.calls[0], 'begin');
  assert.equal(h.calls[1].sql.includes('FROM user_account u JOIN role r'), true);
  assert.deepEqual(h.calls[1].params, ['9']);
  assert.equal(h.calls.at(-2), 'commit');
  assert.equal(h.calls.at(-1), 'release');
});

test('reorder snapshots the current representative and leaves the previous inquiry contact intact', async () => {
  const profile = { representativeFirstName: 'Ana', representativeMiddleName: null, representativeLastName: 'Cruz' };
  const h = harness(profile);
  const { contactPerson, ...draft } = input;
  assert.equal((await h.service.createInquiry('21', '9', draft)).success, true);
  profile.representativeFirstName = 'María';
  const reordered = await h.service.createInquiry('21', '9', {
    ...draft, contactPerson: 'Ana Cruz', generalNotes: 'Reorder of JO-091',
    products: [...draft.products, { ...draft.products[0], filterName: 'Second Filter' }]
  });
  assert.equal(reordered.data.itemCount, 2);
  const writes = h.calls.filter(call=>call.sql?.includes('INSERT INTO inquiry('));
  assert.deepEqual(writes.map(call=>call.params[2]), ['Ana Cruz', 'María Cruz']);
  assert.equal(h.calls.some(call=>/^UPDATE inquiry\b/.test(call.sql ?? '')), false);
});

test('legacy contacts are preserved and invalid or missing contacts prevent inquiry writes', async () => {
  const legacy = harness({ contactPerson: 'Dela Cruz, Maria' });
  assert.equal((await legacy.service.createInquiry('21', '9', input)).success, true);
  assert.equal(legacy.calls.find(call=>call.sql?.includes('INSERT INTO inquiry(')).params[2], 'Dela Cruz, Maria');
  const missing = harness({ contactPerson: '   ' });
  assert.equal((await missing.service.createInquiry('21', '9', input)).code, 'INQUIRY_CONTACT_REQUIRED');
  assert.equal(missing.calls.some(call=>call.sql?.includes('INSERT INTO inquiry(')), false);
  assert.ok(missing.calls.includes('rollback'));
});

test('a different client ID cannot select a company profile or write an inquiry', async () => {
  const h = harness();
  assert.equal((await h.service.createInquiry('22', '9', { ...input, clientId: '22' })).code, 'FORBIDDEN');
  assert.equal(h.calls.some(call=>call.sql?.includes('SELECT contact_person contactPerson')), false);
});

test('rejects invalid inquiry data before opening a database connection', async () => {
  let opened = false;
  const service = createClientInquiryService({ db: { getConnection: async () => { opened = true; throw new Error('must not open'); } } });
  const result = await service.createInquiry('21', '9', { ...input, paymentTermCode: 'COD', products: [] });
  assert.equal(result.code, 'VALIDATION_ERROR');
  assert.equal(opened, false);
});
