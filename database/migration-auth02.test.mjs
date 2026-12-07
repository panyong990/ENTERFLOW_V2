import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { splitSql } from './migration-core.mjs';

test('AUTH-02 migration contains only additive nullable columns and preserves legacy fields', async () => {
  const source = await readFile(join(process.cwd(), 'database/migrations/009_client_registration_profile.sql'), 'utf8');
  const statements = splitSql(source);
  assert.equal(statements.length, 2);
  assert.match(statements[0], /^ALTER TABLE client_applications/i);
  assert.match(statements[0], /ADD COLUMN company_address VARCHAR\(255\) NULL/);
  for (const field of ['representative_first_name', 'representative_middle_name', 'representative_last_name']) {
    assert.match(statements[0], new RegExp(`ADD COLUMN ${field} VARCHAR\\(160\\) NULL`));
    assert.match(statements[1], new RegExp(`ADD COLUMN ${field} VARCHAR\\(160\\) NULL`));
  }
  assert.match(statements[1], /^ALTER TABLE client(?:\r?\n|$)/i);
  assert.doesNotMatch(statements.join('\n'), /\b(DROP|TRUNCATE|DELETE|UPDATE|INSERT|CREATE|RENAME|MODIFY|CHANGE)\b/i);
  assert.doesNotMatch(statements.join('\n'), /user_account|client_user|role|permission|_enterflow_migration_history/i);
});
