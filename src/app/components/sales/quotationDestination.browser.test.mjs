import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { offlineBrowserCss } from '../../../../backend/test/support/offline-browser-css.mjs';

let browser, bundle, css;
before(async () => {
  css = await offlineBrowserCss();
  const stubs = {
    materials: 'export const useMaterials = () => ({rawMaterials: []})',
    orders: 'export const useOrders = () => ({generateQuotationNumber: () => "DEMO-FIXTURE"})',
    stockRequests: 'export const useStockRequests = () => ({requests: []})',
    session: 'export const useSession = () => ({name: "Test Sales"})',
  };
  bundle = (await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { toast } from 'sonner';
      import { QuotationBuilder } from './src/app/components/QuotationBuilder';
      import { ModalShell } from './src/app/components/sales/QuotationModalShell';
      window.actions = [];
      window.errors = [];
      toast.error = message => window.errors.push(message);
      const root = createRoot(document.getElementById('root'));
      window.mount = ({saved, demo, registeredCompanyAddress}) => {
        const record = (action, doc) => window.actions.push({action, doc});
        const inquiry = { id:'19', code:'INQ-019', clientName:'Maynilad', companyAddress:'Company office only',
          contactPerson:'Saved inquiry representative', paymentTerms:'15-Day Terms', products:[{type:'Filter',qty:3}], quotationDoc:saved };
        root.render(<ModalShell title="Quotation" closeOnBackdrop={false} onClose={() => root.render(null)}>
          <QuotationBuilder inquiry={inquiry} manufacturingUnitCost={12.50} vatType="Exclusive"
            onSendToClient={doc => record('demo', doc)} serverPreparation={demo ? undefined : {
              busy:false, registeredCompanyAddress, onSaveDraft:doc => record('draft',doc), onSendToClient:doc => record('sent',doc) }} />
        </ModalShell>);
      };
    ` }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'import.meta.env.DEV': 'true' },
    plugins: [{ name: 'local-fixtures', setup(builder) {
      builder.onResolve({ filter: /^\.\.\/store\/(materials|orders|stockRequests|session)$/ }, ({path}) => ({path: path.split('/').at(-1), namespace: 'fixture'}));
      builder.onLoad({ filter: /.*/, namespace:'fixture' }, ({path}) => ({contents:stubs[path], loader:'js'}));
    } }],
  })).outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function pageFor(t, options = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => route.request().url() === 'http://quote.fixture/'
    ? route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}) : route.abort());
  await page.goto('http://quote.fixture/');
  await page.clock.setFixedTime(new Date('2026-12-08T16:15:00Z'));
  await page.addStyleTag({ content:css });
  await page.addScriptTag({ content:bundle });
  await page.evaluate(options => window.mount(options), options);
  await expect(page.getByRole('dialog', {name:'Quotation'})).toBeVisible();
  return page;
}

const method = page => page.locator('select').filter({has:page.locator('option[value="Client Pick-up"]')});
const actions = page => page.evaluate(() => window.actions);
const errors = page => page.evaluate(() => window.errors);
const draft = page => page.getByRole('button',{name:'Save draft',exact:true});
const send = page => page.getByRole('button',{name:/Send to Client/});
const preview = page => page.locator('.quotation-preview-print-root');
const freight = page => page.locator('input[step="0.01"]:not([readonly])');
const destination = page => page.getByLabel('Place of Delivery', {exact:true});

test('delivery and validity field values use the surrounding compact typography', async t => {
  const page = await pageFor(t,{registeredCompanyAddress:'100 Registered Street'});
  const values = await Promise.all([destination(page),page.getByLabel('Validity duration'),page.getByLabel('Valid Until',{exact:true})].map(field=>field.evaluate(el=>{const s=getComputedStyle(el);return {font:s.fontSize,family:s.fontFamily,weight:s.fontWeight,line:s.lineHeight}})));
  console.log('QUOTATION_FIELD_TYPOGRAPHY',JSON.stringify(values));
  for(const value of values){assert.equal(value.font,'12px');assert.equal(value.weight,'400');assert.equal(value.line,'18px');assert.match(value.family,/Inter/);}
});

test('both modes show the five terms in order with a read-only, wrapping destination', async t => {
  const address = 'Building 3, Unit 2, Lot 14, SyntheticallyLongStreetNameThatStillNeedsToWrapWithoutTruncation, Alicia, Quezon City, Metro Manila 0123';
  for (const demo of [false, true]) {
    const page = await pageFor(t, demo ? {demo,saved:{placeOfDelivery:address}} : {registeredCompanyAddress:address});
    const terms = page.getByText('Terms and Conditions', {exact:true}).locator('..');
    assert.deepEqual(await terms.locator('label').allTextContents(),
      ['Terms of Payment','Time of Delivery','Place of Delivery','Validity Duration','Estimated Valid Until']);
    const field = destination(page);
    await expect(field).toBeVisible();
    assert.equal(await field.textContent(),address);
    assert.equal(await field.evaluate(element=>element.tagName),'OUTPUT');
    assert.equal(await field.evaluate(element=>element.isContentEditable),false);
    await expect(field).toHaveCSS('white-space','pre-wrap');
    await expect(field).toHaveCSS('overflow-wrap','anywhere');
    await expect(field.locator('..').locator('input,textarea,select,svg,button,[contenteditable]')).toHaveCount(0);
    await expect(field).toHaveAccessibleDescription(demo ? 'Uses the destination saved with this quotation.'
      : 'Automatically populated from the registered company address.');
  }
});

test('a new demo quotation can send a pickup without borrowing a real or unsaved address', async t => {
  const page = await pageFor(t,{demo:true,registeredCompanyAddress:'Real address outside Demo'});
  await expect(destination(page)).toHaveText('Unavailable');
  await expect(destination(page)).toHaveAccessibleDescription('This demo inquiry has no saved delivery destination.');
  await page.getByRole('button', {name:/Add shipping/}).click();
  await method(page).selectOption('Client Pick-up');
  await freight(page).fill('30');
  await page.getByLabel('Time of Delivery').selectOption('1 week');
  await expect(destination(page)).toHaveText('Pick up from Enter-Fil warehouse');
  await send(page).click();
  assert.deepEqual((await actions(page)).map(({action,doc})=>[action,doc.placeOfDelivery]),
    [['demo','Pick up from Enter-Fil warehouse']]);
});

test('compact duration keeps the numeric controls and recalculates the full-width output in Manila time', async t => {
  const page = await pageFor(t);
  const duration = page.getByRole('spinbutton',{name:'Validity duration'});
  const until = page.getByLabel('Valid Until',{exact:true});
  await expect(duration).toHaveCSS('width','56px');
  await expect(duration.locator('..').getByText('calendar days',{exact:true})).toBeVisible();
  await expect(duration).toHaveValue('3');
  await expect(until).toHaveText('Dec 12, 2026');
  await expect(until).toHaveClass(/(?:^|\s)w-full(?:\s|$)/);
  await duration.fill('12');
  await expect(until).toHaveText('Dec 21, 2026');
  await duration.press('ArrowUp');
  await expect(duration).toHaveValue('13');
  await expect(until).toHaveText('Dec 22, 2026');
});

test('new pickup saves and sends the warehouse instruction with the selected terms', async t => {
  const page = await pageFor(t,{registeredCompanyAddress:'100 Registered Street'});
  await page.getByRole('button', {name:/Add shipping/}).click();
  await method(page).selectOption('Client Pick-up');
  await expect(destination(page)).toHaveText('Pick up from Enter-Fil warehouse');
  await expect(destination(page)).toHaveAccessibleDescription('Uses the Enter-Fil warehouse pickup location.');
  await page.getByLabel('Time of Delivery').selectOption('1 week');
  await page.getByLabel('Validity duration').fill('12');
  await draft(page).click();
  await send(page).click();
  assert.match((await errors(page)).at(-1), /shipping amount greater than zero/);
  await freight(page).fill('30');
  await send(page).click();
  const results = await actions(page);
  assert.deepEqual(results.map(row=>row.action), ['draft','sent']);
  for (const {doc} of results) {
    assert.equal(doc.placeOfDelivery, 'Pick up from Enter-Fil warehouse');
    assert.equal(doc.deliveryMethod, 'Client Pick-up');
    assert.equal(doc.termsOfPayment, '15-Day Terms');
    assert.equal(doc.validityDays, 12);
  }
  assert.equal(results[1].doc.shipping.amount,30);
});

test('new shipments automatically preview, save and send the authenticated registered address', async t => {
  for (const registeredCompanyAddress of ['Unit 4, Alicia, Quezon City, Metro Manila 0123','100 Legacy Road, Pasig 1600']) {
    const page = await pageFor(t,{registeredCompanyAddress});
    await expect(destination(page)).toHaveText(registeredCompanyAddress);
    await draft(page).click();
    await page.getByRole('button', {name:/Add shipping/}).click();
    await method(page).selectOption('AP Cargo');
    await freight(page).fill('30');
    await page.getByLabel('Time of Delivery').selectOption('1 week');
    await page.getByRole('button',{name:'Preview Quotation'}).click();
    await expect(preview(page).getByText(registeredCompanyAddress,{exact:true}).first()).toBeVisible();
    await preview(page).getByRole('button',{name:'Close'}).click();
    await send(page).click();
    assert.deepEqual((await actions(page)).map(({action,doc})=>[action,doc.placeOfDelivery]),
      [['draft',registeredCompanyAddress],['sent',registeredCompanyAddress]]);
  }
});

test('a shipment without a recorded destination cannot write and its preview stays usable', async t => {
  const page = await pageFor(t);
  await expect(destination(page)).toHaveText('Unavailable');
  await expect(destination(page)).toHaveAccessibleDescription(/Update the registered company address in the client profile/);
  await page.getByRole('button', {name:/Add shipping/}).click();
  await method(page).selectOption('AP Cargo');
  await freight(page).fill('30');
  await draft(page).click();
  await send(page).click();
  assert.deepEqual(await actions(page), []);
  assert.equal((await errors(page)).filter(message=>message.includes('Update the registered company address in the client profile')).length,2);
  await page.getByRole('button',{name:'Preview Quotation'}).click();
  await expect(preview(page)).toBeVisible();
  await expect(preview(page).getByText('Company office only')).toHaveCount(0);
  await preview(page).getByRole('button',{name:'Close'}).click();
  const dialog = page.getByRole('dialog',{name:'Quotation'});
  await dialog.locator('..').dispatchEvent('click');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Close'}).click();
  await expect(dialog).toHaveCount(0);
});

test('the saved destination survives preview, draft and send without following the company address', async t => {
  const placeOfDelivery = '  Record-specific site\nGate 2  ';
  const page = await pageFor(t,{registeredCompanyAddress:'Updated registered office',saved:{placeOfDelivery, deliveryMethod:'AP Cargo',
    shipping:{label:'AP Cargo',amount:30,includeInUnit:false}}});
  assert.equal(await destination(page).textContent(),placeOfDelivery);
  await expect(destination(page)).toHaveAccessibleDescription('Uses the destination saved with this quotation.');
  await draft(page).click();
  await send(page).click();
  assert.deepEqual((await actions(page)).map(({action,doc})=>[action,doc.placeOfDelivery]), [['draft',placeOfDelivery],['sent',placeOfDelivery]]);
  await page.getByRole('button',{name:'Preview Quotation'}).click();
  await expect(preview(page).getByText('Record-specific site Gate 2').first()).toBeVisible();
  await expect(preview(page).getByText('Saved inquiry representative',{exact:true})).toBeVisible();
  await page.emulateMedia({media:'print'});
  await expect(preview(page).getByText('Saved inquiry representative',{exact:true})).toBeVisible();
  await page.emulateMedia({media:'screen'});
  await preview(page).getByRole('button',{name:'Close'}).click();
  await method(page).selectOption('Client Pick-up');
  await draft(page).click();
  assert.equal((await actions(page)).length,2);
  assert.match((await errors(page)).at(-1), /Restore the saved delivery method/);
});
