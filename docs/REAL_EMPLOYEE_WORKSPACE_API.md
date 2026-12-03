# Real employee workspace API plan

## Implemented in the shell milestone

`GET /api/workspace/sales/readiness` authenticates the existing session, requires an employee with role `sales`, and checks `inquiries:read` plus `clients:read` server-side. It returns a no-store capability response only. It reads no operational tables and enables no writes. Other paths/methods under this prefix are unavailable.

## Sales Manager contract inventory (proposed; not yet implemented)

| UI area / operation | Proposed API | Required authorization | Current status |
|---|---|---|---|
| Dashboard KPIs and pipeline counts | `GET /api/sales/dashboard` | `inquiries:read`, `quotations:read`, `orders:read`, `clients:read` | Demo-store data only |
| Sales pipeline list/detail and stage filters | `GET /api/sales/orders?stage=&cursor=&limit=`; `GET /api/sales/orders/:id` | `orders:read` (and inquiry/quotation reads for joined data) | Demo-store data only |
| Create inquiry | `POST /api/sales/inquiries` | `inquiries:create` | Blocked: current Sales permission map has no `inquiries:create` grant |
| Edit inquiry / cancellation decisions | `PATCH /api/sales/inquiries/:id` | `inquiries:update` plus operation-specific validation | Demo-store mutations only |
| Create/edit/approve quotation | `POST /api/sales/quotations`; `PATCH /api/sales/quotations/:id`; `POST /api/sales/quotations/:id/approve` | `quotations:create/update/approve` respectively | Demo-store mutations only |
| Record PO/order progression, invoice/JO actions | `POST`/`PATCH /api/sales/orders/:id/...` operation-specific subresources | `orders:create/update/approve`; additional production/inventory checks where side effects occur | Demo-store mutations only; exact transaction boundaries and validators need domain/API design |
| Client list and profile/detail | `GET /api/sales/clients`; `GET /api/sales/clients/:id` | `clients:read` | Current `Clients` component uses embedded sample rows and shared order store |
| Client profile changes | `PATCH /api/sales/clients/:id` | `clients:update` | Demo/local only; no real route |
| Notification list, read/clear, replies | `GET /api/notifications`; `PATCH /api/notifications/:id` | Needs an explicit notification resource/action policy and recipient scoping | Seeded/localStorage notifications only |

For list APIs, use bounded pagination and server-side role scoping. Mutation payloads should carry an expected revision for concurrency, be validated server-side, use same-origin/CSRF protection, and write audit events in the same transaction. Do not enable UI actions until the matching endpoint, permission, validator, persistence service, audit behavior, and tests exist. No operational table or permission changes are part of this milestone.

## Data boundary

### Owner Client Management (Phase 2 Batch 2)

The following GET routes authenticate an Owner employee. They require the
existing `clients:read`, `orders:read` and `production:read` permissions,
with `quotations:read` also required for history.

| Route | Response |
|---|---|
| `/api/owner/clients` | Company directory plus global summary and separate filtered pagination. Accepts `q`, `status`, `sort`, `page` and `pageSize`. |
| `/api/owner/clients/:id` | Company ID, name, industry, business contact and address, company status, recorded client-since date, recognized default payment terms, order and active-JO counts, and most recent eligible inquiry date. |
| `/api/owner/clients/:id/history` | Paginated eligible inquiry, quotation, PO and JO records. Each has a reference, related INQ reference, recorded date and available workflow status. JO records include the related PO reference. Accepts `page` and `pageSize`. |
| `/api/owner/clients/:id/inquiries` | Paginated inquiry headers for the grouped drawer. Returns canonical INQ reference, current status, submission timestamp, inquiry-item count, first persisted business PO reference, and exact PO submission count. Accepts `q`, `page`, and `pageSize`. |
| `/api/owner/clients/:id/inquiries/:inquiryId/records/:kind` | Separately paginated `products`, `quotations`, `purchase-orders`, or `job-orders` for one eligible inquiry belonging to the selected client. Accepts `page` and `pageSize`. |

The grouped drawer requests 15 inquiry headers per page and 10 records per
opened subsection. Search runs across the eligible client history before
pagination. It matches canonical INQ, PO and JO references, exact canonical
quotation aliases, stored quotation/PO/JO references, quotation revision
numbers by label, and persisted product names and types. Owner directory
search also covers industry.

Quotation revision numbers and currentness are separate from stored status.
POs display the exact submission reference and latest recorded validation or
rejection outcome when available. Rejection reasons and document files are
outside this projection. Job Orders display their exact source PO.
Owner submission and send timestamps display in Asia/Manila, while stored
calendar dates retain their recorded day.

- Total Clients counts company rows in `client`. Active and Inactive Clients count
  the explicit `active` and `inactive` company statuses. Unrecognized status is
  unavailable and contributes only to Total Clients. Linked accounts are independent.
- Total Orders counts eligible inquiry records for the client, including
  inquiries before the PO stage. Archived, cancelled and rejected inquiries
  are excluded. Last Order uses the most recent creation date in that same set.
- Active Job Orders counts `prepared` and `in_production` job orders with a
  null `archived_at`, linked through PO and quotation to an eligible inquiry.
  The global card includes jobs for all eligible companies regardless of a
  directory filter or company status. Child items, stages and deliveries are
  outside the count.
- History excludes draft and internally approved quotations and archived or
  cancelled jobs. Dates use inquiry creation, quotation send date or recorded
  quotation date, PO receipt date and JO date. History covers operational
  metadata. Invoice references and per-client financial detail require a
  separately approved Owner projection.

### Historical shell milestone

The real shell intentionally does not mount `OrdersProvider`, `MaterialsProvider`, `NotificationsProvider`, or other Demo data providers. It displays explicit unavailable states instead of rendering their sample-backed workspace content. Demo Mode continues to use the existing providers and components.
