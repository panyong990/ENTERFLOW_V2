// Offline schema inspection only. This is not an initializer or an execution guard.
import { createHash } from 'node:crypto';

export function inspectAuthSchema(bytes) {
  const source = Buffer.from(bytes).toString('utf8');
  const tables = [...source.matchAll(/CREATE\s+TABLE\s+`([^`]+)`/gi)].map(match => match[1]);
  const references = [...source.matchAll(/REFERENCES\s+`([^`]+)`/gi)].map(match => match[1]);
  const triggers = [...source.matchAll(/TRIGGER\s+`([^`]+)`\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+`([^`]+)`/gi)].map(match => ({name:match[1],timing:match[2].toUpperCase(),event:match[3].toUpperCase(),table:match[4]}));
  const groups = new Map();
  for (const t of triggers) { const key = `${t.table}:${t.timing}:${t.event}`; groups.set(key, [...(groups.get(key) ?? []),t.name]); }
  return {
    sha256:createHash('sha256').update(bytes).digest('hex'), tables, triggers,
    missingForeignKeys:[...new Set(references.filter(name => !tables.includes(name)))],
    missingTriggerTables:[...new Set(triggers.filter(t => !tables.includes(t.table)).map(t => t.table))],
    multiTriggerGroups:[...groups].filter(([, names]) => names.length > 1),
    definers:[...new Set([...source.matchAll(/DEFINER=(`[^`]+`@`[^`]+`)/gi)].map(match => match[1]))],
    explicitOrder:/\b(?:FOLLOWS|PRECEDES)\b/i.test(source),
    hasDataInsert:/^\s*INSERT\s/mi.test(source),
  };
}

// Compare the administrator-provided ACTION_ORDER export with dump order.
// This never changes definers or executes the schema.
export function verifyTriggerOrder(report, tsv) {
  const lines = String(tsv).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.shift() !== 'EVENT_OBJECT_TABLE\tACTION_TIMING\tEVENT_MANIPULATION\tACTION_ORDER\tTRIGGER_NAME') throw new Error('Unexpected trigger order header');
  const actual = new Map();
  for (const line of lines) {
    const [table,timing,event,order,name,...extra] = line.split('\t');
    if (extra.length || !table || !name || !/^[1-9]\d*$/.test(order)) throw new Error('Invalid trigger order row');
    const key = `${table}:${timing}:${event}`;
    actual.set(key, [...(actual.get(key) ?? []), { order:Number(order), name }]);
  }
  const expected = new Map();
  for (const t of report.triggers) { const key = `${t.table}:${t.timing}:${t.event}`; expected.set(key, [...(expected.get(key) ?? []),t.name]); }
  if (actual.size !== expected.size || lines.length !== report.triggers.length) throw new Error('Trigger order inventory mismatch');
  for (const [key,names] of expected) {
    const rows = actual.get(key)?.sort((a,b) => a.order-b.order);
    if (!rows || rows.length !== names.length || rows.some((row,i) => row.order !== i+1 || row.name !== names[i])) throw new Error('Trigger order mismatch');
  }
  return true;
}
