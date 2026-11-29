import { notifyRole, requireThat } from './core.js';

const events = Object.freeze({
  stage_completed: {
    roles:['owner','operations','production'],
    title:'Manufacturing stage completed'
  },
  all_stages_completed: {
    roles:['owner','operations','production'],
    title:'All manufacturing stages completed'
  },
  job_order_completed: {
    roles:['owner','operations','warehouse'],
    title:'Completed JO ready for Warehouse'
  },
  stage_reverted: {
    roles:['owner','operations'],
    title:'Production stage reverted'
  },
  shortage_reported: {
    roles:['warehouse'],
    title:'Production material shortage reported'
  },
  shortages_resolved: {
    roles:['warehouse','production'],
    title:'Production material shortages resolved'
  }
});

export async function notifyProductionEvent(c,event,message) {
  requireThat(Object.hasOwn(events,event));

  requireThat(
    typeof message === 'string' &&
    message.trim().length > 0 &&
    message.length <= 500
  );

  const policy = events[event];

  // Use the same connection and transaction as the business action.
  // Recipient identities are resolved on the server.
  for (const role of policy.roles) {
    await notifyRole(c,role,policy.title,message,'production');
  }
}