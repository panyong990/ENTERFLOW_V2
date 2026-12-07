// Operator entry point for an explicitly authorized shared Phase 2 migration identity.
// The supplied config file contains connection identity/path only, never a password.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { connectPhase2 } from './migration-phase2-tls.mjs';
import { deploySharedMigration009, inspectSharedMigration009, sharedPhase2Target, verifySharedCa } from './migration-009-shared-phase2.mjs';
import { loadApproved009Target, migration009Filename } from './migration-009-contract.mjs';

export function hiddenPassword(user) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Interactive terminal required for password entry');
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const prompt = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  process.stdout.write(`MySQL password for ${user} (hidden): `);
  return new Promise((resolve, reject) => {
    let answered = false;
    prompt.once('SIGINT', () => prompt.close());
    prompt.once('close', () => {
      process.stdout.write('\n'); muted.destroy();
      if (!answered) reject(new Error('Password prompt cancelled'));
    });
    prompt.question('', value => {
      answered = true; prompt.close();
      if (!value) reject(new Error('A non-empty password is required'));
      else resolve(value);
    });
  });
}

export async function main(argv = process.argv.slice(2), dependencies = {}) {
  let db;
  let password;
  try {
    const [command, ...args] = argv;
    const usage = 'Usage: node database/deploy-shared-phase2-migration009.mjs preflight-009-shared|status-009-shared|migrate-009-shared --config <admin-config-file> [--confirm-009 --backup-ready --maintenance-approved]';
    if (!['preflight-009-shared','status-009-shared','migrate-009-shared'].includes(command)) throw new Error(usage);
    const isDeploy = command === 'migrate-009-shared';
    const requiredFlags = isDeploy ? ['--confirm-009','--backup-ready','--maintenance-approved'] : [];
    const configIndex = args.indexOf('--config');
    if (configIndex < 0 || !args[configIndex + 1] || args.length !== 2 + requiredFlags.length ||
      requiredFlags.some(flag => !args.includes(flag)) || args.some(arg => arg.startsWith('--') && arg !== '--config' && !requiredFlags.includes(arg))) {
      throw new Error(usage);
    }
    const envPath = path.resolve(args[configIndex + 1]);
    const env = (dependencies.parseConfig ?? (text => parseEnv(text)))(await (dependencies.readFile ?? readFile)(envPath, 'utf8'));
    if (env.DB_MIGRATION_PASSWORD || env.DB_PASSWORD || env.DB_MIGRATION_PASSWORD_DPAPI_FILE) throw new Error('Config must not contain a password or password-file source; password is entered interactively.');
    for (const key of ['DB_HOST','DB_PORT','DB_NAME','DB_MIGRATION_USER','DB_SSL_CA','DB_TLS_SERVER_NAME']) {
      if (!env[key]) throw new Error(`Missing ${key} in migration identity config`);
      if (process.env[key] !== undefined && process.env[key] !== env[key]) throw new Error(`Ambient configuration conflict: ${key}`);
    }
    const profile = await loadApproved009Target('tcp', process.env.ENTERFLOW_009_TCP_TARGET_FILE);
    const target = sharedPhase2Target(profile);
    if (env.DB_HOST !== target.host || String(env.DB_PORT) !== String(target.port) ||
      env.DB_NAME !== target.database || env.DB_TLS_SERVER_NAME !== target.tlsName) {
      throw new Error('Migration config does not match the pinned shared Phase 2 target.');
    }
    const ca = await (dependencies.readFile ?? readFile)(env.DB_SSL_CA);
    await (dependencies.verifyCa ?? verifySharedCa)(ca, target);
    password = await (dependencies.password ?? hiddenPassword)(env.DB_MIGRATION_USER);
    const config = { host: env.DB_HOST, port: Number(env.DB_PORT), database: env.DB_NAME,
      user: env.DB_MIGRATION_USER, password,
      ssl: { ca, rejectUnauthorized: true, verifyIdentity: true }, multipleStatements: false,
      supportBigNumbers: true, bigNumberStrings: true, timezone: 'Z', connectTimeout: 10000 };
    try { db = await (dependencies.connect ?? connectPhase2)(config, env.DB_TLS_SERVER_NAME, dependencies.driver); }
    finally { config.password = undefined; }
    password = undefined;
    if (isDeploy) {
      const result = await (dependencies.deploy ?? deploySharedMigration009)(db, env, undefined, {
        profile, confirmation: migration009Filename, backupReady: true, maintenanceApproved: true,
      });
      console.log(JSON.stringify({ event: 'shared_phase2_migration009_deployment_result', target: target.database, ...result }));
    } else {
      const result = await (dependencies.inspect ?? inspectSharedMigration009)(db, env, command, undefined, { profile });
      console.log(JSON.stringify({ event: 'shared_phase2_migration009_inspection', ...result }, null, 2));
      if (!result.ready) process.exitCode = 1;
    }
  } catch (error) {
    // Do not print driver messages, SQL values, paths or credentials.
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code) ? error.code : 'DEPLOYMENT_GUARD_FAILED';
    console.error(JSON.stringify({ event: 'shared_phase2_migration009_failed', code,
      explanation: 'Shared Migration 009 preparation stopped; review the command prerequisites and administrator handoff.' }));
    process.exitCode = 1;
    if (dependencies.rethrow) throw error;
  } finally {
    password = undefined;
    if (db) await db.end().catch(() => { console.error(JSON.stringify({ event: 'shared_phase2_migration009_close_failed' })); process.exitCode = 1; });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
