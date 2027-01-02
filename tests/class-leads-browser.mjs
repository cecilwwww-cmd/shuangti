// Run locally with Playwright. Every request is fulfilled from the public
// directory or rejected. No profile, service, account or real roster is used.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.ST_BROWSER||(existsSync(edge)?edge:undefined);
const browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking']});
try{
  const page=await browser.newPage({serviceWorkers:'block',acceptDownloads:false});
  const errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if(origin==='https://classes.invalid'&&pathname==='/')return route.fulfill({
      contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="zh-CN" data-theme="linen">'+
        '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
        '<link rel="icon" href="data:,"><link rel="stylesheet" href="/shell.css">'+
        '<link rel="stylesheet" href="/work.css"><link rel="stylesheet" href="/learning/index.css">'+
        '<link rel="stylesheet" href="/alerts.css"><body data-surface="teacher"><div id="app"></div><div id="feedback"></div>'
    });
    if(origin==='https://classes.invalid'&&pathname==='/book.svg')
      return route.fulfill({contentType:'image/svg+xml',body:readFileSync(new URL('../public/book.svg',import.meta.url))});
    if(origin==='https://classes.invalid'&&/^\/(?:learning\/)?[a-z-]+\.(?:js|css)$/.test(pathname)){
      return route.fulfill({contentType:pathname.endsWith('.css')?'text/css':'text/javascript',
        body:readFileSync(new URL('../public'+pathname,import.meta.url))});
    }
    errors.push(pathname);return route.abort();
  });
  await page.goto('https://classes.invalid/');
  await page.evaluate(async()=>{
    const {shell}=await import('/shell.js');
    const {renderLearning}=await import('/learning/index.js');
    const {sendTask,sendMessage}=await import('/sharing.js');
    const users=[{id:'first',role:'lead',name:'主讲甲'},{id:'second',role:'lead',name:'主讲乙'},
      {id:'assistant',role:'assistant',name:'负责甲'},{id:'partner',role:'assistant',name:'负责乙'},
      {id:'other',role:'assistant',name:'外班联席'},{id:'group',role:'leader',name:'组长'}];
    const classes=[{id:'room',name:'虚构班',leadId:'first',secondaryLeadId:'second'}];
    const students=[{id:'s',classId:'room',code:'A1',name:'学生甲',active:true,epoch:3,
      assistantId:'assistant',secondaryAssistantId:'partner'}];
    const records=[{id:'r',studentId:'s',type:'board',title:'本次原题',date:'2026-11-05'}];
    window.posts=[];
    let dispose;
    window.show=id=>{
      dispose?.();
      const me=users.find(u=>u.id===id);
      const state={features:{multiLead:true,multiAssistant:true},me,term:{id:'t'},users,classes,students,records,
        tasks:[],messages:[],links:[]};
      const ctx={state,config:{roles:['assistant','leader','lead']},role:me.role,classId:'room',
        view:'student',params:{id:'s',tab:'boards'},canSend:true,settings:{},icon:()=>'',
        notifyTask:(student,record)=>sendTask(ctx,student,record),
        api:async(url,body)=>window.posts.push({url,body}),refresh:async()=>{}};
      document.getElementById('app').innerHTML=shell(ctx);
      dispose=renderLearning(ctx,document.getElementById('page'));
      window.compose=()=>sendMessage(ctx);
    };
  });
  const at=s=>page.locator(s),dialog=at('dialog.sheet[open]');
  for(const [width,lead,receiver] of [[1150,'first','assistant'],[390,'second','partner']]){
    await page.setViewportSize({width,height:850});
    await page.evaluate(id=>window.show(id),lead);
    assert.equal(await at('#class-filter option[value=room]').count(),1);
    assert.match(await at('#class-filter').innerText(),/共同主讲 主讲甲.*主讲乙/);
    assert.match(await at('.ly-profile-head').innerText(),/共带 负责甲、负责乙/);
    assert.equal(await at('[data-la="edit"]').count(),0);
    await at('[data-la="task"][data-id="r"]').click();
    const to=dialog.locator('select[name=toId]'),student=dialog.locator('select[name=studentId]');
    assert.deepEqual(await to.locator('option').evaluateAll(rows=>rows.map(o=>o.value)),['','assistant','partner']);
    assert.equal(await to.inputValue(),'');
    assert.equal(await student.inputValue(),'s');
    assert.ok(await student.isDisabled());
    assert.equal(await dialog.locator('[data-multiple]').count(),0);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await to.selectOption(receiver);
    await dialog.locator('[type=submit]').click();
    await dialog.waitFor({state:'hidden'});
    const {url,body}=await page.evaluate(()=>window.posts.at(-1));
    assert.equal(url,'/api/tasks');
    assert.deepEqual([body.studentId,body.recordId,body.toId],['s','r',receiver]);
    assert.ok(!body.toIds);
    await page.evaluate(()=>window.compose());
    assert.deepEqual(await dialog.locator('[name=recipient]').evaluateAll(rows=>rows.map(o=>o.value)),['assistant','partner','group']);
    await dialog.locator('[data-dismiss]').first().click();
  }
  for(const id of ['assistant','partner']){
    await page.evaluate(id=>window.show(id),id);
    assert.equal(await at('[data-la="edit"][data-id="r"]').count(),1);
    assert.equal(await at('[data-la="task"]').count(),0);
    assert.equal(await at('.ly-record').count(),1);
  }
  assert.deepEqual(errors,[]);
  console.log('双主讲和共带学生 · 桌面及窄屏实际选人、原题单发、通讯范围、共享档案通过');
}finally{await browser.close();}
