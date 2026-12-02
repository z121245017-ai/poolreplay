// Real, continuous browser recording. Captions are rasterized on a separate 1920 × 120 surface.
import { mkdirSync,writeFileSync,copyFileSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { launch,offline } from './chromium.mjs';
const dir=resolve('.work/video'),qa='docs/qa';mkdirSync(dir,{recursive:true});mkdirSync(qa,{recursive:true});
const scenes=[
  [12,'Nine real Solana pools. One strategy. What changes when distressed pools disappear?'],
  [11,'Both cohorts use the same costs. Filtering the universe changes return and drawdown.'],
  [12,'Thin liquidity blocks the order. An unfilled intent creates zero units, fees and slippage.'],
  [11,'Change the rule or order budget. Both cohorts replay with the same assumptions.'],
  [12,'The same SOL / USDC mints trade on three venues. Compare estimated fees against holding.'],
  [11,'A narrower range changes inventory and fee share. Outside-range closes earn zero modeled fees.'],
  [11,'Audit each address, observation window, source URL and response hash in the pool ledger.'],
  [9,'Replay offline or load a live Solana address. Data provided by CoinGecko and GeckoTerminal.']
];
const b=await launch();
try{
  const band=await b.newPage({viewport:{width:1920,height:120},deviceScaleFactor:1});
  for(const [i,[,caption]] of scenes.entries()){
    await band.setContent('<html><body style="margin:0;background:#0a141b;color:#f4f7f8;height:120px;display:grid;place-items:center;font:500 29px Arial,sans-serif"><span style="max-width:1810px;text-align:center"></span></body></html>');
    await band.locator('span').evaluate((el,txt)=>{el.textContent=txt;},caption);
    const rect=await band.locator('span').boundingBox();
    if(rect.y<15||rect.y+rect.height>105||rect.x<35)throw Error('Subtitle bounds');
    await band.screenshot({path:join(dir,'caption-'+i+'.png')});
  }
  await band.close();
  const ctx=await b.newContext({viewport:{width:1920,height:960},deviceScaleFactor:1,offline:true,recordVideo:{dir,size:{width:1920,height:960}}});
  const pg=await ctx.newPage(),video=pg.video(),begin=performance.now();pg.setDefaultTimeout(6000);
  await pg.goto(offline);await pg.getByRole('heading',{name:'Cohort replay'}).waitFor();
  let elapsed=0;
  for(let i=0;i<scenes.length;i++){
    const nav=async name=>{await pg.getByRole('button',{name,exact:true}).click();await pg.evaluate(()=>window.scrollTo(0,0));};
    if(i===0){await pg.mouse.move(700,600,{steps:18});}
    if(i===1){await pg.getByRole('button',{name:'Drawdown',exact:true}).click();const chart=pg.getByRole('slider');const box=await chart.boundingBox();
      for(let k=2;k<9;k++){await pg.mouse.move(box.x+box.width*k/10,box.y+85,{steps:8});await delay(130);}}
    if(i===2){await pg.getByLabel('Order status').selectOption('Blocked');await pg.locator('.order summary').first().click();await pg.locator('.cohort-filter').evaluate(el=>el.scrollIntoView({block:'start'}));}
    if(i===3){await pg.evaluate(()=>window.scrollTo(0,0));await pg.getByLabel('Strategy',{exact:true}).selectOption('momentum');await pg.getByLabel('Order budget · USD').fill('150');await pg.getByRole('button',{name:'Apply assumptions'}).click();await pg.evaluate(()=>window.scrollTo(0,0));}
    if(i===4){await nav('LP lab');await pg.getByLabel('Switch to light theme').click();}
    if(i===5){await pg.getByLabel('Liquidity shape',{exact:true}).selectOption('range');await pg.locator('.venue-row summary').first().click();}
    if(i===6){await nav('Pool ledger');await pg.locator('.pool-row summary').filter({hasText:'Distressed'}).first().click();await pg.locator('.pool-row[open]').evaluate(el=>el.scrollIntoView({block:'center'}));}
    if(i===7){await nav('Live data');}
    await delay(300);await pg.screenshot({path:join(dir,'reference-'+i+'.png')});
    elapsed+=scenes[i][0];await delay(Math.max(0,begin+elapsed*1000-performance.now()));
  }
  const total=elapsed;await ctx.close();const raw=await video.path();
  const cc=scenes.flatMap(([seconds],i)=>["file 'caption-"+i+".png'","duration "+seconds]);
  cc.push("file 'caption-"+(scenes.length-1)+".png'");writeFileSync(join(dir,'captions.ffconcat'),'ffconcat version 1.0\n'+cc.join('\n')+'\n');
  const mp4='docs/demo_poolreplay_1080p.mp4';
  function ff(args){const r=spawnSync('ffmpeg',['-y','-hide_banner','-loglevel','error',...args],{encoding:'utf8'});if(r.status!==0)throw Error(r.stderr);}
  ff(['-i',raw,'-f','concat','-safe','0','-i',join(dir,'captions.ffconcat'),'-filter_complex','[0:v]fps=24,scale=1920:960,setsar=1,tpad=stop_mode=clone:stop_duration=2[u];[1:v]fps=24,format=yuv420p,setsar=1[c];[u][c]vstack=inputs=2[v]','-map','[v]','-an','-t',String(total),'-c:v','libx264','-threads','4','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',mp4]);
  const stream=JSON.parse(spawnSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',mp4],{encoding:'utf8'}).stdout),s=stream.streams[0];
  if(s.width!==1920||s.height!==1080||s.codec_name!=='h264'||s.r_frame_rate!=='24/1'||Number(s.nb_frames)!==24*total)throw Error('Video specification mismatch');
  const frames=[];
  for(const [time,i] of [[8,0],[41,3],[64,5]]){
    const path=qa+'/video-frame-'+time+'s.png';ff(['-ss',String(time),'-i',mp4,'-frames:v','1',path]);
    const score=(crop,ref)=>{const r=spawnSync('ffmpeg',['-hide_banner','-i',path,'-i',join(dir,ref),'-filter_complex','[0:v]crop='+crop+',format=yuv444p[v];[1:v]format=yuv444p[r];[v][r]ssim','-f','null','-'],{encoding:'utf8'});
      const m=r.stderr.match(/All:([0-9.]+)/);if(!m)throw Error(r.stderr);return Number(m[1]);};
    const uiSSIM=score('1920:960:0:0','reference-'+i+'.png'),subtitleSSIM=score('1920:120:0:960','caption-'+i+'.png');
    if(uiSSIM<.94||subtitleSSIM<.97)throw Error(JSON.stringify({time,uiSSIM,subtitleSSIM}));
    frames.push({time,frame:path,uiSSIM,subtitleSSIM,caption:scenes[i][1]});
  }
  writeFileSync(qa+'/video.json',JSON.stringify({utc:new Date().toISOString(),codec:s.codec_name,width:s.width,height:s.height,fps:s.r_frame_rate,frames:Number(s.nb_frames),seconds:total,
    uiRows:[0,959],subtitleRows:[960,1079],source:'continuous Chromium recording; separately rasterized caption surface; vertical stack',timedCaptions:scenes.map(([seconds,caption])=>({seconds,caption})),samples:frames},null,2)+'\n');
  console.log(s.codec_name,s.width,s.height,s.r_frame_rate,total+'s',frames.map(f=>[f.uiSSIM,f.subtitleSSIM]));
}finally{await b.close();}
