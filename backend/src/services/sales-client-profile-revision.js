import { createHash } from "node:crypto";
import { structuredAddressColumns } from "./company-address-projection.js";
import {
  salesEditableProfileFields
} from "../validation/sales-client-profile.validation.js";

export const profileColumns = Object.freeze({
  industry: "industry",
  addressLine1: "address_line1",
  addressLine2: "address_line2",
  cityProvince: "city_province",
  postalCode: "zip_code",
  ...structuredAddressColumns
});

export function salesProfileRevision(row) {
  const values = [
    String(row.id),
    ...salesEditableProfileFields.map(field => row[field] ?? null)
  ];
  const components = Object.keys(structuredAddressColumns).map(field => row[field] ?? null);
  if (components.some(value => value !== null)) values.push(...components);

  return createHash("sha256")
    .update(JSON.stringify(values))
    .digest("hex");
}

export function planSalesProfileChanges(current, input) {
  if (salesProfileRevision(current) !== input.revision) {
    return null;
  }

  const fields = Object.keys(input.changes);

  if (fields.some(field => !Object.hasOwn(profileColumns, field))) {
    throw new Error("Unexpected profile field.");
  }

  const changes = Object.fromEntries(
    fields
      .filter(field => (current[field] ?? null) !== input.changes[field])
      .map(field => [field, input.changes[field]])
  );

  return {
    fields: Object.keys(changes),
    changes
  };
}
