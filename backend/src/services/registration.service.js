
import { createHash } from 'node:crypto';
import { hashPassword } from './password.service.js';
import { validateRegistration } from '../validation/registration.validation.js';
import { logServiceFailure } from '../controllers/service-failure-log.js';
import { isDuplicateKey } from './identity-duplicate.js';

const unavailable = () => ({
  success: false,
  code: 'SERVICE_UNAVAILABLE',
  message: 'Registration service is temporarily unavailable.'
});

const conflict = () => ({
  success: false,
  code: 'IDENTITY_CONFLICT',
  message: 'An account or application already uses these registration details.'
});

export function registrationIdentityLockName(databaseName) {
  if (typeof databaseName !== 'string' || !databaseName) {
    throw new Error('A selected database is required.');
  }

  return 'enterflow:identity:' +
    createHash('sha256').update(databaseName).digest('hex').slice(0, 40);
}

export function createRegistrationService({
  db,
  hashPassword: hash = hashPassword,
  lockTimeoutSeconds = 2,
  verifyEmailDomain = null,
  requireStructured = process.env.REGISTRATION_STRUCTURED_REQUIRED === '1',
  logger = console
}) {
  if (!db || typeof db.getConnection !== 'function') {
    throw new Error('A valid database pool is required.');
  }

  if (typeof hash !== 'function') {
    throw new Error('A valid password hashing function is required.');
  }

  if (!Number.isSafeInteger(lockTimeoutSeconds) ||
      lockTimeoutSeconds < 0 || lockTimeoutSeconds > 10) {
    throw new Error('Registration lock timeout must be an integer from 0 to 10 seconds.');
  }

  async function register(input, context = {}) {
    const diagnostic = (stage, error, statusCode = 503) =>
      logServiceFailure({
        logger,
        operation: 'auth.register',
        requestId: context?.requestId,
        stage,
        error,
        statusCode
      });

    const validation = validateRegistration(input, { requireStructured });

    if (!validation.success) {
      return {
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Invalid registration details.',
        errors: validation.errors
      };
    }

    const {
      companyName,
      companyAddress,
      addressComponents,
      industry,
      contactPerson,
      representativeFirstName,
      representativeMiddleName,
      representativeLastName,
      email,
      username,
      password,
      phone
    } = validation.data;

    if (verifyEmailDomain) {
      let domainStatus;

      try {
        domainStatus = await verifyEmailDomain(email);
      } catch {
        return unavailable();
      }

      if (domainStatus === 'invalid') {
        return {
          success: false,
          code: 'VALIDATION_ERROR',
          errors: {
            email: 'Enter an email address with a valid mail domain.'
          }
        };
      }

      if (domainStatus !== 'valid') return unavailable();
    }

    let passwordHash;

    try {
      passwordHash = await hash(password);

      if (typeof passwordHash !== 'string' ||
          !passwordHash || passwordHash.length > 255) {
        diagnostic('password_hash_result', {
          code: 'REGISTRATION_HASH_INVALID'
        });
        return unavailable();
      }
    } catch (error) {
      diagnostic('password_hash', error);
      return unavailable();
    }

    let connection;
    let lockName;
    let lockAcquired = false;
    let lockAttempted = false;
    let lockTimedOut = false;
    let transactionMayBeOpen = false;
    let reusable = true;
    let result = unavailable();
    let stage = 'connection_acquire';

    try {
      connection = await db.getConnection();

      stage = 'database_identity';
      const [[identity]] = await connection.execute(
        'SELECT DATABASE() AS databaseName'
      );

      lockName = registrationIdentityLockName(identity?.databaseName);
      lockAttempted = true;

      stage = 'identity_lock_acquire';
      const [[lock]] = await connection.execute(
        'SELECT GET_LOCK(?, ?) AS acquired',
        [lockName, lockTimeoutSeconds]
      );

      lockAcquired =
        lock?.acquired === 1 || lock?.acquired === '1';

      lockTimedOut =
        lock?.acquired === 0 || lock?.acquired === '0';

      if (!lockAcquired) {
        diagnostic('identity_lock_result', {
          code: lockTimedOut
            ? 'REGISTRATION_LOCK_TIMEOUT'
            : 'REGISTRATION_LOCK_INVALID'
        });
      }

      if (lockAcquired) {
        transactionMayBeOpen = true;

        stage = 'transaction_begin';
        await connection.beginTransaction();

        stage = 'user_identity_lookup';
        const [users] = await connection.execute(
          `SELECT 1
           FROM user_account
           WHERE email IN (?, ?) OR username IN (?, ?)
           LIMIT 1`,
          [email, username, email, username]
        );

        stage = 'application_identity_lookup';
        const [applications] = users.length
          ? [[]]
          : await connection.execute(
              `SELECT 1
               FROM client_applications
               WHERE active_email IN (?, ?) OR active_username IN (?, ?)
               LIMIT 1`,
              [email, username, email, username]
            );

        stage = 'company_name_lookup';
        const [companies] = users.length || applications.length ? [[]] : await connection.execute(
          'SELECT 1 FROM client WHERE company_name = ? LIMIT 1', [companyName]);

        if (users.length || applications.length) {
          result = conflict();
        } else if (companies.length) {
          result = { success: false, code: 'COMPANY_CONFLICT' };
        } else {
          stage = 'client_profile_schema';
          await connection.execute(
            `SELECT address_line1, representative_first_name, representative_middle_name, representative_last_name${addressComponents ? ', province, city_municipality, barangay, zip_code' : ''}${industry ? ', industry' : ''} FROM client LIMIT 0`
          );
          stage = 'application_insert';

          const [insert] = await connection.execute(
            `INSERT INTO client_applications
              (
                company_name,
                company_address,
                contact_person,
                representative_first_name,
                representative_middle_name,
                representative_last_name,
                email,
                username,
                phone,
                password_hash,
                application_status${addressComponents ? ', address_components' : ''}${industry ? ', industry' : ''}
              )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending'${addressComponents ? ', ?' : ''}${industry ? ', ?' : ''})`,
            [
              companyName,
              companyAddress,
              contactPerson,
              representativeFirstName,
              representativeMiddleName,
              representativeLastName,
              email,
              username,
              phone,
              passwordHash,
              ...(addressComponents ? [JSON.stringify(addressComponents)] : []),
              ...(industry ? [industry] : [])
            ]
          );

          stage = 'application_insert_result';

          if (insert.affectedRows !== 1 || insert.warningStatus) {
            throw Object.assign(
              new Error('Registration insert failed.'),
              { code: 'REGISTRATION_INSERT_INVALID' }
            );
          }

          stage = 'transaction_commit';
          await connection.commit();
          transactionMayBeOpen = false;

          result = {
            success: true,
            data: { status: 'pending' },
            message: 'Application submitted for review.'
          };
        }
      }
    } catch (error) {
      result = stage === 'application_insert' && isDuplicateKey(error, [
        'uq_client_application_active_email', 'uq_client_application_active_username'
      ])
        ? conflict()
        : unavailable();

      if (result.code === 'SERVICE_UNAVAILABLE') {
        diagnostic(stage, error);
      }

      reusable = false;
    } finally {
      if (connection) {
        if (transactionMayBeOpen) {
          try {
            await connection.rollback();
          } catch (error) {
            reusable = false;
            result = unavailable();
            diagnostic('transaction_rollback', error);
          }
        }

        if (lockAcquired) {
          try {
            const [[released]] = await connection.execute(
              'SELECT RELEASE_LOCK(?) AS released',
              [lockName]
            );

            if (released?.released !== 1 &&
                released?.released !== '1') {
              reusable = false;
              diagnostic(
                'identity_lock_release_result',
                { code: 'REGISTRATION_LOCK_RELEASE_INVALID' },
                result.success ? 201 :
                  ['IDENTITY_CONFLICT', 'COMPANY_CONFLICT'].includes(result.code) ? 409 : 503
              );
            }
          } catch (error) {
            reusable = false;
            diagnostic(
              'identity_lock_release',
              error,
              result.success ? 201 :
                ['IDENTITY_CONFLICT', 'COMPANY_CONFLICT'].includes(result.code) ? 409 : 503
            );
          }
        } else if (lockAttempted && !lockTimedOut) {
          reusable = false;
        }

        const cleanupStatus = result.success ? 201 :
          ['IDENTITY_CONFLICT', 'COMPANY_CONFLICT'].includes(result.code) ? 409 : 503;

        const destroy = () => {
          try {
            connection.destroy();
          } catch (error) {
            diagnostic('connection_destroy', error, cleanupStatus);
          }
        };

        if (reusable) {
          try {
            connection.release();
          } catch (error) {
            diagnostic('connection_release', error, cleanupStatus);
            destroy();
          }
        } else {
          destroy();
        }
      }
    }

    return result;
  }

  return { register };
}
