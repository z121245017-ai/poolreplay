// Explicit opt-in. This smoke uses only the keyless public API.
import { createServer } from 'node:http';
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { launch } from './chromium.mjs';
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(readFileSync('dist/offline.html'));});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await launch(), page=await browser.newPage(),responses=[];
try{
  page.on('response',r=>{if(r.url().startsWith('https://api.geckoterminal.com/'))responses.push({url:r.url(),status:r.status()});});
  page.on('requestfailed',r=>{if(r.url().startsWith('https://api.geckoterminal.com/'))responses.push({url:r.url(),error:r.failure()?.errorText});});
  await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('button',{name:'Live data',exact:true}).click();
  await page.getByLabel('Timeframe',{exact:true}).selectOption('hour');
  await page.getByRole('button',{name:'Load live pool'}).click();await page.waitForFunction(()=>{let s=document.querySelector('.live-status')?.textContent||'';return s.startsWith('Loaded ')||s.includes('showing the frozen cohort');},{},{timeout:45000});
  const status=await page.locator('.live-status').textContent(),successful=status.startsWith('Loaded ');
  if(successful){await page.getByRole('button',{name:'Open live replay'}).click();await page.locator('.contextbar strong').filter({hasText:'Live GeckoTerminal'}).waitFor();}
  const r={utc:new Date().toISOString(),browser:browser.version(),mode:'keyless/hour; closed bars',success:successful,status,sourceLabel:await page.locator('.contextbar strong').textContent(),responses};
  mkdirSync('docs/qa',{recursive:true});writeFileSync('docs/qa/live-public.json',JSON.stringify(r,null,2)+'\n');console.log(JSON.stringify(r));
  if(!successful)process.exitCode=2;
}finally{await browser.close();server.close();}
