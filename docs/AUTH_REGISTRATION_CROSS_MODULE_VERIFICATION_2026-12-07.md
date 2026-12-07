# Registration/AUTH cross-module verification

Scope is the running application against an ownership-verified disposable MySQL 8.4.13 database. The reviewed schema and synthetic fixture columns were reused. The test API used its normal session and RBAC middleware, a two-connection pool with pinned TLS and server UUID, and its own synthetic document directory. Playwright used the real Vite application with requests restricted to the run's origin. Ordered read fixtures preserve the application's foreign keys and triggers. Their direct insertion provides existing-record read coverage, not acceptance of the business actions that create those records.

## Field trace

| Field | Submission and approval | Current reads and updates | Historical boundary |
| --- | --- | --- | --- |
| Company address | Registration trims and validates `companyAddress` (required, up to 255 characters), saves `client_applications.company_address`, and includes it in Admin review. Approval copies it to `client.address_line1`. | Company Settings reads and edits `addressLine1` using the scoped Client profile endpoint. Admin shows the formatted company address. Sales and Owner directory profiles use the current client address. | The submitted application stays unchanged. Quotation destination and delivery receipt use `quotation.place_of_delivery`. Documents retain their stored file and generation. |
| First name | `representativeFirstName` is required and saved to `client_applications.representative_first_name`. Approval copies it to the corresponding client column. | Admin may edit the component. Company Settings renders it read-only. The composed contact is available through the current directory and Client profile. | An existing inquiry uses its saved `inquiry.contact_person`. |
| Middle name | `representativeMiddleName` is optional. Blank or omitted is NULL. Approval carries the value or NULL forward. | Admin may edit or clear it. Company Settings only shows it if present. | The submitted component remains part of the original application. |
| Last name | `representativeLastName` is required and transferred in the same way as first name. The composed name must fit 160 characters. | Admin edits update the structured client columns, `client.contact_person`, and linked `user_account.full_name` in one transaction. Client sessions expose the current account identity. | Departmental transaction reads are not expanded to include the new structured fields. |

Credentials are hashed in the workflow. Neither approval nor departmental responses expose a credential hash. A client with all three representative columns NULL keeps its free-text contact. Company Settings allows permitted profile operations such as address and phone changes without granting edit access to registered representative names. Sales and Owner intentionally consume the existing contact and address projections instead of the three components.

## Verification matrix

PASS is scoped to the stated evidence. NOT APPLICABLE means structured registration fields are outside that module's contract. UNVERIFIED identifies coverage that remains unavailable rather than inferring it from an HTTP response or a fixture.

| Module | Result | Evidence and field boundary |
| --- | --- | --- |
| Registration and Authentication | PASS | Real registration form rejects missing required fields and confirms submission pending. MySQL read-back verifies the submitted address and three name components. Earlier real API evidence established pending and rejected login denial. Approved Client login and staff sign-ins ran against MySQL. |
| Admin approval and Client Management | PASS | Admin used the actual review and approval/rejection controls. MySQL decisions and browser-rendered details matched. Admin edited all name components through the form. MySQL verified the composed contact, linked login display name, current address and original registration snapshot. |
| Client Portal and Company Settings | PASS | Address edit survived refresh and re-login, and the Client profile read back the Admin's name changes. Client mutation of a representative field was denied. A legacy application with NULL components was approved and successfully used the browser login and free-text contact fallback. |
| Sales, inquiries, quotation, purchase order | PASS | Browser-rendered Client Info Management and authenticated API directory use the current address/contact. Owned inquiry still returns its original contact. Quote returns its own delivery address and the PO returns its original linked record. Dashboard and top-client queries accept the completed transaction and staff responses omit raw registration components. |
| Engineering | PASS | Engineering sketch is an order/item document surface under the existing Client/Sales roles, not a separate login role. Both roles retrieved the same stored sketch bytes and the correct metadata. The Client rendered it through the shared Viewer. Another Client got an empty file list and 404 on content. Registration fields are NOT APPLICABLE to sketch storage. |
| Accounting | PASS | Authenticated dashboard, invoice and receipt detail, rendered Payments Ledger and Delivery Receipts. Receipt detail returns the historical contact and destination. Application receipt presentation and PDF source use the quotation delivery address. Registered contact components are NOT APPLICABLE to billing logic. |
| Operations | PASS | Authenticated order detail and rendered Sales & Orders view retain the historical contact. The Operations account cannot read the Admin client record. Structured registration fields are NOT APPLICABLE. |
| Production | PASS | Authenticated JO detail returns the correct linked company and job item. The completed-floor filter renders the same company. Production consumes job records and does not need registration address/name components. |
| Warehouse | PASS | Authenticated shipment returns the historical inquiry contact. Waybill History renders the scanned synthetic order. Structured name components are NOT APPLICABLE to the Warehouse record. |
| Logistics | PASS | Authenticated shipment and actual Logistics page show the linked company. The route returns the stored quotation destination, not the subsequently edited company address. |
| Owner/CEO | PASS | Authenticated directory returned the current address and contact. History returned the expected inquiry and job under its documented allowlist. The actual Reports screen generated a Sales PDF with a valid PDF header and a CSV containing the synthetic transaction without the current representative name or profile address. The CSV action rendered. |
| Notifications | PASS | The real bell rendered the owned notification, navigated to the correct expanded order, and persisted read status. The second Client could neither list nor mark it. Profile fields are NOT APPLICABLE to notifications. |
| Document Viewer | PASS | Six development Chromium tests passed for PDF and image rendering, navigation, downloads, print preparation, errors, keyboard/expanded state and scoped entry points. Live disposable Client sketch test verified exact bytes, successful rendering, original download filename and preservation of the expanded order. |

Cross-client isolation also denied direct order, quotation, purchase order, protected PO/sketch files and notification mutations. No test treated an empty list of another client's sketch metadata as permission to retrieve the file. The MySQL read-back after profile changes also confirmed the exact saved inquiry contact and quotation destination.

## Execution evidence and limits

The disposable browser run exited 0 with 13 lifecycle checks and 14 cross-module checks. Raw evidence is retained privately. The two-connection runtime reported 551 TLS observations, zero resumed connections, zero missing raw certificates and two distinct authorized fingerprint-matched connections. All assertions used MySQL, the real backend and the actual browser. Ownership-checked cleanup removed the container and dedicated bridge. The run-specific document directory was removed with the application runtime.

The independent shared Viewer suite passed 6/6. Its nonblocking Vite PDF.js dynamic import warning did not prevent execution. This acceptance run did not require any application source changes. Test fixture and selector corrections are recorded below.

UNVERIFIED here are live shared accounts and documents, physical printing, every departmental report variant, and end-to-end writes such as payment confirmation, inventory deduction, or dispatch. Those workflows do not consume the newly added structured registration fields. Representative and address synchronization was demonstrated through authorized edits, re-read, refresh, and re-login.

Initial failed harness checks involved the normal login limiter, expected empty metadata on another Client's sketch list, and navigation locators. The Sales and accounting aggregation paths also correctly rejected synthetic transactions missing the quotation, PO receipt, and invoice audit events required of real transactions. The fixture supplies those events and the waybill scan. None of these findings justified a change to application permissions or business behavior. One interrupted browser run was followed by ownership-checked cleanup of its disposable resources.

## Final regression record

The final synthetic browser batch passed 268 of 270 cases. Both failures passed when run together in a focused retry with the same offline guards:

- Accounting: the Verify Payment action was still disabled at the immediate assertion after an authoritative Retry.
- Owner: the executive fixture had no initial resource snapshot at the assertion after its fixed wait.

The full batch had two failures. The focused retry did not establish their cause or turn the full batch into a pass. No application change was made for either result.

The guarded offline run passed 2,756 backend tests, 862 frontend tests, and 43 ancillary, isolation, and proxy checks. The production build and TypeScript passed with lockfile-matched dependencies.

## Reproduce the isolated checks

The offline contracts require no database or credentials:

```powershell
node --test backend/test/support/auth-acceptance-scenarios.test.mjs
```

For separately authorized disposable runtime verification, set `AUTH_SCHEMA_FILE` and `AUTH_TRIGGER_ORDER_FILE` to the approved private fixture files outside the repository. The harness checks their pinned digests before starting Docker. It creates and removes its own labelled container and network. It requires the pinned MySQL image to be present in the expected Docker Desktop context. Use the installed Playwright Chromium or set `ENTERFLOW_TEST_CHROMIUM` to an approved local executable. Keep all schema exports, backup sets, and run logs outside published changes.

```powershell
$env:AUTH_DISABLE_TLS_RESUMPTION = '1'
$env:AUTH_POOL_DIAGNOSTIC = '1'
$env:AUTH_POOL_SIZE = '2'
node backend/test/support/auth-disposable-initializer.mjs --auth-browser-and-cleanup
```

## Database Change Report

Reviewed registration, account/client linkage, sessions, inquiry, quotation, purchase order, invoice, job, delivery, notification, document and audit persistence. All inserts and profile or notification mutations in this verification used the disposable schema and synthetic document root. No shared database or real document storage was accessed. No additional migration was created or run. Migration 007 was untouched.
