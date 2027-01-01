'use strict';
// Real browser integration. Four isolated sessions use a fresh local team
// (the files are created only inside a temporary folder). No external requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { start } = require('../server/index.cjs');
const images = process.argv.includes('--images');
const root = path.join(__dirname, '..', 'manual', 'images');

async function run() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'shuangti-ui-'));
  const executablePath = [process.env.CHROMIUM_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
  const browser = await chromium.launch({headless:true,executablePath});
  const service = await start({port:0, dataDir:temp, demo:true});
  const errors=[];
  const shot=async(p,name)=>{
    if(!images)return;
    fs.mkdirSync(root,{recursive:true});
    await p.mouse.move(1,1);
    await p.evaluate(()=>document.fonts.ready);
    await p.waitForTimeout(300);
    await p.locator('#feedback.visible').waitFor({state:'hidden'});
    await require('./manual-themes.cjs')(p,root,name);
  };
  const nav = (p,key)=>p.locator('.rail-nav [data-nav="'+key+'"]').first().click();
  const submit = async p=>{
    const d=p.locator('dialog[open]').last();
    await d.locator('button[type=submit]').click();
    await d.waitFor({state:'hidden'});
  };
  const first=async(role,idx=0,theme='ocean')=>{
    const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
    p.setDefaultTimeout(8500);
    p.on('pageerror',e=>errors.push(e.stack));
    p.on('request',r=>{if(!r.url().startsWith(service.url+'/')&&/^https?:/.test(r.url()))errors.push('外部请求 '+new URL(r.url()).hostname);});
    await p.addInitScript(t=>localStorage.getItem('st2.theme')||localStorage.setItem('st2.theme',t),theme);
    await p.goto(service.url+(role==='admin'?'/admin/':'/'));
    if(role!=='admin') await p.locator('[data-role="'+role+'"]').click();
    await p.click('[data-demo="'+idx+'"]');
    if(role!=='admin'){
      await p.waitForSelector('[data-pick]');
      if(role==='assistant'&&!idx)await shot(p,'terms');
      assert.equal(await p.locator('select[data-grade]').count(),0);
      await p.click('[data-pick]');
    }
    await p.waitForSelector('#page h1');
    return p;
  };
  const state=(p,role)=>p.evaluate(async role=>(await fetch('/api/state',{headers:{'X-Role':role}})).json(),role);
  try {
    const a=await first('assistant');
    await shot(a,'home');
    await a.click('.incoming [data-task]');
    await a.fill('dialog [name=feedback]','已看过订正。小禾能先判断相对运动趋势，再独立画出摩擦力的方向。');
    await shot(a,'tasks');
    await a.keyboard.press('Escape');
    await nav(a,'boards');await shot(a,'boards');
    await nav(a,'students');
    await a.click('[data-student=A101] .ly-name');
    await a.waitForSelector('[data-la=lens]');
    await shot(a,'profile');
    await nav(a,'home');
    const lead=await first('lead',0,'linen');
    await shot(lead,'lead');
    const admin=await first('admin');
    await shot(admin,'admin');
    const other=await first('assistant',1);
    assert.equal((await state(a,'assistant')).students.length,10);
    assert.equal((await state(lead,'lead')).students.length,16);
    assert.equal((await state(other,'assistant')).students.length,6);
    assert.equal((await state(admin,'admin')).students.length,16);
    console.log('✓ 4 independent sessions, role scopes, teacher and admin views');
    await a.fill('#quick-todo [name=text]','我的私人待办');
    await a.press('#quick-todo [name=text]','Enter');
    await a.getByText('我的私人待办',{exact:true}).waitFor();
    assert(!(await state(lead,'lead')).todos.some(t=>t.text==='我的私人待办'));
    await a.fill('#quick-todo [name=text]','保留正在输入的内容');
    await lead.click('[data-task-to="lu"]');
    await lead.selectOption('dialog [name=studentId]','A102');
    await lead.fill('dialog [name=title]','单独检查受力图');
    await lead.fill('dialog [name=body]','留意力的方向');
    await submit(lead);
    await a.locator('[data-count=tasks]').first().filter({hasText:'2'}).waitFor({state:'attached'});
    assert.equal(await a.inputValue('#quick-todo [name=text]'),'保留正在输入的内容');
    await a.fill('#quick-todo [name=text]','');
    await a.click('#page h1');
    const newTask=p=>p.locator('[data-task]').filter({hasText:'单独检查受力图'}).first();
    await newTask(a).click();
    await a.fill('dialog [name=feedback]','受力图已订正');
    await submit(a);
    await lead.getByText(/受力图已订正/).first().waitFor();
    assert(!(await state(other,'assistant')).tasks.some(t=>t.title==='单独检查受力图'));
    console.log('✓ live task, draft preserved, private to-do and reply');
    await nav(a,'messages');
    await nav(admin,'messages');
    await admin.click('button[data-send]');
    await admin.check('[name=recipient][value=lu]');
    await admin.fill('dialog [name=title]','只给陆老师的消息');
    await admin.fill('dialog [name=body]','今天课后请留出 5 分钟。');
    await submit(admin);
    await a.getByText('只给陆老师的消息',{exact:true}).click();
    await a.keyboard.press('Escape');
    assert(!(await state(other,'assistant')).messages.some(m=>m.title==='只给陆老师的消息'));
    await nav(admin,'links');
    await admin.click('#page [data-add-link]');
    await admin.click('dialog [data-set-group="assistant"]');
    await admin.fill('[name=title]','第 17 讲讲义');
    await admin.fill('[name=url]','https://example.org/class');
    await submit(admin);
    for(const p of [a,other]) await p.locator('#rail [data-link]',{hasText:'第 17 讲讲义'}).waitFor({state:'attached'});
    assert(!(await state(lead,'lead')).links.some(l=>l.title==='第 17 讲讲义'));
    console.log('✓ directed messages and distributed links');
    await nav(lead,'students');
    await lead.click('[data-student=A101] .ly-name');
    await lead.waitForSelector('[data-la=lens]');
    assert.equal(await lead.locator('[data-la=edit]').count(),0);
    await nav(a,'students');
    await nav(other,'students');
    await a.click('[data-student=A101] .ly-name');
    await nav(admin,'roster');
    await admin.locator('tr',{hasText:'小禾'}).locator('[data-ad=student]').click();
    await admin.selectOption('dialog [name=assistantId]','gu');
    await submit(admin);
    await a.waitForSelector('#quick-todo');
    await other.locator('[data-student=A101] .ly-name').click();
    await other.waitForSelector('[data-la=lens]');
    assert(!(await state(a,'assistant')).records.some(r=>r.studentId==='A101'));
    assert((await state(other,'assistant')).records.some(r=>r.studentId==='A101'&&r.fileId));
    console.log('✓ live transfer, access removed and original retained, read-only lead');
    await a.click('#rail [data-trigger=settings]');
    assert.equal(await a.getAttribute('html','data-theme'),'ocean');
    await a.click('[data-theme-pick=night]');
    assert.equal(await a.getAttribute('html','data-theme'),'night');
    await a.click('[data-theme-pick=linen]');
    await a.click('[data-set=term]');
    await a.click('[data-season=春]');
    await a.click('[data-pick]');
    await a.waitForSelector('.notice-band');
    await a.reload();
    await a.waitForSelector('.notice-band');
    assert.equal(await a.locator('#quick-todo').count(),0);
    assert.equal(await a.getAttribute('html','data-theme'),'linen');
    for(const p of [a,admin,other,lead]){
      for(const width of [1160,930,768,390]){
        await p.setViewportSize({width,height:820});
        await p.waitForTimeout(100);
        assert(await p.evaluate(()=>Array.from(document.querySelectorAll('html,#page,#scroll')).every(el=>el.scrollWidth<=el.clientWidth+2)),p.url()+' overflow '+width);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('✓ historical term survives reload, appearance, four widths, no third-party requests');
  } finally {
    await browser.close();
    await service.close();
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
