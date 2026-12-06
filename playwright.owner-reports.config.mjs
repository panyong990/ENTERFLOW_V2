import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./tests/owner-reports',fullyParallel:false,workers:1,timeout:60000,
  reporter:'list',outputDir:'./.vite/ceo-reports-acceptance/browser-synthetic',
  use:{baseURL:'http://localhost:5173',headless:true,viewport:{width:1600,height:1000},
    launchOptions:{executablePath:'C:/Users/Stephanie/AppData/Local/ms-playwright/chromium-1194/chrome-win/chrome.exe'},screenshot:'only-on-failure'}
});
