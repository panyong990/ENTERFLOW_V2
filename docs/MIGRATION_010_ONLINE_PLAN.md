# Migration 010 online deployment

**Applied on December 8, 2026 at 10:49:41 AM Manila time.** The DBA approved the anchored recovery evidence and the shared online apply. The pinned preflight passed. Both checksum-verified `ALGORITHM=INSTANT` statements completed without warnings using the two-second metadata-lock timeout. All five nullable columns matched. Both InnoDB table IDs were retained and each gained one row version. The existing schema, trigger metadata, and seven prior allowlisted ledger entries matched the approved snapshot.

Consistent before and after fingerprints matched for all 45 application tables, and the bounded deployment log contained no concurrent application row events. The 010 marker was read back as applied and the advisory lock release was acknowledged. The private operator evidence is in the accepted anchored backup set. Teammate applications stayed running. Structured registration remains gated on the coordinated approval routing below. No account correction was performed.

The online procedure and the [paused alternative](MIGRATION_010_SHARED_RUNBOOK.md) are retained for audit. The pinned target already has the applied marker. During online apply, MySQL requires a short exclusive metadata lock for each instant ALTER and can briefly queue application requests. [MySQL instant DDL and metadata locks](https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-performance.html)

## Disposable evidence

MySQL 8.4.13 passed the online backup, isolated restore, timeout, and forward-reconciliation checks. The running legacy backend was the published revision `9fb9b5fe`. Authenticated Client reads and profile writes continued during backup capture and overlapped the migration. A second SQL session's DDL hit the configured two-second timeout under the native backup lock. The restored schema, 47 trigger definitions and creation settings, all 45 application tables' row counts and digests, and the seven prior ledger rows matched. A profile write counter and its corresponding audit events also matched within the restored snapshot.

Both exact column sets succeeded with `ALGORITHM=INSTANT`, keeping the same InnoDB table IDs and incrementing each row-version count once. A deliberately blocked second ALTER timed out under the two-second session setting and left an exact partial schema and durable `applying` marker. Legacy registration and approval passed in that partial state and after completion. Forward reconciliation applied only the missing ALTER. The final profile write, historical quotation destination, and prior ledger rows matched their expected values. The disposable container and network were removed.

Reproduce with `node backend/test/support/auth-disposable-initializer.mjs --auth-online010-and-cleanup` and the existing reviewed schema, trigger-order exports, Docker Desktop, and Chromium configuration. The shared server and the revisions actually running on teammate machines were outside this rehearsal. A fresh shared backup and isolated restore, target capabilities and actual running revisions remain approval gates.

After the DBA approved pending Industry, the revised two-ALTER contract passed the same online rehearsal against teammate commit `77796ff6c44e8f1fbcb85a042c0aa3b8107655aa`. Both applications columns were added atomically before the simulated timeout. The checked-out legacy frontend and backend were reproduced from that commit. Actual deployed binaries remain unconfirmed. See the [Industry verification](REGISTRATION_INDUSTRY_DBA_REVIEW.md) for checksum and scope.

## Shared backup verification on December 8, 2026

Following authorization, the shared application and allowlisted ledger dumps were captured with the existing advisory lock and native backup lock. Application writers stayed enabled. The backup matched the pinned pre-010 schema. Both file hashes and the private backup ACLs were verified. The isolated MySQL 8.4.13 restore matched the source schema, 47 trigger definitions and creation settings, row counts and digests for all 45 application tables, and all seven ledger entries. The disposable container and network were removed. A final source check confirmed unchanged schema, triggers and ledger, and the capture-window binary logs were retained. The capture recorded the log range for evidence. It did not establish an exact snapshot-to-binlog replay anchor or verify a disaster cutover. No shared DDL or record updates were performed.

## 1. Verify the target and versions

- Verify the pinned socket, server identity, strict SQL mode, 009 prerequisite, current 010 checksum, empty 010 ledger key, and absence of all five new columns using the existing 010 preflight. No other DDL or ledger operator participates until this run is complete. The legacy version can keep using the existing columns while new columns are nullable. Confirm the revisions actually running and check any variant with positional inserts, positional result decoding, schema startup checks, or incompatible queries. Enable the new registration flow only after all five columns and every approval-capable backend are verified or approval traffic is routed to the compatible backend.
- Under the same pinned session check the two actual tables are InnoDB. Check row format, instant row-version headroom, column and row-size limits, and absence of an instant-incompatible index or table attribute. For example, inspect `ROW_FORMAT, TOTAL_ROW_VERSIONS` in `information_schema.INNODB_TABLES` for the two exact `DATABASE()/table` names, and `INDEX_TYPE` in `information_schema.STATISTICS` for those two tables. The exact SQL must fail if instant is unavailable. [MySQL INSTANT eligibility](https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-operations.html)

## 2. Capture and verify the online backup

1. Reuse the runbook’s private target profile, Docker context, socket, ACL-restricted backup directory, root prompt, and seven-row allowlist. Keep an operator socket connected without auto-reconnect. Acquire the existing Phase 2 advisory lock and verify its owner. Set `SET SESSION lock_wait_timeout=2;` and acquire `LOCK INSTANCE FOR BACKUP;` in that same socket. This requires the existing administrator to have `BACKUP_ADMIN`. Restrict competing migrations and ledger updates operationally as well. Fail closed if either lock or exclusion cannot be established. [MySQL instance backup lock](https://dev.mysql.com/doc/refman/8.4/en/lock-instance-for-backup.html)
2. In the existing two-dump commands, retain `--single-transaction --quick --skip-lock-tables --set-gtid-purged=OFF`. Dump the explicit application table names from the verified schema in one invocation and the existing allowlisted ledger rows separately. Add `--skip-comments --order-by-primary --complete-insert --skip-extended-insert` to both captures. Require success and non-empty files, verify source schema and the seven ledger rows still match under both locks, and record both file hashes. Release `UNLOCK INSTANCE` after the capture checks. Keep the migration advisory lock, the prohibition on competing DDL and ledger writes, and check the same identity and ledger again after restore. [MySQL snapshot semantics](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html)
3. Restore both exact files in an attested disposable MySQL 8.4 instance. Verify file hashes before import. Compare full source schema and trigger definitions, definers and creation settings, and exact seven prior ledger records. Re-export data from the restored application tables and allowlisted ledger using the same row options plus `--no-create-info --skip-triggers`. Compare per-table counts and digests of the single-row INSERT statements with the original captures, including empty tables and duplicates. This compares the restored data to the captured transaction snapshot. Later live counts and checksums describe a different point in time. Capture failure, schema mismatch, ledger mismatch or row-digest mismatch blocks deployment.

Example dump arguments using the existing runbook's `$docker`, `$container`, `$db`, `$dump`, password handling and native byte-preserving redirection. `$tables` is the reviewed, sorted application table list from the pinned preflight. `$allow` is the existing seven-key predicate.

```powershell
$rowOptions = @('--skip-comments','--order-by-primary','--complete-insert','--skip-extended-insert')
& $docker --context desktop-linux exec -e MYSQL_PWD $container mysqldump @dump @rowOptions --routines --events --triggers $db @tables > $app
# Confirm exit status and nonempty output before starting the second dump.
& $docker --context desktop-linux exec -e MYSQL_PWD $container mysqldump @dump @rowOptions --skip-triggers "--where=$allow" $db _enterflow_phase2_extension_history > $ledger
# Confirm exit status and nonempty output, then record both hashes in private.
Get-FileHash -LiteralPath $app,$ledger -Algorithm SHA256
```

## 3. Apply once and recover forward if needed

Print the two exact additions with the mandatory execution algorithm. The file and ledger SHA-256 remain unchanged. Retain the emitted SQL alongside the private deployment evidence.

```powershell
node --input-type=module -e "import {instant010Statements} from './database/preflight-010-socket.mjs'; for (const sql of await instant010Statements()) console.log(sql+';')"
```

With the verified restore, approved deployment, and current ledger/schema attestation, use the existing same-session marker and postflight checks. Keep `SET SESSION lock_wait_timeout=2` and autocommit for the durable marker. Insert `applying` before the first ALTER. Check identity and lock before each statement, inspect warnings immediately afterward, and verify exact metadata after each statement. Use only the printed `ALGORITHM=INSTANT` statements. If either fails or cannot acquire the lock, stop. Keep the marker, and release the advisory lock after recording the outcome.

For partial or uncertain execution, inspect the exact 010 marker and five columns. Confirm the live transaction data remains accessible and keep the running legacy backend. A separately approved forward reconciliation runs only the missing pinned ALTER after validating the existing additions, prior ledger, checksum, and empty/matching step. Mark applied only after all five definitions and prior ledger entries match. **Never overwrite production with the online snapshot**. Doing so would discard commits made after capture. Any separate disaster cutover requires a trustworthy snapshot-to-binlog position, contiguous retained logs, and replay verified in isolation. The instant procedure uses forward reconciliation and leaves committed application writes in place. [MySQL point-in-time recovery requirements](https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery-binlog.html)

## Registration cutover and Git review

Keep `REGISTRATION_STRUCTURED_REQUIRED` unset during compatibility testing. Set it to `1` on all registration backends after deployment of all five columns and verification of the new frontend and the approval routes. This gate applies to new submissions. Include a legacy pending application in rollout acceptance.

The live remote tip matched the three reviewed commits ending in `77796ff6`. The four files also edited locally have separate hunks. In `reads.js`, retain the local shipment destination and incoming payment projections. In `clientPortal.ts`, retain address types and incoming invoice fields. In `ClientPortal.tsx`, retain Company Settings and incoming orders, reorder and accounting changes. In `portalPresentation.test.mjs`, retain both profile and payment assertions.

The focused synthetic MySQL 8.4.13 run used the pinned image, repository bootstrap, limited AUTH extensions and exact Migration 010 SQL. Verified fresh TLS handshakes succeeded with the disposable server's TLS session cache disabled. The incoming `8df00bbb` pool change requires verification when integrated. Login throttling combines the existing IP limit and a per-account limit shared across aliases within each API process.

Before requesting apply approval, record the actual running revisions and approval routes, confirm current eligibility and backup freshness, and record the DBA's recovery decision. Point-in-time recovery remains unverified.

## Final read-only readiness evidence on December 8, 2026

- The integrated application pool verified three distinct physical TLS connections to the pinned shared MySQL 8.4.13 instance. Each supplied its peer certificate on a fresh handshake. A subsequent checkout reused a checked physical connection and passed the same identity check.
- The revised shared preflight verified the 010 checksum, the applied 009 prerequisite, all seven allowlisted ledger entries, absence of the 010 marker and all five additions, and advisory lock ownership and release. Both tables are unpartitioned InnoDB Dynamic tables with no FULLTEXT index, 16 KiB pages and one instant row version each. The estimated inline sizes including the additions were 4,132 bytes for applications and 4,802 for clients, accounting for Dynamic overflow storage. The exact `ALGORITHM=INSTANT` clauses remain mandatory at apply time.
- The backup manifest records the same binlog file and position immediately before and after capture. It does not tie that position to the read view's creation or establish which in-flight commits were visible to it. The current ordered file inventory from capture through the observed tip is contiguous. There were nine retained files, ROW logging, 30-day expiry, and durable commit settings. Inventory does not establish event completeness or a replay result.
- A new synthetic rehearsal on attested disposable MySQL 8.4.13 verified the proposed capture method. The dump recorded an exact anchor with 83 synthetic commits during capture. Restoring and replaying to the selected transaction boundary reproduced every expected row once and excluded a deliberately later commit. The client tool came from Oracle's signature-verified 8.4.13 RPM. The disposable container and network were removed. This evidence applies to the method and the synthetic records. The earlier shared backup still lacks a verified anchor.
- The supplied teammate evidence identifies checked-out commit `77796ff6` and a disposable rehearsal. At that commit, approval reads the legacy application fields and writes no structured address or Industry. A live instance running that code must be excluded from approval before structured registration opens. Checkout evidence cannot identify every serving instance or route.

### Anchored shared recovery verified on December 8, 2026

The DBA selected anchored recovery. The shared application dump ran with `--single-transaction --source-data=2 --init-command=SET SESSION lock_wait_timeout=2` using the existing advisory and native backup locks. MySQL recorded a single exact commented snapshot coordinate. The separate ledger capture used the existing seven-key filter. The two-second setting bounded lock waits on the dump connection and the operator session. Application processes stayed running.

Both snapshot files restored on attested disposable MySQL 8.4.13. The restore matched the schema, 47 triggers, seven allowlisted ledger rows, and row digests across 45 application tables. The bounded 554-byte interval contained one committed application transaction and one row event on an allowlisted table. Oracle's signature-verified MySQL 8.4.13 tool checked event checksums and replayed that interval into the isolated restore. Post-replay schema, trigger metadata, and the allowlisted ledger matched again. The original and replay artifacts passed independent SHA-256 and ACL checks. The disposable resources were removed.

The private set is `phase2-010-online-20261208T024121Z-da9102b9ff4c4170b11499a2b9e5d4af` under the approved local backup root. Recovery verification covers the recorded transaction endpoint. Keep continuous logs and verify a later endpoint if needed. Production cutover was outside this rehearsal.

### DBA recovery decision

The existing verified restore supports recovery to its captured snapshot. For partial 010 DDL, keep the live instance and committed writes. After verifying the exact `applying` marker and both column sets, reconcile only the missing ALTER with separate approval. This follows the existing rehearsal.

If point-in-time recovery is a deployment requirement, approve a new capture with an atomic snapshot coordinate. With the existing advisory and backup locks and the existing allowlisted application table list, the operator can add `--source-data=2` to the application dump's existing `--single-transaction` command. MySQL uses a brief global read lock to record the coordinate, which can queue writers. This requires a separately approved window or an approved backup source that can supply an exact coordinate without blocking the active primary. Leave the seven-key ledger dump separate under the existing ledger exclusion. Verify the commented coordinates, both hashes, and an isolated restore. Record a complete transaction-boundary endpoint, keep a contiguous verified log range, and have the DBA approve scoping the replay so protected migration data is excluded. Replay only on the isolated restore and verify concurrent committed changes once each before considering cutover. [MySQL exact dump coordinates](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html#option_mysqldump_source-data) · [MySQL point-in-time recovery](https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery-binlog.html)

### Operator commands after separate approval

Use the existing private socket profile, PowerShell and operator password prompt. This block checks and prints the reviewed SQL before opening a non-reconnecting socket.

```powershell
$env:ENTERFLOW_009_SOCKET_TARGET_FILE = Join-Path $env:LOCALAPPDATA 'EnterFlow/Phase2-Stephanie/migration010-socket-profile.json'
node .\database\preflight-010-socket.mjs
if ($LASTEXITCODE -ne 0) { throw 'Stop: 010 preflight failed' }
$docker = if ($env:DOCKER_EXE) { $env:DOCKER_EXE } else { 'docker' }
$container = node --input-type=module -e "import {loadApproved009Target} from './database/migration-009-contract.mjs'; console.log((await loadApproved009Target('socket',process.env.ENTERFLOW_009_SOCKET_TARGET_FILE)).containerId)"
if ($LASTEXITCODE -ne 0 -or $container -notmatch '^[0-9a-f]{64}$') { throw 'Stop: unverified socket target' }
node --input-type=module -e "import {instant010Statements} from './database/preflight-010-socket.mjs'; for (const s of await instant010Statements()) console.log(s+';')"
if ($LASTEXITCODE -ne 0) { throw 'Stop: exact INSTANT SQL unavailable' }
& $docker --context desktop-linux exec -it $container mysql --no-defaults --no-login-paths --protocol=socket --user=root --password --skip-reconnect --default-character-set=utf8mb4 enterflow_phase2_db
```

Use the [shared runbook's same-session identity, lock ownership, allowlist and durable marker commands](MIGRATION_010_SHARED_RUNBOOK.md#apply-in-one-socket-after-verified-restore-and-explicit-deployment-approval), substituting the online session settings:

```sql
SET SESSION time_zone='+00:00', autocommit=1, lock_wait_timeout=2;
```

After creating the acknowledged `applying` marker, execute the printed SQL one ALTER at a time. Inspect warnings and exact column metadata after each one. Complete the [runbook's guarded postflight and release](MIGRATION_010_SHARED_RUNBOOK.md#verify-and-finalize). With active writers, use the accepted snapshot and write-window evidence. Live row counts may move. If a lock fails or the result is uncertain, stop and leave the marker for reconciliation.

Before opening the new form, verify that every Admin approval path, including direct teammate access, uses the compatible build for `POST /api/client-applications/:id/approve`. Keep the candidate frontend and its registration endpoint private until those approval paths are safe. An unset flag permits legacy submissions and still accepts structured submissions, so the flag does not isolate the candidate. Confirm `POST /api/auth/register` reaches only cutover-ready instances and verify the structured frontend build. Then use the staged build's approved Phase 2 runtime environment on each freshly launched registration instance:

```powershell
$env:REGISTRATION_STRUCTURED_REQUIRED = '1'
npm run server
```

Verify each instance's build or artifact hash, health and route before exposing the form. Scope acceptance to protected read-only checks until separate approval authorizes a shared test registration. Exact router commands depend on the serving topology and must be supplied by its operator.

### Coordinated approval routing

1. Keep the candidate frontend and public registration endpoint closed while the old Admin paths are reachable. Record every approval origin, including teammate browsers that connect directly to a local backend. A Git checkout or a healthy process alone does not establish its serving build.
2. Pick the updated Admin portal and validate its build identifier against the approved integrated artifact. Give it one trusted origin for authentication, session cookies, review and approval. Route `/api/client-applications` and descendants, including `POST /api/client-applications/:id/approve`, to this backend only. Preserve the existing session and same-origin authorization checks. Leave unrelated teammate workflows available.
3. At each legacy ingress or local entry point, deny the complete `/api/client-applications` route family, including case and trailing-slash variants, or replace the running backend with the verified build. A deny at a shared proxy alone cannot isolate a directly reachable legacy process. Validate the allow and deny route matrix at each entry point. If any path cannot be verified, keep public structured registration closed.
4. Once the five columns and applied marker are confirmed, publish the candidate form and enable `REGISTRATION_STRUCTURED_REQUIRED=1` on the verified registration backend. Keep the single approval route until all other paths are upgraded and verified. If the updated path becomes unavailable, close the new form and keep its pending applications on the compatible review path. Preserve legacy approvals through the updated handler.

#### Final cutover handoff

The updated backend returned ready on a private loopback listener against the deployed schema. It denied unauthenticated Admin review and resolved the deployed pending application and company profile projections through the guarded pool. Chromium submitted all five address components and Industry to the intercepted registration endpoint. The updated strict validator accepted that payload and preserved ZIP `0123`. No shared registration, approval, or session write was part of this verification.

On the chosen same-origin ingress, direct `POST /api/auth/register` and the complete `/api/client-applications` family to the verified backend. Keep authentication for that origin on the same backend and preserve its session and Origin checks. At each legacy ingress or directly reachable teammate service, deny those two route scopes before forwarding, or verify an upgrade to the approved build. Approval isolation includes review reads and reject/approve writes. Check case and trailing-slash variants and verify that an edge denial never reaches a legacy handler. An unauthenticated `401` alone proves only authentication. Leave other routes and active teammate workflows in place. An unverified direct origin blocks activation.

The legacy correction guard still matches the one recorded account. The operator needs the five privately owner-confirmed values and separate repair approval. Build the revision-checked patch only after reading the then-current Admin revision. See the [account correction procedure](CLIENT_ADDRESS_MIGRATION_010.md#one-existing-account-correction-proposal).

#### Proposed Git commits

1. **Record the applied Migration 010 contract.** Include only `database/migrations/010_client_address_components.sql` with its approved checksum and `database/preflight-010-socket.mjs`.
2. **Preserve structured registration and approval across client workflows.** Include the remaining runtime and focused tests together so the SQL mapping, frontend types, authentication policy, launcher compatibility and test support stay aligned. Include the shared editors, both lazily loaded geographic reference datasets with attribution, and the disposable Chromium persistence suite. Review the local hunks in `backend/src/phase2/reads.js`, `src/app/api/clientPortal.ts`, `src/app/components/ClientPortal.tsx`, and `src/app/components/client/portalPresentation.test.mjs` against the integrated HEAD. The teammate commits already exist in the branch history.
3. If operational documentation is published, prepare a separate sanitized commit after review. Keep the six working rollout reports, the four existing private exclusions, backups, account references, generated `dist/` output, and `.vite` artifacts local. Confirm the upstream tip and inspect exact staged paths and hunks after commit approval. Obtain explicit push approval separately.
