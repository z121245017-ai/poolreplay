import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync,readFileSync } from 'node:fs';
import { launch,offline } from './chromium.mjs';
const root=process.env.QA_OUTPUT||'docs';
const screenRef=root==='docs'?'docs/screenshots':'screenshots';
const dir=root+'/qa', images=root+'/screenshots';
mkdirSync(dir,{recursive:true});mkdirSync(images,{recursive:true});
const browser=await launch(), sizes=[[1440,900],[768,900],[390,844],[320,740]],rows=[];
const receipt={browser:browser.version(),testedUTC:new Date().toISOString(),source:'file:// single HTML; Chromium offline emulation',viewports:rows,screenshots:[]};
async function snap(page,id,policy='full',preferred=850) {
  await page.evaluate(()=>window.scrollTo(0,0));
  const bound=await page.evaluate(({policy,preferred})=>{
    const w=document.documentElement.scrollWidth, height=Math.max(document.documentElement.scrollHeight,innerHeight);
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT), spans=[];
    while(walker.nextNode()){
      const node=walker.currentNode;if(!node.textContent.trim() || !node.parentElement?.checkVisibility())continue;
      const range=document.createRange();range.selectNodeContents(node);
      for(const b of range.getClientRects())if(b.width>0&&b.height>0)spans.push([b.top,b.bottom]);
    }
    let h=height;
    if(policy==='editorial'){
      h=Math.min(height,preferred);
      while(h>180 && spans.some(([a,b])=>a-5<h && h<b+5))h--;
    }
    return {width:w,height:h,visibleTextCutAtBottom:spans.filter(([a,b])=>a<h && b>h+0.01).length};
  },{policy,preferred});
  assert.equal(bound.visibleTextCutAtBottom,0);
  await page.screenshot({path:images+'/'+id+'.png',fullPage:true,clip:{x:0,y:0,width:bound.width,height:bound.height}});
  const image=readFileSync(images+'/'+id+'.png'),pixelWidth=image.readUInt32BE(16),pixelHeight=image.readUInt32BE(20);
  const scale=await page.evaluate(()=>devicePixelRatio);assert.equal(pixelWidth,bound.width*scale);assert.equal(pixelHeight,bound.height*scale);
  receipt.screenshots.push({file:screenRef+'/'+id+'.png',...bound,pixelWidth,pixelHeight});
}
try{
  for(const [width,height] of sizes){
    const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:width===1440?2:1,offline:true});
    const page=await ctx.newPage(),remote=[],errors=[],checks=[];
    page.on('request',r=>{if(/^https?:/.test(r.url()))remote.push(r.url());});
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    page.setDefaultTimeout(6000);
    const layout=async name=>{
      const geometry=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,root:!!document.querySelector('h1'),attribution:
        Array.from(document.querySelectorAll('a')).some(a=>a.textContent==='Data provided by CoinGecko' && a.href==='https://www.coingecko.com/')}));
      assert.equal(geometry.overflow,0,name+' horizontal overflow');assert(geometry.root && geometry.attribution);checks.push({name,...geometry});
    };
    await page.goto(offline);await page.getByRole('heading',{name:'Cohort replay'}).waitFor();await layout('Replay / dark');
    if(width===1440)await snap(page,'01-cohort-replay','editorial',900);
    const slider=page.getByRole('slider');await slider.focus();await slider.press('Home');await slider.press('ArrowRight');assert.equal(await slider.getAttribute('aria-valuenow'),'1');
    await page.getByRole('button',{name:'Drawdown',exact:true}).click();await layout('Drawdown curve');
    await page.getByRole('button',{name:'Survivors only',exact:true}).click();await page.getByLabel('Order status').selectOption('Blocked');
    await page.getByText('No matching orders in this cohort.').waitFor();await page.getByRole('button',{name:'Include dead / collapsed'}).click();
    await page.locator('.order summary').first().click();await page.getByText('UNEXECUTABLE_LIQUIDITY',{exact:true}).first().waitFor();await layout('Blocked order details');
    if(width===1440){await page.locator('.order').first().screenshot({path:images+'/04-blocked-order.png'});const b=await page.locator('.order').first().boundingBox();
      const cut=await page.locator('.order').first().evaluate(el=>{const bottom=el.getBoundingClientRect().bottom;return [...el.querySelectorAll('dt,dd,summary')].filter(n=>n.getBoundingClientRect().bottom>bottom).length;});
      const image=readFileSync(images+'/04-blocked-order.png');const pixelWidth=image.readUInt32BE(16),pixelHeight=image.readUInt32BE(20);
      assert(Math.abs(pixelHeight-b.height*2)<=3 && Math.abs(pixelWidth-b.width*2)<=3);assert.equal(cut,0);receipt.screenshots.push({file:screenRef+'/04-blocked-order.png',pixelWidth,pixelHeight,visibleTextCutAtBottom:cut});}
    await page.getByLabel('Strategy',{exact:true}).selectOption('momentum');await page.getByRole('button',{name:'Apply assumptions'}).click();await page.locator('.page-title p').filter({hasText:'Momentum breakout'}).waitFor();
    await page.getByLabel('Strategy',{exact:true}).selectOption('reversion');await page.getByRole('button',{name:'Apply assumptions'}).click();await page.locator('.page-title p').filter({hasText:'Mean reversion'}).waitFor();
    await page.locator('.control summary').filter({hasText:'Replay window'}).click();
    const from=page.getByLabel('From (inclusive)'),through=page.getByLabel('Through (inclusive)'),apply=page.getByRole('button',{name:'Apply assumptions'});
    await from.fill('2026-10-12');await through.fill('2026-10-16');
    assert(await page.getByRole('button',{name:'Export statements'}).isDisabled());
    await apply.click();await page.locator('.page-title p').filter({hasText:'2026-10-12 — 2026-10-16'}).waitFor();
    await page.getByRole('button',{name:'Pool ledger',exact:true}).click();
    assert.equal(await page.locator('.pool-row').count(),9);
    const empty=page.locator('.pool-row').filter({hasText:'0 bars'}).filter({hasText:'Meteora'});
    await empty.locator('summary').click();await empty.getByText('No observed candles in this verified window').waitFor();await layout('Verified missing bars / nine addresses');
    await page.getByRole('button',{name:'Replay',exact:true}).click();
    await page.locator('.control summary').filter({hasText:'Replay window'}).click();
    await through.fill('2026-10-12');await apply.click();
    await page.getByText('Choose at least two clock intervals inside the captured history').waitFor();
    assert(await page.getByRole('button',{name:'Export statements'}).isDisabled());
    await page.getByRole('button',{name:'Use full capture'}).click();await apply.click();assert(await page.getByRole('button',{name:'Export statements'}).isEnabled());
    await page.getByLabel('Switch to light theme').click();await layout('Replay / light');
    await page.getByRole('button',{name:'LP lab',exact:true}).click();await layout('LP / full range');
    assert.equal(await page.locator('.venue-row').count(),3);
    if(width===1440)await snap(page,'02-lp-comparison');
    await page.getByLabel('Liquidity shape').selectOption('range');await page.getByLabel('Pair',{exact:true}).selectOption({label:'JUP / USDC'});assert.equal(await page.locator('.venue-row').count(),2);await layout('LP / concentrated / JUP');
    await page.locator('.venue-row summary').first().click();await page.getByText('Calendar time outside can range from',{exact:false}).first().waitFor();
    const lpCapital=page.getByLabel('LP capital · USD');await lpCapital.fill('0');
    await page.getByRole('alert').filter({hasText:'Invalid LP capital'}).waitFor();
    assert(await page.getByRole('button',{name:'Download JSON'}).isDisabled());assert(await page.getByRole('button',{name:'Download CSV'}).isDisabled());
    await page.getByRole('button',{name:'Replay',exact:true}).click();assert(await page.getByRole('button',{name:'Export statements'}).isDisabled());
    await page.getByRole('button',{name:'LP lab',exact:true}).click();await page.getByLabel('LP capital · USD').fill('1000');
    assert(await page.getByRole('button',{name:'Download CSV'}).isEnabled());await layout('LP valid input and export restored');
    await page.getByRole('button',{name:'Pool ledger',exact:true}).click();await page.locator('.pool-row summary').filter({hasText:'Distressed'}).first().click();
    await page.locator('.pool-row[open] code').first().waitFor();await layout('Pool addresses / evidence');
    if(width===1440)await snap(page,'03-pool-evidence');
    await page.getByRole('button',{name:'Live data',exact:true}).click();await layout('Live settings, offline');
    await page.getByLabel('Optional Analyst key').fill('local-ui-test-placeholder');await page.getByLabel('Timeframe').selectOption('second');await page.getByRole('button',{name:'Clear key'}).click();
    assert.equal(await page.getByLabel('Timeframe').inputValue(),'minute');await page.getByLabel('Solana pool address').fill('invalid');await page.getByRole('button',{name:'Load live pool'}).click();await page.getByRole('status').filter({hasText:'showing the frozen cohort'}).waitFor();
    await page.getByRole('button',{name:'Replay',exact:true}).click();
    if(width===1440){for(const [name,ext] of [['Download JSON','json'],['Download CSV','csv']]){await page.getByRole('button',{name:'Export statements'}).click();const wait=page.waitForEvent('download');await page.getByRole('button',{name}).click();const d=await wait;assert(d.suggestedFilename().endsWith(ext));const body=readFileSync(await d.path(),'utf8');if(ext==='json')assert.equal(JSON.parse(body).pools.length,9);else assert(body.includes('source_link'));}}
    assert.deepEqual(remote,[]);assert.deepEqual(errors,[]);rows.push({width,height,externalRequests:remote.length,errors,checks});await ctx.close();
  }
  // A held, intercepted metadata response makes this race reproducible without an external server.
  const race=await browser.newContext(), rp=await race.newPage();
  let reached,release,settled;const intercepted=new Promise(resolve=>{reached=resolve;}),gate=new Promise(resolve=>{release=resolve;}),routed=new Promise(resolve=>{settled=resolve;});
  await rp.route('https://api.geckoterminal.com/**',async route=>{reached();await gate;try{await route.fulfill({status:500,body:'delayed upstream failure'});}catch{/* Request already aborted by navigation. */}finally{settled();}});
  await rp.goto(offline);await rp.getByRole('button',{name:'Live data',exact:true}).click();
  await rp.getByLabel('Allow live requests on this tab').check();
  await rp.getByRole('button',{name:'Load live pool'}).click();await intercepted;
  assert(await rp.getByLabel('Solana pool address').isDisabled());
  await rp.getByRole('button',{name:'Replay',exact:true}).click();
  await rp.locator('.control summary').filter({hasText:'Replay window'}).click();
  await rp.getByLabel('From (inclusive)').fill('2026-10-12');await rp.getByLabel('Through (inclusive)').fill('2026-10-16');
  await rp.getByRole('button',{name:'Apply assumptions'}).click();
  release();await routed;await rp.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await rp.locator('.page-title p').filter({hasText:'2026-10-12 — 2026-10-16'}).waitFor();
  receipt.delayedRequest={transport:'intercepted in a separate Chromium context',preservedAppliedWindow:true};
  await race.close();
  writeFileSync(dir+'/chromium.json',JSON.stringify(receipt,null,2)+'\n');console.log('Verified four offline viewports, both themes, exports and',receipt.screenshots.length,'screenshot boundaries.');
}finally{await browser.close();}
