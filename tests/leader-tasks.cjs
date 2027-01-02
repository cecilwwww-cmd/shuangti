'use strict';
// node tests/leader-tasks.cjs — four isolated browser sessions, disposable demo only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');

const executablePath=[process.env.ST_BROWSER,process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium']
  .find(p=>p&&fs.existsSync(p));

const nav=(p,key)=>p.locator('.rail-nav [data-nav="'+key+'"]').click();
const compose=p=>p.locator('dialog[open][data-compose-task]');
const task=(p,title)=>p.locator('#page [data-task]',{hasText:title});
const row=(p,id)=>p.locator('#page [data-task="'+id+'"]');
const values=items=>items.evaluateAll(nodes=>nodes.map(n=>n.value).sort());
const state=p=>p.evaluate(async role=>{
  const r=await fetch('/api/state',{headers:{'X-Role':role}});
  if(!r.ok)throw new Error('核对模拟班失败 '+r.status);
  return r.json();
},p.role);

async function login(browser,url,role,name,errors){
  const p=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',
    viewport:{width:1440,height:900},serviceWorkers:'block'});
  p.role=role;
  p.setDefaultTimeout(10000);
  p.documents=0;
  p.posts=[];
  p.on('pageerror',e=>errors.push(name+' '+e.message));
  p.on('response',r=>{
    if(r.request().resourceType()==='document')p.documents++;
    const route=new URL(r.url()).pathname;
    const post=route==='/api/tasks'&&r.request().method()==='POST';
    if(post&&r.ok())p.posts.push(r.request().postDataJSON());
    if(r.status()>=400&&!(post&&role==='assistant'&&r.status()===403)){
      errors.push(name+' '+route+' '+r.status());
    }
  });
  await p.route(/^https?:/,route=>{
    const target=new URL(route.request().url());
    if(target.origin===url&&target.pathname!=='/api/analyze')return route.continue();
    errors.push(name+' 意外的外部或分析请求');
    return route.abort();
  });
  await p.goto(url);
  await p.locator('[data-role="'+role+'"]').click();
  await p.locator('[data-demo]',{hasText:name}).click();
  await Promise.all([
    p.waitForResponse(r=>new URL(r.url()).pathname==='/api/events'&&r.ok()),
    p.locator('[data-pick]').click()
  ]);
  await p.locator('#page h1').waitFor();
  return p;
}

async function submit(d){
  await d.locator('button[type=submit]').click();
  await d.waitFor({state:'hidden'});
}
async function dispatch(p,title){
  const d=compose(p);
  await d.locator('[name=title]').fill(title);
  await d.locator('[name=body]').fill('请各自反馈处理进度。');
  await d.locator('[name=due]').fill('');
  await submit(d);
}
async function feedback(p,id,text,done){
  await row(p,id).click();
  const d=p.locator('dialog[open][data-task-id="'+id+'"]');
  await d.locator('[name=feedback]').fill(text);
  await d.locator('[name=done]').setChecked(done);
  await submit(d);
}
async function view(p,direction,tab,expected){
  const button=p.locator('[data-direction="'+direction+'"]');
  if(await button.getAttribute('aria-pressed')!=='true')await button.click();
  await p.locator('[data-tab="'+tab+'"]').click();
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('[data-tab="'+tab+'"]').getAttribute('aria-pressed'),'true');
  const ids=await p.locator('#page [data-task]').evaluateAll(rows=>rows.map(r=>r.dataset.task).sort());
  assert.deepEqual(ids,[...expected].sort(),direction+' / '+tab);
}

async function assignment({lin,lu}){
  const card='确认下节课分工',panel=compose(lin),to=panel.locator('[name=toId]');
  await nav(lin,'assignment');
  assert.equal(await lin.locator('[data-as-task=lin]').count(),0);
  await lin.locator('[data-as-card=lu] [data-as-task=lu]').click();
  assert.equal(await to.inputValue(),'lu');
  assert.equal(await panel.locator('[name=studentId],[name=recordId]').count(),0);
  await dispatch(lin,card);
  await task(lu,card).waitFor();
  assert.equal(lin.posts.length,1);
  assert.equal(lin.posts[0].toId,'lu');
  const s=await state(lin);
  assert.ok(s.assignment.students.some(x=>x.id==='A101'&&x.assistantId==='lu'));
  assert.deepEqual(s.students,[]);
  assert.deepEqual(s.records,[]);
  const sentRows=s.tasks.filter(t=>t.fromId===s.me.id);
  assert.equal(sentRows.length,1);
  assert.ok(sentRows.every(t=>!t.studentId&&!t.recordId));

  assert.equal(await lu.locator('[data-desk-task],[data-as-task],[data-nav=assignment]').count(),0);
  await nav(lu,'tasks');
  assert.equal(await lu.locator('#page [data-send], [data-compose-task]').count(),0);
  const denied=await lu.evaluate(async termId=>{
    const r=await fetch('/api/tasks',{method:'POST',headers:{'Content-Type':'application/json','X-Role':'assistant'},
      body:JSON.stringify({termId,toId:'zhou',title:'联席无权发任务'})});
    return [r.status,(await r.json()).code];
  },s.term.id);
  assert.deepEqual(denied,[403,'forbidden']);
  assert.equal(lu.posts.length,0);
  await Promise.all([nav(lin,'home'),nav(lu,'home')]);
  await lin.locator('[data-desk-task-dir=in]').click();
  console.log('✓ 联席分配卡预选指定老师，未开放学生档案，普通联席界面和服务端均禁止派单');
  return task(lu,card).getAttribute('data-task');
}

async function send({lin,lu,gu,zhou},personal){
  const received='请组长安排答疑',single='单独核对出勤',group='核对本周答疑安排';
  const desk=lin.locator('[data-desk-task]');
  const panel=compose(lin),to=panel.locator('[name=toId]');
  await lin.locator('#quick-todo [name=text]').fill(personal);
  await lin.locator('#quick-todo [type=submit]').click();
  await lin.locator('.todo-row',{hasText:personal}).waitFor();
  await lin.locator('#page h1').click();
  assert.equal(lin.posts.length,1);
  await zhou.locator('[data-task-to=""]').click();
  await compose(zhou).locator('[name=toId]').selectOption('lin');
  await dispatch(zhou,received);
  await task(lin,received).waitFor();
  const incoming=await task(lin,received).getAttribute('data-task');

  // Keep every recipient on the already open desk. Observe the UI before
  // taking any state snapshots, without refreshing or switching pages.
  await desk.click();
  assert.equal(await to.inputValue(),'');
  assert.deepEqual(await values(to.locator('option:not([value=""])')),['gu','lu','zhou']);
  assert.equal(await panel.locator('[name=studentId],[name=recordId]').count(),0);
  await to.selectOption('gu');
  await dispatch(lin,single);
  await task(gu,single).waitFor();
  const solo=await task(gu,single).getAttribute('data-task');
  assert.equal(lin.posts.length,2);
  assert.equal(lin.posts[1].toId,'gu');
  await lin.locator('[data-desk-task-dir=out][aria-pressed=true]').waitFor();
  await row(lin,solo).waitFor();
  assert.equal(await row(lin,incoming).count(),0);
  await desk.click();
  await panel.locator('[data-multiple]').click();
  const selected=()=>values(panel.locator('[name=recipient]:checked'));
  assert.deepEqual(await selected(),[]);
  for(const [key,ids] of [['assistant',['gu','lu']],['lead',['zhou']],['none',[]],['all',['gu','lu','zhou']]]){
    await panel.locator('[data-set-group="'+key+'"]').click();
    assert.deepEqual(await selected(),ids);
    assert.match(await panel.locator('[data-selected-count]').innerText(),new RegExp('已选\\s*'+ids.length+'\\s*人'));
    if(key==='none'){
      await panel.locator('[name=title]').fill(group);
      await panel.locator('button[type=submit]').click();
      await panel.locator('[data-error]').waitFor();
      assert.equal(lin.posts.length,2);
    }
  }
  await dispatch(lin,group);
  const recipients={lu,gu,zhou},ids={};
  await Promise.all(Object.entries(recipients).map(async ([who,p])=>{
    await task(p,group).waitFor();
    ids[who]=await task(p,group).getAttribute('data-task');
    const s=await state(p);
    assert.equal(s.me.id,who);
    assert.deepEqual(s.tasks.filter(t=>t.title===group).map(t=>t.id),[ids[who]]);
    assert.equal(s.tasks.some(t=>t.title===single),who==='gu');
    assert.equal(s.todos.some(t=>[personal,single,group].includes(t.text)),false);
  }));
  assert.equal(new Set(Object.values(ids)).size,3);
  assert.equal(lin.posts.length,3);
  assert.deepEqual([...lin.posts[2].toIds].sort(),['gu','lu','zhou']);
  assert.deepEqual((await state(lin)).todos.map(t=>t.text),[personal]);
  assert.equal(await lin.locator('.todos [data-task]').count(),0);
  assert.equal(await lin.locator('[data-count=tasks]').innerText(),'1');
  console.log('✓ 个人待办、收到的任务和发出的任务分开，单发与一次群发实时送达三个工作台');

  return {incoming,solo,ids,group};
}

async function track({lin,lu,zhou},{incoming,solo,ids,group},fromCard,personal){
  await lin.locator('[data-desk-task-dir=in]').click();
  await row(lin,incoming).waitFor();
  assert.equal(await task(lin,group).count(),0);
  await lin.locator('[data-desk-task-dir=out]').click();
  await lin.locator('[data-desk-task-tab=all]').click();
  await lin.locator('[data-direction=out][aria-pressed=true]').waitFor();
  await lin.locator('[data-tab=all][aria-pressed=true]').waitFor();
  await lin.locator('#page h1',{hasText:'任务与反馈'}).waitFor();
  await view(lin,'in','open',[incoming]);
  const sent=[fromCard,solo,...Object.values(ids)];
  await view(lin,'out','all',sent);
  await row(lin,ids.lu).filter({hasText:'陆知夏'}).click();
  const detail=lin.locator('dialog[open][data-watch=task]');
  await detail.locator('[data-live-feedback]',{hasText:'暂未反馈'}).waitFor();
  assert.equal(await detail.locator('[name=feedback],[data-student]').count(),0);
  const progress='正在核对第一组',finished='第一组已经完成',leadReply='主讲已确认安排';
  await feedback(lu,ids.lu,progress,false);
  await detail.locator('[data-live-feedback]',{hasText:progress}).waitFor();
  assert.doesNotMatch(await detail.locator('[data-task-status]').innerText(),/已完成/);
  await feedback(lu,ids.lu,finished,true);
  await detail.locator('[data-live-feedback]',{hasText:finished}).waitFor();
  await detail.locator('[data-task-status]',{hasText:'已完成'}).waitFor();
  await lin.keyboard.press('Escape');
  await row(lin,ids.lu).filter({hasText:finished}).waitFor();
  await feedback(zhou,ids.zhou,leadReply,true);
  await row(lin,ids.zhou).filter({hasText:leadReply}).waitFor();
  assert.equal(await row(lin,ids.gu).locator('.task-feedback').count(),0);
  await view(lin,'out','done',[ids.lu,ids.zhou]);
  await view(lin,'out','open',[fromCard,solo,ids.gu]);
  await view(lin,'in','all',[incoming]);
  await feedback(lin,incoming,'已安排两位联席',true);
  await row(zhou,incoming).filter({hasText:'已安排两位联席'}).waitFor();
  await view(lin,'in','open',[]);
  await view(lin,'in','done',[incoming]);

  // Starting a new task while reviewing received/completed items should
  // reveal the newly sent item even though it does not match either filter.
  const extra='请主讲确认下周讲义';
  await lin.locator('#page [data-send]').click();
  const d=compose(lin);
  await d.locator('[data-multiple]').click();
  await d.locator('[data-set-group=assistant]').click();
  await d.locator('[data-multiple]').click();
  assert.equal(await d.locator('[name=toId]').inputValue(),'');
  await d.locator('[data-multiple]').click();
  await d.locator('[data-set-group=lead]').click();
  await d.locator('[data-multiple]').click();
  assert.equal(await d.locator('[name=toId]').inputValue(),'zhou');
  await dispatch(lin,extra);
  await lin.locator('[data-direction=out][aria-pressed=true]').waitFor();
  await lin.locator('[data-tab=all][aria-pressed=true]').waitFor();
  await task(zhou,extra).waitFor();
  sent.push(await task(zhou,extra).getAttribute('data-task'));
  await row(lin,sent.at(-1)).waitFor();
  await view(lin,'out','all',sent);
  const final=await state(lin);
  assert.deepEqual(final.todos.map(t=>[t.text,t.done]),[[personal,false]]);
  assert.ok(final.tasks.every(t=>!t.studentId&&!t.recordId));
  assert.equal(final.tasks.length,sent.length+1);
  for(const [id,reply,done] of [[ids.gu,'',false],[ids.lu,finished,true],[ids.zhou,leadReply,true]]){
    const t=final.tasks.find(x=>x.id===id);
    assert.deepEqual([t.feedback,t.done],[reply,done]);
  }
  console.log('✓ 详情和列表实时同步反馈，按方向和状态筛选，发送后自动切回我发出的全部任务');
  // Another session updates an incoming task while this editor holds a draft.
  await nav(lu,'tasks');
  await row(lu,fromCard).click();
  const reply=lu.locator('dialog[open][data-task-id="'+fromCard+'"]');
  await reply.locator('[name=feedback]').fill('这台电脑的草稿');
  const update=async text=>lu.evaluate(async({id,termId,text})=>{
    const response=await fetch('/api/tasks/'+encodeURIComponent(id),{method:'PATCH',headers:{
      'Content-Type':'application/json','X-Role':'assistant'},body:JSON.stringify({termId,feedback:text,done:false})});
    return response.status;
  },{id:fromCard,termId:(await state(lu)).term.id,text});
  assert.equal(await update('另一台电脑的进度'),200);
  await reply.locator('[data-new-feedback]',{hasText:'另一台电脑的进度'}).waitFor();
  assert.equal(await reply.locator('[name=feedback]').inputValue(),'这台电脑的草稿');
  await reply.locator('button[type=submit]').click();
  await reply.locator('[data-error]',{hasText:'核对'}).waitFor();
  assert.equal((await state(lu)).tasks.find(t=>t.id===fromCard).feedback,'另一台电脑的进度');
  await reply.locator('[data-use-draft]').click();
  await reply.locator('[data-new-feedback]').waitFor({state:'hidden'});
  await lu.keyboard.press('Escape');
  await reply.waitFor({state:'hidden'});
  assert.equal(await update('另一台电脑再次更新'),200);
  await row(lu,fromCard).filter({hasText:'另一台电脑再次更新'}).waitFor();
  await row(lu,fromCard).click();
  await reply.locator('[data-new-feedback]').waitFor();
  assert.equal(await reply.locator('[name=feedback]').inputValue(),'这台电脑的草稿');
  await reply.locator('[data-use-latest]').click();
  assert.equal(await reply.locator('[name=feedback]').inputValue(),'另一台电脑再次更新');
  assert.equal(await reply.locator('[name=done]').isChecked(),false);
  await lu.keyboard.press('Escape');
  console.log('✓ 已收到远端变更时保留本人草稿，需核对后再提交，关闭重开也能取回');

  await lin.locator('.toolbar [data-trigger=term]').click();
  await lin.locator('[data-season=春]').click();
  await lin.locator('[data-pick]').click();
  await lin.locator('.notice-band').waitFor();
  assert.equal(await lin.locator('[data-desk-task]').count(),0);
  await nav(lin,'tasks');
  assert.equal(await lin.locator('#page [data-send],#page [data-task]').count(),0);
  assert.equal(lin.posts.length,4);
  console.log('✓ 切换到已封存的模拟学期后无法发任务，当前学期任务不串入历史学期');
}

async function run(){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-leader-tasks-'));
  let service,browser;
  try{
    service=await start({host:'127.0.0.1',port:0,dataDir:tmp.path,demo:true,publicURL:''});
    assert.match(service.url,/^http:\/\/127\.0\.0\.1:\d+$/);
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking',
      '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const errors=[],pages={};
    for(const [id,role,name] of [['lin','leader','林知行'],['lu','assistant','陆知夏'],
      ['gu','assistant','顾书宁'],['zhou','lead','周明远']]){
      pages[id]=await login(browser,service.url,role,name,errors);
    }
    const personal='个人备忘：整理课堂笔记';
    const fromCard=await assignment(pages);
    const tasks=await send(pages,personal);
    await track(pages,tasks,fromCard,personal);
    for(const p of Object.values(pages))assert.equal(p.documents,1,'工作台发生额外页面重载');
    assert.deepEqual(errors,[]);
  }finally{
    try{await browser?.close();}finally{try{await service?.close();}finally{tmp.remove();}}
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
