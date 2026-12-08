# Registration Industry

The shared MySQL 8.4.13 target has `client.industry` as nullable `VARCHAR(120)` with `utf8mb4_unicode_ci` collation and a NULL default. `client_applications` has no Industry field. Company profile editors already read and write the existing client column. Pending review and the approval transaction use the application record, so Industry needs separate storage there. The approved `address_components` JSON remains the five-field address snapshot.

## DBA-approved definition

The undeployed Migration 010 contains this declaration in the same `ALTER TABLE client_applications` statement as the address snapshot. Both additions succeed or fail together. The client-table ALTER continues to add only Province, City / Municipality, and Barangay.

```sql
ADD COLUMN industry VARCHAR(120)
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  NULL DEFAULT NULL
```

The new registration form requires a trimmed Industry no longer than 120 Unicode characters. Older request bodies may omit it, and existing pending applications keep NULL. The normalized value is stored on the pending application, displayed in Admin review, and copied to `client.industry` in the existing approval transaction. The submitted application retains its original Industry if the company later changes its profile.

The revised SQL, exact checksum, pending and applied checks, and INSTANT rehearsal expectations are aligned. Release Industry and structured-address registration only after all approval-capable backends have been updated or their traffic has been routed to the compatible backend. An old approval handler can create a client while omitting new pending fields.

## Focused verification

- The revised migration applied with `ALGORITHM=INSTANT` in disposable MySQL 8.4.13. The Industry browser/API run verified 120- and 121-character Unicode boundaries, missing Industry rejection for structured submissions, pending and approved persistence, and unchanged legacy registration. Admin review and Client Management displayed Industry. Client Settings, Sales, and Owner read current profile Industry. The test also checked all five address values and confirmed later Industry edits leave the original submission intact.
- The online backup, isolated restore, metadata-lock timeout, and forward recovery rehearsal passed with the actual source of teammate commit `77796ff6c44e8f1fbcb85a042c0aa3b8107655aa`. Its archived browser form submitted an older payload after both ALTERs and its backend approved it with NULL Industry. The old backend also read and updated a client while the migration ran. The legacy Vite run emitted an existing CSS import-order warning and completed the browser assertions.
- Reproduce with the existing disposable MySQL harness using `--auth-industry010-and-cleanup` for the current application. For the legacy run, set `AUTH_LEGACY_APP_REVISION` to the full commit and use `--auth-online010-and-cleanup`.

## Read-only target evidence

- The pinned socket and MySQL 8.4.13 identity matched. Both tables use InnoDB Dynamic format with 16 KiB pages, one instant row version each, and no FULLTEXT index. All four existing 010 additions are absent. These are favorable structural checks. The exact revised first ALTER needs disposable verification after approval.
- The existing administrator grants include `BACKUP_ADMIN`, `SELECT`, `SHOW VIEW`, `TRIGGER`, `EVENT`, and `REPLICATION CLIENT`. The server uses row-format binary logs, has a current position and nine retained log files, and reports a 30-day expiration window. `sync_binlog` and `innodb_flush_log_at_trx_commit` are both 1.
- The authorized shared online backup and isolated restore passed on December 8, 2026. Destructive recovery or cutover still requires a verified snapshot-to-binlog anchor and isolated replay of continuous logs. Binary-log availability alone cannot demonstrate that recovery. No shared binary-log event content was read. [Online deployment plan](MIGRATION_010_ONLINE_PLAN.md)
- The database exposed zero revision-tagged application sessions. The health endpoint reports backend readiness and MySQL version without application build identity. The local branch and locally cached remote tracking ref differ by two incoming commits. That observation does not establish either teammate’s running revision. Obtain runtime build or process evidence and review any uncommitted source differences before requesting deployment approval.

## Database Change Report

Reviewed live metadata for `client` and `client_applications`, existing privileges, binary-log configuration and availability, and revision-tag availability. Added the approved nullable pending-application column to the repository migration. Revised SHA-256 `cd7c135e204ded0949cbae0f203f23230c7cc4f4cc5aa905b1930c1ed53a64f7`. The shared backup was read-only. All verification restores, writes, and migration execution ran in disposable MySQL. Migration 007 was untouched and 009 was unchanged. The separate [existing-account correction proposal](CLIENT_ADDRESS_MIGRATION_010.md#one-existing-account-correction-proposal) is gated on confirmed values. Confirmation of actual running teammate software and separate apply authorization remain open.
