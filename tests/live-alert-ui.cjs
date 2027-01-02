'use strict';
// node tests/live-alert-ui.cjs (Playwright). Every request is fulfilled in
// memory or from public/. The tone is rendered into an offline buffer only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const origin='https://fixture.invalid',root=path.join(__dirname,'..','public');
const executablePath=[process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));

function setup({role,theme}){
  localStorage.setItem('st2.theme',theme);
  sessionStorage.setItem('st.role.teacher',JSON.stringify({role,who:'self',term:'summer'}));
  window.EventSource=class{readyState=1;close(){}};
  window.rings=[];
  window.AudioContext=window.webkitAudioContext=class{
    state='running';currentTime=0;
    async close(){this.state='closed';}
    createGain(){return this.offline.createGain();}
    createOscillator(){
      const offline=this.offline=new OfflineAudioContext(1,24000,48000);
      this.destination=offline.destination;
      const tone=offline.createOscillator(),stop=tone.stop.bind(tone);
      tone.stop=at=>{
        stop(at);
        offline.startRendering().then(buffer=>{
          const values=buffer.getChannelData(0).map(Math.abs);
          window.rings.push({at,peak:Math.max(...values),tail:Math.max(...values.slice(16000))});
        });
      };
      return tone;
    }
  };
}
async function check(browser,role,theme){
  const p=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:850},serviceWorkers:'block'});
  const me={role,id:'self',name:'示例老师'},term={id:'summer',year:2027,season:'暑',phase:'暑假第三期拓展班',subject:'物理'};
  const state={version:1,me,term,terms:[term],users:[me],classes:[],students:[],tasks:[],records:[],messages:[],
    links:[],todos:[],assignment:{students:[],classes:[],users:[]}};
  const record={fromId:'other',toId:me.id,createdAt:'2027-01-01T00:00:00Z',title:'测试标题',body:'测试正文'};
  const errors=[],commands=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{
    if(m.type()==='error')errors.push(m.text());
    if(m.text().startsWith('shuangti-host:'))commands.push(JSON.parse(m.text().slice('shuangti-host:'.length)));
  });
  await p.addInitScript(setup,{role,theme});
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),name=url.pathname;
    if(url.origin===origin){
      if(name==='/api/config')return route.fulfill({json:{roles:[role]}});
      if(name==='/api/state')return route.fulfill({json:state});
      if(name==='/api/messages/letter'&&req.method()==='PATCH'){
        assert.equal(req.postDataJSON().read,true);
        state.messages[0].read=true;state.version++;
        return route.fulfill({json:{}});
      }
      const file=path.resolve(root,name==='/'?'index.html':name.slice(1));
      if(file.startsWith(root+path.sep)&&fs.existsSync(file))return route.fulfill({path:file});
    }
    errors.push(req.method()+' '+name);
    return route.abort();
  });
  await p.goto(origin+'/?obsidian=1');
  await p.waitForSelector('#page h1');
  assert.equal(await p.locator('.live-dot:visible').count(),0);
  if(role==='assistant')await p.fill('#quick-todo [name=text]','草稿');
  if(role==='leader'){
    await p.click('.rail-nav [data-nav=tasks]');
    await p.click('[data-direction=out]');
  }
  state.tasks=[{...record,id:'task'}];state.messages=[{...record,id:'letter'}];state.version++;
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.waitForSelector('.task-alert:visible');
  await p.waitForFunction(()=>window.rings.length);
  assert.equal(await p.locator('.live-dot:visible').count(),4);
  const metrics=await p.evaluate(()=>window.rings);
  assert.equal(metrics.length,1);
  assert.ok(metrics[0].peak>.03&&metrics[0].peak<.09&&metrics[0].at<.4&&metrics[0].tail===0);
  const animation=()=>p.locator('.inbox-button .live-dot').evaluate(n=>getComputedStyle(n).animationName);
  assert.equal(await animation(),'work-alert');
  await p.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await animation(),'none');
  if(role==='assistant')assert.equal(await p.inputValue('#quick-todo [name=text]'),'草稿');
  for(const width of [1440,1024,940,768,390,320]){
    await p.setViewportSize({width,height:820});
    const overflow=await p.evaluate(()=>{
      const bar=document.querySelector('.toolbar'),buttons=bar.querySelectorAll('button:not([hidden]),select');
      return [...buttons].filter(b=>b.getBoundingClientRect().right>innerWidth+1||
        (b.tagName==='BUTTON'&&b.scrollWidth>b.clientWidth+1)).map(b=>b.className).concat(bar.scrollWidth>bar.clientWidth+1?['toolbar']:[]);
    });
    assert.deepEqual(overflow,[],role+' '+width+'px');
    assert.equal(await p.locator('.toolbar .live-dot:visible').count(),2);
  }
  await p.click('.task-alert');
  await p.waitForSelector('.view-tasks [data-task=task]');
  assert.equal(await p.locator('.task-alert:visible').count(),0);
  assert.equal(await p.locator('[data-count=tasks]').textContent(),'1');
  await p.click('.inbox-button');
  await p.click('[data-msg=letter]');
  await p.waitForSelector('.inbox-button .live-dot',{state:'hidden'});
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.live-dot:visible').count(),0);
  assert.equal(await p.evaluate(()=>window.rings.length),1);
  assert.deepEqual(commands.filter(x=>x.action==='attention').map(x=>x.active),[true,false]);
  assert.deepEqual(errors,[]);
  console.log('✓',role,theme,metrics[0]);
  await p.close();
}
(async()=>{
  const browser=await chromium.launch({executablePath,headless:true,args:['--mute-audio']});
  try{
    await check(browser,'assistant','linen');
    await check(browser,'leader','ocean');
    await check(browser,'lead','night');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
