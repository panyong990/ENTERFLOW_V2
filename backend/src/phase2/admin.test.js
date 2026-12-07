
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminService } from './admin.js';

function createMockDatabase({ structured = false } = {}) {
  const calls = [];

  const clientRows = [
    {
      id: '1',
      companyName: 'KimCom',
      contactPerson: null,
      email: 'admin@kimcom.com',
      username: 'kimcom',
      phone: null,
      accountId: '20',
      active: 1,
      companyActive: 1,
      joinedOn: '2026-11-23',
      createdAt: '2026-11-23 08:00:00'
    },
    {
      id: '2',
      companyName: 'Accountless Company',
      contactPerson: null,
      email: 'accountless@example.com',
      username: null,
      phone: null,
      accountId: null,
      active: null,
      companyActive: 1,
      joinedOn: '2026-11-23',
      createdAt: '2026-11-23 09:00:00'
    }
  ];
  if (structured) Object.assign(clientRows[0], {
    companyAddress: '10 Sample Road', contactPerson: 'Prior Representative',
    representativeFirstName: 'Prior', representativeMiddleName: null, representativeLastName: 'Representative',
  });

  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });

      if (sql.includes('FROM user_account u JOIN role r')) {
        return [[{
          userId: '99',
          roleCode: 'admin',
          status: 'active',
          mustChangePassword: 0,
          clientId: null,
          clientStatus: null
        }]];
      }

      if (sql.includes('FROM client cl')) {
        if (sql.includes('WHERE cl.client_id=?')) return [clientRows.filter(row => row.id === params[0])];
        return [clientRows];
      }

      if (sql.startsWith('SELECT DATABASE()')) return [[{ databaseName: 'admin-mock' }]];
      if (sql.startsWith('SELECT GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.startsWith('SELECT RELEASE_LOCK')) return [[{ released: 1 }]];
      if (sql.startsWith('SELECT user_id FROM user_account WHERE user_id=? FOR UPDATE')) return [[{ user_id: '20' }]];
      if (sql.startsWith('SELECT user_id FROM user_account') || sql.startsWith('SELECT application_id FROM client_applications')) return [[]];
      if (sql.startsWith('UPDATE user_account SET full_name')) return [{ affectedRows: 1 }];
      if (sql.startsWith('UPDATE client SET company_name')) {
        const row = clientRows.find(client => client.id === params.at(-1));
        [row.companyName, row.contactPerson, row.email, row.phone] = params;
        if (sql.includes('representative_first_name')) {
          [row.representativeFirstName, row.representativeMiddleName, row.representativeLastName] = params.slice(4, 7);
        }
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO audit_event')) return [{ affectedRows: 1, insertId: '91' }];

      if (sql.includes('SELECT COUNT(*) n FROM client')) {
        return [[{ n: 2 }]];
      }

      throw new Error(`Unexpected SQL in test: ${sql}`);
    },

    async beginTransaction() {
      calls.push({ sql: 'BEGIN' });
    },

    async commit() {
      calls.push({ sql: 'COMMIT' });
    },

    async rollback() {
      calls.push({ sql: 'ROLLBACK' });
    },

    release() {
      calls.push({ sql: 'RELEASE' });
    },

    destroy() {
      calls.push({ sql: 'DESTROY' });
    }
  };

  return {
    calls,
    db: {
      async getConnection() {
        return connection;
      }
    }
  };
}

test('Admin contact edits keep client contact and linked account display name synchronized', async () => {
  for (const structured of [false, true]) {
    const { db, calls } = createMockDatabase({ structured });
    const service = createAdminService({ db });
    const request = { id: '1', actor: { userId: '99', roleCode: 'admin', accountType: 'employee' } };
    const { data: current } = await service.execute('client', request);
    const body = { companyName: current.companyName, email: current.email, username: current.username, revision: current.revision };

    if (structured) {
      const rejected = await service.execute('updateClient', { ...request, body: { ...body, contactPerson: 'Unsynchronized Name' } });
      assert.equal(rejected.code, 'VALIDATION_ERROR');
      assert.ok(rejected.errors.contactPerson);
    }
    const contact = structured
      ? { representativeFirstName: ' New ', representativeMiddleName: null, representativeLastName: 'Representative' }
      : { contactPerson: 'New Representative' };
    const updated = await service.execute('updateClient', { ...request, body: { ...body, ...contact } });
    assert.equal(updated.success, true);
    assert.equal(updated.data.contactPerson, 'New Representative');
    assert.deepEqual(calls.filter(call => call.sql.startsWith('UPDATE user_account')).map(call => call.params[0]), ['New Representative']);
    assert.equal(calls.some(call => /UPDATE client_applications/.test(call.sql)), false);
    if (structured) {
      assert.equal(updated.data.representativeFirstName, 'New');
      assert.equal(updated.data.representativeMiddleName, null);
      assert.equal(updated.data.representativeLastName, 'Representative');
      assert.equal(updated.data.companyAddress, '10 Sample Road');
    }
  }
});

test('client directory returns linked portal account details', async () => {
  const mock = createMockDatabase();
  const service = createAdminService({ db: mock.db });

  const result = await service.execute('clients', {
    actor: {
      userId: '99',
      roleCode: 'admin',
      accountType: 'employee'
    },
    query: {}
  });

  assert.equal(result.success, true);

  const kimcom = result.data.items.find(
    row => row.companyName === 'KimCom'
  );

  assert.ok(kimcom);
  assert.equal(kimcom.accountId, '20');
  assert.equal(kimcom.username, 'kimcom');
  assert.equal(kimcom.email, 'admin@kimcom.com');
  assert.equal(kimcom.active, true);
  assert.equal(kimcom.companyActive, true);
  assert.ok(kimcom.revision);
});

test('client directory preserves companies without portal accounts', async () => {
  const mock = createMockDatabase();
  const service = createAdminService({ db: mock.db });

  const result = await service.execute('clients', {
    actor: {
      userId: '99',
      roleCode: 'admin',
      accountType: 'employee'
    },
    query: {}
  });

  assert.equal(result.success, true);
  assert.equal(result.data.total, 2);

  const accountless = result.data.items.find(
    row => row.companyName === 'Accountless Company'
  );

  assert.ok(accountless);
  assert.equal(accountless.accountId, null);
  assert.equal(accountless.active, null);
  assert.equal(accountless.companyActive, true);
});

test('client directory query uses LEFT JOIN for portal account lookup', async () => {
  const mock = createMockDatabase();
  const service = createAdminService({ db: mock.db });

  await service.execute('clients', {
    actor: {
      userId: '99',
      roleCode: 'admin',
      accountType: 'employee'
    },
    query: {}
  });

  const listQuery = mock.calls.find(
    call => call.sql.includes('FROM client cl')
  );

  assert.ok(listQuery);
  assert.match(listQuery.sql, /LEFT JOIN client_user/);
  assert.match(listQuery.sql, /LEFT JOIN user_account/);
  assert.match(listQuery.sql, /LIMIT \? OFFSET \?/);
});
