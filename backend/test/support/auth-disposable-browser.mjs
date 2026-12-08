import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import {seedAuthCrossModuleOrder} from './auth-cross-module-fixture.mjs';
import {verifyAuthCrossModules} from './auth-cross-module-browser.mjs';

export async function runBrowserAuth({origin,runId,password,runtime,storageDir,restartApi}) {
  const browser=await chromium.launch({headless:true,executablePath:process.env.ENTERFLOW_TEST_CHROMIUM || undefined});
  let ctx=await browser.newContext();let page=await ctx.newPage();page.setDefaultTimeout(15000);
  const restrict=async p=>{p.on('response',r=>{const path=new URL(r.url()).pathname;if(path==='/api/auth/login'||path==='/api/client/profile'||(path.startsWith('/api/')&&r.status()>=400))console.log(`AUTH_BROWSER_HTTP ${path} ${r.status()}`);});await p.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===origin ? route.continue() : route.abort();});};
  await restrict(page);
  const pass=s=>console.log(`AUTH_BROWSER_PASS ${s}`);
  const fixture=s=>({company:`Browser ${runId} ${s}`,username:`browser_${runId}_${s}`,email:`browser-${runId}-${s}@registration-fixture.enterflow-qa.dev`,address:`Browser address ${s}, San Isidro, Quezon City, Metro Manila 1100`,street:`Browser address ${s}`});
  const a=fixture('a'),b=fixture('b'),c=fixture('c');
  async function registration(f,validate=false){
    await page.goto(origin);await page.getByRole('button',{name:/New client\? Apply/}).click();
    if(validate){await page.getByRole('button',{name:'Submit registration'}).click();await page.getByText('Province is required.',{exact:true}).waitFor();pass('required field validation');}
    await page.getByLabel(/^Region(?:\s*\*)?$/u).fill('National Capital Region (NCR)');
    for(const [selector,value] of Object.entries({'#registration-company':f.company,'#registration-industry':'Manufacturing','#registration-province':'Metro Manila','#registration-city':'Quezon City','#registration-barangay':'San Isidro','#registration-zip':'1100','#registration-street':f.street,'#registration-first-name':'Browser','#registration-middle-name':'Test','#registration-last-name':'Person','#registration-phone':'+639175551212','#registration-username':f.username,'#login-identifier':f.email,'#login-password':password,'#confirm-password':password})) await page.locator(selector).fill(value);
    await page.getByRole('button',{name:'Submit registration'}).click();
    await page.getByRole('status').filter({hasText:'staff must approve'}).waitFor();
    const [[row]]=await runtime.execute('SELECT application_status,company_address,representative_first_name,representative_middle_name,representative_last_name FROM client_applications WHERE username=?',[f.username]);
    assert.equal(row.application_status,'pending');assert.equal(row.company_address,f.address);assert.equal(row.representative_first_name,'Browser');assert.equal(row.representative_middle_name,'Test');assert.equal(row.representative_last_name,'Person');
  }
  try {
    await registration(a,true);pass('registration and pending database read-back');await registration(b);await registration(c);pass('additional registrations');
    await page.getByRole('button',{name:/Employee\? Access staff/}).click();
    await page.getByLabel('Email or username').fill(`admin_${runId}`);await page.locator('input[type=password]').fill(password);await page.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.getByRole('button',{name:'Client Management',exact:true}).first().click();await page.getByRole('tab',{name:'Registration Requests'}).click();
    for(const [f,action] of [[a,'approval'],[b,'rejection'],[c,'approval']]){
      const row=page.getByRole('row').filter({hasText:f.company});await row.getByRole('button',{name:'Review'}).click();
      await page.getByText(f.address,{exact:true}).first().waitFor();
      await page.getByRole('button',{name:action==='approval'?'Approve':'Reject',exact:true}).click();
      if(action==='rejection')await page.getByLabel('Rejection reason').fill('Synthetic rejection');
      await page.getByRole('button',{name:`Confirm ${action}`}).click();
      await page.getByRole('dialog').waitFor({state:'hidden'});
      const [[result]]=await runtime.execute('SELECT application_status FROM client_applications WHERE username=?',[f.username]);assert.equal(result.application_status,action==='approval'?'approved':'rejected');pass(`admin ${action} UI and read-back`);
    }
    await page.getByRole('tab',{name:/Client/i}).first().click();await page.getByText(a.company,{exact:true}).first().waitFor();
    await page.getByRole('button',{name:`View ${a.company}`}).click();
    const detail=page.getByRole('dialog');await detail.getByText(a.address,{exact:true}).waitFor();await detail.getByText('Browser Test Person',{exact:true}).waitFor();pass('client management details');
    const adminSession=await ctx.storageState();
    await ctx.close();ctx=await browser.newContext();page=await ctx.newPage();page.setDefaultTimeout(15000);await restrict(page);
    await page.goto(origin);await page.getByLabel('Email or username').fill(a.username);await page.locator('input[type=password]').fill(password);await page.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.getByRole('button',{name:'Settings',exact:true}).waitFor();pass('approved client UI login');
    const concurrent=await page.evaluate(async()=>Promise.all(['/api/client/profile','/api/client/notifications'].map(async path=>({path,status:(await fetch(path)).status}))));
    assert.deepEqual(concurrent.map(x=>x.status),[200,200]);pass('concurrent profile and notifications');
    const order=await seedAuthCrossModuleOrder(runtime,{runId,storageDir,username:a.username});
    const legacy={username:`legacy_${runId}`,contact:'Legacy free-text contact'};
    const [legacyApp]=await runtime.execute("INSERT INTO client_applications(company_name,contact_person,email,username,password_hash,application_status) SELECT 'Legacy Browser Client',?,?,?,password_hash,'pending' FROM client_applications WHERE username=?",
      [legacy.contact,`legacy-${runId}@example.invalid`,legacy.username,a.username]);
    assert.equal(legacyApp.affectedRows,1);legacy.id=String(legacyApp.insertId);
    await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'Company Settings'}).waitFor();
    const address=page.getByRole('group',{name:'Company address'}).getByLabel('Building / Unit / Lot / Block / Street',{exact:true});
    await expect(address).toHaveValue(a.street);
    await address.fill('Browser updated address');console.log(`AUTH_BROWSER_ADDRESS_VALUE ${await address.inputValue()}`);await page.getByRole('button',{name:/Save Settings/}).click();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('[role=status]')).some(x=>x.textContent.includes('saved')));
    await page.reload();await page.getByRole('button',{name:'Settings',exact:true}).click();await address.waitFor();assert.equal(await address.inputValue(),'Browser updated address');
    const [[saved]]=await runtime.execute('SELECT CAST(client_id AS CHAR) clientId,address_line1 FROM client WHERE company_name=?',[a.company]);assert.equal(saved.address_line1,'Browser updated address');pass('settings save refresh and MySQL read-back');
    await page.getByRole('button',{name:'Logout',exact:true}).click();await page.getByLabel('Email or username').fill(a.username);await page.locator('input[type=password]').fill(password);await page.getByRole('button',{name:'Sign In',exact:true}).click();await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(address).toHaveValue('Browser updated address',{timeout:15000});pass('settings persisted after re-login');
    const own=await page.evaluate(async id=>{const r=await fetch(`/api/client/orders/${id}`);return {status:r.status,body:await r.json()};},order.inquiry);assert.equal(own.status,200);assert.equal(own.body.data.contactPerson,order.contact);pass('authenticated historical downstream read');
    const clientSession=await ctx.storageState();
    await ctx.close();ctx=await browser.newContext();page=await ctx.newPage();page.setDefaultTimeout(15000);await restrict(page);await page.goto(origin);await page.getByLabel('Email or username').fill(c.username);await page.locator('input[type=password]').fill(password);await page.getByRole('button',{name:'Sign In',exact:true}).click();await page.getByRole('button',{name:'Settings',exact:true}).waitFor();
    const denied=await page.evaluate(async id=>(await fetch(`/api/client/orders/${id}`)).status,order.inquiry);assert.ok([403,404].includes(denied));pass('two-client isolation through browser session');
    const otherSession=await ctx.storageState();
    // One loopback IP serves the test browser. Keep the normal login limiter
    // intact by running the departmental wave in a new guarded API process.
    await restartApi();
    await verifyAuthCrossModules({browser,origin,runtime,password,runId,primary:a,other:c,order,legacy,restrict,
      existingSessions:{[a.username]:clientSession,[c.username]:otherSession,[`admin_${runId}`]:adminSession}});
  } catch(error) {console.log(`AUTH_BROWSER_PAGE ${JSON.stringify({url:page.url(),signInVisible:await page.getByRole('button',{name:'Sign In',exact:true}).isVisible().catch(()=>false),alerts:await page.getByRole('alert').allTextContents().catch(()=>[])})}`);throw error;}
  finally {await ctx.close();await browser.close();}
}
