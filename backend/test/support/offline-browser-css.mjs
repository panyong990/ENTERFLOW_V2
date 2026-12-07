import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {compile} from '@tailwindcss/node';
import {Scanner} from '@tailwindcss/oxide';
import {fileURLToPath} from 'node:url';

let pending;
// Compile the current repository stylesheet in memory. Permanent fixtures must
// not require a temporary build from a previous developer session.
export function offlineBrowserCss(){
 return pending??=(async()=>{
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const fonts=(await readFile(new URL('../../../src/styles/fonts.css',import.meta.url),'utf8')).replace(/^\s*@import[^\r\n]*;[ \t]*(?:\r?\n|$)/gm,'');
  const compiler=await compile('@import "./src/styles/tailwind.css";\n@import "./src/styles/theme.css";\n'+fonts,{base:root,onDependency:()=>{}});
  const scanner=new Scanner({sources:[{base:path.join(root,'src'),pattern:'**/*.{js,ts,jsx,tsx}',negated:false}]});
  return compiler.build(scanner.scan());
 })().catch(error=>{pending=undefined;throw error;});
}
