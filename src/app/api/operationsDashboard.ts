import { api } from './client';

export interface OperationsIssue {
  id: string;
  description: string;
  record: string;
  department: 'Sales' | 'Production' | 'Inventory' | 'Waybill' | 'Logistics';
  status: string;
  route: string;
  occurredAt?: string;
}

export interface OperationsDashboardData {
  metrics: {
    activeOrders: number;
    productionJobs: number;
    inventoryAlerts: number;
    activeDeliveries: number;
  };
  inventory: {
    confirmedItems: number;
    unverifiedItems: number;
    complete: boolean;
    finishedGoodsThresholdsIncluded: boolean;
  };
  issues: {
    open: OperationsIssue[];
    resolved: OperationsIssue[];
    openComplete: boolean;
    resolvedComplete: boolean;
  };
}

const count = (value: unknown) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0;

const validIssue = (item: OperationsIssue) =>
  item &&
  typeof item.id === 'string' &&
  typeof item.description === 'string' &&
  typeof item.record === 'string' &&
  typeof item.status === 'string' &&
  ['Sales','Production','Inventory','Waybill','Logistics']
    .includes(item.department) &&
  ['sales','production','inventory','inventory-finished','waybill','logistics']
    .includes(item.route) &&
  (item.occurredAt === undefined ||
    typeof item.occurredAt === 'string' &&
    Number.isFinite(Date.parse(item.occurredAt)));

const validIssues = (items: OperationsIssue[]) =>
  Array.isArray(items) &&
  items.every(validIssue) &&
  new Set(items.map(item => item.id)).size === items.length;

export async function getOperationsDashboard(
  signal?: AbortSignal
): Promise<OperationsDashboardData> {
  const result = await api<OperationsDashboardData>(
    '/api/phase2/operations/dashboard',
    { signal }
  );

  if (
    !result?.metrics ||
    ![
      result.metrics.activeOrders,
      result.metrics.productionJobs,
      result.metrics.inventoryAlerts,
      result.metrics.activeDeliveries
    ].every(count) ||
    !result.inventory ||
    !count(result.inventory.confirmedItems) ||
    !count(result.inventory.unverifiedItems) ||
    typeof result.inventory.complete !== 'boolean' ||
    typeof result.inventory.finishedGoodsThresholdsIncluded !== 'boolean' ||
    result.metrics.inventoryAlerts !== result.inventory.confirmedItems ||
    !result.issues ||
    !validIssues(result.issues.open) ||
    !validIssues(result.issues.resolved) ||
    typeof result.issues.openComplete !== 'boolean' ||
    typeof result.issues.resolvedComplete !== 'boolean'
  ) {
    throw new Error('Invalid Operations dashboard response.');
  }

  return result;
}