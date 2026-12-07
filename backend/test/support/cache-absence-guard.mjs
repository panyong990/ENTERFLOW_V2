// Fresh-checkout regression: prior generated CSS assets must not be prerequisites.
// Only old fixture cache paths are blocked; no files are moved or removed here.
import fs from 'node:fs/promises';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
const root=new URL('../../../',import.meta.url).href;
registerHooks({
 resolve(specifier,context,nextResolve){
  const url=new URL(specifier,context.parentURL??root).href;
  if(url.startsWith(root)&&/^\.step41[^/]*\.(?:mjs|js)$/.test(url.slice(root.length)))throw Error('Prior temporary root runner is unavailable in this portability fixture');
  return nextResolve(specifier,context);
 },
 load(url,context,nextLoad){
  if(url.startsWith(root)&&/^\.step41[^/]*\.(?:mjs|js)$/.test(url.slice(root.length)))throw Error('Prior temporary root runner is unavailable in this portability fixture');
  return nextLoad(url,context);
}});
const readdir=fs.readdir.bind(fs);
fs.readdir=async function(target,...args){
  const name=String(target).replaceAll('\\','/');
  if(name.includes('.vite/accounting-dashboard-build/assets')||name.includes('.vite/sales-dashboard-integration-build/assets'))throw Object.assign(Error('Prior temporary Vite CSS artifact is absent in this controlled fixture'),{code:'ENOENT'});
  return readdir(target,...args);
};
syncBuiltinESMExports();
