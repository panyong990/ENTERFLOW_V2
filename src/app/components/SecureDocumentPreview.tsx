import { useEffect, useState } from "react";

export function SecureDocumentPreview({
  path,
  label,
  viewOnly = false,
  onError
}: {
  path: string;
  label: string;
  viewOnly?: boolean;
  onError?: () => void;
}) {
  const [preview, setPreview] = useState<{
    url: string;
    mimeType: string;
  } | null>(null);

  const [error, setError] = useState("");
  useEffect(() => { if (error) onError?.(); }, [error, onError]);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;

    setPreview(null);
    setError("");

    async function load() {
      if (!path.trim()) {
        setError("This document is unavailable.");
        return;
      }
      try {
        const response = await fetch(path, {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000)
          ])
        });

        if (!response.ok) {
          if (!controller.signal.aborted) {
            setError("The document service could not open this upload.");
          }
          return;
        }

        const file = await response.blob();

        if (controller.signal.aborted) return;

        if (!file.size || ![
          "image/jpeg",
          "image/png",
          "application/pdf"
        ].includes(file.type)) {
          setError("Unsupported or unavailable document.");
          return;
        }

        objectUrl = URL.createObjectURL(file);
        setPreview({
          url: objectUrl,
          mimeType: file.type
        });
      } catch {
        if (!controller.signal.aborted) {
          setError("The document service could not be reached.");
        }
      }
    }

    void load();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  if (error) {
    return (
      <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <div className="font-bold">Document unavailable</div>
        <p className="mt-2">{error}</p>
      </div>
    );
  }

  if (!preview) {
    return (
      <p role="status" className="p-5 text-sm text-slate-600">
        Loading document...
      </p>
    );
  }

  return (
    <div className={viewOnly ? "p-0" : "p-4"}>
      {preview.mimeType === "application/pdf" ? (
        <iframe
          src={viewOnly ? preview.url + "#toolbar=0&navpanes=0&view=Fit" : preview.url}
          title={label}
          className={viewOnly ? "w-full h-[76vh] border-0 bg-white" : "w-full h-[65vh] rounded-lg border border-slate-200"}
        />
      ) : (
        <div className="flex items-center justify-center rounded-lg bg-slate-100 p-3">
          <img
            src={preview.url}
            alt={label}
            className="max-h-[62vh] max-w-full object-contain"
            onError={() => setError("The image could not be displayed.")}
          />
        </div>
      )}

      {!viewOnly && (
        <a
          href={preview.url}
          download={label}
          className="mt-3 inline-block font-dm text-sm font-semibold text-blue-700 underline"
        >
          Download document
        </a>
      )}
    </div>
  );
}
