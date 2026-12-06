import {test,expect} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {reportsFixture} from '../../backend/test/owner-reports-fixtures.mjs';
import {reportBuilders} from '../../backend/test/owner-reports-live.mjs';
import {renderOwnerReportPdf} from '../../backend/src/phase2/owner-report-pdf.js';
import {renderOwnerReportCsv} from '../../backend/src/phase2/owner-report-csv.js';

const names={executive:'Executive Summary Report',revenue:'Revenue Report',sales:'Sales Report',production:'Production Report',inventory:'Inventory Report',logistics:'Logistics Report',payments:'Payments Report'};
async function setup(page){
  const state={calls:[],errors:[],failure:false,malformed:false,wait:null,bundles:[]};
  page.on('pageerror',error=>state.errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-05T08:00:00.000Z'));
  await page.route(url=>url.pathname.startsWith('/api/'),async route=>{
    const request=route.request(),url=new URL(request.url()),p=url.pathname;
    if(request.method()!=='GET')throw Error('Unexpected mutation in Reports browser test');
    const ok=data=>route.fulfill({json:{success:true,data}});
    if(p==='/api/auth/me')return ok({userId:'8',roleCode:'owner',accountType:'employee',displayName:'Synthetic CEO'});
    if(p.startsWith('/api/owner/reports/')){
      const key=p.split('/').at(-1),month=url.searchParams.get('month');
      state.calls.push({key,month});if(state.wait)await state.wait;
      if(state.failure)return route.fulfill({status:503,json:{success:false,message:'Synthetic report source unavailable'}});
      const fixture=reportsFixture(month);
      const model={...reportBuilders[key](key==='executive'?fixture:fixture[key]),generatedBy:'Owner / CEO (Account ID 8)'};
      const stem='EnterFlow_'+key[0].toUpperCase()+key.slice(1)+'_'+month;
      const data={title:model.title,month:state.malformed?'2026-01':month,generatedAt:model.generatedAt,generatedBy:model.generatedBy,
        pdf:{filename:stem+'.pdf',mimeType:'application/pdf',base64:(await renderOwnerReportPdf(model)).toString('base64')},
        csv:{filename:stem+'.csv',mimeType:'text/csv;charset=utf-8',base64:Buffer.from(renderOwnerReportCsv(model),'utf8').toString('base64')}};
      state.bundles.push(data);return ok(data);
    }
    if(p.includes('notifications'))return ok({items:[],total:0,page:1,pageSize:25,unreadCount:0});
    // The initial All Analytics view is outside this isolated Reports fixture.
    return route.fulfill({status:503,json:{success:false,message:'Outside Reports fixture'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Reports',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Executive Reports',exact:true})).toBeVisible();
  return state;
}
for(const [key,title] of Object.entries(names)){
  test(key+': real CEO card, PDF.js preview, byte-identical PDF/CSV downloads and regeneration',async({page},info)=>{
    const state=await setup(page);
    const button=page.getByRole('button',{name:'Generate '+title,exact:true});
    await expect(button).toBeEnabled();await button.click();
    await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible();
    await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toBeVisible();
    const bundle=state.bundles.at(-1);
    for(const type of ['pdf','csv']){
      const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download '+type.toUpperCase(),exact:true}).click()]);
      expect(download.suggestedFilename()).toBe(bundle[type].filename);
      const file=info.outputPath(bundle[type].filename);await download.saveAs(file);
      expect((await readFile(file)).equals(Buffer.from(bundle[type].base64,'base64'))).toBe(true);
    }
    const next=page.getByRole('button',{name:'Next PDF page',exact:true});
    if(await next.isEnabled()){
      await next.click();await expect(page.locator('canvas[aria-label="Report PDF page 2"]')).toBeVisible();
    }
    await page.getByRole('button',{name:'Regenerate',exact:true}).click();
    await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible();
    expect(state.calls.filter(row=>row.key===key)).toHaveLength(2);
    await page.screenshot({path:info.outputPath(key+'-preview.png'),fullPage:true});
    expect(state.errors).toEqual([]);
  });
}
test('Month changes invalidate completed and delayed reports; downloads stay unavailable until new generation',async({page})=>{
  const state=await setup(page);
  await page.getByRole('button',{name:'Generate Logistics Report',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toBeVisible();
  await page.getByLabel('Reporting Period',{exact:true}).fill('2026-11');
  await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toHaveCount(0);
  let release;state.wait=new Promise(resolve=>{release=resolve;});
  await page.getByRole('button',{name:'Generate Revenue Report',exact:true}).click();
  await expect(page.getByText('Preparing the complete report document...')).toBeVisible();
  await page.getByLabel('Reporting Period',{exact:true}).fill('2026-10');release();state.wait=null;
  await expect(page.getByRole('button',{name:'Generate Revenue Report',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Generate Revenue Report',exact:true}).click();
  await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible();
  expect(state.bundles.at(-1).month).toBe('2026-10');expect(state.errors).toEqual([]);
});
test('Source failures and mismatched response months do not expose stale downloads',async({page})=>{
  const state=await setup(page);state.failure=true;
  await page.getByRole('button',{name:'Generate Payments Report',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Synthetic report source unavailable'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toHaveCount(0);
  state.failure=false;state.malformed=true;
  await page.getByRole('button',{name:'Generate Payments Report',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Invalid report response'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Download CSV',exact:true})).toHaveCount(0);
  state.malformed=false;
  await page.getByRole('button',{name:'Generate Payments Report',exact:true}).click();
  await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible();expect(state.errors).toEqual([]);
});
