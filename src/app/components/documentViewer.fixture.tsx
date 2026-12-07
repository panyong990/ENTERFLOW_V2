import React from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import "../../styles/index.css";
import { DocumentPreviewButton } from "./DocumentViewer";
import { PurchaseOrderHistory } from "./PurchaseOrderHistory";
import { EngineerSketches } from "./EngineerSketches";
import { RealPaymentProofQueue } from "./RealPaymentProofQueue";
import { ProductionProductSketches } from "./ProductionProductSketches";
import { WarehouseProductSketches } from "./WarehouseProductSketches";
import { OperationsLogisticsDrawer } from "./operations/OperationsLogisticsDrawer";
import { enableRealRequests } from "../api/client";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=";
const roleActions = new URLSearchParams(location.search).has("roles");
const operations = new URLSearchParams(location.search).has("operations");
enableRealRequests(roleActions || operations);
const row = { id: "2", reference: "PO-2", files: [{ id: "3", purchaseOrderId: "2", originalFilename: "archive.png" }] };

function Fixture() {
  if (operations) return <main><OperationsLogisticsDrawer id="1" onClose={() => { throw new Error("Viewer closed its parent drawer"); }} /></main>;
  if (roleActions) return <main>
    <section aria-label="Sales history"><PurchaseOrderHistory purchaseOrder={row} scope="sales" /></section>
    <section aria-label="Client history"><PurchaseOrderHistory purchaseOrder={row} scope="client" /></section>
    <section aria-label="Client sketch"><EngineerSketches orderId="1" itemId="2" scope="client" /></section>
    <section aria-label="Sales sketch"><EngineerSketches orderId="1" itemId="2" scope="sales" /></section>
    <RealPaymentProofQueue />
    <section aria-label="Warehouse shipment"><WarehouseProductSketches deliveryId="1" /></section>
    <section aria-label="Production Job Order"><ProductionProductSketches jobOrderId="1" /></section>
  </main>;
  const files = [
    ["View PDF", "/api/fixture/pdf"], ["View image", png], ["Delayed", "/api/fixture/delayed"],
    ["Unsupported", "/api/fixture/html"], ["Mismatch", "/api/fixture/invalid"],
    ["Corrupt", "/api/fixture/corrupt"], ["Missing", "/api/fixture/missing"],
    ["Forbidden", "/api/fixture/forbidden"], ["Expired", "/api/fixture/expired"],
  ];
  return <main>
    <input aria-label="Search records" defaultValue="INQ-002" />
    <details open>
      <summary>Selected record</summary>
      {files.map(([title, source]) => <DocumentPreviewButton key={title} file={{ title, source, printable: title === "View PDF" }}>{title}</DocumentPreviewButton>)}
      <Dialog.Root>
        <Dialog.Trigger>Open parent details</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>Parent details</Dialog.Title>
            <DocumentPreviewButton file={{ title: "Nested image", source: png }}>Nested image</DocumentPreviewButton>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </details>
  </main>;
}

const root = document.getElementById("root");
if (!root) throw new Error("Document viewer fixture root is missing.");
createRoot(root).render(<Fixture />);
