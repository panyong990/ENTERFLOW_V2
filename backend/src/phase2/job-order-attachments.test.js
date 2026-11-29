import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJobOrderAttachments } from './job-order-attachments.js';

const metadata = [{
  fieldName: 'attachment_0',
  documentName: 'Lab Test Certificate'
}];

const file = {
  fieldName: 'attachment_0',
  filename: 'certificate.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\nTest\n%%EOF')
};

test('allows JO without optional documents', () => {
  assert.deepEqual(validateJobOrderAttachments(), []);
});

test('accepts valid optional document', () => {
  const result = validateJobOrderAttachments(metadata, [file]);
  assert.equal(result.length, 1);
  assert.equal(result[0].documentName, 'Lab Test Certificate');
  assert.equal(result[0].file, file);
});

test('rejects missing file', () => {
  assert.throws(() => validateJobOrderAttachments(metadata, []));
});

test('rejects duplicate attachment references', () => {
  assert.throws(() =>
    validateJobOrderAttachments(
      [...metadata, ...metadata],
      [file, file]
    )
  );
});

test('rejects unsupported file format', () => {
  assert.throws(() =>
    validateJobOrderAttachments(metadata, [{
      ...file,
      mimeType: 'application/zip'
    }])
  );
});

test('rejects oversized document', () => {
  assert.throws(() =>
    validateJobOrderAttachments(metadata, [{
      ...file,
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1)
    }])
  );
});

test('rejects empty document name', () => {
  assert.throws(() =>
    validateJobOrderAttachments([{
      ...metadata[0],
      documentName: ' '
    }], [file])
  );
});

test('rejects combined uploads exceeding 25 MB', () => {
  const largeFile = {
    ...file,
    buffer: Buffer.alloc(10 * 1024 * 1024)
  };

  assert.throws(() =>
    validateJobOrderAttachments(
      metadata,
      [largeFile],
      [largeFile, largeFile]
    )
  );
});

test('rejects more than five optional documents', () => {
  const entries = Array.from({ length: 6 }, (_, i) => ({
    fieldName: `attachment_${i}`,
    documentName: `Document ${i}`
  }));

  const files = entries.map(entry => ({
    ...file,
    fieldName: entry.fieldName
  }));

  assert.throws(() =>
    validateJobOrderAttachments(entries, files)
  );
});
