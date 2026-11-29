# ENTER-FLOW V2 development instructions

## Architecture and references
- Frontend: React + TypeScript + Vite. Backend: Node.js + Express, JavaScript ES modules. Database: MySQL 8.4.13 via `mysql2/promise`; local development uses Docker.
- Future deployment: Firebase Hosting, Cloud Run, Cloud SQL for MySQL, private GCS. Do not provision or deploy without approval.
- Original authority: the 28-page Phase 1 handoff, recorded in `docs/WAREHOUSE_INVENTORY_PHASE_1_REPORT.md`. If unavailable, report the gap; do not invent requirements.
- Reuse `docs/BUSINESS_MODULE_DEVELOPMENT_HANDOFF.md`, `docs/PHASE_1_RESUMPTION_HANDOFF_2026-11-18.md`, Warehouse/Sales reports, and `docs/TESTING.md`. Historical reports are dated evidence, not proof of current state. Task 001 readiness: `docs/TASK_001_INTEGRATION_TEST_READINESS_2026-11-19.md`.

## Interfaces, business rules, and security
- Integrated MAIN is the authoritative visual reference. Preserve existing interfaces, component hierarchies, layouts, and all nine roles; do not redesign working interfaces.
- Preserve authentication, authorization, RBAC, validation, ownership, auditability, and secure file handling. Frontend visibility is not authorization. No RBAC or business-restriction changes without approval.
- Preserve Sales quotation, payment, PO, JO, Warehouse, and cross-role rules, including mandatory downpayment of exactly 20% or 50%.
- Read-only quotation/stock checks must never reserve or deduct inventory. No unapproved Procurement module.
- Keep Demo data/local storage out of Real Mode. Preserve decimal-safe money and decimal-string BIGINT IDs; never fabricate stock, prices, BOMs, or successful persistence.

## Database safeguards
- Inspect current schema and records before proposing changes/imports. Never assume historical counts are current. The 71 verified MAIN catalog records are a separate scope from the reported 158 imported materials; do not blindly reimport them.
- No unapproved schema changes, writes, imports, migrations, data repair, or destructive operations. Do not change credentials or Docker resources without authorization.
- Never access, inspect, alter, execute, or modify protected Migration 007 or its history/checksum. Avoid commands that enumerate/hash migrations or read the entire migration ledger; inspect their implementation before use.
- Verify test isolation before running state-changing tests. Never use shared `enterflow_db` for destructive tests; do not assume `NODE_ENV=test` provides isolation.
- Every backend task requires a Database Change Report: tables reviewed, schema/data changes proposed and performed, migrations created/applied, pending approvals, and confirmation that Migration 007 was untouched, even when no database changes occur.

## Git and task workflow
- Inspect Git status first. Preserve uncommitted changes and groupmate contributions.
- No unauthorized commit, push, reset, clean, stash, merge, rebase, restore, or branch switch. Never reset to historical commit `1f4493c3`.
- One task = one measurable outcome; completion requires demonstrated acceptance evidence. Investigate only relevant dependencies, reuse existing code, and implement the smallest safe correction.
- Run focused tests during development and broader regressions at suitable milestones. Prefer genuine authenticated API-to-MySQL persistence/read-back evidence; mocks and source checks do not prove live behavior.
- Stop dependent work when authoritative business data or explicit approval is missing. Continue only independently authorized work.
- Keep completion records concise: changed files, completed work, evidence, limitations/blockers, pending approvals, and the Database Change Report when applicable. Do not start the next task automatically.


<!-- TASK_002_RUNTIME_CLOSED_2026_11_21 -->
## Task 002 — Completed (2026-11-21)

- Status: COMPLETE for approved isolated runtime testing and guarded cleanup.
- First and second isolated integration runs recorded as PASS.
- Second run ID: 2f07518b9819d0c1.
- Login and Inventory APIs: HTTP 200.
- Runtime grants, attestation, and schema verification: PASS.
- Guarded cleanup: 1 session, 1 material, and 1 user deleted.
- Final ownership journal: cleaned; cleanupStatus=complete.
- Report: docs/TASK_002_FINAL_RUNTIME_COMPLETION_REPORT_2026-11-21.md.
- Full handoff: maintained separately in Google Docs.
- Preserve all existing security, RBAC, business rules, database approval/reporting, and Git safeguards.
- No Task 002 reruns, migrations, or test infrastructure teardown without separate approval.
- Task 003 is not automatically authorized.

## Shared Development Database Standing Authorization

The shared Phase 2 development database permits routine, non-destructive
development changes by authorized team members.

The following users have equal development authorization:
- enterflow_dev_amiaz
- enterflow_dev_lawa

Standing authorization covers:
- Read-only inspections and SELECT queries.
- Task-scoped INSERT and UPDATE operations preserving existing business data.
- Creation and testing of migration files.
- Applying additive, backward-compatible migrations to the shared
  development database after checking current schema and dependencies.
- Creating new tables, adding nullable columns, and adding compatible indexes.
- Non-destructive development testing with clearly identified test records.

The following still require explicit approval:
- DROP, TRUNCATE, destructive or irreversible migrations.
- Bulk deletion, mass overwrites, or replacement of existing business records.
- Changes to primary keys, foreign keys, or critical constraints.
- Database account creation, privilege changes, or global permissions.
- Production operations and protected Migration 007.
- Changes to application RBAC or established business rules.

Before every shared database write:
1. Verify the approved shared development database identity.
2. Check affected tables and dependencies.
3. Preserve existing records and use safe migration procedures.
4. Stop if the operation is destructive or outside the approved scope.
5. Produce a concise Database Change Report afterward.

This standing authorization removes the need for repeated individual
approval of routine development operations. It does not bypass MySQL
permissions, database identity checks, or other security safeguards.

## Independent Development Authorization - Verified

Both authorized developers have equal standing authorization
to independently perform routine, non-destructive development
operations on the shared Phase 2 database.

Verified environment:
- Database engine: MySQL 8.4.13.
- Container: enterflow-phase2-stephanie.
- Database: enterflow_phase2_db.
- Server UUID: be8fec6b-e6db-11f1-9b34-06d4adf80920.
- Remote connectivity: Tailscale.
- Authorized accounts: enterflow_dev_amiaz and enterflow_dev_lawa.
- Both accounts have 17 database-level privileges.
- DROP and global administrative privileges are not granted.

### No additional owner approval required

- Routine SELECT, INSERT and UPDATE operations.
- Adding verified reference data, including payment methods.
- Creating new tables and adding columns.
- Backward-compatible alterations to existing columns.
- Adding indexes and compatible, non-critical constraints.
- Creating and applying non-destructive migrations.
- Deleting clearly identified disposable test records
  after confirming ownership and dependencies.
- Routine module development and integration testing.

AI coding assistants must not repeatedly request owner
approval for operations within this standing authorization.

### Explicit owner approval required

- Bulk deletion, mass overwriting or large-scale data repair.
- Major ERD restructuring.
- Destructive column or table changes.
- Changes to critical primary keys and foreign keys.
- Operations affecting established business rules or RBAC.
- Database credentials, permissions and infrastructure changes.
- Production database operations.

Protected Migration 007 remains strictly prohibited
from inspection, execution, alteration or modification.

### Mandatory safeguards

Before database writes:
1. Verify the approved database and server identity.
2. Inspect the affected records, schema and dependencies.
3. Preserve existing business data and groupmate contributions.
4. Use transactions where supported.
5. Back up affected data before risky changes.
6. Document the operation and its result.

MySQL privileges do not distinguish minor and massive
operations. ALTER, UPDATE and DELETE must therefore
remain subject to these development safeguards.

This authorization does not override existing security,
business rules, Migration 007 protection, or Git restrictions.
