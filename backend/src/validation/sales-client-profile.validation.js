import {
  validateClientProfileUpdate
} from "./client-profile.validation.js";

export const salesEditableProfileFields = Object.freeze([
  "industry",
  "addressLine1",
  "addressLine2",
  "cityProvince",
  "postalCode"
]);

const permitted = new Set([...salesEditableProfileFields, "addressComponents"]);

const plain = value =>
  value !== null &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const invalid = message => ({
  success: false,
  code: "VALIDATION_ERROR",
  errors: { profile: message }
});

export function validateSalesClientProfileUpdate(input) {
  if (!plain(input)) {
    return invalid("A profile update object is required.");
  }

  const keys = Reflect.ownKeys(input);

  if (
    keys.length !== 2 ||
    !keys.every(key =>
      ["revision", "changes"].includes(key) &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), "value")
    )
  ) {
    return invalid("Provide only revision and changes.");
  }

  if (
    typeof input.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(input.revision)
  ) {
    return invalid("Refresh client details before saving.");
  }

  if (!plain(input.changes)) {
    return invalid("Provide editable company profile fields.");
  }

  const fields = Reflect.ownKeys(input.changes);

  if (
    fields.length === 0 ||
    fields.some(key =>
      !permitted.has(key) ||
      !Object.hasOwn(
        Object.getOwnPropertyDescriptor(input.changes, key),
        "value"
      )
    )
  ) {
    return invalid("One or more fields cannot be changed by Sales.");
  }

  const validated = validateClientProfileUpdate(input.changes);

  if (!validated.success) return validated;

  return {
    success: true,
    data: {
      revision: input.revision,
      changes: validated.data
    }
  };
}
