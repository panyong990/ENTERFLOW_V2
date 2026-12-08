# Migration 010 shared deployment

The original read-only preflight passed on the pinned MySQL 8.4.13 socket, including the applied 009 schema and allowlisted extension ledger. The subsequent metadata check also confirmed that pending Industry was absent. Rerun the revised preflight before any authorized shared apply. The DBA-approved SQL SHA-256 is `cd7c135e204ded0949cbae0f203f23230c7cc4f4cc5aa905b1930c1ed53a64f7`. The two statements add five nullable columns and contain no data, index, or trigger changes.

The commands below are for the authorized DBA during a separately approved maintenance window. Pause application writers and migration operators through verification and resume them after the postflight. Reuse the existing private approved socket target profile. The Migration 009 entry point is specific to 009. The 010 preflight reuses its read-only verifier, target pin, transport, and lock. The 010 apply sequence below uses one persistent operator socket.

## Online backup assessment and maintenance checklist

For the separately reviewed alternative that keeps writers active, see the [online deployment candidate and disposable evidence](MIGRATION_010_ONLINE_PLAN.md).

The application dump uses `mysqldump --single-transaction`, which gives one consistent InnoDB snapshot while DML continues if concurrent DDL is excluded. The ledger dump is a second session with its own snapshot. The accepted procedure compares source counts and checksums across capture and compares the restored contents to that evidence. Active writes can invalidate those comparisons, and `CHECKSUM TABLE ... EXTENDED` takes InnoDB read locks. The complete verified procedure therefore still requires the write pause. [MySQL dump snapshot rules](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html), [MySQL checksum locking](https://dev.mysql.com/doc/refman/8.4/en/checksum-table.html).

1. Before the window, have the pinned target, exact SQL/hash, private backup directory, and existing disposable restore setup ready. Coordinate a single writer pause and obtain separate deployment approval before any apply step.
2. In the approved window, confirm the pause, rerun preflight, capture the two dumps, and verify their hashes and isolated restore against the paused source. The 010 restore expects the applied-009 schema and seven allowlisted rows. The historical 009 restore command assumes a pre-009 schema and six rows.
3. With approval and passing restore evidence, keep writers paused, apply once under the existing lock, and compare schema, ledger, and record evidence. Release the lock and resume writers after postflight.

## Preflight and private backup

Run in PowerShell 7.4 or newer from the repository. Set `ENTERFLOW_009_SOCKET_TARGET_FILE` to the existing private absolute socket-profile path. The command prompts for the existing MySQL administrator password.

```powershell
if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'PowerShell 7.4 or newer is required' }
node .\database\preflight-010-socket.mjs
if ($LASTEXITCODE -ne 0) { throw 'Stop: 010 preflight failed' }

$docker = if ($env:DOCKER_EXE) { $env:DOCKER_EXE } else { 'docker' }
$container = node --input-type=module -e "import {loadApproved009Target} from './database/migration-009-contract.mjs'; console.log((await loadApproved009Target('socket',process.env.ENTERFLOW_009_SOCKET_TARGET_FILE)).containerId)"
if ($LASTEXITCODE -ne 0 -or $container -notmatch '^[0-9a-f]{64}$') { throw 'Stop: unverified socket target' }
$db = 'enterflow_phase2_db'
$backupDir = (Resolve-Path -LiteralPath (Read-Host 'Existing ACL-restricted backup directory outside the repository')).Path
$repo = (Resolve-Path -LiteralPath '.').Path.TrimEnd('\')
if ($backupDir -eq $repo -or $backupDir.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Use a private backup directory outside the repository'
}
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + [guid]::NewGuid().ToString('N')
$app = Join-Path $backupDir "phase2-010-$stamp-app.sql"
$ledger = Join-Path $backupDir "phase2-010-$stamp-extension.sql"
$allow = "file IN ('001_auth_sessions.sql','002_client_registration.sql','003_username_support.sql','004_client_requests.sql','005_proof_of_payment.sql','006_request_target_history.sql','009_client_registration_profile.sql')"
$dump = @('--no-defaults','--no-login-paths','--protocol=socket','--user=root','--single-transaction','--quick','--skip-lock-tables','--skip-add-locks','--skip-add-drop-table','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob','--default-character-set=utf8mb4')
if (Test-Path Env:MYSQL_PWD) { throw 'Clear the ambient MYSQL_PWD before backup' }
$secure = Read-Host 'Existing MySQL root@localhost password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:MYSQL_PWD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  & $docker --context desktop-linux exec -e MYSQL_PWD $container mysqldump @dump --routines --events --triggers "--ignore-table=$db._enterflow_phase2_extension_history" "--ignore-table=$db._enterflow_migration_history" "--ignore-table=$db.schema_migrations" $db > $app
  if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $app).Length -eq 0) { throw 'Invalid application dump' }
  & $docker --context desktop-linux exec -e MYSQL_PWD $container mysqldump @dump --skip-triggers "--where=$allow" $db _enterflow_phase2_extension_history > $ledger
  if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $ledger).Length -eq 0) { throw 'Invalid extension ledger dump' }
} finally {
  Remove-Item -LiteralPath Env:MYSQL_PWD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secure.Dispose()
}
Get-FileHash -LiteralPath $app,$ledger -Algorithm SHA256
```

Record both hashes and confirm restricted ACLs. Restore both files into a separately authorized, attested disposable MySQL 8.4.13 instance using the existing two-dump procedure. Compare schema metadata, table and trigger counts, per-table record checksums, and the seven allowlisted entries with the paused source. Use row counts and record checksums for unaltered application tables, including those holding historical destinations. For the ALTER scope, generate and retain the two read-only statements below before apply. Compare their ordered digest outputs before and after apply using the **same statements**. Capture only evidence needed for comparison and keep dumps, manifests, and record details private.

```sql
SET SESSION group_concat_max_len=16384;
SELECT CONCAT('SELECT SHA2(JSON_ARRAY(',
       GROUP_CONCAT(CONCAT(CHAR(96), COLUMN_NAME, CHAR(96)) ORDER BY ORDINAL_POSITION SEPARATOR ','),
       '),256) AS row_digest FROM ', TABLE_NAME, ' ORDER BY ',
       CASE TABLE_NAME WHEN 'client' THEN 'client_id' ELSE 'application_id' END, ';') AS preservation_query
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('client','client_applications')
GROUP BY TABLE_NAME ORDER BY TABLE_NAME;
```

## Apply in one socket after verified restore and explicit deployment approval

```powershell
node .\database\preflight-010-socket.mjs
if ($LASTEXITCODE -ne 0) { throw 'Stop: 010 preflight failed' }
$sql = '.\database\migrations\010_client_address_components.sql'
if ((Get-FileHash -LiteralPath $sql -Algorithm SHA256).Hash -ne 'CD7C135E204DED0949CBAE0F203F23230C7CC4F4CC5AA905B1930C1ED53A64F7') {
  throw 'Stop: 010 checksum mismatch'
}
node --input-type=module -e "import {instant010Statements} from './database/preflight-010-socket.mjs'; for (const sql of await instant010Statements()) console.log(sql+';')"
if ($LASTEXITCODE -ne 0) { throw 'Stop: exact INSTANT SQL could not be verified' }
& $docker --context desktop-linux exec -it $container mysql --no-defaults --no-login-paths --protocol=socket --user=root --password --skip-reconnect --default-character-set=utf8mb4 $db
```

Execute the sections below individually. Compare the identity with the private socket pin. Stop on any mismatch, SQL error, warning, unknown commit outcome, or lock loss. Keep the same session throughout.

```sql
SELECT DATABASE(), VERSION(), @@server_uuid, CURRENT_USER(), CONNECTION_ID(),
       @@SESSION.sql_mode, @@SESSION.foreign_key_checks, @@SESSION.unique_checks;
SET SESSION time_zone='+00:00', autocommit=1, lock_wait_timeout=20;
SELECT GET_LOCK('enterflow:phase2:enterflow_phase2_db',0) AS acquired;
SELECT IS_USED_LOCK('enterflow:phase2:enterflow_phase2_db')=CONNECTION_ID() AS owns_lock;
SELECT COUNT(*) AS total FROM _enterflow_phase2_extension_history;
SELECT file,checksum,state,started_at,applied_at,error_code
FROM _enterflow_phase2_extension_history
WHERE file IN ('001_auth_sessions.sql','002_client_registration.sql','003_username_support.sql',
               '004_client_requests.sql','005_proof_of_payment.sql','006_request_target_history.sql',
               '009_client_registration_profile.sql','010_client_address_components.sql')
ORDER BY file;
SELECT COUNT(*) AS additions_present FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE()
AND ((TABLE_NAME='client_applications' AND COLUMN_NAME IN ('address_components','industry'))
  OR (TABLE_NAME='client' AND COLUMN_NAME IN ('province','city_municipality','barangay')));
```

Expect both lock checks to be 1, seven original ledger rows matching the backup, no 010 row, and zero additions. Capture the pre-ALTER evidence under the lock. Confirm the UTC clock follows the last applied ledger timestamp.

```sql
SELECT UTC_TIMESTAMP(3) >= MAX(applied_at) AS timestamp_ok FROM _enterflow_phase2_extension_history
WHERE file IN ('001_auth_sessions.sql','002_client_registration.sql','003_username_support.sql',
               '004_client_requests.sql','005_proof_of_payment.sql','006_request_target_history.sql',
               '009_client_registration_profile.sql');
INSERT INTO _enterflow_phase2_extension_history (file,checksum,state,started_at)
SELECT '010_client_address_components.sql','cd7c135e204ded0949cbae0f203f23230c7cc4f4cc5aa905b1930c1ed53a64f7','applying',UTC_TIMESTAMP(3)
WHERE DATABASE()='enterflow_phase2_db' AND CURRENT_USER()='root@localhost'
  AND IS_USED_LOCK('enterflow:phase2:enterflow_phase2_db')=CONNECTION_ID();
SELECT ROW_COUNT() AS affected, @@warning_count AS warnings;
```

Expect one affected row and zero warnings. Before each ALTER, recheck lock ownership with the query above. Paste the two checksum-verified `ALGORITHM=INSTANT` statements displayed by PowerShell, one at a time. Check `SHOW WARNINGS;` immediately after each ALTER. The `applying` marker and each ALTER commit independently. If interrupted, retain the marker and reconcile the schema and ledger with the DBA before another attempt.

## Verify and finalize

```sql
SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,COLLATION_NAME
FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
AND ((TABLE_NAME='client_applications' AND COLUMN_NAME IN ('address_components','industry'))
  OR (TABLE_NAME='client' AND COLUMN_NAME IN ('province','city_municipality','barangay')));
SELECT COUNT(*) AS populated FROM client_applications WHERE address_components IS NOT NULL OR industry IS NOT NULL;
SELECT COUNT(*) AS populated FROM client
WHERE province IS NOT NULL OR city_municipality IS NOT NULL OR barangay IS NOT NULL;
SELECT file,checksum,state,started_at,applied_at,error_code FROM _enterflow_phase2_extension_history
WHERE file IN ('001_auth_sessions.sql','002_client_registration.sql','003_username_support.sql',
               '004_client_requests.sql','005_proof_of_payment.sql','006_request_target_history.sql',
               '009_client_registration_profile.sql','010_client_address_components.sql')
ORDER BY file;
```

Expect the application JSON and `varchar(120)` Industry columns and the three client `varchar(255)` columns. All five must be nullable with NULL defaults. The text collation must be `utf8mb4_unicode_ci`, and both populated counts must be zero before the new registration form opens. Compare the before/after evidence described above. The existing ledger rows must match and the 010 marker must still be applying with NULL `applied_at` and `error_code`. Verify matching session identity and the advisory lock again, then execute the guarded marker update.

```sql
UPDATE _enterflow_phase2_extension_history SET state='applied',applied_at=UTC_TIMESTAMP(3)
WHERE file='010_client_address_components.sql'
  AND checksum='cd7c135e204ded0949cbae0f203f23230c7cc4f4cc5aa905b1930c1ed53a64f7'
  AND state='applying' AND applied_at IS NULL AND error_code IS NULL
  AND started_at <= UTC_TIMESTAMP(3)
  AND IS_USED_LOCK('enterflow:phase2:enterflow_phase2_db')=CONNECTION_ID();
SELECT ROW_COUNT() AS affected, @@warning_count AS warnings;
SELECT file,checksum,state,started_at,applied_at,error_code FROM _enterflow_phase2_extension_history
WHERE file='010_client_address_components.sql';
SELECT RELEASE_LOCK('enterflow:phase2:enterflow_phase2_db') AS released;
```

Expect one affected row, zero warnings, the exact applied marker with ordered timestamps, and lock release 1. Record the reviewed evidence before resuming writers. This preparation generated no shared backup, data repair, ledger write, or DDL. Migration 007 was untouched and Migration 009 remained unchanged.
