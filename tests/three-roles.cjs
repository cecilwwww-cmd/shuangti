'use strict';
// node tests/three-roles.cjs  (Node 24.15+, Playwright and Chromium)
// Starts a clean, non-demo instance on loopback. No existing database,
// desktop session, external URL, system clipboard or AI provider is used.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');

const output=path.resolve(process.env.ST_REHEARSAL||path.join(__dirname,'../test-results/rehearsal'));
const executablePath=[process.env.ST_BROWSER,process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium']
  .find(p=>p&&fs.existsSync(p));
const course='高一物理 A 班', student='小禾', code='A101';
const teachers={lead:'沈老师',leader:'周老师',assistant:'陆老师'};
const secrets=[];
const report={started:new Date().toISOString(),passed:false,service:'localhost, demo=false',
  sessions:{},steps:[],live:[],screenshots:[],errors:[],taskDispatches:0};
const elapsed=since=>Math.round(performance.now()-since);
function step(name){
  report.steps.push({name,at:new Date().toISOString()});
  console.log(name);
}
const dialog=p=>p.locator('dialog[open]').last();
const field=(root,k)=>root.locator('[name="'+k+'"]');
const nav=(p,key)=>p.locator('.rail-nav [data-nav="'+key+'"]').first().click();
const submit=async p=>{
  await dialog(p).locator('button[type=submit]').click();
  await p.locator('dialog[open]').waitFor({state:'hidden'});
};
const byLabel=async (root,k,text)=>{
  const input=field(root,k);
  const option=await input.locator('option',{hasText:text}).getAttribute('value');
  assert.ok(option); await input.selectOption(option);
};
const state=(p,role)=>p.evaluate(async role=>{
  const res=await fetch('/api/state',{headers:{'X-Role':role}});
  if(!res.ok)throw new Error('无法核对会话');
  return res.json();
},role);

async function shot(p,name){
  await p.mouse.move(1,1);
  await p.evaluate(()=>document.fonts.ready);
  if(['05-leader-transfer','07-lead-multitask','09-leader-feishu','11-assistant-drop'].includes(name)){
    await p.locator('#feedback.visible').waitFor({state:'hidden'});
  }
  // Never photograph an invitation, credentials or a list of account names.
  assert.equal(await p.locator('.ad-invite,[data-local-invite]').count(),0);
  const empty=await p.locator('[name=username],#credentials input,.invite-paste textarea')
    .evaluateAll(nodes=>nodes.every(n=>!n.value));
  assert.ok(empty,'截图不得含已填写的登录表单');
  const text=await p.locator('body').innerText();
  assert.ok(!secrets.some(s=>text.includes(s))&&!/[A-F0-9]{30}/.test(text),'截图包含敏感字段');
  const file=name+'.png';
  await p.screenshot({path:path.join(output,file),animations:'disabled',caret:'hide'});
  report.screenshots.push(file);
}

// Each receiving tab is already on the right view. Do not click, refresh or
// poll a separate state endpoint to make the new content appear there.
async function live(label,action,targets){
  const start=performance.now();
  await action();
  const times=await Promise.all(Object.entries(targets).map(async ([role,wait])=>{
    await wait();
    return [role,elapsed(start)];
  }));
  report.live.push({label,msFromAction:Object.fromEntries(times)});
  console.log('  '+label+'   '+times.map(([k,v])=>k+' '+v+' ms').join(', '));
}

async function session(browser,service,role){
  const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',
    viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  const stats=report.sessions[role]={documents:0,manualRefreshes:0,activations:0,streams:0};
  await context.route(/^https?:/,route=>{
    const url=new URL(route.request().url());
    if(url.origin===service.url&&url.pathname!=='/api/analyze')return route.continue();
    report.errors.push(role+' 意外外部请求或分析请求');
    return route.abort();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror',e=>report.errors.push(role+' '+e.name));
  p.on('response',r=>{
    const url=new URL(r.url());
    if(r.request().resourceType()==='document')stats.documents++;
    if(url.pathname==='/api/events'&&r.ok())stats.streams++;
    if(url.pathname==='/api/activate'&&r.ok())stats.activations++;
    if(role==='lead'&&url.pathname==='/api/tasks'&&r.request().method()==='POST'&&r.ok())report.taskDispatches++;
    const readOnlyCheck=role==='lead'&&r.request().method()==='PATCH'&&
      url.pathname.startsWith('/api/records/')&&r.status()===403;
    if(r.status()>=400&&!readOnlyCheck)report.errors.push(role+' '+r.status()+' '+url.pathname.split('/')[2]);
  });
  await p.addInitScript(()=>{
    window.refreshClicks=0;
    document.addEventListener('click',e=>{
      if(e.target.closest('[data-trigger=refresh]'))window.refreshClicks++;
    },true);
  });
  await p.goto(service.url+(role==='admin'?'/admin/':'/'));
  await p.locator('.entry').waitFor();
  assert.equal(await p.locator('[data-demo]').count(),0);
  return p;
}
async function activate(p){
  const password=randomUUID();
  secrets.push(password);
  for(const k of ['password','again'])await field(p,k).fill(password);
  await p.locator('.login-submit').click();
}
async function invite(admin,p,role){
  const login='trial.'+role;
  secrets.push(login);
  await admin.locator('#page [data-ad=invite]').click();
  await dialog(admin).locator('[data-invite-practice]').click();
  await field(dialog(admin),'name').fill(teachers[role]);
  await field(dialog(admin),'role').selectOption(role);
  await field(dialog(admin),'username').fill(login);
  await dialog(admin).locator('[type=submit]').click();
  const card=admin.locator('dialog[open] [data-local-invite]');
  const token=await card.locator('[data-local-code]').textContent();
  assert.ok(/^[A-F0-9]{30}$/.test(token));
  secrets.push(token);
  assert.equal(await card.locator('[data-local-role]').textContent(),
    {lead:'主讲老师',leader:'组长',assistant:'联席老师'}[role]);
  assert.equal(await card.locator('[data-local-username]').textContent(),login);
  assert.equal(await dialog(admin).locator('[data-copy],.ad-invite').count(),0);
  await dialog(admin).locator('footer [data-dismiss]').click();
  await admin.locator('tr',{hasText:teachers[role]}).waitFor();
  await p.locator('[data-role="'+role+'"]').click();
  await p.locator('[data-activate]').click();
  if(role==='lead')await shot(p,'01b-registration');
  await field(p,'username').fill(login);
  await field(p,'code').fill(token);
  assert.ok(await field(p,'username').inputValue()===login&&await field(p,'code').inputValue()===token);
  await activate(p);
  await p.locator('[data-season=寒]').click();
  if(role==='lead')await shot(p,'02-course');
  await p.locator('[data-pick]').click();
  await p.locator('#page h1').waitFor();
  const snapshot=await state(p,role);
  assert.equal(snapshot.me.role,role);
  assert.equal(snapshot.me.name,teachers[role]);
  assert.equal(snapshot.students.length,0);
  assert.equal(snapshot.term.season,'寒');
  return snapshot.me.id;
}
const roster=p=>p.locator('.ly-roster tr[data-student]',{hasText:student});
async function establishClass({admin,lead,leader,assistant}){
  await Promise.all([nav(admin,'classes'),nav(lead,'classes'),nav(leader,'students'),nav(assistant,'students')]);
  await admin.locator('#page [data-ad=class]').click();
  await field(dialog(admin),'name').fill(course);
  await byLabel(dialog(admin),'leadId',teachers.lead);
  await live('指定主讲并新建班级',()=>submit(admin),{
    lead:()=>lead.locator('#page h2',{hasText:course}).waitFor()
  });
  await shot(admin,'02b-admin-class');
  await Promise.all([nav(admin,'roster'),nav(lead,'students')]);
  await admin.locator('#page [data-ad=student]').click();
  await field(dialog(admin),'code').fill(code);
  await field(dialog(admin),'name').fill(student);
  await byLabel(dialog(admin),'classId',course);
  await byLabel(dialog(admin),'assistantId',teachers.leader);
  await live('新增学生并交给组长',()=>submit(admin),{
    lead:()=>roster(lead).filter({hasText:teachers.leader}).waitFor(),
    leader:()=>roster(leader).waitFor()
  });
  assert.equal(await roster(assistant).count(),0);
  await shot(admin,'03-admin-roster');
  return roster(leader).getAttribute('data-student');
}
async function transfer({admin,lead,leader,assistant},id,assistantId){
  await nav(leader,'assignment');
  const mode=leader.locator('[data-as-view=list]');
  report.transfer='UI';
  await mode.waitFor();
  await shot(leader,'04-leader-cards');
  await mode.click();
  await leader.locator('[data-as-student="'+id+'"]').check();
  await leader.locator('[data-as-transfer]').click();
  await field(dialog(leader),'assistantId').selectOption(assistantId);
  await shot(leader,'05-leader-transfer');
  await live('组长转交，联席名单自动新增',()=>submit(leader),{
    assistant:()=>roster(assistant).waitFor(),
    lead:()=>roster(lead).filter({hasText:teachers.assistant}).waitFor(),
    admin:()=>admin.locator('tr',{hasText:student}).filter({hasText:teachers.assistant}).waitFor()
  });
  await shot(assistant,'06-assistant-student');
  assert.equal(await roster(assistant).getAttribute('data-student'),id);
  assert.equal((await state(leader,'leader')).students.length,0);
  await nav(leader,'students');
  await leader.locator('[data-ly-count]',{hasText:'0 / 0 人'}).waitFor();
}

async function allRecipients(p,roles){
  const panel=dialog(p);
  await panel.locator('[data-set-group=all]').click();
  const selected=await panel.locator('[name=recipient]:checked').evaluateAll(nodes=>nodes.map(n=>n.dataset.r).sort());
  assert.deepEqual(selected,roles.sort());
}
async function tasks({lead,leader,assistant}){
  const title='课后核对第 6 讲的受力图';
  const feedback={leader:'已核对班级名单，安排联席逐一跟进。',assistant:'已核对予安的作答，静摩擦力方向画反了。'};
  const task=p=>p.locator('#page [data-task]',{hasText:title});
  await Promise.all([nav(lead,'home'),nav(leader,'tasks'),nav(assistant,'tasks')]);
  await lead.locator('[data-task-to=""]').click();
  await dialog(lead).getByRole('button',{name:'同时发给多人'}).click();
  await allRecipients(lead,['leader','assistant']);
  await field(dialog(lead),'title').fill(title);
  await field(dialog(lead),'body').fill('请组长确认名单，联席核对作答，各自回复进度。');
  await shot(lead,'07-lead-multitask');
  await live('主讲同时发给两人',()=>submit(lead),{
    leader:()=>task(leader).waitFor(),assistant:()=>task(assistant).waitFor()
  });
  assert.equal(report.taskDispatches,1);
  const ids=[];
  for(const [role,p] of Object.entries({leader,assistant})){
    ids.push(await task(p).getAttribute('data-task'));
    await task(p).click();
    await field(dialog(p),'feedback').fill(feedback[role]);
    await field(dialog(p),'done').check();
    const leadRow=task(lead).filter({hasText:teachers[role]});
    if(role==='leader'){
      await leadRow.click();
      await dialog(lead).getByText('暂未反馈').waitFor();
    }
    await live((role==='leader'?'组长':'联席')+'提交独立反馈',()=>submit(p),{
      lead:()=>role==='leader'?dialog(lead).getByText(feedback[role]).waitFor():leadRow.filter({hasText:feedback[role]}).waitFor()
    });
    if(role==='leader'){
      await dialog(lead).getByText('已完成',{exact:true}).waitFor();
      await lead.keyboard.press('Escape');
      await leadRow.filter({hasText:feedback[role]}).waitFor();
    }
  }
  assert.equal(new Set(ids).size,2);
  assert.equal(await task(lead).filter({hasText:'已完成'}).count(),2);
  for(const [role,p] of Object.entries({leader,assistant})){
    const rows=(await state(p,role)).tasks;
    assert.equal(rows.length,1);
    assert.equal(rows[0].feedback,feedback[role]);
  }
  await shot(lead,'08-lead-feedback');
}
async function share({leader,assistant,lead}){
  const title='第 6 讲备课表',url='https://feishu.example.invalid/docx/lesson6';
  const subject='第 6 讲课后安排',body='备课表已放在左侧飞书链接里，请把课堂作答留在学生档案中。';
  await Promise.all([nav(leader,'links'),nav(assistant,'messages'),nav(lead,'messages')]);
  await leader.locator('#page [data-add-link=feishu]').click();
  assert.equal(await field(dialog(leader),'kind').inputValue(),'feishu');
  await field(dialog(leader),'title').fill(title);
  await field(dialog(leader),'url').fill(url);
  await allRecipients(leader,['lead','assistant']);
  await shot(leader,'09-leader-feishu');
  const link=p=>p.locator('#rail [data-link]',{hasText:title}).waitFor();
  await live('组长分发飞书链接到侧栏',()=>submit(leader),{lead:()=>link(lead),assistant:()=>link(assistant)});
  await nav(leader,'messages');
  await leader.locator('#page [data-send]').click();
  await allRecipients(leader,['lead','assistant']);
  await field(dialog(leader),'title').fill(subject);
  await field(dialog(leader),'body').fill(body);
  const message=p=>p.locator('[data-msg]',{hasText:subject});
  await live('组长群发站内消息',()=>submit(leader),{
    lead:()=>message(lead).waitFor(),assistant:()=>message(assistant).waitFor()
  });
  for(const [role,p] of Object.entries({lead,assistant})){
    const rows=(await state(p,role)).links;
    assert.equal(rows.length,1);
    assert.ok(rows[0].kind==='feishu'&&rows[0].url===url);
    await message(p).click();
    await dialog(p).getByText(body).waitFor();
    if(role==='assistant')await shot(p,'10-assistant-message');
    await p.keyboard.press('Escape');
  }
}
async function original(p){
  // Generate a deterministic, legible student exercise entirely in memory.
  return p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=850;c.height=400;
    const g=c.getContext('2d');
    g.fillStyle='#153e40';g.fillRect(0,0,c.width,c.height);
    g.lineWidth=4;g.lineCap='round';
    g.fillStyle='#c2e6de';g.font='22px sans-serif';
    g.fillText('第 6 讲    /    课中练习 1',40,49);
    g.font='bold 28px sans-serif';g.fillStyle='#fff';
    g.fillText('木块在粗糙斜面上静止，静摩擦力指向哪里？',40,108);
    g.translate(95,338);g.strokeStyle='#c2e6de';g.beginPath();
    g.moveTo(0,0);g.lineTo(360,0);g.lineTo(360,-180);g.closePath();g.stroke();
    g.rotate(-Math.atan(0.5));g.fillStyle='#f3ce80';g.fillRect(150,-68,95,66);
    g.strokeStyle='#fff';g.beginPath();g.moveTo(198,-34);g.lineTo(46,-34);
    g.moveTo(64,-48);g.lineTo(46,-34);g.lineTo(64,-20);g.stroke();
    g.resetTransform();g.fillStyle='#f3ce80';g.font='bold 26px sans-serif';
    g.fillText('我的判断',540,219);g.fillStyle='#fff';g.font='32px sans-serif';
    g.fillText('沿斜面向下',540,280);
    return c.toDataURL('image/png').split(',')[1];
  });
}
const profileTab=(p,name)=>p.locator('[data-la=profile-tab][data-value="'+name+'"]').click();
const waitImage=(p,s)=>p.waitForFunction(s=>document.querySelector(s)?.naturalWidth===850,s);
async function boards({assistant,lead},id){
  const review='先想象斜面光滑。木块有下滑趋势，静摩擦力就沿斜面向上。';
  await Promise.all([nav(lead,'students'),nav(assistant,'boards')]);
  await roster(lead).locator('.ly-name').click();
  await profileTab(lead,'boards');
  await lead.getByText('暂时没有小黑板').waitFor();
  const png=await original(assistant);
  await assistant.locator('[data-drop]').waitFor();
  await live('联席拖入小黑板，主讲自动看到图片',()=>assistant.evaluate(({png,name})=>{
    const dt=new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],name,{type:'image/png'}));
    for(const type of ['dragenter','dragover','drop']){
      document.querySelector('[data-drop]').dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true}));
    }
  },{png,name:'第6讲_课中1_'+code+'_'+student+'.png'}),{
    lead:()=>waitImage(lead,'.ly-gallery .ly-picture img'),
    assistant:()=>assistant.getByText('已归档 1 张',{exact:true}).waitFor()
  });
  await shot(assistant,'11-assistant-drop');
  await assistant.locator('[data-output] [data-la=open]').click();
  await dialog(assistant).locator('[data-la=edit]').click();
  const editor=assistant.locator('.ly-editor');
  await field(editor,'status').selectOption('错误');
  for(const [k,v] of Object.entries({
    title:'静摩擦力的方向',answer:'沿斜面向上',response:'沿斜面向下',
    reason:'把下滑趋势当成了摩擦力方向。',body:review,topics:'静摩擦力'
  }))await field(editor,k).fill(v);
  const assistantSize=assistant.viewportSize();
  await assistant.setViewportSize({...assistantSize,height:1100});
  await waitImage(assistant,'.ly-editor .ly-picture img');
  await shot(assistant,'11b-assistant-review');
  await assistant.setViewportSize(assistantSize);
  await lead.locator('.ly-gallery [data-la=open]').click();
  await dialog(lead).locator('.ly-modal-body').waitFor();
  await live('联席保存讲评，主讲已打开的原记录同步内容',()=>editor.locator('[type=submit]').click(),{
    lead:()=>dialog(lead).getByText(review).waitFor()
  });
  await readOnly(lead);
  await lead.keyboard.press('Escape');
  await lead.locator('.ly-gallery').getByText(review).waitFor();
  await editor.waitFor({state:'detached'});
  const originalSize=lead.viewportSize();
  const height=await lead.locator('.ly-gallery').evaluate(e=>Math.ceil(e.getBoundingClientRect().bottom)+50);
  await lead.setViewportSize({width:originalSize.width,height:Math.max(height,originalSize.height)});
  await shot(lead,'12-lead-review');
  await lead.setViewportSize(originalSize);
  await lead.locator('.ly-gallery .ly-picture').click();
  await waitImage(lead,'.ly-photo-screen img');
  const same=await lead.locator('.ly-photo-screen img').evaluate(async (img,png)=>{
    const res=await fetch(img.src),bytes=new Uint8Array(await res.arrayBuffer()),source=atob(png);
    return res.ok&&bytes.length===source.length&&bytes.every((n,i)=>n===source.charCodeAt(i));
  },png);
  assert.ok(same,'主讲查看的原图应与拖入文件逐字节相同');
  report.originalBytes=Buffer.from(png,'base64').length;
  report.identicalImage=same;
  await shot(lead,'13-lead-original');
  await lead.keyboard.press('Escape');
  await lead.locator('.ly-gallery [data-la=open]').click();
  await dialog(lead).getByText(review).waitFor();
  await readOnly(lead);
  await lead.keyboard.press('Escape');
  const s=await state(lead,'lead');
  const record=s.records.find(r=>r.type==='board');
  assert.ok(record.fileId&&record.studentId===id&&record.body===review&&record.version===2);
  return record;
}

async function readOnly(lead){
  assert.equal(await lead.locator('.ly [data-la=edit],.ly [data-la=ask],.ly [data-la=collect],.ly [data-la=gates]').count(),0);
  assert.ok(await lead.locator('.ly [data-la=task]').count()>0);
}
async function qa({assistant,lead,leader},id,record){
  await readOnly(lead);
  await Promise.all([profileTab(lead,'qa'),nav(assistant,'qa')]);
  const title='静止时为什么还有摩擦力？',hint='想一想，若把斜面换成光滑的冰面，木块会怎样运动？';
  await field(assistant,'studentId').selectOption(id);
  await field(assistant,'title').fill(title);
  await field(assistant,'questionText').fill('木块明明静止，为什么还要画摩擦力？');
  await field(assistant,'hint').fill(hint);
  await field(assistant,'correction').fill('能说出有下滑趋势，也能画出沿斜面向上的静摩擦力。');
  await assistant.locator('[data-content] details summary').click();
  await field(assistant,'relatedId').selectOption(record.id);
  await live('联席记录关联答疑，主讲实时收到',()=>assistant.locator('.ly form [type=submit]').click(),{
    lead:()=>lead.locator('.ly-history').getByText(hint).waitFor(),
    assistant:()=>assistant.locator('.ly-history').getByText(hint).waitFor()
  });
  await readOnly(lead);
  await shot(lead,'14-lead-qa');
  await lead.locator('.ly-history [data-la=open]').click();
  await dialog(lead).getByText(/同题记录/).click();
  await dialog(lead).getByText('静摩擦力的方向',{exact:true}).waitFor();
  await readOnly(lead);
  await lead.keyboard.press('Escape');
  const before=await state(lead,'lead');
  assert.equal(before.records.length,2);
  assert.equal(before.records.find(r=>r.type==='qa').extra.relatedId,record.id);
  // Use a current version and epoch to distinguish access denial from a stale edit.
  const epoch=before.students.find(s=>s.id===id).epoch;
  const denial=await lead.evaluate(async ({id,change})=>{
    const res=await fetch('/api/records/'+id,{method:'PATCH',headers:{'X-Role':'lead',
      'Content-Type':'application/json'},body:JSON.stringify(change)});
    return {status:res.status,code:(await res.json()).code};
  },{id:record.id,change:{termId:before.term.id,version:record.version,epoch,body:'测试只读权限'}});
  assert.deepEqual(denial,{status:403,code:'forbidden'});
  report.readOnly=denial;
  assert.deepEqual((await state(lead,'lead')).records,before.records);
  assert.equal((await state(leader,'leader')).records.length,0);
  await nav(lead,'insights');
  await lead.locator('[data-original]').first().waitFor();
  const counts=await lead.locator('.summary-strip strong').allTextContents();
  assert.deepEqual(counts,['1 / 1','1','1','1']);
  await shot(lead,'15-lead-insights');
  await nav(lead,'home');
  assert.equal(await lead.locator('.task-feedback').count(),2);
  await shot(lead,'16-lead-final');
}

async function run(){
  fs.mkdirSync(output,{recursive:true});
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'shuangti-three-roles-'));
  const began=performance.now();
  let browser,service;
  try{
    for(const key of ['ST_AI_KEY','ST_AI_URL','ST_AI_MODEL'])delete process.env[key];
    service=await start({host:'127.0.0.1',port:0,dataDir:tmp.path,publicURL:'',demo:false});
    assert.match(service.url,/^http:\/\/127\.0\.0\.1:\d+$/);
    const config=await fetch(service.url+'/api/config').then(r=>r.json());
    assert.ok(!config.demo&&!config.aiEnabled&&!config.cloudCode&&config.roles.includes('leader'));
    secrets.push(service.initialInvite.code);
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking',
      '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    const pages={};
    for(const role of ['admin',...Object.keys(teachers)])pages[role]=await session(browser,service,role);
    assert.equal(new Set(Object.values(pages).map(p=>p.context())).size,4);
    const {admin}=pages;
    await shot(pages.lead,'01-identities');
    await admin.locator('[data-activate]').click();
    await field(admin,'username').fill('admin');
    await field(admin,'code').fill(service.initialInvite.code);
    await activate(admin);
    await nav(admin,'terms');
    await admin.locator('#page [data-ad=term]').click();
    await field(dialog(admin),'season').selectOption('寒');
    await submit(admin);
    await nav(admin,'staff');
    step('本机练习主控台已开通，空库创建寒假物理课程');
    const ids={};
    for(const role of Object.keys(teachers))ids[role]=await invite(admin,pages[role],role);
    assert.equal(new Set(Object.values(ids)).size,3);
    step('三位老师分别选择身份，使用本机练习码注册并进入同一课程');
    const id=await establishClass(pages);
    await transfer(pages,id,ids.assistant);
    step('建班、分配、转交，联席自动收到学生，组长个人名单已移除');
    await tasks(pages);
    step('主讲一次发送，组长和联席各自独立反馈');
    await share(pages);
    step('主讲与联席同时收到飞书入口和消息');
    const record=await boards(pages,id);
    step('联席拖入图片并写讲评，主讲原图字节与上传文件一致');
    await qa(pages,id,record);
    step('答疑关联原记录，主讲无编辑入口，服务拒绝写入，原记录未改变');
    for(const [role,p] of Object.entries(pages)){
      const stats=report.sessions[role];
      stats.manualRefreshes=await p.evaluate(()=>window.refreshClicks);
      assert.equal(stats.documents,1,role+' 发生额外文档加载');
      assert.equal(stats.manualRefreshes,0);
      assert.equal(stats.activations,1);
      assert.ok(stats.streams>=1,role+' 无实时连接');
    }
    assert.deepEqual(report.errors,[]);
    step('四个独立会话均无页面重载或人工刷新，无外部请求');
    report.passed=true;
  }finally{
    try{await browser?.close();}finally{
      try{await service?.close();}finally{
        assert.equal(path.dirname(tmp.path),path.resolve(os.tmpdir()));
        assert.match(path.basename(tmp.path),/^shuangti-three-roles-[\w-]+$/);
        tmp.remove();
      }
    }
    report.elapsedMs=elapsed(began);
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  }
}
run().catch(error=>{
  let message=String(error.stack||error.message);
  for(const secret of secrets)message=message.replaceAll(secret,'***');
  console.error(message.replace(/[A-Fa-f0-9]{30}|STC1-[A-Za-z0-9_-]+/g,'***').slice(0,1200));
  process.exitCode=1;
});
