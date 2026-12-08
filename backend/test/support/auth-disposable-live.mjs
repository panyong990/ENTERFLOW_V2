import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { writeFile, unlink, mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword } from '../../src/services/password.service.js';

export async function runLiveAuth({runtime,verify,networkOwned,owned,containerId,runId,database,uuid,dbPort,caPem,fingerprint,runtimePassword,browser=false,browserSuite,apiSuite,requireStructured=false,localStorage=false,serverEntry='backend/src/server.js',frontendRoot=process.cwd()}) {
  const password=`Synthetic-${runId}-password`;
  const caPath=path.resolve('.vite', `auth-isolated-ca-${runId}.pem`);
  let child,vite,storageDir;
  const checks=[];
  const pass=label=>{checks.push(label);console.log(`AUTH_PASS ${label}`);};
  const appPort=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const n=s.address().port;s.close(()=>resolve(n));});});
  const backendOrigin=`http://127.0.0.1:${appPort}`;
  const diagnostic=process.env.AUTH_POOL_DIAGNOSTIC==='1';
  const poolSize=diagnostic?process.env.AUTH_POOL_SIZE:(browser?'1':'2');
  if(!['1','2'].includes(poolSize)) throw Error('Diagnostic pool size must be 1 or 2');
  let origin=backendOrigin;
  try {
    owned(); networkOwned([containerId]); await verify(runtime,database);
    const staff = browser ? ['Admin','Sales','Accounting','Operations','Production','Warehouse','Logistics','Owner'] : ['Admin','Sales'];
    for (const role of ['Client',...staff]) {
      await runtime.execute('INSERT INTO role(role_name,is_owner_role) VALUES (?,?)',[role,role==='Owner'?1:0]);
    }
    const hash=await hashPassword(password);
    for (const role of staff) {
      const key=role.toLowerCase();
      await runtime.execute("INSERT INTO user_account(role_id,full_name,email,username,password_hash,status,must_change_password) SELECT role_id,?,?,?,?,'active',0 FROM role WHERE role_name=?",
        [`Synthetic ${role}`,`${key}-${runId}@example.invalid`,`${key}_${runId}`,hash,role]);
    }
    const [[settings]]=await runtime.query('SELECT @@SESSION.sql_mode AS mode,@@lower_case_table_names AS lowerNames');
    assert.equal(Number(settings.lowerNames),0);
    await mkdir(path.dirname(caPath),{recursive:true});
    await writeFile(caPath,caPem,{flag:'wx'});
    if(browser || localStorage){
      storageDir=await mkdtemp(path.resolve('.vite',`auth-documents-${runId}-`));
    }
    if(browser){
      const {createServer:viteServer}=await import('vite');
      const frontendPort=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const n=s.address().port;s.close(()=>resolve(n));});});
      vite=await viteServer({root:frontendRoot,configFile:path.join(frontendRoot,'vite.config.ts'),configLoader:'runner',server:{host:'127.0.0.1',port:frontendPort,strictPort:true,proxy:{'/api':{target:backendOrigin,changeOrigin:false}}}});
      await vite.listen(); origin=`http://127.0.0.1:${vite.httpServer.address().port}`;
    }
    const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
      NODE_ENV:'test',INTEGRATION_TEST_RUNTIME:'1',INTEGRATION_TEST_TARGET_VERIFIED:'1',INTEGRATION_TEST_RUN_ID:runId,
      INTEGRATION_TEST_SERVER_UUID:uuid,INTEGRATION_TEST_CERT_SHA256:fingerprint,INTEGRATION_TEST_SQL_MODE:settings.mode,
      DB_HOST:'127.0.0.1',DB_PORT:String(dbPort),DB_NAME:database,DB_USER:'auth_test',DB_PASSWORD:runtimePassword,
      DB_POOL_MAX:poolSize,DB_TIMEZONE:'Z',DB_SSL_CA_PATH:caPath,DB_SSL_SERVER_NAME:'MySQL_Server_8.4.13_Auto_Generated_Server_Certificate',
      SESSION_IDLE_TIMEOUT_MINUTES:'30',SESSION_ABSOLUTE_TIMEOUT_HOURS:'8',APP_ORIGIN:origin,HOST:'127.0.0.1',PORT:String(appPort),
      ...(requireStructured?{REGISTRATION_STRUCTURED_REQUIRED:'1'}:{}),
      ...(storageDir?{DOCUMENT_STORAGE_DRIVER:'local',DOCUMENT_STORAGE_LOCAL_DIR:storageDir,GCS_STORAGE_ENABLED:'false'}:{})};
    let logs='';
    const startApi=async()=>{
      const firstLog=logs.length;
      child=spawn(process.execPath,['--import','./backend/test/support/auth-disposable-dns-preload.mjs',...(diagnostic?['--import','./backend/test/support/auth-pool-diagnostic-preload.mjs']:[]),serverEntry],{env,stdio:['ignore','pipe','pipe'],windowsHide:true});
      child.stdout.on('data',b=>{logs+=b.toString();});child.stderr.on('data',b=>{logs+=b.toString();});
      for(let i=0;i<80 && !logs.slice(firstLog).includes('Enter-Flow API running');i++){
        if(child.exitCode!==null) throw Error('Isolated API exited before readiness');
        await new Promise(r=>setTimeout(r,250));
      }
      assert.ok(logs.slice(firstLog).includes('STARTUP_CHECK=DATABASE_PASSED') && logs.slice(firstLog).includes('Enter-Flow API running'),'Isolated API identity guard did not pass');
      pass('isolated runtime identity');
    };
    await startApi();
    const restartApi=async()=>{
      owned(); networkOwned([containerId]); await verify(runtime,database);
      const old=child;
      assert.equal(old.exitCode,null);
      const done=new Promise(resolve=>old.once('exit',resolve));
      old.kill();
      await done;
      await startApi();
    };
    if(browser){const runBrowserAuth=browserSuite ?? (await import('./auth-disposable-browser.mjs')).runBrowserAuth;try{await runBrowserAuth({origin,runId,password,runtime,storageDir,restartApi});}catch(error){console.log('AUTH_BROWSER_BACKEND_DIAGNOSTICS',JSON.stringify(logs.split('\n').filter(line=>/error|failed|503|AUTH_TLS_OBSERVATION/i.test(line)).slice(-35)));throw error;}finally{if(diagnostic){const entries=logs.split('\n').filter(line=>line.startsWith('AUTH_TLS_OBSERVATION ')).map(line=>JSON.parse(line.slice('AUTH_TLS_OBSERVATION '.length)));const good=entries.filter(x=>x.authorized&&x.matches);const summary={poolSize,total:entries.length,missingRaw:entries.filter(x=>!x.hasRaw).length,resumed:entries.filter(x=>x.reused).length,matchingAuthorizedConnections:new Set(good.map(x=>x.connection)).size};console.log('AUTH_TLS_SUMMARY',JSON.stringify(summary));if(process.env.AUTH_DISABLE_TLS_RESUMPTION==='1'){assert.ok(summary.matchingAuthorizedConnections>=2,'Fewer than two verified physical TLS connections');assert.equal(summary.resumed,0);assert.equal(summary.missingRaw,0);}}}return;}
    async function request(path,{method='GET',body,cookie,status=200,headers={},binary=false}={}) {
      const multipart=body instanceof FormData;
      const res=await fetch(origin+path,{method,headers:{origin,...(body&&!multipart?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...headers},...(body?{body:multipart?body:JSON.stringify(body)}:{})});
      const data=binary?Buffer.from(await res.arrayBuffer()):await res.json();
      assert.ok((Array.isArray(status)?status:[status]).includes(res.status),`${method} ${path} returned ${res.status}: ${binary?'binary response':data.code??''}`);
      return {data,cookie:res.headers.get('set-cookie')?.split(';')[0]};
    }
    const login=async (username,portal)=>request('/api/auth/login',{method:'POST',body:{identifier:username,password,portal}});
    const adm=(await login(`admin_${runId}`, 'staff')).cookie;assert.ok(adm);pass('admin login');
    if (apiSuite) {
      try { return await apiSuite({request, login, adm, runtime, runId, password, pass, restartApi, storageDir}); }
      catch (error) {
        console.log('AUTH_API_DIAGNOSTICS', logs.split('\n').filter(line=>/http_request_failed|TLS/i.test(line)).slice(-10).join('\n'));
        throw error;
      }
    }
    const fixture=s=>({companyName:`Synthetic ${runId} ${s}`,companyAddress:`Address ${s}`,representativeFirstName:'Synthetic',representativeMiddleName:'',representativeLastName:`Contact${s}`,email:`${runId}-${s}@registration-fixture.enterflow-qa.dev`,username:`c_${runId}_${s}`,phone:'+639175551211',password});
    const a=fixture('a'),b=fixture('b'),c=fixture('c');
    for(const f of [a,b,c]) await request('/api/auth/register',{method:'POST',body:f,status:201});
    const [apps]=await runtime.execute('SELECT CAST(application_id AS CHAR) id,company_address,representative_first_name,representative_middle_name,representative_last_name,application_status,username FROM client_applications WHERE username IN (?,?,?)',[a.username,b.username,c.username]);
    assert.equal(apps.length,3);for(const f of [a,b,c]){const row=apps.find(x=>x.username===f.username);assert.equal(row.company_address,f.companyAddress);assert.equal(row.representative_first_name,f.representativeFirstName);assert.equal(row.representative_last_name,f.representativeLastName);assert.equal(row.representative_middle_name,null);assert.equal(row.application_status,'pending');}pass('enhanced registration persisted');
    await request('/api/auth/login',{method:'POST',body:{identifier:a.username,password,portal:'client'},status:401});pass('pending login denied');
    const appId=f=>apps.find(x=>x.username===f.username).id;
    const reviewed=await request(`/api/client-applications/${appId(a)}`,{cookie:adm});assert.equal(reviewed.data.data.companyAddress,a.companyAddress);pass('admin review');
    const approved=await request(`/api/client-applications/${appId(a)}/approve`,{method:'POST',body:{},cookie:adm});
    await request(`/api/client-applications/${appId(b)}/approve`,{method:'POST',body:{},cookie:adm});
    await request(`/api/client-applications/${appId(c)}/reject`,{method:'POST',body:{reason:'Synthetic rejection'},cookie:adm});
    const [decisions]=await runtime.execute('SELECT application_status,CAST(created_client_id AS CHAR) clientId,CAST(created_user_id AS CHAR) userId,reviewed_by_user_id,reviewed_at,username FROM client_applications WHERE username IN (?,?)',[a.username,c.username]);
    const accepted=decisions.find(x=>x.username===a.username),denied=decisions.find(x=>x.username===c.username);
    assert.equal(accepted.application_status,'approved');assert.equal(accepted.clientId,approved.data.data.clientId);assert.equal(accepted.userId,approved.data.data.userId);assert.ok(accepted.reviewed_by_user_id && accepted.reviewed_at);
    assert.equal(denied.application_status,'rejected');assert.equal(denied.clientId,null);assert.equal(denied.userId,null);assert.ok(denied.reviewed_by_user_id && denied.reviewed_at);
    const [audits]=await runtime.execute("SELECT action FROM audit_event WHERE subject_type='client_application' AND subject_id IN (?,?)",[appId(a),appId(c)]);
    assert.deepEqual(audits.map(x=>x.action).sort(),['client_application.approved','client_application.rejected']);pass('decision and audit read-back');
    await request('/api/auth/login',{method:'POST',body:{identifier:c.username,password,portal:'client'},status:401});pass('approval rejection and rejected login');
    const client=(await login(a.username, 'client')).cookie;assert.ok(client);pass('approved client login');
    const clientId=approved.data.data.clientId;
    const directory=await request(`/api/admin/clients/${clientId}`,{cookie:adm});assert.equal(directory.data.data.companyName,a.companyName);assert.equal(directory.data.data.representativeFirstName,a.representativeFirstName);pass('client management');
    await runtime.execute("INSERT INTO inquiry(inquiry_no,client_id,contact_person,payment_terms,source,submitted_by_client_user_id,status) VALUES (?,?,?,'NET30','client',?,'submitted')",[`SYN-${runId}`,clientId,'Historical synthetic contact',approved.data.data.userId]);
    const [[inquiry]]=await runtime.execute('SELECT CAST(inquiry_id AS CHAR) id FROM inquiry WHERE inquiry_no=?',[`SYN-${runId}`]);
    await request('/api/client/profile',{method:'PATCH',cookie:client,body:{addressLine1:'Updated synthetic address',phone:'+639175551212'}});
    const nextCookie=(await login(a.username, 'client')).cookie;const profile=await request('/api/client/profile',{cookie:nextCookie});assert.equal(profile.data.data.addressLine1,'Updated synthetic address');assert.equal(profile.data.data.phone,'+639175551212');
    const [[stored]]=await runtime.execute('SELECT address_line1,phone FROM client WHERE client_id=?',[clientId]);assert.equal(stored.address_line1,'Updated synthetic address');assert.equal(stored.phone,'+639175551212');pass('profile persisted across sessions');
    const sales=(await login(`sales_${runId}`, 'staff')).cookie;assert.ok(sales);
    const salesClient=await request(`/api/sales/clients/${clientId}`,{cookie:sales});assert.equal(salesClient.data.data.addressLine1,'Updated synthetic address');pass('sales downstream profile read');
    const order=await request(`/api/client/orders/${inquiry.id}`,{cookie:nextCookie});assert.equal(order.data.data.contactPerson,'Historical synthetic contact');pass('historical inquiry contact retained');
    const other=(await login(b.username, 'client')).cookie;assert.ok(other);
    await request(`/api/client/orders/${inquiry.id}`,{cookie:other,status:[403,404]});
    const otherProfile=await request('/api/client/profile',{cookie:other});assert.equal(otherProfile.data.data.companyName,b.companyName);pass('two-client order isolation');
    const legacy=fixture('legacy');
    await runtime.execute("INSERT INTO client_applications(company_name,contact_person,email,username,phone,password_hash,application_status) VALUES (?,?,?,?,?,?,'pending')",[legacy.companyName,'Legacy Synthetic Contact',legacy.email,legacy.username,legacy.phone,hash]);
    const [[legacyRow]]=await runtime.execute('SELECT CAST(application_id AS CHAR) id FROM client_applications WHERE username=?',[legacy.username]);
    const legacyReview=await request(`/api/client-applications/${legacyRow.id}`,{cookie:adm});assert.equal(legacyReview.data.data.contactPerson,'Legacy Synthetic Contact');
    await request(`/api/client-applications/${legacyRow.id}/approve`,{method:'POST',body:{},cookie:adm});
    const legacyCookie=(await login(legacy.username, 'client')).cookie;const legacyProfile=await request('/api/client/profile',{cookie:legacyCookie});assert.equal(legacyProfile.data.data.contactPerson,'Legacy Synthetic Contact');pass('legacy application approval and login');
    console.log('AUTH_REMAINING browser UI, broader department coverage, live migration lineage');
  } finally {
    if(vite) await vite.close();
    if(child && child.exitCode===null){child.kill();await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,3000).unref();});}
    if(storageDir){
      assert.equal(path.dirname(storageDir),path.resolve('.vite'));
      assert.ok(path.basename(storageDir).startsWith(`auth-documents-${runId}-`));
      await rm(storageDir,{recursive:true});
    }
    await unlink(caPath).catch(error=>{if(error.code!=='ENOENT')throw error;});
  }
}
