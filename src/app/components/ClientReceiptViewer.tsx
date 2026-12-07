import { DocumentViewer } from "./DocumentViewer";

export interface ClientReceiptPreview {
  url: string;
  filename?: string;
  title: string;
  onError?: (status?: number) => void;
}

export default function ClientReceiptViewer({ document: receipt, onClose }: { document: ClientReceiptPreview; onClose: () => void }) {
  return <DocumentViewer
    file={{ source: receipt.url, filename: receipt.filename, title: receipt.title, printable: true }}
    onError={receipt.onError}
    onClose={onClose}
  />;
}
