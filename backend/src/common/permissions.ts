/**
 * Permission catalogue. Roles are data (seeded), permissions are code constants so that
 * guards can be checked at compile time. Administrators may change role→permission mapping.
 */
export const P = {
  DASHBOARD_VIEW: 'dashboard.view',
  FINANCIALS_VIEW: 'financials.view',
  FINANCIALS_MANAGE: 'financials.manage',
  PAYMENTS_RECORD: 'payments.record',
  ORDERS_READ: 'orders.read',
  ORDERS_UPDATE_STATUS: 'orders.update_status',
  ORDERS_NOTE: 'orders.note',
  CUSTOMERS_READ: 'customers.read',
  CUSTOMERS_NOTE: 'customers.note',
  DRIVERS_READ: 'drivers.read',
  DRIVERS_MANAGE: 'drivers.manage',
  DELIVERIES_ASSIGN: 'deliveries.assign',
  DELIVERIES_OWN: 'deliveries.own', // driver mode: only assigned deliveries
  INVENTORY_READ: 'inventory.read',
  INVENTORY_COSTS_VIEW: 'inventory.costs_view',
  INVENTORY_ADJUST: 'inventory.adjust',
  INVENTORY_APPROVE: 'inventory.approve',
  INVENTORY_RECEIVE: 'inventory.receive',
  PRODUCT_COSTS_MANAGE: 'product_costs.manage',
  EXPENSES_READ: 'expenses.read',
  EXPENSES_MANAGE: 'expenses.manage',
  SUPPLIERS_READ: 'suppliers.read',
  SUPPLIERS_MANAGE: 'suppliers.manage',
  REPORTS_VIEW: 'reports.view',
  REPORTS_EXPORT: 'reports.export',
  USERS_MANAGE: 'users.manage',
  SETTINGS_MANAGE: 'settings.manage',
  SYNC_VIEW: 'sync.view',
  SYNC_MANAGE: 'sync.manage',
  AUDIT_VIEW: 'audit.view',
} as const;

export type PermissionCode = (typeof P)[keyof typeof P];
export const ALL_PERMISSIONS: PermissionCode[] = Object.values(P);

export const ROLE_CODES = ['ADMINISTRATOR', 'MANAGER', 'WAREHOUSE', 'DRIVER'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

/** Default least-privilege mapping used by the seed. */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  ADMINISTRATOR: ALL_PERMISSIONS,
  MANAGER: [
    P.DASHBOARD_VIEW,
    P.FINANCIALS_VIEW,
    P.PAYMENTS_RECORD,
    P.ORDERS_READ,
    P.ORDERS_UPDATE_STATUS,
    P.ORDERS_NOTE,
    P.CUSTOMERS_READ,
    P.CUSTOMERS_NOTE,
    P.DRIVERS_READ,
    P.DRIVERS_MANAGE,
    P.DELIVERIES_ASSIGN,
    P.INVENTORY_READ,
    P.INVENTORY_COSTS_VIEW,
    P.INVENTORY_ADJUST,
    P.INVENTORY_APPROVE,
    P.INVENTORY_RECEIVE,
    P.EXPENSES_READ,
    P.EXPENSES_MANAGE,
    P.SUPPLIERS_READ,
    P.SUPPLIERS_MANAGE,
    P.REPORTS_VIEW,
    P.REPORTS_EXPORT,
    P.SYNC_VIEW,
  ],
  WAREHOUSE: [
    P.ORDERS_READ,
    P.ORDERS_NOTE,
    P.INVENTORY_READ,
    P.INVENTORY_ADJUST,
    P.INVENTORY_RECEIVE,
    P.SUPPLIERS_READ,
  ],
  DRIVER: [P.DELIVERIES_OWN],
};
