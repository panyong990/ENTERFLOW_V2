export const allowedFor = {
  /* Owner sees high-level dashboards, client management, and a read-only workforce directory. */
  owner: ["analytics", "clients", "users", "notifications", "settings"],
  /* Operations Manager: full operational access — analytics and user management are owner-only */
  operations: ["dashboard", "sales", "production", "inventory", "waybill", "logistics", "notifications"],
  sales: ["dashboard", "sales", "clients", "notifications"],
  accounting: ["dashboard", "sales", "delivery-receipts", "accounting", "notifications"],
  production: ["dashboard", "production", "notifications"],
  /* Warehouse: dashboard, inventory, waybill scanner, and waybill history */
  warehouse: ["dashboard", "inventory", "waybill", "waybill-history", "notifications"],
  /* Logistics: dispatch tracking only; Waybill scanning is Warehouse-only */
  logistics: ["dashboard", "logistics", "notifications"],
  admin: ["dashboard", "clients", "employee-management", "roles"],
};

export const landingFor = {
  owner: "analytics",
  operations: "dashboard",
  sales: "dashboard",
  accounting: "dashboard",
  production: "dashboard",
  warehouse: "inventory",
  logistics: "dashboard",
  admin: "dashboard",
  client: "client",
};

// Client has a separate authenticated portal rather than an employee sidebar.
export function frontendModulesForRole(role) {
  if (role === "client") return [landingFor.client];
  return allowedFor[role] ? [...allowedFor[role]] : null;
}

export function roleConfigurationWarnings(roles, serverWarnings = []) {
  const warnings = Array.isArray(serverWarnings) ? [...serverWarnings] : [];
  if (!Array.isArray(roles)) return [...new Set([...warnings, "Backend role metadata is unavailable."])];

  const expectedCodes = [...Object.keys(allowedFor), "client"];
  const seen = new Set();
  for (const row of roles) {
    if (!row || typeof row.code !== "string") {
      warnings.push("Backend returned a role without a role code.");
      continue;
    }
    if (seen.has(row.code)) warnings.push(`Backend returned duplicate role: ${row.code}.`);
    seen.add(row.code);

    if (!frontendModulesForRole(row.code)) warnings.push(`No frontend navigation mapping exists for backend role: ${row.code}.`);
    if (typeof row.label !== "string" || !row.label.trim()) warnings.push(`Backend role identity is missing a label for ${row.code}.`);

    const permissions = row.permissions;
    if (!permissions || typeof permissions !== "object" || Array.isArray(permissions) ||
        Object.values(permissions).some(actions => !Array.isArray(actions) || actions.some(action => typeof action !== "string"))) {
      warnings.push(`Backend permission metadata is invalid for ${row.code}.`);
    }
  }

  for (const code of expectedCodes) {
    if (!seen.has(code) && !warnings.some(message => message.includes(code))) {
      warnings.push(`Frontend role has no backend role identity: ${code}.`);
    }
  }
  return [...new Set(warnings)];
}

export function resolveWorkspaceRoute(role, route) {
  if (role === "operations" && ["clients", "inquiry-rejections", "settings"].includes(route)) return landingFor.operations;
  return role === "owner" && route === "inquiry-rejections" ? landingFor.owner : route;
}

export function isAllowedWorkspaceRoute(role, route) {
  if (route === "production-calendar") return role === "production" || role === "operations";
  if (route === "inventory-finished") return allowedFor[role]?.includes("inventory") ?? false;
  if (route === "logistics-active-jobs") return role === "logistics";
  return allowedFor[role]?.includes(route) ?? false;
}

// Metadata comparison only: workspace routes need not be database modules.
export function hasMatchingDatabaseModules(role, moduleCodes) {
  const routes = allowedFor[role];
  if (!routes) return false;
  // Compare approved workspace routes without modifying either input.
  const expected = [...routes];
  // Preserve the existing database-only Logistics subroute exception.
  const actual = moduleCodes.filter(code => code !== "logistics-active-jobs");
  return expected.sort().join("|") === actual.sort().join("|");
}
