export const JO_ATTACHMENT_LIMITS = Object.freeze({
  optionalFiles: 5,
  fileBytes: 10 * 1024 * 1024,
  totalBytes: 25 * 1024 * 1024
});

const allowedTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png'
]);

export function validateJobOrderAttachments(
  metadata = [],
  files = [],
  sketchFiles = []
) {
  if (!Array.isArray(metadata) ||
      !Array.isArray(files) ||
      !Array.isArray(sketchFiles)) {
    throw new Error('Invalid attachment collection.');
  }

  if (metadata.length !== files.length ||
      files.length > JO_ATTACHMENT_LIMITS.optionalFiles) {
    throw new Error('Invalid optional document count.');
  }

  let totalBytes = 0;

  for (const file of [...sketchFiles, ...files]) {
    if (!Buffer.isBuffer(file.buffer) ||
        file.buffer.length === 0 ||
        file.buffer.length > JO_ATTACHMENT_LIMITS.fileBytes ||
        !allowedTypes.has(file.mimeType)) {
      throw new Error('Invalid document type or size.');
    }

    totalBytes += file.buffer.length;
  }

  if (totalBytes > JO_ATTACHMENT_LIMITS.totalBytes) {
    throw new Error('Combined uploads exceed 25 MB.');
  }

  const seen = new Set();

  return metadata.map(entry => {
    const key = entry?.fieldName;
    const name = entry?.documentName;

    if (typeof key !== 'string' ||
        !/^attachment_[0-9]+$/.test(key) ||
        seen.has(key) ||
        typeof name !== 'string' ||
        !name.trim() ||
        name.trim().length > 255 ||
        /[\x00-\x1f\x7f]/.test(name)) {
      throw new Error('Invalid optional document metadata.');
    }

    const matches = files.filter(file => file.fieldName === key);

    if (matches.length !== 1) {
      throw new Error('Missing or duplicate attachment file.');
    }

    seen.add(key);

    return {
      documentName: name.trim(),
      file: matches[0]
    };
  });
}
