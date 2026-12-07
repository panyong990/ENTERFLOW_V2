// Explicit offline batches only. Inventory is read-only; execution needs --execute.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../../',import.meta.url));
const files=directory=>fs.readdirSync(path.join(root,directory),{withFileTypes:true}).flatMap(item=>item.isDirectory()?files(directory+'/'+item.name):[directory+'/'+item.name]);
export function inventory(){
  const backend=files('backend/src').filter(x=>x.endsWith('.test.js'));
  const frontend=files('src/app').filter(x=>x.endsWith('.test.mjs')&&!x.includes('.browser.'));
  const browser=files('src/app').filter(x=>x.endsWith('.browser.test.mjs'));
  const ancillary=['config','shared','scripts'].flatMap(files).filter(x=>/\.test\.m?js$/.test(x));
  const support=['backend/test/support/verification-isolation.test.mjs'];
  const proxy=['tests/auth-login.integration.test.mjs'];
  const groups={backend,frontend,browser,ancillary,support,proxy};
  for(const group of Object.values(groups))group.sort();
  const heldFiles=[...fs.readdirSync(path.join(root,'backend/test'),{withFileTypes:true}).filter(x=>x.isFile()&&x.name.includes('.test.')).map(x=>({path:'backend/test/'+x.name,reason:x.name==='database-tls.fixture.test.js'?'Synthetic TLS only: separately review OpenSSL prerequisite; OPENSSL_EXE supports other machines':'Standalone database/runtime/audit suite: separate isolation and authorization review'})),...fs.readdirSync(path.join(root,'backend/test/support'),{withFileTypes:true}).filter(x=>x.isFile()&&x.name.includes('.test.')&&x.name!=='verification-isolation.test.mjs').map(x=>({path:'backend/test/support/'+x.name,reason:'Closed Task002/admin/schema-support scope: held for explicit scope review; no runtime rerun inferred'})),...files('tests').filter(x=>x.endsWith('.spec.mjs')).map(x=>({path:x,reason:'Browser service/account environment suite: held; no live window granted by inventory'}))];
  return {groups,counts:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length])),heldFiles,hashes:Object.fromEntries(Object.values(groups).flat().map(n=>[n,createHash('sha256').update(fs.readFileSync(path.join(root,n))).digest('hex')])),excluded:['database/ and all migrations/ledger/history/checksums (not enumerated)','backend/test/local/, closed Task002 runtime/integration infrastructure','Live MySQL, live browser .spec suites, account/admin/storage/database tools']};
}
export function command(group,members){
  const hooks=['--import','./backend/test/support/mock-database.js','--import','./backend/test/phase2-offline-env.mjs'];
  if(group==='browser')hooks.push('--import','./backend/test/support/offline-browser-guard.mjs','--import','./backend/test/support/cache-absence-guard.mjs');
  return [...hooks,'--test','--test-concurrency=1','--test-reporter=tap',...members];
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,arg,approval,output]=process.argv.slice(2),data=inventory();
  if(mode==='--inventory'&&arg){fs.writeFileSync(arg,JSON.stringify(data,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(data.counts));}
  else if(mode==='--batch'&&data.groups[arg]&&approval==='--execute'&&output){
    const target=path.resolve(output);fs.mkdirSync(target,{recursive:true});
    const args=command(arg,data.groups[arg]);
    // Do not inherit private DB/session/cloud credentials or NODE_OPTIONS hooks.
    const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE','COMSPEC','PATHEXT','PROGRAMFILES','PROGRAMFILES(X86)','PROCESSOR_ARCHITECTURE'].includes(key.toUpperCase())));
    env.NO_COLOR='1';const fd=fs.openSync(path.join(target,arg+'.tap'),'wx');
    const result=spawnSync(process.execPath,args,{cwd:root,env,stdio:['ignore',fd,fd],timeout:900000,windowsHide:true});fs.closeSync(fd);
    fs.writeFileSync(path.join(target,arg+'.json'),JSON.stringify({args,exit:result.status,errorCode:result.error?.code,inventory:data},null,2)+'\n',{flag:'wx'});
    process.exitCode=result.status??1;
  }else throw Error('Use --inventory <new-json-file>, or --batch <name> --execute <new-evidence-directory>. No live tests are supported.');
}
