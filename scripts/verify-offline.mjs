// The only navigation is a file URL. Count attempts, including blocked requests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launch, offline } from './chromium.mjs';
import { formatReport, snapshotSHA256 } from '../core/report.ts';

function measure(capture) {
  const failures=new Set();
  const doc=document.documentElement, width=innerWidth;
  const overflow=Math.max(0,doc.scrollWidth-width,document.body.scrollWidth-width);
  const visible=el=>el.checkVisibility({visibilityProperty:true}) && el.getClientRects().length>0;
  const label=el=>el.localName+'.'+[...el.classList].join('.');
  const check=(box,el)=>{
    if (box.left<-.5 || box.right>width+.5) failures.add(label(el)+' off screen');
    if (capture && box.top<innerHeight && box.bottom>innerHeight+.5) failures.add(label(el)+' crosses screenshot edge');
    for (let node=el;node && node!==document.body;node=node.parentElement) {
      const style=getComputedStyle(node);
      const bounds=node.getBoundingClientRect();
      if (style.overflowX!=='visible' && (box.left<bounds.left-1 || box.right>bounds.right+1))
        failures.add(label(el)+' clipped horizontally in '+label(node));
      if (style.overflowY!=='visible' && (box.top<bounds.top-1 || box.bottom>bounds.bottom+1))
        failures.add(label(el)+' clipped vertically in '+label(node));
    }
  };
  let elements=0,fragments=0;
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const box=el.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    elements++;
    if (box.left<-.5 || box.right>width+.5) failures.add(label(el)+' out of viewport width');
    if (el.matches('svg,button,input,textarea,select,summary,dialog,.panel,.score,.presets')) {
      check(box,el.parentElement);
      if (el.clientWidth>0 && el.scrollWidth>el.clientWidth+1) failures.add(label(el)+' internal overflow');
    }
    if (el.matches('input,textarea,button,select') && el.scrollHeight>el.clientHeight+1) failures.add(label(el)+' control height');
    if (el.matches('svg text')) {
      const root=el.ownerSVGElement.getBoundingClientRect();
      if (box.x<root.x-1 || box.right>root.right+1 || box.top<root.top-1 || box.bottom>root.bottom+1)
        failures.add('chart label outside viewBox');
    }
  }
  const labels=[...document.querySelectorAll('.chart text')].map(n=>n.getBoundingClientRect());
  labels.forEach((a,i)=>{for(const b of labels.slice(i+1))
    if (a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top) failures.add('overlapping chart labels');
  });
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node=walker.currentNode, el=node.parentElement;
    if (!el || !node.textContent.trim() || !visible(el) || el.closest('option,script,style')) continue;
    const range=document.createRange();range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (!box.width || !box.height) continue;
      fragments++;check(box,el);
    }
  }
  return {overflow,failures:[...failures],elements,fragments};
}

const sha=data=>createHash('sha256').update(data).digest('hex');
const dir='artifacts/screenshots';
mkdirSync(dir,{recursive:true});
mkdirSync('artifacts/reports',{recursive:true});
const browser=await launch();
const receipt={browser:browser.version(),mode:'offline, local single HTML, empty key',
  offlineSHA256:sha(readFileSync('dist/offline.html')),snapshotSHA256,viewports:[]};
try {
  for (const [width,height] of [[1280,800],[390,844]]) {
    const context=await browser.newContext({viewport:{width,height},offline:true,deviceScaleFactor:1,
      acceptDownloads:true,serviceWorkers:'block',hasTouch:width<500,locale:'en-US',timezoneId:'UTC'});
    const page=await context.newPage();
    const checks=[],downloads=[],errors=[];
    let externalRequests=0,blockedRoutes=0,consoleWarnings=0;
    context.on('request',r=>{if (!/^(file|data|blob):/.test(r.url())) externalRequests++;});
    await context.route(/^https?:/,route=>{blockedRoutes++;return route.abort();});
    page.on('websocket',()=>{externalRequests++;});
    page.on('pageerror',e=>errors.push(e.name));
    page.on('console',msg=>{
      if (msg.type()==='error') errors.push('console error');
      if (msg.type()==='warning') consoleWarnings++;
    });
    page.setDefaultTimeout(6000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const layout=async(name,capture=false)=>{
      await page.evaluate(()=>document.fonts.ready.then(()=>new Promise(resolve=>
        requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
      const {overflow,failures,elements,fragments}=await page.evaluate(measure,capture);
      assert.equal(overflow,0,width+' '+name+' horizontal overflow');
      assert.deepEqual(failures,[],width+' '+name+' · '+failures.join(', '));
      assert(elements>10 && fragments>10);
      checks.push({name,elements,fragments,overflowPx:overflow,clipped:failures.length});
    };
    const getFile=async(name,filename)=>{
      const [download]=await Promise.all([page.waitForEvent('download'),click(name)]);
      assert.equal(download.suggestedFilename(),filename);
      const bytes=readFileSync(await download.path());
      downloads.push({filename,sha256:sha(bytes),bytes:bytes.length});
      return bytes.toString('utf8');
    };
    await page.goto(offline);
    await page.getByRole('heading',{name:'Cohort replay'}).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    assert.equal(await page.locator('.credits').getByText('Data provided by CoinGecko',{exact:true}).getAttribute('href'),'https://www.coingecko.com/');
    const scenario=width===1280?'Thin depth':'Base case';
    await click(scenario);
    await page.mouse.move(0,0);
    await page.evaluate(()=>window.scrollTo(0,0));
    await layout('Capture · '+scenario,true);
    const file=dir+'/replay-'+width+'x'+height+'.png';
    const png=await page.screenshot({path:file,animations:'disabled'});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[width,height]);
    for (const name of ['Base case','Breakout','Thin depth','Data gap']) {
      await click(name);
      assert.equal(await button(name).getAttribute('aria-pressed'),'true');
      await layout(name);
      await click('Validation report');
      await page.locator('.report-meta .good').waitFor();
      await layout('Report · '+name);
      if (name==='Thin depth') {
        // Preserve the same report the desktop capture's controls produce.
        for (const [label,ext] of [['JSON','json'],['Markdown','md'],['CSV','csv']]) {
          const body=await getFile(label,'poolreplay-validation.'+ext);
          const path='artifacts/reports/thin-depth.'+ext;
          if (width===1280) writeFileSync(path,body);
          else assert.equal(body,readFileSync(path,'utf8'));
          downloads.at(-1).sample=path;
        }
      }
      if (name==='Data gap') {
        const gap=JSON.parse(await getFile('JSON','poolreplay-validation.json'));
        assert.equal(gap.summary.intervals,5);
        assert.equal(gap.coverage.length,9);
        assert(gap.coverage.some(p=>p.observed===0 && p.missing===5));
      }
      await click('Close report');
    }
    await click('Thin depth');
    await click('Pin current');
    await click('Increase Order budget · USD');
    await click('Decrease DEX fee · bps');
    assert(await button('Export statements').isDisabled());
    assert(await button('Validation report').isDisabled());
    await layout('Pending parameters');
    await click('Apply assumptions');
    await layout('Pinned reference and applied changes');
    await click('Validation report');
    const report=JSON.parse(await getFile('JSON','poolreplay-validation.json'));
    assert.equal(report.summary.status,'PASS');
    assert.equal(report.summary.snapshotSHA256,snapshotSHA256);
    assert.equal(report.summary.candles,1278);
    assert.equal(report.params.positionUsd,110);
    assert.equal(report.params.feeBps,29);
    assert.equal(report.baseline.positionUsd,100);
    assert.equal(report.baseline.depthFactor,.005);
    assert.equal(report.comparison.find(row=>row.field==='Blocked orders').baseline,125);
    assert(report.checks.length>=9 && report.checks.every(c=>c.passed));
    for (const [name,ext] of [['Markdown','md'],['CSV','csv']]) {
      const body=await getFile(name,'poolreplay-validation.'+ext);
      assert.equal(body,formatReport(report,ext));
      assert(body.includes('Data provided by CoinGecko') && body.includes('https://www.geckoterminal.com/'));
    }
    await click('Close report');
    await click('Reset reference');
    await click('Base case');
    for (const ext of ['json','csv']) {
      await click('Export statements');
      await layout('Statement menu · '+ext);
      const body=await getFile('Download '+ext.toUpperCase(),'poolreplay-statements.'+ext);
      assert.equal(body.trimEnd(),readFileSync('docs/statements/statements.'+ext,'utf8').trimEnd());
    }
    await page.getByLabel('Capital per pool · USD',{exact:true}).fill('1000000000');
    await page.getByLabel('Order budget · USD',{exact:true}).fill('1000000000');
    await click('Apply assumptions');
    await layout('Maximum order budget');
    await click('Base case');
    await click('Drawdown');
    await page.getByRole('slider').press('Home');await layout('Drawdown inspection');
    await page.locator('.control summary').filter({hasText:'Depth'}).click();
    await page.locator('.control summary').filter({hasText:'Replay window'}).click();
    await layout('Expanded controls');
    await page.getByLabel('Order budget · USD',{exact:true}).fill('0');
    await click('Apply assumptions');
    assert(await button('Validation report').isDisabled());
    await page.getByText('Invalid order size',{exact:true}).waitFor();
    await click('Revert');
    assert(await button('Validation report').isEnabled());
    await page.getByLabel('Order status').selectOption('Blocked');
    await page.locator('.order summary').first().click();
    await layout('Rejected intent');
    await click('Switch to light theme');await layout('Light theme');
    await click('LP lab');
    await page.getByLabel('Liquidity shape').selectOption('range');
    await page.locator('.venue-row summary').first().click();
    await layout('LP bounds');
    await page.getByLabel('LP capital · USD').fill('0');
    await click('Replay');assert(await button('Validation report').isDisabled());
    await click('LP lab');await page.getByLabel('LP capital · USD').fill('1000');
    await click('Pool ledger');
    await page.locator('.pool-row summary').filter({hasText:'Distressed'}).first().click();
    await layout('Pool addresses & receipts');
    await click('Live data');
    assert.equal(await page.getByLabel('Optional Analyst key').inputValue(),'');
    assert(!await page.getByLabel('Allow live requests on this tab').isChecked());
    await click('Load live pool');
    await page.getByText(/Offline mode/).waitFor();
    await layout('Offline guard');
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name)).length),0);
    await context.close();
    assert.deepEqual({externalRequests,blockedRoutes,consoleWarnings,errors},{externalRequests:0,blockedRoutes:0,consoleWarnings:0,errors:[]});
    receipt.viewports.push({width,height,scenario,file,sha256:sha(png),externalRequests,blockedRoutes,consoleWarnings,
      errors:errors.length,checks,downloads});
    console.log(width+'×'+height,checks.length+' layout checks, '+downloads.length+' downloads, clean');
  }
  writeFileSync('artifacts/offline-qa.json',JSON.stringify(receipt,null,2)+'\n');
} finally {await browser.close();}
