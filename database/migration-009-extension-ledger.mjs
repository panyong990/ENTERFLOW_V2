// Restricted read helper. Caller must independently verify target, schema,
// privileges and hold the deployment lock before using the result for a write.
// No deployment entry point is provided here.
import { phase2Part1Files, phase2History } from './migration-phase2.mjs';
import { migration009Filename } from './migration-009-contract.mjs';
import { verify009ExtensionState } from './migration-009-extension-state.mjs';

export async function inspect009AllowlistedLedger(db, schema, { includeRows = false } = {}) {
  const [[count]]=await db.query(`SELECT COUNT(*) AS total FROM \`${phase2History}\``);
  const total=Number(count?.total);
  if (!Number.isSafeInteger(total) || total < 0) throw Error('Invalid ledger aggregate');
  const rows=[];
  for(const file of [...phase2Part1Files.map(([name])=>name),migration009Filename]) {
    const [found]=await db.execute(`SELECT file,checksum,state,started_at,applied_at,error_code FROM \`${phase2History}\` WHERE file=?`,[file]);
    if(found.length>1) throw Error('Ledger key is not unique');
    rows.push(found[0] ?? null);
  }
  const record009=rows.pop();
  const state=verify009ExtensionState({extensionRows:rows,record009,schema,aggregateCount:total});
  return {state,total,...(includeRows ? {extensionRows:rows} : {})};
}
