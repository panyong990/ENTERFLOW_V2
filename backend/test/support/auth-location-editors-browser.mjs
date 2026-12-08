import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { hashPassword } from '../../src/services/password.service.js';
import { authRequest } from './auth-cross-module-browser.mjs';

const central='Region III (Central Luzon)', ncr='National Capital Region (NCR)', south='Region IV-A (CALABARZON)';
const addressLabels=['Province','City / Municipality','Barangay','ZIP / Postal code','Building / Unit / Lot / Block / Street'];
const format=a=>`${a[4]}, ${a[2]}, ${a[1]}, ${a[0]} ${a[3]}`;
const pass=label=>console.log('LOCATION_EDITORS_PASS '+label);

export async function verifyLocationEditors({origin,runId,password,runtime}) {
  const browser=await chromium.launch({headless:true});
  async function pageView() {
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    const referenceRequests=[];
    page.setDefaultTimeout(12000);
    page.on('request',request=>{
      if (/philippine(?:Locations|PostalCodes)\.mjs/u.test(new URL(request.url()).pathname)) referenceRequests.push(request.url());
    });
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.routeWebSocket('**/*',socket=>socket.close());
    await page.goto(origin);
    return {page,referenceRequests};
  }
  async function signIn(page,username,staff=false) {
    if(staff) await page.getByRole('button',{name:/Employee\? Access staff/}).click();
    await page.getByLabel('Email or username').fill(username);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.getByRole('button',{name:staff?'Dashboard':'Settings',exact:true}).first().waitFor();
  }
  const field=(scope,name)=>scope.getByLabel(new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:\\s*\\*)?$','u'));
  const zip=scope=>field(scope,addressLabels[3]);
  const location=async(scope,region,province,city)=>{
    await expect(field(scope,'Region')).toBeEnabled();
    await field(scope,'Region').fill(region);
    await field(scope,'Province').fill(province);
    await field(scope,'City / Municipality').fill(city);
  };
  const checkFields=async(scope,expected)=>{
    for(const [i,label] of addressLabels.entries()) await expect(field(scope,label)).toHaveValue(expected[i]);
  };
  async function api(page,url,options) {
    const result=await authRequest(page,url,options);
    assert.equal(result.status,200,url);
    return result.data;
  }
  const username='location_'+runId, company='Location editor '+runId;
  const maria=['Bulacan','Marilao','Abangan Norte','3019','Unit 2, Synthetic Road'];
  const expectedNames=['province','cityMunicipality','barangay','postalCode','addressLine1'];
  const parts=row=>expectedNames.map(key=>row[key]);
  try {
    const {page,referenceRequests}=await pageView();
    await page.setViewportSize({width:390,height:700});
    assert.deepEqual(referenceRequests,[]);
    await page.getByRole('button',{name:/New client\? Apply/}).click();
    const registration=page.getByRole('group',{name:'Company address'});
    const values={'registration-company':company,'registration-first-name':'Synthetic',
      'registration-last-name':'Applicant','registration-username':username,'login-identifier':username+'@registration-fixture.enterflow-qa.dev',
      'login-password':password,'confirm-password':password};
    for(const [id,value] of Object.entries(values)) await page.locator('#'+id).fill(value);
    const industry=page.getByRole('combobox',{name:'Industry'});
    await industry.scrollIntoViewIfNeeded();
    const industryBox=await industry.boundingBox();
    await industry.focus();
    const industryList=page.getByRole('listbox');
    const popup=industryList.locator('..');
    await expect(popup).toHaveCSS('background-color','rgb(255, 255, 255)');
    assert.ok(await popup.evaluate(el=>el.scrollHeight>el.clientHeight),'Industry suggestions should scroll');
    const popupBox=await popup.boundingBox();
    assert.ok(popupBox.y>=0 && popupBox.y+popupBox.height<=page.viewportSize().height);
    await industry.press('ArrowUp');
    await expect(industryList.getByRole('option',{selected:true})).toHaveText('Extraterritorial Organizations');
    assert.ok(await popup.evaluate(el=>el.scrollTop>0),'Keyboard navigation should scroll within the menu');
    assert.deepEqual(await industry.boundingBox(),industryBox);
    await industry.fill('manuf');
    await expect(industryList.getByRole('option')).toHaveCount(1);
    await industry.press('ArrowDown');
    await expect(industryList.getByRole('option',{selected:true})).toHaveText('Manufacturing');
    await industry.press('Enter');
    await expect(industry).toBeFocused();
    await expect(industry).toHaveValue('Manufacturing');
    await expect(industryList).toHaveCount(0);
    const phone=page.locator('#registration-phone');
    await phone.fill('09175551212');
    await phone.fill('091755512123');
    await expect(phone).toHaveValue('09175551212');
    await page.locator('#registration-first-name').fill('Synthetic7');
    await expect(page.locator('#registration-first-name')).toHaveValue('Synthetic');
    await location(registration,central,'Bulacan','Marilao');
    await expect(zip(registration)).toHaveValue('3019');
    await zip(registration).fill('30190');
    await expect(zip(registration)).toHaveValue('3019');
    assert.equal(referenceRequests.length,2);
    await expect(registration.getByRole('link',{name:'CC BY 4.0'})).toHaveCount(0);
    const sources=registration.getByText('Data Sources',{exact:true});
    await sources.focus();
    await sources.press('Enter');
    await expect(registration.getByRole('link',{name:'CC BY 4.0'})).toHaveAttribute('href','https://creativecommons.org/licenses/by/4.0/');
    await expect(registration.getByRole('link',{name:/Statistics Authority/})).toBeVisible();
    await sources.press('Enter');
    await field(registration,'Barangay').fill(maria[2]);
    await field(registration,addressLabels[4]).fill(maria[4]);
    await checkFields(registration,maria);
    const blankPhone=await page.evaluate(async ({company,username,password,companyAddress,addressComponents})=>{
      const response=await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        companyName:company,username,password,companyAddress,addressComponents,industry:'Manufacturing',phone:' ',
        representativeFirstName:'Synthetic',representativeLastName:'Applicant',email:username+'@registration-fixture.enterflow-qa.dev',
      })});
      return [response.status,(await response.json()).errors];
    },{company,username,password,companyAddress:format(maria),addressComponents:Object.fromEntries(expectedNames.map((name,i)=>[name,maria[i]]))});
    assert.deepEqual(blankPhone,[400,{phone:'Contact number is required.'}]);
    await page.getByRole('button',{name:'Submit registration'}).click();
    await expect(page.getByRole('status').filter({hasText:'staff must approve'})).toBeVisible();
    const [[pending]]=await runtime.execute('SELECT CAST(application_id AS CHAR) id,company_address,industry,phone,address_components FROM client_applications WHERE username=?',[username]);
    const address=typeof pending.address_components==='string'?JSON.parse(pending.address_components):pending.address_components;
    assert.deepEqual(parts(address),maria);
    assert.equal(pending.company_address,format(maria));
    assert.equal(pending.industry,'Manufacturing');
    assert.equal(pending.phone,'+639175551212');
    pass('Registration: themed, scrollable and keyboard-operated Industry, sources disclosure, strict phone rejection, and Marilao ZIP persisted');

    const {page:admin,referenceRequests:adminRequests}=await pageView();
    await signIn(admin,'admin_'+runId,true);
    assert.deepEqual(adminRequests,[]);
    await admin.getByRole('button',{name:'Client Management',exact:true}).first().click();
    await admin.getByRole('tab',{name:'Registration Requests'}).click();
    await admin.getByRole('row').filter({hasText:company}).getByRole('button',{name:'Review'}).click();
    await expect(admin.getByRole('dialog').getByText('Manufacturing',{exact:true})).toBeVisible();
    await admin.getByRole('button',{name:'Approve',exact:true}).click();
    await admin.getByRole('button',{name:'Confirm approval'}).click();
    await admin.getByRole('dialog').waitFor({state:'hidden'});
    await admin.getByRole('tab',{name:/Client/i}).first().click();
    const read=async name=>(await runtime.execute(`SELECT CAST(client_id AS CHAR) id,province,city_municipality cityMunicipality,
      barangay,zip_code postalCode,address_line1 addressLine1,address_line2,city_province,industry,phone
      FROM client WHERE company_name=?`,[name]))[0][0];
    const approved=await read(company);
    assert.deepEqual(parts(approved),maria);
    assert.equal(approved.industry,'Manufacturing');
    assert.deepEqual(adminRequests,[]);
    await admin.getByRole('button',{name:'Edit '+company,exact:true}).click();
    const adminForm=admin.getByRole('dialog');
    await checkFields(adminForm,maria);
    await expect(field(adminForm,'Region')).toHaveValue(central);
    const adminCity=field(adminForm,'City / Municipality');
    await adminCity.fill('Boc');
    await expect(adminForm.getByRole('option',{name:'Bocaue',exact:true})).toBeVisible();
    await adminCity.press('Escape');
    await expect(adminForm).toBeVisible();
    await expect(adminCity).toBeFocused();
    await expect(adminCity).toHaveValue('Marilao');
    await expect(adminForm.getByRole('listbox')).toHaveCount(0);
    await adminCity.fill('Boc');
    await adminForm.getByRole('option',{name:'Bocaue',exact:true}).click();
    await expect(field(adminForm,'Barangay')).toHaveValue('');
    await expect(zip(adminForm)).toHaveValue('3018');
    await field(adminForm,'Barangay').fill('Antipona');
    await adminForm.getByRole('button',{name:'Save changes'}).click();
    await adminForm.waitFor({state:'hidden'});
    const bocaue=['Bulacan','Bocaue','Antipona','3018',maria[4]];
    assert.deepEqual(parts(await read(company)),bocaue);
    pass('Admin review and save: approval copied Industry/address, city reset cleared barangay and replaced ZIP');

    const {page:client}=await pageView();
    await signIn(client,username);
    const settings=async p=>{
      await p.getByRole('button',{name:'Settings',exact:true}).click();
      await p.getByRole('heading',{name:'Company Settings'}).waitFor();
      return p.getByRole('group',{name:'Company address'});
    };
    const group=await settings(client);
    await checkFields(group,bocaue);
    await expect(field(group,'Region')).toHaveValue(central);
    await field(group,'Region').fill(ncr);
    for(const label of addressLabels.slice(0,4)) await expect(field(group,label)).toHaveValue('');
    await field(group,'Province').fill('Metro Manila');
    await field(group,'City / Municipality').fill('Quezon City');
    await expect(zip(group)).toHaveValue('');
    await zip(group).focus();
    const zipOptions=group.getByRole('listbox').getByRole('option');
    assert.ok(await zipOptions.count()>1);
    await zip(group).fill('1105');
    await expect(zipOptions).toHaveCount(1);
    await zipOptions.first().click();
    await zip(group).fill('0123');
    await field(group,'Barangay').fill('Alicia');
    await expect(zip(group)).toHaveValue('0123');
    await client.getByRole('button',{name:/Save Settings/}).click();
    await expect(client.getByText('Company profile saved.',{exact:true})).toBeVisible();
    const quezon=['Metro Manila','Quezon City','Alicia','0123',maria[4]];
    assert.deepEqual(parts(await read(company)),quezon);
    assert.deepEqual(parts(await api(admin,'/api/admin/clients/'+approved.id)),quezon);
    pass('Company Settings: region reset, multiple ZIP choices and chosen ZIP retained, cross-role read-back');

    const {page:sales,referenceRequests:salesRequests}=await pageView();
    await signIn(sales,'sales_'+runId,true);
    await sales.getByRole('button',{name:'Client Info Management',exact:true}).first().click();
    await sales.getByRole('row',{name:'View '+company+' details'}).click();
    assert.deepEqual(salesRequests,[]);
    await sales.getByRole('button',{name:'Edit company profile',exact:true}).click();
    const salesForm=sales.getByRole('group',{name:'Company address'});
    await checkFields(salesForm,quezon);
    const salesIndustry=sales.getByRole('combobox',{name:'Industry'});
    await salesIndustry.fill('constr');
    await sales.getByRole('option',{name:'Construction',exact:true}).click();
    await location(salesForm,south,'Cavite','City of Imus');
    await field(salesForm,'Barangay').fill('Alapan I-A');
    const street=field(salesForm,addressLabels[4]);
    await street.fill('A'.repeat(256));
    await expect(street).toHaveValue(maria[4]);
    await street.fill('22 Synthetic Sales Lane');
    await sales.getByRole('button',{name:'Save Changes',exact:true}).click();
    await expect(sales.getByText('Company profile saved.',{exact:true})).toBeVisible();
    const imus=['Cavite','City of Imus','Alapan I-A','4103','22 Synthetic Sales Lane'];
    assert.deepEqual(parts(await read(company)),imus);
    assert.equal((await read(company)).industry,'Construction');
    assert.deepEqual(parts(await api(client,'/api/client/profile')),imus);
    assert.equal((await api(admin,'/api/client-applications/'+pending.id)).companyAddress,format(maria));
    pass('Sales editor saved all five parts, street limit held, original application snapshot intact');

    const legacy='Legacy location '+runId, oldUser='legacy_location_'+runId;
    const [created]=await runtime.execute(
      'INSERT INTO client_applications(company_name,company_address,contact_person,email,username,password_hash) VALUES (?,?,?,?,?,?)',
      [legacy,'Unstructured synthetic address','Legacy Contact',oldUser+'@example.invalid',oldUser,await hashPassword(password)]);
    const old=await api(admin,`/api/client-applications/${created.insertId}/approve`,{method:'POST',body:{}});
    await runtime.execute("UPDATE client SET zip_code='1600',city_province='Pasig',address_line2='Suite 5' WHERE client_id=?",[old.clientId]);
    const {page:oldPage}=await pageView();
    await signIn(oldPage,oldUser);
    const oldGroup=await settings(oldPage);
    await expect(oldGroup.getByText(/Unstructured synthetic address/)).toBeVisible();
    await oldPage.getByRole('combobox',{name:'Industry'}).fill('Legacy manufacturing');
    await oldPage.getByRole('button',{name:/Save Settings/}).click();
    await expect(oldPage.getByText('Company profile saved.',{exact:true})).toBeVisible();
    const oldRow=await read(legacy);
    assert.deepEqual(parts(oldRow),[null,null,null,'1600','Unstructured synthetic address']);
    assert.deepEqual([oldRow.address_line2,oldRow.city_province,oldRow.industry],['Suite 5','Pasig','Legacy manufacturing']);
    assert.equal(oldRow.phone,null);
    pass('Legacy approval and unrelated browser save preserved original address, legacy fields and ZIP');

    const profilePatches=[];
    oldPage.on('request',request=>{
      if(request.method()==='PATCH' && new URL(request.url()).pathname==='/api/client/profile') profilePatches.push(request.postDataJSON());
    });
    await location(oldGroup,central,'Bulacan','Marilao');
    await field(oldGroup,'Barangay').fill('Abangan Norte');
    await field(oldGroup,addressLabels[4]).fill('22 Legacy Test Road');
    await expect(zip(oldGroup)).toHaveValue('3019');
    await expect(oldGroup.getByText(/Unstructured synthetic address/)).toBeVisible();
    await oldPage.getByRole('button',{name:/^Contact Person/}).click();
    const contact=oldPage.getByRole('region',{name:/^Contact Person/});
    await expect(contact.getByLabel('Full Name')).toBeDisabled();
    await expect(contact.getByLabel('Email')).toBeDisabled();
    await contact.getByLabel('Phone').fill('123');
    await oldPage.getByRole('button',{name:/Save Settings/}).click();
    await expect(oldPage.getByRole('alert').filter({hasText:'Enter a valid Philippine mobile or landline number'})).toBeVisible();
    assert.deepEqual(profilePatches,[]);
    assert.deepEqual(await read(legacy),oldRow);

    await contact.getByLabel('Phone').fill('(02) 8323-4567 ext. 012');
    await oldPage.getByRole('button',{name:/Save Settings/}).click();
    await expect(oldPage.getByText('Company profile saved.',{exact:true})).toBeVisible();
    const replacement=['Bulacan','Marilao','Abangan Norte','3019','22 Legacy Test Road'];
    assert.deepEqual(profilePatches,[{ addressComponents:Object.fromEntries(expectedNames.map((key,index)=>[key,replacement[index]])), phone:'(02) 8323-4567 ext. 012' }]);
    assert.deepEqual(parts(await read(legacy)),replacement);
    for (const [p,path] of [[oldPage,'/api/client/profile'],[admin,'/api/admin/clients/'+old.clientId]]) {
      const profile=await api(p,path);
      assert.deepEqual(parts(profile),replacement);
      assert.equal(profile.phone,'+63283234567 ext. 012');
      assert.equal(profile.industry,'Legacy manufacturing');
      assert.equal(profile.contactPerson,'Legacy Contact');
    }
    assert.equal((await api(admin,`/api/client-applications/${created.insertId}`)).companyAddress,'Unstructured synthetic address');
    const protectedUpdate=await authRequest(oldPage,'/api/client/profile',{method:'PATCH',body:{clientId:approved.id,companyName:'Changed',representativeFirstName:'Changed',username:'changed',email:'changed@example.invalid'}});
    assert.equal(protectedUpdate.status,400);
    assert.deepEqual(parts(await read(legacy)),replacement);
    assert.deepEqual(parts(await read(company)),imus);
    pass('Legacy client completed address and phone, invalid phone and protected writes were rejected, and Admin and Client read back the save');
  } finally { await browser.close(); }
}
