import { hasPermission } from '../config/permissions.js';
import { id } from '../phase2/core.js';

// Explicitly approved Logistics resources. This is a projection policy, not a
// grant to Production/Orders or a bypass of existing delivery read permissions.
export function canReadLogisticsSummary(actor, resource, permissionChecker = hasPermission) {
  return ['logistics-dashboard', 'logistics-active-job-summaries'].includes(resource) &&
    actor?.accountType === 'employee' && actor.roleCode === 'logistics' && id(actor.userId) &&
    permissionChecker(actor.roleCode, 'deliveries', 'read') &&
    permissionChecker(actor.roleCode, 'waybills', 'read');
}
