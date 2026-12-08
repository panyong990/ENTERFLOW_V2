import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSalesClientNotesService,
  validateInternalNotesUpdate
} from './sales-client-notes.service.js';

const actor = {
  userId: '2',
  roleCode: 'sales',
  accountType: 'employee'
};

function fixture() {
  const records = new Map([['1', null], ['2', 'Other client']]);
  const events = [];

  let before;
  let eventCount;
  let failAudit = false;
  let writes = 0;

  const connection = {
    async beginTransaction() {
      before = new Map(records);
      eventCount = events.length;
    },

    async commit() {},

    async rollback() {
      records.clear();
      for (const entry of before) records.set(...entry);
      events.length = eventCount;
    },

    release() {},

    async execute(sql, params) {
      if (sql.includes('FROM user_account u JOIN role r')) {
        return [[{
          userId: '2',
          roleCode: 'sales',
          status: 'active',
          mustChangePassword: 0,
          clientId: null,
          clientStatus: null
        }]];
      }

      if (sql.startsWith('SELECT') &&
          sql.includes('internal_notes notes')) {
        const id = params[0];

        return [
          records.has(id)
            ? [{ id, notes: records.get(id) }]
            : []
        ];
      }

      if (sql === 'UPDATE client SET internal_notes=? WHERE client_id=?') {
        const [notes, id] = params;
        records.set(id, notes);
        writes++;
        return [{ affectedRows: 1, warningStatus: 0 }];
      }

      if (sql.includes('INSERT INTO audit_event')) {
        if (failAudit) throw new Error('Synthetic audit failure');
        events.push(params);
        return [{
          affectedRows: 1,
          insertId: 1,
          warningStatus: 0
        }];
      }

      throw new Error('Unexpected SQL in notes test');
    }
  };

  const service = createSalesClientNotesService({
    db: { async getConnection() { return connection; } }
  });

  return {
    service,
    records,
    events,
    get writes() { return writes; },
    failAudit() { failAudit = true; }
  };
}

test('confirmed empty, add, edit, clear and read back notes', async () => {
  const f = fixture();

  const initial = await f.service.readNotes(actor, '1');

  assert.equal(initial.success, true);
  assert.equal(initial.data.notes, null);

  const added = await f.service.updateNotes(actor, '1', {
    revision: initial.data.revision,
    notes: 'Private Sales reminder'
  });

  assert.equal(added.success, true);
  assert.equal(f.records.get('1'), 'Private Sales reminder');
  assert.notEqual(added.data.revision, initial.data.revision);

  const edited = await f.service.updateNotes(actor, '1', {
    revision: added.data.revision,
    notes: 'Updated reminder'
  });

  assert.equal(edited.success, true);

  const cleared = await f.service.updateNotes(actor, '1', {
    revision: edited.data.revision,
    notes: ''
  });

  assert.equal(cleared.success, true);
  assert.equal((await f.service.readNotes(actor,'1')).data.notes, null);

  assert.equal(f.records.get('2'), 'Other client');
  assert.equal(f.events.length, 3);
  assert.doesNotMatch(
    JSON.stringify(f.events),
    /Private Sales reminder|Updated reminder/
  );
});

test('stale revisions cannot overwrite another saved note', async () => {
  const f = fixture();
  const initial = await f.service.readNotes(actor,'1');

  const saved = await f.service.updateNotes(actor,'1',{
    revision: initial.data.revision,
    notes: 'First saved value'
  });

  assert.equal(saved.success,true);

  const conflict = await f.service.updateNotes(actor,'1',{
    revision: initial.data.revision,
    notes: 'Stale draft'
  });

  assert.equal(conflict.code,'CONFLICT');
  assert.equal(f.records.get('1'),'First saved value');
  assert.equal(f.events.length,1);
});

test('notes cannot be accessed by client or other employee roles',async()=>{
  const f=fixture();

  for(const unauthorized of [
    {...actor, roleCode:'owner'},
    {...actor, roleCode:'operations'},
    {...actor, roleCode:'client', accountType:'client'},
    {...actor, accountType:'client'}
  ]){
    assert.equal(
      (await f.service.readNotes(unauthorized,'1')).code,
      'FORBIDDEN'
    );

    assert.equal(
      (await f.service.updateNotes(unauthorized,'1',{
        revision:'a'.repeat(64),
        notes:'Unauthorized'
      })).code,
      'FORBIDDEN'
    );
  }

  assert.equal(f.writes,0);
});

test('invalid identity, length and unexpected fields are rejected',async()=>{
  const f=fixture();

  assert.equal(
    (await f.service.readNotes(actor,'invalid')).success,
    false
  );

  assert.equal(
    (await f.service.readNotes(actor,'99')).code,
    'NOT_FOUND'
  );

  for(const input of [
    {revision:'a'.repeat(64),notes:'a'.repeat(2001)},
    {revision:'a'.repeat(64),notes:12},
    {revision:'invalid',notes:'Note'},
    {revision:'a'.repeat(64),notes:'Note',companyName:'Changed'}
  ]){
    assert.equal(validateInternalNotesUpdate(input).success,false);
  }
});

test('unchanged notes perform no write or audit',async()=>{
  const f=fixture();

  const initial=await f.service.readNotes(actor,'2');

  const result=await f.service.updateNotes(actor,'2',{
    revision:initial.data.revision,
    notes:'Other client'
  });

  assert.equal(result.success,true);
  assert.equal(f.writes,0);
  assert.equal(f.events.length,0);
});

test('audit failure rolls back the notes update',async()=>{
  const f=fixture();

  const initial=await f.service.readNotes(actor,'1');

  f.failAudit();

  const result=await f.service.updateNotes(actor,'1',{
    revision:initial.data.revision,
    notes:'Must roll back'
  });

  assert.equal(result.success,false);
  assert.equal(f.records.get('1'),null);
  assert.equal(f.events.length,0);
});
