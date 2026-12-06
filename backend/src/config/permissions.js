
const PERMISSIONS = Object.freeze({
  admin: {
    clientApplications: ['read', 'approve', 'reject'],
    users: [
      'read',
      'create',
      'update',
      'activate',
      'deactivate',
      'resetPassword',
      'assignRole'
    ],
    clientAccounts: [
      'read',
      'update',
      'activate',
      'deactivate'
    ],
    clients: ['read'],
    inquiries: ['read', 'update'],
    quotations: ['read', 'create', 'update'],
    orders: ['read', 'create', 'update'],
    production: ['read', 'update'],
    inventory: ['read', 'update'],
    deliveries: ['read', 'update'],
    reports: ['read']
  },

  owner: {
    notifications: ['read', 'update'],
    clients: ['read'],
    inquiries: ['read'],
    quotations: ['read'],
    orders: ['read'],
    production: ['read'],
    inventory: ['read'],
    deliveries: ['read'],
    waybills: ['read'],
    deliveryReceipts: ['read'],
    payments: ['read'],
    reports: ['read']
  },

  sales: {
    clients: ['read', 'create', 'update'],
    inquiries: ['read', 'update'],
    quotations: ['read', 'create', 'update', 'approve'],
    invoices: ['read', 'create', 'update'],
    stockRequests: ['read', 'create'],
    orders: ['read', 'create', 'update', 'approve'],
    inventory: ['read'],
    notifications: ['read', 'update']
  },

  production: {
    notifications: ['read', 'update'],
    orders: ['read'],
    production: ['read', 'update'],
    inventory: ['read']
  },

  warehouse: {
    notifications: ['read', 'update'],
    production: ['read'],
    inventory: ['read', 'update'],
    stockRequests: ['read', 'update'],
    deliveries: ['read', 'update'],
    waybills: ['read', 'create', 'update']
  },

  logistics: {
    notifications: ['read', 'update'],
    deliveries: ['read', 'update'],
    waybills: ['read']
  },

  accounting: {
    orders: ['read'],
    invoices: ['read'],
    deliveries: ['read'],
    notifications: ['read', 'update'],
    deliveryReceipts: ['read', 'create', 'update'],
    payments: ['read', 'create', 'update', 'verify'],
    reports: ['read']
  },

  operations: {
    notifications: ['read', 'update'],
    orders: ['read'],
    production: ['read'],
    inventory: ['read'],
    deliveries: ['read'],
    reports: ['read']
  },

  client: {
    signedDeliveryReceipts: ['create'],
    dashboard: ['read'],
    clients: ['read'],
    inquiries: ['read', 'create'],
    quotations: ['read', 'update'],
    orders: ['read'],
    invoices: ['read'],
    notifications: ['read', 'update'],
    payments: ['read', 'create']
  }
});

export function hasPermission(roleCode, resource, action) {
  if (
    typeof roleCode !== 'string' ||
    typeof resource !== 'string' ||
    typeof action !== 'string'
  ) {
    return false;
  }

  const rolePermissions = PERMISSIONS[roleCode];
  const resourcePermissions = rolePermissions?.[resource];

  return Array.isArray(resourcePermissions) &&
    resourcePermissions.includes(action);
}

export function getPermissions(roleCode) {
  const rolePermissions = PERMISSIONS[roleCode];

  if (!rolePermissions) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(rolePermissions).map(([resource, actions]) => [
      resource,
      [...actions]
    ])
  );
}

export { PERMISSIONS };
