import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const migration009Path = 'migrations/009_client_registration_profile.sql';
export const migration009Filename = '009_client_registration_profile.sql';
export const migration009Checksum = '2d6b9e6f4b8329d1bcd0816fd5166f2f3b3a1c4d25302d43ccd5b420d0b8e209';

// Keep the original approved pins, without publishing the underlying profiles.
const targetPins = {
  socket: ['1f68527e2b24870fe917136dba1e076fef32069cc4f3ee5d24b128924330deb0',
    ['serverUuid', 'containerName', 'containerId', 'localPort']],
  tcp: ['688cd3e8d1a9285492c2c984f4d11debf9bd7957023889fb8348a109845ec098',
    ['host', 'port', 'serverUuid', 'caSha256']],
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const shared009Schema = 'enterflow_phase2_db';

const nonDisposableServerPins = new Set([
  '7ec472141253a76249993c1e0cbdd1695364faf02df061a4b2ee5ea4201c5791',
  '0f9e7c81dda59b2e95b8c1bc9c61de29c12e14381aee04d69ae77c50b2a542a0',
  '4589e758ecb6848a3681e2230cf80c43d8f3d88649f96098085063f9f671cc78',
]);

export function isProtected009Server(serverUuid) {
  return typeof serverUuid === 'string' &&
    nonDisposableServerPins.has(createHash('sha256').update(serverUuid.toLowerCase()).digest('hex'));
}

export function validateApproved009Target(kind, profile) {
  const pin = Object.hasOwn(targetPins, kind) && targetPins[kind];
  if (!pin || !profile || Object.keys(profile).length !== pin[1].length ||
      !pin[1].every(key => Object.hasOwn(profile, key))) throw new Error('Unexpected Migration 009 target profile fields');
  const values = pin[1].map(key => profile[key]);
  if (!uuid.test(profile.serverUuid) ||
      createHash('sha256').update(JSON.stringify(values)).digest('hex') !== pin[0]) {
    throw new Error('Migration 009 target profile does not match the approved identity');
  }
  return Object.freeze(Object.fromEntries(pin[1].map((key, i) => [key, values[i]])));
}

export async function loadApproved009Target(kind, filename) {
  if (!filename || !path.isAbsolute(filename)) throw new Error('An absolute private Migration 009 target profile path is required');
  const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
  const outside = location => {
    const relative = path.relative(root, location);
    return relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative);
  };
  if (!outside(path.resolve(filename))) throw new Error('Keep the Migration 009 target profile outside the repository');
  let profile;
  try {
    const stat = await lstat(filename);
    const resolved = await realpath(filename);
    if (!outside(resolved) || !stat.isFile() || stat.size > 4096) throw new Error();
    profile = JSON.parse(await readFile(resolved, 'utf8'));
  } catch {
    throw new Error('Cannot read a regular private Migration 009 target profile');
  }
  return validateApproved009Target(kind, profile);
}

export const migration009Columns = Object.freeze([
  Object.freeze({ table: 'client_applications', column: 'company_address', type: 'varchar(255)', after: 'company_name' }),
  Object.freeze({ table: 'client_applications', column: 'representative_first_name', type: 'varchar(160)', after: 'contact_person' }),
  Object.freeze({ table: 'client_applications', column: 'representative_middle_name', type: 'varchar(160)', after: 'representative_first_name' }),
  Object.freeze({ table: 'client_applications', column: 'representative_last_name', type: 'varchar(160)', after: 'representative_middle_name' }),
  Object.freeze({ table: 'client', column: 'representative_first_name', type: 'varchar(160)', after: 'contact_person' }),
  Object.freeze({ table: 'client', column: 'representative_middle_name', type: 'varchar(160)', after: 'representative_first_name' }),
  Object.freeze({ table: 'client', column: 'representative_last_name', type: 'varchar(160)', after: 'representative_middle_name' }),
]);

const anchors = Object.freeze([
  ['client_applications', 'company_name', 'varchar(200)', 'NO'],
  ['client_applications', 'contact_person', 'varchar(160)', 'NO'],
  ['client', 'contact_person', 'varchar(160)', 'YES'],
]);

export function migration009ColumnState(columns) {
  const byName = new Map(columns.map(column => [`${column.table}.${column.column}`, column]));
  const present = migration009Columns.filter(spec => byName.has(`${spec.table}.${spec.column}`));
  if (present.length === 0) return 'absent';
  if (present.length !== migration009Columns.length) throw new Error('Migration 009 schema is partial; manual reconciliation required');

  for (const [table, column, type, nullable] of anchors) {
    const anchor = byName.get(`${table}.${column}`);
    if (!anchor) throw new Error(`Migration 009 anchor column is missing: ${table}.${column}`);
    if (String(anchor.type).toLowerCase() !== type || anchor.nullable !== nullable) {
      throw new Error(`Migration 009 anchor definition mismatch: ${table}.${column}`);
    }
  }
  for (const spec of migration009Columns) {
    const actual = byName.get(`${spec.table}.${spec.column}`);
    if (String(actual.type).toLowerCase() !== spec.type || actual.nullable !== 'YES' || actual.extra || actual.generated) {
      throw new Error(`Migration 009 column definition mismatch: ${spec.table}.${spec.column}`);
    }
    const anchor = byName.get(`${spec.table}.${spec.after}`);
    if (!anchor || Number(actual.position) !== Number(anchor.position) + 1) {
      throw new Error(`Migration 009 column order mismatch: ${spec.table}.${spec.column}`);
    }
  }
  return 'applied';
}

export function addMigration009ExpectedColumns(metadata) {
  for (const spec of migration009Columns) {
    const anchor = metadata.columns.find(column => column.table === spec.table && column.column === spec.after);
    if (!anchor) throw new Error(`Migration 009 expected-schema anchor missing: ${spec.table}.${spec.after}`);
    const position = anchor.position + 1;
    for (const column of metadata.columns) {
      if (column.table === spec.table && column.position >= position) column.position++;
    }
    metadata.columns.push({
      table: spec.table, column: spec.column, position, type: spec.type, nullable: 'YES',
      default: null, extra: '', generated: '', collation: 'utf8mb4_unicode_ci',
    });
  }
}
