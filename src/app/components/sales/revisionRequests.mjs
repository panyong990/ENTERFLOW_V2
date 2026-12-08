// Summary and detail describe the same request. Identity, never its text or
// display reference, reconciles them; authoritative detail wins.
export function reconcileRevisionRequests(summary = [], detail = []) {
  const rows = new Map();
  for (const row of [...summary, ...detail]) {
    if (!row || typeof row.id !== 'string' || !/^[1-9]\d*$/.test(row.id)) continue;
    rows.set(row.id, { ...rows.get(row.id), ...row, reason: row.reason ?? row.note ?? rows.get(row.id)?.reason });
  }
  return [...rows.values()];
}
