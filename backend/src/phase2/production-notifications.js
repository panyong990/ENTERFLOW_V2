import { notify, notifyRole, requireThat, rows } from './core.js';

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

export async function notifyProductionEvent(c,event,message,{excludeUserId,excludeRole}={}) {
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
    if(role===excludeRole&&excludeUserId) {
      const recipients=await rows(c,"SELECT CAST(u.user_id AS CHAR) id FROM user_account u JOIN role r ON r.role_id=u.role_id WHERE LOWER(r.role_name)=? AND u.status='active' AND u.user_id<>? AND NOT EXISTS(SELECT 1 FROM client_user cu WHERE cu.client_user_id=u.user_id)",[role,excludeUserId]);
      for(const recipient of recipients)await notify(c,recipient.id,policy.title,message,'production');
    } else await notifyRole(c,role,policy.title,message,'production');
  }
}
