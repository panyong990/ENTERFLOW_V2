import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface ClientReceiptPreview {
  url: string;
  filename: string;
  title: string;
}

export default function ClientReceiptViewer({
  document: receipt,
  onClose
}: {
  document: ClientReceiptPreview;
  onClose: () => void;
}) {
  const [pages, setPages] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let destroyPdf: (() => void) | undefined;

    setPages([]);
    setError("");
    setLoading(true);

    async function render() {
      try {
        const response = await fetch(receipt.url, {
          signal: controller.signal
        });

        if (!response.ok) {
          throw new Error("Document could not be loaded.");
        }

        const blob = await response.blob();
        const output: string[] = [];

        if (blob.type === "application/pdf") {
          const [{getDocument,GlobalWorkerOptions},{default:workerUrl}]=await Promise.all([
            import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')
          ]);
          if(!active)return;
          GlobalWorkerOptions.workerSrc=workerUrl;
          const task = getDocument({
            data: new Uint8Array(await blob.arrayBuffer()),
            isEvalSupported: false
          });

          destroyPdf = () => { void task.destroy(); };

          const pdf = await task.promise;

          for (let i = 1; i <= pdf.numPages; i++) {
            if (!active) return;

            const page = await pdf.getPage(i);
            const viewport = page.getViewport({ scale: 1.7 });

            const canvas = window.document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);

            const context = canvas.getContext("2d");

            if (!context) {
              throw new Error("Document renderer unavailable.");
            }

            await page.render({
              canvasContext: context,
              viewport
            }).promise;

            output.push(canvas.toDataURL("image/png"));
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        } else if (
          ["image/png", "image/jpeg"].includes(blob.type)
        ) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();

            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(
              new Error("Image could not be loaded.")
            );

            reader.readAsDataURL(blob);
          });

          output.push(dataUrl);
        } else {
          throw new Error("Unsupported receipt format.");
        }

        if (active) setPages(output);
      } catch (e) {
        if (active) {
          setError(
            e instanceof Error ? e.message : "Preview unavailable."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void render();

    return () => {
      active = false;
      controller.abort();
      destroyPdf?.();
    };
  }, [receipt.url]);

  useEffect(() => {
    const previousFocus = window.document.activeElement;
    const previousOverflow = window.document.body.style.overflow;

    window.document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    return () => {
      window.document.body.style.overflow = previousOverflow;

      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus();
      }
    };
  }, []);

  function download() {
    const link = window.document.createElement("a");
    link.href = receipt.url;
    link.download = receipt.filename;
    window.document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return createPortal(
    <div
      id="client-receipt-viewer"
      className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={receipt.title}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();

        if (event.key === "Tab") {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)"
            )
          );

          const first = controls[0];
          const last = controls[controls.length - 1];

          if (event.shiftKey && window.document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (
            !event.shiftKey &&
            window.document.activeElement === last
          ) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <style>{`
        @media print {
          body > *:not(#client-receipt-viewer) {
            display: none !important;
          }
          #client-receipt-viewer,
          #client-receipt-viewer .receipt-shell,
          #client-receipt-viewer .receipt-scroll {
            position: static !important;
            display: block !important;
            overflow: visible !important;
            max-height: none !important;
            height: auto !important;
            width: 100% !important;
            max-width: none !important;
            padding: 0 !important;
            margin: 0 !important;
            background: white !important;
            box-shadow: none !important;
          }
          #client-receipt-viewer .receipt-actions {
            display: none !important;
          }
          #client-receipt-viewer .receipt-page {
            break-inside: avoid;
            break-after: page;
            width: 100%;
            max-height: 250mm;
            object-fit: contain;
            box-shadow: none !important;
          }
          #client-receipt-viewer .receipt-page:last-child {
            break-after: auto;
          }
        }
      `}</style>

      <div className="receipt-shell flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">

        <header className="receipt-actions flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <h2 className="font-syne text-lg font-extrabold text-[#1A2B4A]">
              {receipt.title}
            </h2>
            <p className="break-all font-dm text-xs text-slate-500">
              {receipt.filename}
            </p>
          </div>

          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="rounded-lg px-3 py-2 text-xl text-slate-500 hover:bg-slate-100"
          >
            &times;
          </button>
        </header>

        <div className="receipt-scroll min-h-0 flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6">
          {loading && (
            <p role="status" className="py-12 text-center font-dm text-sm text-slate-500">
              Loading document...
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 p-4 font-dm text-sm text-red-800">
              {error}
            </p>
          )}

          <div className="space-y-4">
            {pages.map((page, index) => (
              <img
                key={index}
                src={page}
                alt={"Document page " + (index + 1)}
                className="receipt-page mx-auto block h-auto max-w-full bg-white shadow-sm"
              />
            ))}
          </div>
        </div>

        <footer className="receipt-actions flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 bg-white px-6 py-4">
          <button
            type="button"
            onClick={download}
            className="rounded-md border border-slate-300 px-4 py-2 font-dm text-xs font-bold text-[#1A2B4A] hover:bg-slate-50"
          >
            DOWNLOAD
          </button>

          <button
            type="button"
            disabled={loading || !!error || !pages.length}
            onClick={() => window.print()}
            className="rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-xs font-bold text-white disabled:opacity-50"
          >
            PRINT
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 px-4 py-2 font-dm text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            CLOSE
          </button>
        </footer>

      </div>
    </div>,
    window.document.body
  );
}
