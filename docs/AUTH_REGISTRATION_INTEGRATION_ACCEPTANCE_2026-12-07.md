# AUTH registration integration acceptance

The [cross-module verification matrix](AUTH_REGISTRATION_CROSS_MODULE_VERIFICATION_2026-12-07.md) records the subsequent browser-to-MySQL coverage and final regression results. The sections below describe the earlier stages. Migration 009 was deployed and verified later through the approved socket extension stream.

December 7, 2026. The original AUTH patch was integrated locally and passed its focused offline checks.

## Scope and behavior

The developer patch declared base `e654bb25`. The actual branch was `phase-2/database-erd-corrections` at `390971bfd8a14c90d50e4f6f34704026de557fa8`. The supplied patch matched 23 tracked files, 433 insertions and 147 deletions. `git apply --check` passed before application. All nine separate artifacts were placed at their repository paths. The three copies of `migration-auth02.test.mjs` had the same digest and one canonical copy was used. The independently edited Document Viewer and departmental files were preserved. Company Settings changes in the shared `ClientPortal.tsx` file were confined to the Settings section.

| Requirement | Integration and evidence |
| --- | --- |
| Registration | Reused Login, Admin Requests, API validation and transaction implementation. New entries require the address and first/last names, with optional middle name and phone. Both sides enforce the limits on submitted fields. Confirmation is checked in the form and only one password crosses the API. Registration stays pending-only. The service checks the client-side columns and refuses a pending insert when the migration is incomplete. Offline tests cover field boundaries, duplicate identities, concurrency, safe errors and rollback. |
| Review and identity | Review projects the submitted fields without credentials. Approved applications transfer the address to `client.address_line1`, persist the components, create the linked account and record the Admin decision in one transaction. Legacy applications can still be reviewed and decided without the new columns. Offline lifecycle tests cover rejected and pending login denial, active approved login, role restrictions and audit linkage. |
| Company Settings | The existing scoped Client profile endpoints return structured names where available and use the existing composed contact for legacy records. Representative names remain read-only for Clients. Authorized address, industry and phone changes retain existing ownership checks. Mocked read-back tests cover persisted values after another read and denial of cross-client and protected-field updates. |
| Admin Client Management | Directory list and detail show the current address and names. Search matches company, ID, email or contact. Status and sort apply before pagination. Admin contact edits now update `client.contact_person` and the linked `user_account.full_name` together. Structured contacts use the validated components. Legacy contacts still accept free text. Revision checks, existing permissions and historical applications are preserved. The previously reproduced stale-name defect has a passing regression test. |
| Cross-department data | Sales and CEO directories already use current client address/contact and exact client IDs. Client order and document previews now use the recorded inquiry contact. Accounting, Operations, Production, Warehouse and Logistics keep their current references and address sources. Delivery receipts continue using the quotation delivery address. No issued document was regenerated and no commercial rules changed. Live cross-department read-back remains pending. |

Application changes are concentrated in Login and Registration Requests, registration validation and services, the Admin directory service and UI, Client profile reads and Company Settings, and the Client order adapter. Supported API behavior is recorded in [the Phase 2 API contract](PHASE_2_BACKEND_API_CONTRACT.md).

## Verification

| Test scope | Result |
| --- | --- |
| Focused AUTH, onboarding, Client profile and downstream backend reads | 378 passed. Database access was replaced by the repository mock preload. |
| Admin directory and permission retest after the search correction | 33 passed. |
| Focused Login, Admin review and Client frontend | 16 passed. The render fixture resolves the PDF.js asset URL using the installed file. |
| Company Settings and Client Portal retest | 17 passed. |
| Client order reference test after the concurrent viewer fixture update | 10 passed. |
| Exact Migration 009 contract and simulated runners | 28 passed. |
| Broader offline backend | 2,506 passed, 55 failed. All 55 failures reproduced in a scoped replay of the unpatched baseline. |
| Broader non-browser frontend | 583 passed, 34 failed on the first run. A baseline replay reproduced 31 failures. Both Company Settings wording checks passed after correction, and the viewer-related order-reference suite passed after its fixture update. The broader suite was not rerun. |
| Production frontend build | Passed with 2,812 modules transformed and a chunk-size warning. The bundled config loader was denied access by the Windows sandbox. The successful run used Vite's runner config loader with the repository directory supplied to the config and wrote its result under `.vite`. |

No skipped or cancelled tests were reported in those runs. Counts overlap between the broader and focused suites and should not be added. A standalone TypeScript check was unavailable because the checkout has no TypeScript compiler or project configuration. Runtime browser acceptance and the separate real-MySQL suites were not run. The existing real-MySQL registration and review harnesses still use the pre-AUTH request shape and need a separately authorized, migration-compatible test target before they can provide evidence for the enhanced lifecycle.

## Migration 009 and Database Change Report

- Reviewed source contracts for `client_applications`, `client`, `user_account`, `client_user`, `role`, `user_sessions`, `audit_event` and downstream inquiry, order and document relationships.
- Migration 009 is the only proposed schema change. Its supplied SQL remains byte-identical with SHA-256 `2d6b9e6f4b8329d1bcd0816fd5166f2f3b3a1c4d25302d43ccd5b420d0b8e209`. The two statements add seven nullable columns. The legacy CLI blocks deployment before connecting, and the isolated runner refuses absent canonical history. The shared preflight checks DDL privileges and its status command recognizes an exact applied result.
- At this stage the pending gates were administrator attestation, approval of the tracking mechanism, verified backup, and maintenance approval. These gates were cleared for the later deployment. Private operator evidence is retained separately.
- No direct shared database reads during integration, business-data writes, shared synthetic records, migrations, DDL, history or privilege changes, backups, application restart, deployment, commit or push. Migration 007 and its history and checksum were untouched.

The next acceptance gate is an administrator-approved Migration 009 tracking path and authorized deployment. After that, use approved synthetic records to verify pending persistence, approval and rejection, legacy and employee login, profile updates across sessions, departmental and historical-document reads, and two-client isolation through the running application. Git publication requires its own approval.

## Isolated real-MySQL AUTH acceptance — December 7, 2026

The earlier API acceptance used a new owned MySQL 8.4.13 container and temporary schema, the reviewed 45-table/47-trigger snapshot and seven isolated nullable columns. Socket and TLS identities matched, restricted runtime grants and loopback port were verified, and the dedicated bridge contained only the owned container. Outbound network isolation was not established. The guarded application runtime used a run-specific database and its integration connection guard; no existing database or application storage was used. The owned container and network were removed after the run.

Real authenticated API requests and isolated MySQL read-back passed: enhanced registration and pending denial; Admin login, review, approval and rejection, decision and audit persistence; approved Client login; Client Management; profile updates across new sessions and database read-back; Sales profile read; preserved historical inquiry contact; denial of another Client's access to that inquiry; and approval/login of a legacy application with null structured names. Fourteen named checks passed. These are synthetic records on an isolated schema, not production or shared-database evidence. No application defects were observed in this scope.

Browser UI acceptance, remaining departmental paths, broader cross-client scenarios and shared migration lineage/deployment remain unverified. The seven isolated columns were prepared directly for this disposable run; official Migration 009 was not executed and migration history was not fabricated. Migration 007 was untouched. The test-only entry point is `node backend/test/support/auth-disposable-initializer.mjs --auth-acceptance-and-cleanup`; do not run without the required isolated-resource authorization. No application source, shared data or storage was changed.

## Focused Playwright-to-MySQL acceptance — December 7, 2026

The focused browser control completed with exit 0 and ownership-checked removal of its container and dedicated bridge. A separately started Vite frontend and integration-guarded backend used the synthetic database; browser network access was restricted to that frontend. The isolated MySQL had the reviewed 45 tables, 47 triggers and seven isolated-only columns. Real browser interactions and MySQL read-back passed required-field validation, enhanced registration and pending confirmation, Admin review/approval/rejection, Client Management address and representative details, approved Client login, and Company Settings save, refresh and re-login persistence. Authenticated browser-session requests also confirmed the original inquiry contact after the profile edit and denied another Client's access to that inquiry. The latter two checks used browser-issued API fetches, not rendered downstream UI. Earlier 14 real API/MySQL checks remain separate evidence.

**Unresolved two-connection runtime finding:** with `DB_POOL_MAX=2`, two isolated browser attempts received 503 from Client profile/notifications, with authentication middleware errors, and Settings save stayed disabled. The successful final browser run used `DB_POOL_MAX=1`; it does not clear the two-connection finding. Root cause and whether it affects the normal Phase 2 runtime remain unverified. Other attempts exposed test locator/timing issues; they did not establish application defects. No application source was changed. Broader departmental browser coverage, additional cross-client cases and shared migration lineage/deployment remain outstanding. No actual document storage was used. Migration 007 and official Migration 009 were untouched. The focused browser runner is test-only `node backend/test/support/auth-disposable-initializer.mjs --auth-browser-and-cleanup`, with fresh isolated resources and the required authorization.

### Isolated TLS compatibility correction

Diagnostic pool-size-two run reproduced both 503s: authorized resumed TLS connections returned no raw peer certificate, and the integration identity guard rejected the missing fingerprint evidence. The one-connection control passed without resumed sessions. This affects the integration-test guard; the normal Phase 2 guard follows a different path and was not tested against the user's existing database.

After explicit authorization, a disposable verification run started its own MySQL 8.4.13 container with `--ssl_session_cache_mode=OFF`. Both global setting and active status reported OFF. With `DB_POOL_MAX=2`, the original fingerprint/UUID/TLS guards unchanged, the full focused Playwright flow passed, including concurrent profile and notification GETs (both 200), settings refresh/re-login, and one cross-client denial. Test-only observation recorded 130 certificate observations, zero resumed sessions, zero missing raw certificates and two distinct authorized fingerprint-matched physical connections. The owned container and dedicated network were removed. Nine focused offline checks passed, including rejection of unauthorized peers, wrong fingerprints and missing certificate evidence. The dedicated bridge does not guarantee outbound isolation.

This is **an isolated test-environment compatibility correction**, not an application fix for resumed TLS. The integration-runtime failure remains if server-side session resumption is enabled. Normal Phase 2 settings and application code were not changed; no existing database, official Migration 009 or Migration 007 was accessed.
