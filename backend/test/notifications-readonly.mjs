// No credentials or business messages in evidence. Never reads migration metadata.
import {writeFile,mkdir} from 'node:fs/promises';
import {loadRuntimeEnvironment,validateRuntimeConfig} from '../src/config/runtime-config.js';
import {createSalesNotificationsService} from '../src/phase2/notifications.js';
loadRuntimeEnvironment();
const runtime=validateRuntimeConfig();
if(!runtime.phase2?.shared)throw new Error('Use the existing guarded shared Phase 2 launcher');
const {pool}=await import('../src/config/database.js');
const report={capturedAt:new Date().toISOString(),mode:'read-only',databaseWrites:0,checks:[]};
let c,stage='identity_guard';
try {
  c=await pool.getConnection();
  report.identity={database:runtime.database.name,serverUuid:runtime.phase2.serverUuid,tlsAuthorized:c.connection.stream.authorized,tlsProtocol:c.connection.stream.getProtocol()};
  stage='begin_read_only';await c.query('START TRANSACTION READ ONLY');
  stage='notification_schema';
  const [columns]=await c.execute('SHOW COLUMNS FROM notification');report.notificationColumns=columns.map(row=>({name:row.Field,type:row.Type}));
  stage='existing_recipient_samples';
  const [recipients]=await c.execute('SELECT LOWER(r.role_name) role,CAST(MIN(n.user_id) AS CHAR) userId FROM notification n JOIN user_account u ON u.user_id=n.user_id JOIN role r ON r.role_id=u.role_id GROUP BY r.role_name ORDER BY r.role_name');
  const db={getConnection:async()=>({release(){},execute(sql,params){if(!/^SELECT|^WITH/i.test(sql))throw new Error('Read-only audit rejected non-SELECT SQL');return c.execute(sql,params);}})};
  const service=createSalesNotificationsService({db});
  for(const recipient of recipients) {
    stage='service_list:'+recipient.role;
    const listed=await service.list(recipient.userId,{page:'1',pageSize:'25',status:'all',sort:'created-desc'});
    if(!listed.success)throw Object.assign(new Error(),{code:listed.code});
    const [[counts]]=await c.execute('SELECT COUNT(*) total,COALESCE(SUM(is_read=0),0) unread FROM notification WHERE user_id=?',[recipient.userId]);
    if(listed.data.total!==Number(counts.total)||listed.data.unreadCount!==Number(counts.unread))throw new Error('Notification counts mismatch');
    const sample=listed.data.items.find(row=>/\b(?:INQ|QT|PO|INV|JO)-\d/.test(row.title+' '+row.message));
    let canonicalSearchConfirmed=null;
    if(sample) {
      const token=(sample.title+' '+sample.message).match(/\b(?:JO-\d{4}-\d+|(?:INQ|QT|PO|INV)-\d+(?:-R\d+)?)\b/)?.[0];
      if(token){stage='canonical_search:'+recipient.role;const searched=await service.list(recipient.userId,{q:token,pageSize:'100'});if(!searched.success)throw Object.assign(new Error(),{code:searched.code});canonicalSearchConfirmed=searched.data.items.some(row=>row.id===sample.id);if(!canonicalSearchConfirmed&&searched.data.total<=100)throw new Error('Canonical notification search mismatch');}
    }
    report.checks.push({role:recipient.role,recipientId:recipient.userId,total:listed.data.total,unreadCount:listed.data.unreadCount,returned:listed.data.items.length,canonicalSearchConfirmed,
      unresolvedLegacyReferences:listed.data.items.filter(row=>/\b(?:INQ|QT|PO|INV|JO)-[a-f0-9]{8}-/i.test(row.title+' '+row.message)).length});
  }
  report.success=true;
} catch(error) {report.success=false;report.failure={stage,code:error.code??error.name};process.exitCode=1;}
finally {
  try {if(c){await c.rollback();c.release();}await pool.end();}
  finally {await mkdir('backend/test/evidence',{recursive:true});await writeFile('backend/test/evidence/notifications-readonly.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
}
