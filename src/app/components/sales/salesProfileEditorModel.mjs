export const profileFields = Object.freeze([
  "industry",
  "addressLine1",
  "addressLine2",
  "cityProvince",
  "postalCode"
]);

export function profileDraft(profile) {
  return Object.fromEntries(
    profileFields.map(field => [field, profile[field] ?? ""])
  );
}

export function profileChanges(profile, draft) {
  const changes = {};

  for (const field of profileFields) {
    if (draft[field] === (profile[field] ?? "")) continue;
    const value = draft[field].trim() || null;
    const original = profile[field] ?? null;

    if (value !== original) {
      changes[field] = value;
    }
  }

  return changes;
}

export function confirmedProfileUpdate(original, changes, result) {
  return Boolean(
    result &&
    result.id === original.id &&
    typeof result.profileRevision === "string" &&
    /^[a-f0-9]{64}$/.test(result.profileRevision) &&
    profileFields.every(field =>
      Object.hasOwn(result, field) &&
      result[field] === (
        Object.hasOwn(changes, field)
          ? changes[field]
          : original[field] ?? null
      )
    )
  );
}