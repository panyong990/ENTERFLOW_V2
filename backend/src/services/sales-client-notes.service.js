import { createHash } from 'node:crypto';
import {
  transaction, one, requireThat, changed, audit, ok
} from '../phase2/core.js';
import { validateSalesClientId } from '../validation/sales.validation.js';

export const NOTES_LIMIT = 2000;

const invalid = message => ({
  success: false,
  code: 'VALIDATION_ERROR',
  errors: { notes: message }
});

export function validateInternalNotesUpdate(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Object.keys(input).length !== 2 ||
    !Object.hasOwn(input, 'revision') ||
    !Object.hasOwn(input, 'notes') ||
    typeof input.revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.revision)
  ) {
    return invalid('Reload saved notes before saving.');
  }

  const value = input.notes;

  if (
    value !== null &&
    (typeof value !== 'string' ||
      !value.isWellFormed() ||
      value.length > NOTES_LIMIT)
  ) {
    return invalid('Use no more than 2000 characters.');
  }

  return {
    success: true,
    data: {
      revision: input.revision,
      notes: value === null ? null : value.trim() || null
    }
  };
}

function project(row, id) {
  requireThat(row, 'NOT_FOUND');

  requireThat(
    row.id === id &&
    (row.notes === null || typeof row.notes === 'string'),
    'SERVICE_UNAVAILABLE'
  );

  return {
    id,
    notes: row.notes,
    revision: createHash('sha256')
      .update(JSON.stringify([id, row.notes]))
      .digest('hex')
  };
}

async function selected(c, id, lock = false) {
  const sql =
    'SELECT CAST(client_id AS CHAR) id, internal_notes notes ' +
    'FROM client WHERE client_id=?' +
    (lock ? ' FOR UPDATE' : '');

  return project(await one(c, sql, [id]), id);
}

export function createSalesClientNotesService({ db }) {
  return {
    async readNotes(actor, id) {
      const validation = validateSalesClientId(id);
      if (!validation.success) return validation;

      return transaction(db, actor, ['sales'], async c => {
        return ok(await selected(c, id));
      });
    },

    async updateNotes(actor, id, input) {
      const idValidation = validateSalesClientId(id);
      if (!idValidation.success) return idValidation;

      const validation = validateInternalNotesUpdate(input);
      if (!validation.success) return validation;

      return transaction(db, actor, ['sales'], async (c, identity) => {
        const current = await selected(c, id, true);

        requireThat(
          current.revision === validation.data.revision,
          'CONFLICT'
        );

        const notes = validation.data.notes;

        if (current.notes === notes) return ok(current);

        await changed(
          c,
          'UPDATE client SET internal_notes=? WHERE client_id=?',
          [notes, id]
        );

        const updated = await selected(c, id);

        requireThat(updated.notes === notes, 'SERVICE_UNAVAILABLE');

        // Audit the changed field, never the confidential contents.
        await audit(
          c, identity,
          'client.profile.updated', 'client', id,
          { fields: ['internalNotes'] },
          { fields: ['internalNotes'] }
        );

        return ok(updated);
      });
    }
  };
}
