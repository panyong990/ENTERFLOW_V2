export const ACTIVE_DETAIL_MAX_AGE = 60_000;
export const ARCHIVED_DETAIL_MAX_AGE = 300_000;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map(
        key => [key, canonical(value[key])]
      )
    );
  }

  return value;
}

export function pipelineRowSignature(row) {
  return JSON.stringify(canonical(row));
}

export function isArchivedPipelineRow(row) {
  return Boolean(
    row.archived ||
    row.archivedAt ||
    ["archived", "cancelled", "rejected"].includes(
      row.status ?? row.stageCode
    )
  );
}

export function shouldRefreshPipelineDetail(
  row,
  cached,
  {
    now = Date.now(),
    failed = false,
    force = false
  } = {}
) {
  if (force || failed || !cached) return true;

  if (cached.signature !== pipelineRowSignature(row)) {
    return true;
  }

  if (!Number.isFinite(cached.fetchedAt)) return true;

  const age = now - cached.fetchedAt;

  if (age < 0) return true;

  const limit = isArchivedPipelineRow(row)
    ? ARCHIVED_DETAIL_MAX_AGE
    : ACTIVE_DETAIL_MAX_AGE;

  return age >= limit;
}

export function selectPipelineRefreshRows(
  rows,
  cache,
  errors = {},
  now = Date.now()
) {
  return rows.filter(row =>
    shouldRefreshPipelineDetail(
      row,
      cache.get(String(row.id)),
      { now, failed: Boolean(errors[row.id]) }
    )
  );
}
