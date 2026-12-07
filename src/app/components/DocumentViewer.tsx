import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Download, Maximize2, Minimize2, Minus, Plus, Printer, X } from "lucide-react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { DocumentPreviewError, loadPreviewFile, type PreviewFile, type PreviewSource } from "./documentPreviewFiles";

const control = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-slate-200 px-2.5 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40";

export interface DocumentViewerFile {
  source: PreviewSource;
  filename?: string;
  title: string;
  printable?: boolean;
  details?: ReactNode;
}

export function DocumentDialog({
  title, onClose, children, opener,
}: {
  title: string;
  onClose: () => void;
  children: (header: ReactNode) => ReactNode;
  opener?: HTMLElement | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1000] bg-slate-950/70" onClick={event => event.stopPropagation()} />
        <Dialog.Content
          aria-describedby={undefined}
          className={`fixed left-1/2 top-1/2 z-[1001] flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden bg-white shadow-2xl ${expanded ? "h-dvh w-screen" : "h-[92dvh] w-[96vw] max-w-6xl rounded-xl"}`}
          onOpenAutoFocus={event => {
            returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
            event.preventDefault();
            closeButton.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
          }}
          onClick={event => event.stopPropagation()}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {children(<>
            <button type="button" className={control} aria-label={expanded ? "Restore viewer size" : "Expand viewer"} onClick={() => setExpanded(value => !value)}>
              {expanded ? <Minimize2 aria-hidden="true" size={16} /> : <Maximize2 aria-hidden="true" size={16} />}
            </button>
            <Dialog.Close ref={closeButton} className={control} aria-label="Close preview"><X aria-hidden="true" size={18} /></Dialog.Close>
          </>)}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DocumentViewer({ file, onClose, opener, onError }: {
  file: DocumentViewerFile;
  onClose: () => void;
  opener?: HTMLElement | null;
  onError?: (status?: number) => void;
}) {
  return <DocumentDialog title={file.title} onClose={onClose} opener={opener}>
    {header => <DocumentPreview file={file} header={header} onError={onError} />}
  </DocumentDialog>;
}

export function DocumentPreviewButton({ file, ...props }: Omit<ComponentPropsWithoutRef<"button">, "onClick" | "type"> & { file: DocumentViewerFile }) {
  const [view, setView] = useState<{ file: DocumentViewerFile; opener: HTMLButtonElement } | null>(null);
  return <>
    <button {...props} type="button" onClick={event => {
      event.stopPropagation();
      setView({ file, opener: event.currentTarget });
    }} />
    {view && <DocumentViewer file={view.file} opener={view.opener} onClose={() => setView(null)} />}
  </>;
}

// A different source unmounts the old session before exposing its content or controls.
export function DocumentPreview(props: { file: DocumentViewerFile; header?: ReactNode; onError?: (status?: number) => void }) {
  const [session, setSession] = useState({ source: props.file.source, key: 0 });
  if (session.source !== props.file.source) {
    setSession({ source: props.file.source, key: session.key + 1 });
    return null;
  }
  return <PreviewSession key={session.key} {...props} />;
}

function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, scale: number, pixelLimit: number): RenderTask {
  const viewport = page.getViewport({ scale: 1 });
  const boundedScale = Math.min(scale, 8192 / Math.max(viewport.width, viewport.height), Math.sqrt(pixelLimit / (viewport.width * viewport.height)));
  const raster = page.getViewport({ scale: boundedScale });
  canvas.width = Math.max(1, Math.floor(raster.width));
  canvas.height = Math.max(1, Math.floor(raster.height));
  const canvasContext = canvas.getContext("2d");
  if (!canvasContext) throw new Error("Canvas unavailable.");
  return page.render({ canvasContext, viewport: raster });
}

function PreviewSession({ file, header, onError }: {
  file: DocumentViewerFile;
  header?: ReactNode;
  onError?: (status?: number) => void;
}) {
  const [loaded, setLoaded] = useState<(PreviewFile & { url: string }) | null>(null);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewSize, setViewSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState<"width" | "page">("page");
  const [rendering, setRendering] = useState(false);
  const [retry, setRetry] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState("");
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const printController = useRef<AbortController | null>(null);
  const errorHandler = useRef(onError);
  errorHandler.current = onError;
  const source = file.source;
  const image = loaded?.kind === "image";
  const loadPending = !error && (!loaded || loaded.kind === "pdf" && !pdf);
  const availableWidth = Math.max(1, viewSize.width - 32);
  const availableHeight = Math.max(1, viewSize.height - 32);
  const fitWidth = availableWidth / (size.width || 1);
  const baseScale = fit === "width" ? fitWidth : Math.min(fitWidth, availableHeight / (size.height || 1));
  const scale = zoom * (image ? Math.min(1, baseScale) : baseScale);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setViewSize({ width: viewport.clientWidth, height: viewport.clientHeight }));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    let url: string | undefined;
    let destroy: (() => Promise<void>) | undefined;
    async function load() {
      try {
        const result = await loadPreviewFile(source, signal);
        if (controller.signal.aborted) return;
        // The original bytes are downloadable for all file types. Only the
        // verified raster types are ever attached to an image element.
        url = URL.createObjectURL(result.kind === "unsupported" ? result.blob.slice(0, result.blob.size, "application/octet-stream") : result.blob);
        setLoaded({ ...result, url });
        if (result.kind !== "pdf") return;
        const [pdfjs, worker, bytes] = await Promise.all([
          import("pdfjs-dist"),
          import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
          result.blob.arrayBuffer(),
        ]);
        if (controller.signal.aborted) return;
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, maxImageSize: 16_000_000 });
        destroy = () => task.destroy();
        const parsed = await task.promise;
        if (!controller.signal.aborted) setPdf(parsed);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof DocumentPreviewError ? cause.message :
          signal.aborted ? "The document request timed out. Please try again." : url ? "The PDF could not be read." : "The document service could not be reached.");
        errorHandler.current?.(cause instanceof DocumentPreviewError ? cause.status : undefined);
      }
    }
    void load();
    return () => {
      controller.abort();
      printController.current?.abort();
      if (url) URL.revokeObjectURL(url);
      void destroy?.().catch(() => {});
    };
  }, [source, retry]);

  useEffect(() => {
    if (!pdf || !viewSize.width) return;
    let active = true;
    let task: RenderTask | undefined;
    let selected: PDFPageProxy | undefined;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setRendering(true);
    async function render() {
      try {
        selected = await pdf!.getPage(page);
        if (!active || !canvas) return;
        const dimensions = selected.getViewport({ scale: 1 });
        const pageScale = zoom * Math.min(availableWidth / dimensions.width, fit === "page" ? availableHeight / dimensions.height : Infinity);
        setSize({ width: dimensions.width, height: dimensions.height });
        task = drawPage(selected, canvas, pageScale * Math.min(window.devicePixelRatio || 1, 2), 16_000_000);
        await task.promise;
      } catch {
        if (active) setError("This PDF page could not be displayed.");
      } finally {
        if (active) setRendering(false);
      }
    }
    void render();
    return () => {
      active = false;
      task?.cancel();
      selected?.cleanup();
    };
  }, [pdf, page, zoom, fit, availableWidth, availableHeight, viewSize.width]);

  async function print() {
    const controller = new AbortController();
    printController.current = controller;
    setPrinting(true);
    setPrintError("");
    const sheet = document.createElement("div");
    sheet.id = "document-viewer-print";
    const styles = document.createElement("style");
    styles.textContent = `
      #document-viewer-print { display: none; }
      @media print {
        body > :not(#document-viewer-print) { display: none !important; }
        #document-viewer-print, #document-viewer-print * { visibility: visible !important; }
        #document-viewer-print { display: block !important; }
        #document-viewer-print :is(img,canvas) { display: block; margin: auto; max-width: 100%; max-height: 250mm; break-after: page; object-fit: contain; }
        #document-viewer-print :last-child { break-after: auto; }
      }`;
    try {
      if (pdf) {
        if (pdf.numPages > 100) throw new Error("Print limit");
        for (let index = 1; index <= pdf.numPages; index++) {
          const selected = await pdf.getPage(index);
          controller.signal.throwIfAborted();
          const canvas = document.createElement("canvas");
          const task = drawPage(selected, canvas, 1.6, 32_000_000 / pdf.numPages);
          const cancel = () => task.cancel();
          controller.signal.addEventListener("abort", cancel, { once: true });
          try {
            await task.promise;
            sheet.append(canvas);
          } finally {
            controller.signal.removeEventListener("abort", cancel);
            selected.cleanup();
          }
        }
      } else if (image && loaded) {
        const output = new Image();
        output.src = loaded.url;
        await output.decode();
        sheet.append(output);
      }
      if (controller.signal.aborted) return;
      document.head.append(styles);
      document.body.append(sheet);
      window.print();
    } catch {
      if (!controller.signal.aborted) setPrintError("Printing could not be prepared. Download the original to print it.");
    } finally {
      styles.remove();
      sheet.remove();
      if (!controller.signal.aborted) setPrinting(false);
    }
  }

  const filename = file.filename || loaded?.filename || file.title;
  const type = loaded?.kind === "pdf" ? "PDF" : image ? (loaded?.blob.type.startsWith("image/png") ? "PNG image" : "JPEG image") : "";
  const graphicSize = size.width ? { width: size.width * scale, height: size.height * scale } : undefined;
  const controls = (pdf || image) && !error;
  return (
    <div className={`flex min-h-0 flex-col overflow-hidden ${header ? "flex-1" : "h-[70dvh] rounded-lg border border-slate-200"}`}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="break-all font-syne text-sm font-bold text-[#1A2B4A]">{file.title}</h2>
          <p className="break-all font-dm text-xs text-slate-600">{filename !== file.title ? filename : ""}{type && <span className={filename !== file.title ? "ml-2" : undefined}>{type}</span>}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {loaded && <a className={control} href={loaded.url} download={filename}><Download aria-hidden="true" size={15} /> Download</a>}
          {file.printable && <button type="button" className={control} disabled={!controls || printing || !size.width} onClick={() => void print()}><Printer aria-hidden="true" size={15} /> {printing ? "Preparing print…" : "Print"}</button>}
          {header}
        </div>
      </header>
      {file.details && <div className="shrink-0 border-b border-slate-200 px-3 py-2 sm:px-5">{file.details}</div>}
      {controls && <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 p-2 sm:px-5">
        {pdf && <>
          <button type="button" className={control} aria-label="Previous PDF page" disabled={page <= 1} onClick={() => { setPage(page - 1); viewportRef.current?.scrollTo(0, 0); }}><ChevronLeft aria-hidden="true" size={16} /></button>
          <span className="px-1 text-xs text-slate-600" aria-live="polite">Page {page} of {pdf.numPages}</span>
          <button type="button" className={control} aria-label="Next PDF page" disabled={page >= pdf.numPages} onClick={() => { setPage(page + 1); viewportRef.current?.scrollTo(0, 0); }}><ChevronRight aria-hidden="true" size={16} /></button>
        </>}
        <button type="button" className={control} aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(value => Math.max(0.5, value / 1.25))}><Minus aria-hidden="true" size={16} /></button>
        <span className="px-1 text-xs text-slate-600" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className={control} aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(value => Math.min(4, value * 1.25))}><Plus aria-hidden="true" size={16} /></button>
        <button type="button" className={control} onClick={() => { setFit("page"); setZoom(1); viewportRef.current?.scrollTo(0, 0); }}>{image ? "Fit image" : "Fit page"}</button>
        {pdf && <button type="button" className={control} onClick={() => { setFit("width"); setZoom(1); viewportRef.current?.scrollTo(0, 0); }}>Fit width</button>}
      </div>}
      {printError && <p role="alert" className="bg-amber-50 px-3 py-2 text-sm text-amber-900">{printError}</p>}
      <div ref={viewportRef} role="region" aria-label="Document pages" tabIndex={0} className="min-h-0 flex-1 overflow-auto overscroll-contain bg-slate-100" style={{ scrollbarGutter: "stable" }}>
        <div className="relative flex min-h-full min-w-full w-max flex-col items-center p-4">
          {(loadPending || rendering) && !error && <p role="status" className="absolute top-4 rounded bg-white/90 px-3 py-2 text-sm text-slate-600">{loadPending ? "Loading document…" : "Rendering page…"}</p>}
          {error && <div role="alert" className="sticky left-4 max-w-[calc(96vw-2rem)] whitespace-normal rounded-md bg-red-50 p-3 text-sm text-red-800">
            {error} <button className={control} type="button" onClick={() => { setError(""); setLoaded(null); setPdf(null); setPage(1); setSize({ width: 0, height: 0 }); setRendering(false); setRetry(value => value + 1); }}>Retry document</button>
          </div>}
          {loaded?.kind === "unsupported" && <p role="status" className="max-w-[calc(96vw-2rem)] break-words rounded-md bg-white p-3 text-sm text-slate-700">Preview is unavailable for {filename}. Use Download to save the original file.</p>}
          {pdf && <canvas hidden={!!error || !graphicSize} ref={canvasRef} aria-label={`PDF page ${page}`} role="img" style={{ ...graphicSize, visibility: rendering ? "hidden" : undefined }} className="max-w-none bg-white shadow-sm" />}
          {image && !error && <img src={loaded.url} alt={filename} className="max-w-none" style={graphicSize ?? { visibility: "hidden", width: 1 }} onLoad={event => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setSize({ width: naturalWidth, height: naturalHeight });
          }} onError={() => setError("The image could not be displayed.")} />}
        </div>
      </div>
    </div>
  );
}
