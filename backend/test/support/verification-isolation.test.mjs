import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {allowsOfflineAsset} from './offline-browser-guard.mjs';
import {readOnlyRouteDecision} from './read-only-browser.mjs';
import {rolePolicy} from './read-only-role-policy.mjs';
import {isolatedBuildConfig,repositoryRoot} from '../../../scripts/verification/isolated-build.mjs';
import './cache-absence-guard.mjs';
import {readdir} from 'node:fs/promises';

test('portability preload rejects legacy root imports and old CSS-cache prerequisites',async()=>{
  await assert.rejects(import(new URL('../../../.step411-gitd-browser-guard.mjs',import.meta.url).href),/Prior temporary root runner is unavailable/);
  for(const directory of ['accounting-dashboard-build','sales-dashboard-integration-build'])await assert.rejects(readdir(path.join(repositoryRoot,'.vite',directory,'assets')),{code:'ENOENT'});
});

test('offline asset policy blocks external, API and mutation traffic',()=>{
  assert.equal(allowsOfflineAsset('http://127.0.0.1:1234/bundle.js','GET'),true);
  for(const [url,method] of [['https://example.invalid/font','GET'],['http://localhost:1234/api/orders','GET'],['http://localhost:1234/api','GET'],['http://localhost:1234/%61pi/orders','GET'],['http://localhost:1234/file','POST']])assert.equal(allowsOfflineAsset(url,method),false);
});
for(const entry of ['newContext','newPage'])test(`offline guard protects ${entry}, allows fixture handlers and blocks unhandled requests`,async t=>{
  let apiHits=0,upgrades=0;
  const server=createServer((req,res)=>{if(req.url.startsWith('/api/'))apiHits++;res.end('<!doctype html><title>Fixture</title>');});
  server.on('upgrade',(_req,socket)=>{upgrades++;socket.destroy();});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const page=entry==='newContext'?await(await browser.newContext({serviceWorkers:'allow'})).newPage():await browser.newPage({serviceWorkers:'allow'});
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.route('**/api/intercepted',route=>route.fulfill({status:200,body:'fixture'}));
  assert.equal(await page.evaluate(()=>fetch('/api/intercepted',{method:'POST'}).then(r=>r.text())),'fixture');
  for(const url of ['/api/unhandled','http://example.invalid/api/unhandled'])assert.equal(await page.evaluate(url=>fetch(url).then(()=>false,()=>true),url),true);
  assert.equal(await page.evaluate(()=>fetch('/unhandled-write',{method:'POST'}).then(()=>false,()=>true)),true);
  await page.evaluate(()=>new Promise(resolve=>{const socket=new WebSocket(location.origin.replace('http:','ws:')+'/socket');socket.onclose=()=>resolve();socket.onerror=()=>resolve();}));
  assert.equal(apiHits,0);assert.equal(upgrades,0);
});

test('mock database preload blocks eager singleton imports without credentials',()=>{
  const hook=new URL('./mock-database.js',import.meta.url).href,offline=new URL('../phase2-offline-env.mjs',import.meta.url).href;
  const database=new URL('../../src/config/database.js',import.meta.url).href;
  const result=spawnSync(process.execPath,['--import',hook,'--import',offline,'--input-type=module','--eval',`import assert from 'node:assert/strict';const {pool}=await import(${JSON.stringify(database)});for(const key of ['query','execute','getConnection'])assert.throws(()=>pool[key](),/Live database access is disabled/);`],{cwd:path.dirname(repositoryRoot),encoding:'utf8',env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP}});
  assert.equal(result.status,0,result.stderr);
});
test('read-only guard requires approved current window and exact reviewed GET routes',()=>{
  const now=Date.parse('2026-12-07T00:00:00Z'),scope={approved:true,startsAt:'2026-12-06T23:00:00Z',expiresAt:'2026-12-07T01:00:00Z'},policy=rolePolicy('sales');
  const decide=(url,method='GET',s=scope,time=now)=>readOnlyRouteDecision(s,policy,new URL(url),method,time).allow;
  assert.equal(decide('http://127.0.0.1:5173/api/sales/orders/19'),true);
  for(const url of ['http://127.0.0.1:5173/api/admin/roles','http://127.0.0.1:3107/api/sales/orders/19','https://example.invalid/'])assert.equal(decide(url),false);
  for(const method of ['POST','PATCH','DELETE'])assert.equal(decide('http://127.0.0.1:5173/api/sales/orders/19',method),false);
  assert.equal(decide('http://127.0.0.1:5173/', 'GET',{...scope,approved:false}),false);
  assert.equal(decide('http://127.0.0.1:5173/', 'GET',scope,Date.parse(scope.expiresAt)),false);
  assert.equal(decide('http://127.0.0.1:5173/', 'GET',scope,Date.parse(scope.startsAt)-1),false);
});
test('retained role policy does not widen records, roles or pagination',()=>{
  assert.equal(rolePolicy('kimcom')(new URL('http://localhost/api/owner/dashboard')),false);
  assert.equal(rolePolicy('sales')(new URL('http://localhost/api/sales/orders/999')),false);
  assert.equal(rolePolicy('sales')(new URL('http://localhost/api/sales/orders?pageSize=1000')),false);
  assert.equal(rolePolicy('unknown')(new URL('http://localhost/api/inventory')),false);
});
test('isolated build never loads dotenv or empties tracked repository output',()=>{
  for(const output of [undefined,'relative',repositoryRoot,path.join(repositoryRoot,'dist'),path.join(repositoryRoot,'.vite')])assert.throws(()=>isolatedBuildConfig(output));
  const output=path.resolve(repositoryRoot,'..','synthetic-verification-output');
  const config=isolatedBuildConfig(output);
  assert.equal(config.configFile,false);assert.equal(config.envFile,false);assert.equal(config.build.emptyOutDir,false);
  assert.equal(config.root,repositoryRoot);assert.equal(config.build.outDir,path.join(output,'production-build'));
});
