import assert from 'node:assert/strict';
import { hashPassword } from '../../src/services/password.service.js';

export async function runRegistrationPolicy({ request, login, adm, runtime, runId, password, pass, restartApi }) {
  const addressComponents = { province:'Metro Manila', cityMunicipality:'Quezon City', barangay:'San Isidro',
    postalCode:'0123', addressLine1:'100 Test Road' };
  const payload = { companyName:'𠮷'.repeat(200), companyAddress:'100 Test Road, San Isidro, Quezon City, Metro Manila 0123',
    addressComponents, industry:'Manufacturing', representativeFirstName:'José', representativeLastName:'Dela Cruz',
    email:`policy-${runId}@registration-fixture.enterflow-qa.dev`, username:`resume_${runId}`, password,
    phone:'(02) 8323-4567 ext. 012' };
  const register = (body, status) => request('/api/auth/register', { method:'POST', body, status });
  const missing = await register({ ...payload, addressComponents:undefined, industry:undefined }, 400);
  assert.ok(missing.data.errors.companyAddress && missing.data.errors.industry);
  await register({ ...payload, addressComponents:{ ...addressComponents, postalCode:123 } }, 400);
  await register({ ...payload, companyName:payload.companyName + 'A' }, 400);
  await register({ ...payload, password:'passwordpassword' }, 400);
  await register({ ...payload, email:'a'.repeat(65) + '@registration-fixture.enterflow-qa.dev' }, 400);
  pass('strict cutover, ZIP, Unicode, email and password validation');
  await restartApi();
  await register({ ...payload, email:'synthetic@example.invalid' }, 400);

  const race = await Promise.all([
    register(payload, [201,409]),
    register({ ...payload, email:`other-${payload.email}`, username:`RESUME_${runId}` }, [201,409]),
  ]);
  assert.equal(race.filter(result => result.data.success).length, 1);
  const [[pending]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id, email, username, company_name, phone FROM client_applications WHERE username=?',[payload.username]);
  assert.equal(pending.company_name, payload.companyName);
  assert.equal(pending.phone, '+63283234567 ext. 012');
  await register({ ...payload, username:`SALES_${runId}`, email:`staff-collision-${runId}@registration-fixture.enterflow-qa.dev` }, 409);
  const availability = (field, value) => request('/api/auth/register/availability', { method:'POST', body:{ field, value } });
  assert.equal((await availability('username', pending.username.toUpperCase())).data.data.available, false);
  assert.equal((await availability('email', pending.email)).data.data.available, false);
  pass('one concurrent identity accepted, staff alias reserved, Unicode and normalized phone persisted');

  const {data:approval} = await request(`/api/client-applications/${pending.id}/approve`,{ method:'POST', body:{}, cookie:adm });
  const clientId = approval.data.clientId;
  const client = (await login(pending.username, 'client')).cookie;
  const [[approved]] = await runtime.execute('SELECT zip_code,industry,phone FROM client WHERE client_id=?',[clientId]);
  assert.deepEqual(approved,{ zip_code:'0123', industry:payload.industry, phone:pending.phone });
  const duplicate = await register({ ...payload, email:`duplicate-${runId}@registration-fixture.enterflow-qa.dev`, username:`duplicate_${runId}` }, 409);
  assert.ok(duplicate.data.errors.companyName);
  pass('approval mapping and early duplicate company conflict');

  const adminPath = `/api/admin/clients/${clientId}`;
  const profilePath = '/api/client/profile';
  await request(profilePath,{ method:'PATCH', body:{ phone:'0917 555 1212' }, cookie:client });
  const {data:{data:current}} = await request(adminPath,{ cookie:adm });
  assert.equal(current.phone,'+639175551212');
  await request(adminPath,{ method:'PATCH', cookie:adm, body:{ companyName:current.companyName,
    contactPerson:current.contactPerson, username:current.username, email:current.email, revision:current.revision, phone:'' } });
  assert.equal((await request(profilePath,{ cookie:client })).data.data.phone,null);
  assert.equal((await request(adminPath,{ cookie:adm })).data.data.phone,null);
  const [[stored]] = await runtime.execute('SELECT c.phone, u.phone AS accountPhone FROM client c JOIN client_user cu USING(client_id) JOIN user_account u ON u.user_id=cu.client_user_id WHERE c.client_id=?',[clientId]);
  assert.equal(stored.phone,null);
  assert.equal(stored.accountPhone,pending.phone);
  pass('current phone and intentional clear agree across Admin, Client and MySQL');

  const emailAlias = `alias-${runId}@registration-fixture.enterflow-qa.dev`;
  await runtime.execute('UPDATE user_account SET username=? WHERE email=?', [emailAlias, `sales-${runId}@example.invalid`]);
  assert.equal((await availability('email', emailAlias)).data.data.available, false);
  await restartApi();
  await register({ ...payload, companyName:'Synthetic cross-field check', username:`alias_${runId}`, email:emailAlias }, 409);
  const staff = await login(emailAlias, 'staff');
  assert.ok(staff.cookie);
  await runtime.execute('UPDATE user_account SET username=NULL WHERE email=?', [`sales-${runId}@example.invalid`]);
  assert.ok((await login(`sales-${runId}@example.invalid`, 'staff')).cookie);
  pass('a legacy email-shaped alias blocks availability and submit, and an email-only staff account can sign in');

  const oldPassword = 'legacy8!';
  const legacyEmail = `legacy-${runId}@example.invalid`;
  const legacyUsername = `Ancien utilisateur ${runId}`;
  const [legacy] = await runtime.execute(
    'INSERT INTO client_applications(company_name,company_address,contact_person,email,username,password_hash) VALUES (?,?,?,?,?,?)',
    ['Legacy Fixture','Unstructured legacy address','Legacy Contact',legacyEmail,legacyUsername,await hashPassword(oldPassword)]);
  const {data:{data:legacyApproval}} = await request(`/api/client-applications/${legacy.insertId}/approve`,
    { method:'POST', body:{}, cookie:adm });
  const [[legacyCompany]] = await runtime.execute('SELECT address_line1,province,industry FROM client WHERE client_id=?',[legacyApproval.clientId]);
  assert.deepEqual(legacyCompany, { address_line1:'Unstructured legacy address', province:null, industry:null });
  const oldSession = await request('/api/auth/login',{ method:'POST', body:{ identifier:legacyEmail, portal:'client', password:oldPassword } });
  assert.ok((await request('/api/auth/login',{ method:'POST', body:{ identifier:legacyUsername, portal:'client', password:oldPassword } })).cookie);
  await request('/api/auth/change-password',{ method:'POST', cookie:oldSession.cookie, status:400, body:{ currentPassword:oldPassword, newPassword:'passwordpassword' } });
  const longPassword = '𠮷'.repeat(1023) + 'A';
  await request('/api/auth/change-password',{ method:'POST', cookie:oldSession.cookie, body:{ currentPassword:oldPassword, newPassword:longPassword } });
  await request('/api/auth/login',{ method:'POST', status:401, body:{ identifier:legacyUsername, portal:'client', password:longPassword.slice(0,-1)+'B' } });
  await request('/api/auth/login',{ method:'POST', body:{ identifier:legacyEmail, portal:'client', password:longPassword } });
  await runtime.execute('UPDATE user_account SET username=NULL WHERE email=?', [legacyEmail]);
  const emailOnly = await request('/api/auth/login',{ method:'POST', body:{ identifier:legacyEmail, portal:'client', password:longPassword } });
  assert.ok(emailOnly.cookie);
  const legacyPath = `/api/admin/clients/${legacyApproval.clientId}`;
  const { data: { data: legacyCurrent } } = await request(legacyPath, { cookie:adm });
  await request(legacyPath, { method:'PATCH', cookie:adm, body:{ companyName:'Legacy Fixture Renamed',
    contactPerson:legacyCurrent.contactPerson, revision:legacyCurrent.revision } });
  const [[preserved]] = await runtime.execute('SELECT c.industry,c.address_line1,c.phone,u.username,u.email FROM client c JOIN client_user cu USING(client_id) JOIN user_account u ON u.user_id=cu.client_user_id WHERE c.client_id=?', [legacyApproval.clientId]);
  assert.deepEqual(preserved, { industry:null, address_line1:'Unstructured legacy address', phone:null, username:null, email:legacyEmail });
  pass('legacy pending approval and password accepted, common password rejected and final code point verified');
}
