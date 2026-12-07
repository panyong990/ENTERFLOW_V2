// Production verification without dotenv or writes to tracked dist.
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const repositoryRoot=fileURLToPath(new URL('../../',import.meta.url));
export function isolatedBuildConfig(output){
  if(!output||!path.isAbsolute(output))throw Error('An absolute external output directory is required');
  const relative=path.relative(repositoryRoot,path.resolve(output));
  if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('Build output must be outside the repository');
  return {root:repositoryRoot,configFile:false,envFile:false,
    cacheDir:path.join(output,'vite-cache'),
    plugins:[{name:'figma-asset-resolver',resolveId(id){if(id.startsWith('figma:asset/'))return path.resolve(repositoryRoot,'src/assets',id.replace('figma:asset/',''));}},react(),tailwindcss()],
    resolve:{alias:{'@':path.resolve(repositoryRoot,'src')}},assetsInclude:['**/*.svg','**/*.csv'],
    build:{outDir:path.join(output,'production-build'),emptyOutDir:false}};
}
export const runIsolatedBuild=output=>build(isolatedBuildConfig(output));
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await runIsolatedBuild(process.argv[2]);
