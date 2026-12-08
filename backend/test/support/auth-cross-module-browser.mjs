import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {sketchBytes} from './auth-cross-module-fixture.mjs';

export async function authRequest(page,path,options={}) {
  return page.evaluate(async ({path,options})=>{
    const res=await fetch(path,{method:options.method ?? 'GET',
      ...(options.body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(options.body)})});
    const type=res.headers.get('content-type') ?? '';
    return {status:res.status,data:type.includes('application/json')?(await res.json()).data:null,
      ...(type.includes('image/')?{bytes:Array.from(new Uint8Array(await res.arrayBuffer()))}:{})};
  },{path,options});
}

export async function verifyAuthCrossModules({browser,origin,runtime,password,runId,primary,other,order,legacy,restrict,existingSessions}) {
  const failures=[];
  const check=async (name, test)=>{
    try {await test(); console.log('AUTH_CROSS_PASS '+name);}
    catch(error){const message=String(error.message).split('\n').filter(Boolean).slice(0,8).join(' ');const line=error.stack?.match(/auth-cross-module-browser\.mjs:\d+:\d+/)?.[0];failures.push(name);console.log(`AUTH_CROSS_FAIL ${name}: ${message} (${line??'unknown line'})`);}
  };
  const get=async (page,url)=>{
    const r=await authRequest(page,url);
    assert.equal(r.status,200,`${url} returned HTTP ${r.status}`);
    return r.data;
  };
  const includes=(value,part)=>assert.ok(JSON.stringify(value)?.includes(part),`Response does not contain ${part}`);
  const uniqueAbsent=(value)=>assert.doesNotMatch(JSON.stringify(value),/representative(?:First|Middle|Last)Name|representative_(?:first|middle|last)_name|passwordHash|password_hash/);
  const login=async (page,username,employee)=>{
    await page.goto(origin);
    if(employee) await page.getByRole('button',{name:/Employee\? Access staff/}).click();
    await page.getByLabel('Email or username').fill(username);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button',{name:'Sign In',exact:true}).click();
    const home=employee ? username.startsWith('owner_')?'Reports':'Dashboard' : 'Settings';
    await page.getByRole('button',{name:home,exact:true}).first().waitFor();
  };
  const as=async (user,employee,work)=>{
    const state=existingSessions[user];
    const ctx=await browser.newContext(state?{storageState:state}:{});
    try {
      const page=await ctx.newPage(); page.setDefaultTimeout(10000);
      await restrict(page);
      if(state) {await page.goto(origin);await page.getByRole('button',{name:employee?'Dashboard':'Settings',exact:true}).first().waitFor();}
      else {await login(page,user,employee);existingSessions[user]=await ctx.storageState();}
      await work(page);
    } finally {await ctx.close();}
  };
  const staff=(role,work)=>as(`${role}_${runId}`,true,work);
  const roleUi=async (page,tab,text)=>{
    await page.getByRole('button',{name:tab,exact:true}).first().click();
    await expect(page.getByText(text,{exact:false}).filter({visible:true}).first()).toBeVisible();
  };
  const oldContact=order.contact;
  const currentAddress='Browser updated address';
  const assertDenied=async (page,url,options)=>assert.ok([401,403,404].includes((await authRequest(page,url,options)).status),`Authorization not denied for ${url}`);
  const invoiceEndpoint=`/api/accounting/invoices/${order.invoice}`;
  const sketch=`/api/documents/client/orders/${order.inquiry}/items/${order.inquiryItem}/sketches`;
  const newName='Updated Browser Representative';
  const orderCard=page=>page.locator('article > button[aria-expanded]').first();
  await check('Admin structured edit, linked login identity, immutable submitted application',()=>staff('admin',async page=>{
    const url=`/api/admin/clients/${order.clientId}`;
    const client=await get(page,url);
    assert.equal(client.contactPerson,oldContact);
    includes(client,currentAddress);
    await roleUi(page,'Client Management',primary.company);
    await page.getByRole('button',{name:`Edit ${primary.company}`}).click();
    const edit=page.getByRole('dialog',{name:'Edit client details'});
    await edit.getByLabel('Representative first name').fill('Updated');
    await edit.getByLabel('Representative middle name').fill('Browser');
    await edit.getByLabel('Representative last name').fill('Representative');
    const [result]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith(url) && r.request().method()==='PATCH'),
      edit.getByRole('button',{name:'Save changes'}).click(),
    ]);
    assert.equal(result.status(),200,'Admin profile edit failed');
    const [[stored]]=await runtime.execute('SELECT c.contact_person contact,c.address_line1 address,c.representative_middle_name middle,u.full_name name,a.contact_person submitted,a.company_address submittedAddress FROM client c JOIN client_user cu USING(client_id) JOIN user_account u ON u.user_id=cu.client_user_id JOIN client_applications a ON a.created_user_id=u.user_id WHERE c.client_id=?',[order.clientId]);
    assert.deepEqual(stored,{contact:newName,address:currentAddress,middle:'Browser',name:newName,submitted:oldContact,submittedAddress:primary.address});
    const refreshed=await get(page,url);
    assert.equal(refreshed.contactPerson,newName);
    await edit.waitFor({state:'hidden'});
    await page.getByRole('button',{name:`View ${primary.company}`}).click();
    await expect(page.getByRole('dialog').getByText(newName,{exact:true})).toBeVisible();
  }));
  await check('Legacy approval, null names, login and Company Settings fallback',async()=>{
    await staff('admin',async page=>{
      const result=await authRequest(page,`/api/client-applications/${legacy.id}/approve`,{method:'POST',body:{}});
      assert.equal(result.status,200);
    });
    await as(legacy.username,false,async page=>{
      const profile=await get(page,'/api/client/profile');
      assert.equal(profile.contactPerson,legacy.contact);
      for(const name of ['representativeFirstName','representativeMiddleName','representativeLastName']) assert.equal(profile[name],null);
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('button',{name:/Contact Person/}).click();
      await expect(page.locator('input').filter({visible:true}).filter({hasNot:page.locator('button')}).and(page.locator('input:disabled')).first()).toHaveValue(legacy.contact);
    });
  });
  await check('Client synchronized identity, exact historical contact and document integrity',()=>as(primary.username,false,async page=>{
    const profile=await get(page,'/api/client/profile');
    assert.equal(profile.contactPerson,newName); assert.equal(profile.addressLine1,currentAddress);
    assert.equal(profile.representativeFirstName,'Updated');
    assert.equal(profile.representativeMiddleName,'Browser');
    assert.equal(profile.representativeLastName,'Representative');
    const row=await get(page,`/api/client/orders/${order.inquiry}`);
    assert.equal(row.contactPerson,oldContact); uniqueAbsent(row);
    const [[history]]=await runtime.execute('SELECT i.contact_person contact,q.place_of_delivery destination FROM inquiry i JOIN quotation q USING(inquiry_id) WHERE i.inquiry_id=? AND q.quotation_id=?',
      [order.inquiry,order.quotation]);
    assert.deepEqual(history,{contact:oldContact,destination:order.deliveryAddress});
    includes(await get(page,sketch),order.fileName);
    const image=await authRequest(page,`${sketch}/${order.doc}`);
    assert.equal(image.status,200); assert.deepEqual(Buffer.from(image.bytes),sketchBytes);
    await assertDenied(page,invoiceEndpoint);
    assert.equal((await authRequest(page,'/api/client/profile',{method:'PATCH',body:{representativeFirstName:'Unauthorized rename'}})).status,400);
  }));
  await check('Notifications owner, order link, read synchronization and hidden profile fields',()=>as(primary.username,false,async page=>{
    const notifications=await get(page,'/api/client/notifications');
    const notice=notifications.items.find(x=>x.id===order.notice);
    assert.equal(notice.orderId,order.inquiry); uniqueAbsent(notifications);
    await page.getByRole('button',{name:/Notifications \(\d+ unread\)/}).first().click();
    const noticeItem=page.getByText(order.noticeTitle,{exact:true});
    await noticeItem.waitFor();
    const [marked]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith(`/api/client/notifications/${order.notice}/read`) && r.request().method()==='PATCH'),
      noticeItem.click(),
    ]);
    assert.equal(marked.status(),200);
    const [[stored]]=await runtime.execute('SELECT is_read isRead,read_at readAt FROM notification WHERE notification_id=? AND user_id=?',[order.notice,order.buyer]);
    assert.equal(Number(stored.isRead),1); assert.ok(stored.readAt);
    assert.equal((await get(page,'/api/client/notifications')).items.find(x=>x.id===order.notice).isRead,true);
    await expect(orderCard(page)).toHaveAttribute('aria-expanded','true');
  }));
  await check('Authenticated Client sketch opens in Viewer and preserves expanded order',()=>as(primary.username,false,async page=>{
    await page.getByRole('button',{name:'Orders',exact:true}).first().click();
    const orderButton=orderCard(page);
    await orderButton.waitFor();
    if(await orderButton.getAttribute('aria-expanded')!=='true') await orderButton.click();
    await page.getByText(/Engineer sketch.*Synthetic registration workflow filter/).first().click();
    await page.getByRole('button',{name:`View engineer sketch: ${order.fileName}`}).click();
    const viewer=page.getByRole('dialog',{name:'Engineer sketch',exact:true});
    await expect(viewer.getByRole('img',{name:order.fileName})).toBeVisible();
    await expect(viewer.getByRole('link',{name:'Download',exact:true})).toHaveAttribute('download',order.fileName);
    await viewer.getByRole('button',{name:'Close preview'}).click();
    await expect(orderButton).toHaveAttribute('aria-expanded','true');
  }));
  await check('Two clients isolated across order, quotations, PO, files, and notifications',()=>as(other.username,false,async page=>{
    const profile=await get(page,'/api/client/profile');
    assert.equal(profile.companyName,other.company); assert.equal(profile.addressLine1,other.street); assert.equal(profile.companyAddress,other.address);
    for(const url of [`/api/client/orders/${order.inquiry}`,`/api/client/orders/${order.inquiry}/quotations`,`/api/client/orders/${order.inquiry}/purchase-order`,`${sketch}/${order.doc}`,`/api/documents/client/purchase-order-files/${order.doc}?purchaseOrderId=${order.po}`]) await assertDenied(page,url);
    assert.deepEqual(await get(page,sketch),[],'Unowned sketch list must reveal no metadata');
    await assertDenied(page,`/api/client/notifications/${order.notice}/read`,{method:'PATCH',body:{}});
    assert.ok(!(await get(page,'/api/client/notifications')).items.some(x=>x.id===order.notice));
  }));
  await check('Sales current directory, historical inquiry, quotation destination, PO reference',()=>staff('sales',async page=>{
    const client=await get(page,`/api/sales/clients/${order.clientId}`);
    assert.equal(client.contactPerson,newName); assert.equal(client.addressLine1,currentAddress);
    const salesOrder=await get(page,`/api/sales/orders/${order.inquiry}`);
    assert.equal(salesOrder.contactPerson,oldContact); uniqueAbsent(salesOrder);
    includes(await get(page,`/api/sales/orders/${order.inquiry}/quotations`),order.deliveryAddress);
    const po=await get(page,`/api/sales/orders/${order.inquiry}/purchase-order`);
    assert.equal(po.id,order.po); uniqueAbsent(po);
    console.log('AUTH_CROSS_API_PASS Sales directory, inquiry, quotation, PO');
    await get(page,'/api/sales/dashboard');
    await get(page,'/api/sales/top-clients');
    await roleUi(page,'Client Info Management',primary.company);
  }));
  await check('Engineering sketch linkage and authenticated Sales download',()=>staff('sales',async page=>{
    const url=sketch.replace('/client/','/sales/');
    includes(await get(page,url),order.fileName);
    const r=await authRequest(page,`${url}/${order.doc}`);
    assert.equal(r.status,200);assert.deepEqual(Buffer.from(r.bytes),sketchBytes);
  }));
  await check('Accounting invoice, recorded delivery address and rendered ledger',()=>staff('accounting',async page=>{
    const invoice=await get(page,invoiceEndpoint);
    includes(invoice,primary.company);
    const receipt=await get(page,`/api/phase2/accounting/delivery-receipts/${order.delivery}`);
    assert.equal(receipt.contactPerson,oldContact);assert.equal(receipt.placeOfDelivery,order.deliveryAddress);uniqueAbsent(receipt);
    console.log('AUTH_CROSS_API_PASS Accounting invoice and delivery receipt');
    await get(page,'/api/accounting/dashboard');
    await roleUi(page,'Payments Ledger',primary.company);
    await roleUi(page,'Delivery Receipts',primary.company);
  }));
  await check('Operations order, historical contact and rendered order list',()=>staff('operations',async page=>{
    const r=await get(page,`/api/phase2/operations/orders/${order.inquiry}`);
    includes(r,primary.company);includes(r,oldContact);uniqueAbsent(r);
    await assertDenied(page,`/api/admin/clients/${order.clientId}`);
    await roleUi(page,'Sales & Orders',primary.company);
  }));
  await check('Production linked job, item snapshot and rendered floor',()=>staff('production',async page=>{
    const r=await get(page,`/api/production/job-orders/${order.jo}`);
    includes(r,primary.company);includes(r,order.itemName);uniqueAbsent(r);
    console.log('AUTH_CROSS_API_PASS Production job detail');
    await page.getByRole('button',{name:'Production Floor',exact:true}).first().click();
    await page.getByRole('button',{name:'Filter production jobs'}).click();
    await page.getByRole('button',{name:'Choose Job Order Status filter'}).click();
    await page.getByRole('button',{name:'Completed',exact:true}).click();
    await expect(page.getByText(primary.company,{exact:false}).filter({visible:true}).first()).toBeVisible();
  }));
  await check('Warehouse linked shipment and historical waybill contact',()=>staff('warehouse',async page=>{
    const r=await get(page,`/api/warehouse/shipments/${order.delivery}`);
    includes(r,primary.company);includes(r,oldContact);uniqueAbsent(r);
    console.log('AUTH_CROSS_API_PASS Warehouse shipment');
    await roleUi(page,'Waybill History',primary.company);
  }));
  await check('Logistics current customer name and stored shipment destination',()=>staff('logistics',async page=>{
    const r=await get(page,`/api/logistics/shipments/${order.delivery}`);
    includes(r,primary.company);includes(r,order.deliveryAddress);uniqueAbsent(r);
    await roleUi(page,'Logistics',primary.company);
  }));
  await check('Owner current directory and historical reports sources',()=>staff('owner',async page=>{
    const profile=await get(page,`/api/owner/clients/${order.clientId}`);
    assert.equal(profile.contactPerson,newName);assert.equal(profile.addressLine1,currentAddress);
    const report=await get(page,`/api/owner/clients/${order.clientId}/history`);
    assert.ok(report.items.some(row=>row.kind==='inquiry' && row.id===order.inquiry));
    assert.ok(report.items.some(row=>row.kind==='job_order' && row.id===order.jo));uniqueAbsent(report);
    await page.getByRole('button',{name:'Reports',exact:true}).click();
    await expect(page.getByRole('heading',{name:/Reports/}).first()).toBeVisible();
    const [exported]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/api/owner/reports/sales',{timeout:30000}),
      page.getByRole('button',{name:'Generate Sales Report',exact:true}).click(),
    ]);
    assert.equal(exported.status(),200);
    const data=(await exported.json()).data;
    assert.equal(Buffer.from(data.pdf.base64,'base64').subarray(0,5).toString(),'%PDF-');
    const csv=Buffer.from(data.csv.base64,'base64').toString('utf8');
    assert.ok(csv.includes(primary.company),'Sales report must contain the synthetic transaction');
    assert.doesNotMatch(csv,/Browser updated address|Updated Browser Representative/);
    await expect(page.getByRole('button',{name:'Download CSV',exact:true})).toBeVisible();
  }));
  if(failures.length) throw Error(`Cross-module checks failed: ${failures.join('; ')}`);
}
