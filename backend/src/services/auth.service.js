import { randomBytes } from 'node:crypto';
import { pool } from '../config/database.js';
import { hashPassword, verifyPassword } from './password.service.js';
import { createSession } from './session.service.js';
import { normalizeEmail, normalizeUsername } from '../validation/login-identity.js';
import { passwordMaximum } from '../../../src/app/lib/registrationPolicy.mjs';

const INVALID_CREDENTIALS_MESSAGE = 'Invalid login credentials.';

// Generate a random, unusable dummy credential at startup.
// Only its Argon2id hash is retained.
const dummyPassword = randomBytes(32).toString('hex');
const dummyPasswordHash = await hashPassword(dummyPassword);

export function createAuthService({
  db,
  verifyPassword: verify,
  createSession: create,
  dummyPasswordHash,
  maxAccountAttempts = 10,
  windowMs = 15 * 60 * 1000,
}) {
  if (!db || typeof db.execute !== 'function') {
    throw new Error('A valid database connection is required.');
  }

  if (typeof verify !== 'function') {
    throw new Error('A valid password verification function is required.');
  }

  if (typeof create !== 'function') {
    throw new Error('A valid session creation function is required.');
  }

  if (
    typeof dummyPasswordHash !== 'string' ||
    dummyPasswordHash.length === 0
  ) {
    throw new Error('A valid dummy password hash is required.');
  }

  const accountAttempts = new Map();
  async function login(identifier, password, portal) {
    if (
      (portal !== 'client' && portal !== 'staff') ||
      typeof identifier !== 'string' ||
      typeof password !== 'string' ||
      identifier.trim().length === 0 ||
      password.length === 0 ||
      identifier.length > 508 || [...identifier.trim()].length > 254 ||
      password.length > passwordMaximum * 2 ||
      (password.length > passwordMaximum && [...password].length > passwordMaximum)
    ) {
      return {
        success: false,
        message: INVALID_CREDENTIALS_MESSAGE
      };
    }

    const normalizedEmail = normalizeEmail(identifier);
    const normalizedUsername = normalizeUsername(identifier);

    const [rows] = await db.execute(
      `SELECT
        ua.user_id AS id,
        ua.email,
        ua.username,
        ua.password_hash AS passwordHash,
        LOWER(r.role_name) AS roleCode,
        CASE
          WHEN cu.client_user_id IS NULL THEN 'employee'
          ELSE 'client'
        END AS accountType,
        ua.full_name AS displayName,
        ua.must_change_password AS mustChangePassword,
        ua.status
      FROM user_account ua
      INNER JOIN role r
        ON r.role_id = ua.role_id
      LEFT JOIN client_user cu
        ON cu.client_user_id = ua.user_id
      LEFT JOIN client cl ON cl.client_id=cu.client_id
      WHERE (ua.email = ? OR ua.username = ?)
        AND ((r.role_name='Client' AND cu.client_user_id IS NOT NULL AND cl.status='active')
          OR (r.role_name<>'Client' AND cu.client_user_id IS NULL))
      LIMIT 2`,
      [normalizedEmail, normalizedUsername]
    );

    const account = rows[0];

    if (
      rows.length !== 1 ||
      account.status !== 'active'
    ) {
      await verify(dummyPasswordHash, password);

      return {
        success: false,
        message: INVALID_CREDENTIALS_MESSAGE
      };
    }

    // MySQL resolves the actual account before throttling so every supported
    // email and username spelling shares the same budget in this process.
    const accountId = String(account.id);
    const now = Date.now();
    let attempt = accountAttempts.get(accountId);
    if (!attempt || attempt.resetAt <= now) {
      for (const [id, entry] of accountAttempts) {
        if (entry.resetAt <= now) accountAttempts.delete(id);
        if (accountAttempts.size < 10_000) break;
      }
      if (accountAttempts.size >= 10_000) return { success: false, retryAfter: 60 };
      attempt = { count: 0, resetAt: now + windowMs };
      accountAttempts.set(accountId, attempt);
    }
    if (attempt.count >= maxAccountAttempts) {
      return { success: false, retryAfter: Math.ceil((attempt.resetAt - now) / 1000) };
    }
    attempt.count++;
    const passwordIsValid = await verify(
      account.passwordHash,
      password
    );

    const expectedAccountType = portal === 'client' ? 'client' : 'employee';
    if (!passwordIsValid || account.accountType !== expectedAccountType) {
      return {
        success: false,
        message: INVALID_CREDENTIALS_MESSAGE
      };
    }

    if (accountAttempts.get(accountId) === attempt) accountAttempts.delete(accountId);
    const session = await create(accountId);

    return {
      success: true,
      data: {
        userId: String(account.id),
        email: account.email,
        username: account.username ?? null,
        mustChangePassword: Boolean(Number(account.mustChangePassword)),
        roleCode: account.roleCode,
        accountType: account.accountType,
        displayName: account.displayName
      },
      token: session.token
    };
  }

  return { login };
}

const authService = createAuthService({
  db: pool,
  verifyPassword,
  createSession,
  dummyPasswordHash
});

export const { login } = authService;
