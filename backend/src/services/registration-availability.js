import { normalizeEmail, normalizeUsername } from '../validation/login-identity.js';
import { validateRegistration } from '../validation/registration.validation.js';
import { checkEmailDomain } from './email-domain.js';

const limits = Object.freeze({
  companyName: 200,
  username: 30,
  email: 254
});

export function availabilityInput(body) {
  if (!body || typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length !== 2 ||
      !Object.hasOwn(body, 'field') ||
      !Object.hasOwn(body, 'value') ||
      typeof body.field !== 'string' ||
      !Object.hasOwn(limits, body.field) ||
      typeof body.value !== 'string' ||
      body.value.length > limits[body.field] * 2 ||
      !body.value.isWellFormed()) return null;

  const { field, value } = body;

  const validation = validateRegistration(
    { [field]: value },
    { requireStructured: false }
  );

  if (validation.errors?.body ||
      validation.errors?.[field]) return null;

  const normalized = field === 'email'
    ? normalizeEmail(value)
    : normalizeUsername(value);

  if (!normalized ||
      [...normalized].length > limits[field]) return null;

  return { field, value: normalized };
}

export async function checkRegistrationAvailability(db, input) {
  const { field, value } = input;
  let connection;

  try {
    connection = await db.getConnection();

    const [rows] = field === 'companyName'
      ? await connection.execute(
          'SELECT EXISTS(SELECT 1 FROM client WHERE company_name = ?) AS conflict',
          [value]
        )
      : await connection.execute(
          'SELECT (EXISTS(SELECT 1 FROM user_account WHERE email = ? OR username = ?) OR EXISTS(SELECT 1 FROM client_applications WHERE active_email = ? OR active_username = ?)) AS conflict',
          [value, value, value, value]
        );

    const conflict = rows?.[0]?.conflict;

    if (![0, 1, '0', '1'].includes(conflict)) {
      throw new Error('Invalid availability result.');
    }

    connection.release();
    connection = undefined;

    return conflict === 0 || conflict === '0';

  } finally {
    if (connection) {
      try { connection.destroy(); } catch {}
    }
  }
}

export function createRegistrationAvailabilityHandler({
  db,
  now = Date.now,
  perIp = 30,
  total = 180,
  maxInFlight = 12,
  verifyEmailDomain = checkEmailDomain
}) {
  let windowStart = now();
  let count = 0;
  let inFlight = 0;
  const ips = new Map();

  return async function availability(request, response) {
    response.set('Cache-Control', 'no-store');

    const time = now();

    if (time - windowStart >= 60000 || time < windowStart) {
      windowStart = time;
      count = 0;
      ips.clear();
    }

    const ip = request.ip ||
      request.socket?.remoteAddress || 'unknown';

    const hits = ips.get(ip) || 0;

    if (count >= total || hits >= perIp) {
      response.set('Retry-After', String(Math.max(
        1, Math.ceil((60000 - (time - windowStart)) / 1000)
      )));

      return response.status(429).json({
        success: false,
        message: 'Availability checking is temporarily limited.'
      });
    }

    count++;
    ips.set(ip, hits + 1);

    const input = availabilityInput(request.body);

    if (!input) {
      return response.status(400).json({
        success: false,
        message: 'Invalid availability details.'
      });
    }

    if (inFlight >= maxInFlight) {
      return response.status(503).json({ success: false, message: 'Availability could not be checked.' });
    }

    inFlight++;
    try {
      if (input.field === 'email') {
        const status = await verifyEmailDomain(input.value);

        if (status === 'invalid') {
          return response.status(200).json({
            success: true,
            data: { available: false, reason: 'domain' }
          });
        }

        if (status !== 'valid') {
          return response.status(503).json({
            success: false,
            message: 'Email domain could not be checked. Try again.'
          });
        }
      }

      const available =
        await checkRegistrationAvailability(db, input);

      return response.status(200).json({
        success: true,
        data: { available }
      });
    } catch {
      return response.status(503).json({
        success: false,
        message: 'Availability could not be checked.'
      });
    } finally {
      inFlight--;
    }
  };
}
