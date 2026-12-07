const MAX_BYTES = 24 * 1024 * 1024;

export class DocumentPreviewError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export type PreviewSource = string | Blob;

export interface PreviewFile {
  blob: Blob;
  filename?: string;
  kind: "pdf" | "image" | "unsupported";
}

const signatures: Record<string, number[]> = {
  "application/pdf": [37, 80, 68, 70, 45],
  "image/jpeg": [255, 216, 255],
  "image/png": [137, 80, 78, 71, 13, 10, 26, 10],
};

function responseFilename(disposition: string | null) {
  const name = disposition?.match(/(?:^|;)\s*filename="([^"]+)"/i)?.[1];
  return name?.replace(/[\\/\u0000-\u001f\u007f]/g, "_");
}

function rejectTooLarge(): never {
  throw new DocumentPreviewError("This file exceeds the 24 MB viewer limit.");
}

async function readBody(response: Response, signal: AbortSignal) {
  if (Number(response.headers.get("Content-Length")) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {});
    rejectTooLarge();
  }
  const parts: BlobPart[] = [];
  const reader = response.body?.getReader();
  if (!reader) throw new DocumentPreviewError("The document is empty.");
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) rejectTooLarge();
      parts.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return new Blob(parts, { type: response.headers.get("Content-Type") ?? "" });
}

function responseError(status: number) {
  const messages: Record<number, string> = {
    401: "Your session expired. Sign in again to view this document.",
    403: "You do not have permission to view this document.",
    404: "This document was not found in file storage.",
    503: "Document storage is temporarily unavailable. Please try again.",
  };
  return new DocumentPreviewError(messages[status] ?? "The document could not be retrieved.", status);
}

export async function loadPreviewFile(source: PreviewSource, signal: AbortSignal): Promise<PreviewFile> {
  let blob: Blob;
  let filename: string | undefined;
  if (typeof source === "string") {
    if (!source.trim()) throw new DocumentPreviewError("This document is unavailable.");
    const localData = /^data:[^,]*,/i.test(source);
    const protectedPath = /^\/api\//.test(source) &&
      !/[\\\r\n\t]/.test(source) &&
      new URL(source, window.location.origin).pathname.startsWith("/api/");
    if (!localData && !protectedPath) throw new DocumentPreviewError("The document location is unavailable.");
    if (localData && source.length > MAX_BYTES * 3 + 1024) rejectTooLarge();
    const response = await fetch(source, {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (protectedPath && !signal.aborted && response.status === 401) {
        window.dispatchEvent(new Event("enterflow:session-expired"));
      }
      if (protectedPath && !signal.aborted && response.status === 403) {
        window.dispatchEvent(new Event("enterflow:session-recheck"));
      }
      throw responseError(response.status);
    }
    filename = protectedPath ? responseFilename(response.headers.get("Content-Disposition")) : undefined;
    blob = await readBody(response, signal);
    // Successful API responses for downloadable files carry a disposition.
    // Avoid offering a proxy/login error page as the original business file.
    if (protectedPath && !filename && /^(?:text\/html|application\/json)\b/i.test(blob.type)) {
      throw new DocumentPreviewError("The document service returned an unexpected response.");
    }
  } else {
    blob = source;
  }
  if (!blob.size) throw new DocumentPreviewError("The document is empty.");
  if (blob.size > MAX_BYTES) rejectTooLarge();
  const mime = blob.type.split(";")[0].trim().toLowerCase();
  const signature = Object.hasOwn(signatures, mime) ? signatures[mime] : undefined;
  if (!signature) return { blob, filename, kind: "unsupported" };
  const bytes = new Uint8Array(await blob.slice(0, signature.length).arrayBuffer());
  signal.throwIfAborted();
  if (!signature.every((byte, index) => bytes[index] === byte)) {
    throw new DocumentPreviewError("The document content does not match its declared file type.");
  }
  return { blob, filename, kind: mime === "application/pdf" ? "pdf" : "image" };
}
