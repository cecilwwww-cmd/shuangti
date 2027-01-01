'use strict';

// Browser integration with disposable databases, a simulated desktop handoff
// and an in-memory clipboard. Never use the system clipboard or real accounts.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {start}=require('../server/index.cjs');

const username='fixture.assistant',secret=['',randomUUID(),''].join(' '),nextSecret=randomUUID();
const official='https://cecilwwww-cmd.github.io/shuangti/download/';
const cloudCode='STC1-'+'a'.repeat(56);
const hidden=[secret.trim(),nextSecret];
const channel=[],errors=[],posts=[];
const dialog=p=>p.locator('dialog[open]').last();
const type=async(p,key,value)=>p.locator('[name="'+key+'"]').fill(value);
const submit=async p=>dialog(p).locator('[type=submit]').click();
const latest=async p=>p.locator('.login-submit').click();
const paste=async(p,text)=>{
  if(!await p.locator('.invite-paste[open]').count())await p.locator('.invite-paste summary').click();
  await p.locator('.invite-paste textarea').fill(text);
};
const confirmSecret=async(p,value=secret)=>{
  await type(p,'password',value);await type(p,'again',value);
};
const dispatch=async(p,key,detail)=>p.evaluate(([name,detail])=>{
  window.dispatchEvent(new CustomEvent(name,{detail}));
},[key,detail]);
async function clean(p){
  const saved=await p.evaluate(()=>JSON.stringify([location.href,sessionStorage,localStorage,document.body.innerHTML]));
  for(const value of hidden)assert.ok(!saved.includes(value)&&!channel.some(t=>t.includes(value)),'凭据不应出现在地址、界面标记、存储或消息中');
}
async function staff(p){
  await p.locator('.rail-nav [data-nav=staff]').click();
  await p.locator('#page [data-ad=invite]').waitFor();
}
async function readInvitation(p,canCopy){
  const area=p.locator('dialog[open] .ad-invite');
  await area.waitFor();
  const element=await area.elementHandle(),text=await area.inputValue();
  const code=text.match(/一次性邀请码：([A-F0-9]{30})\n/)?.[1];
  assert.ok(code&&text.includes(official)&&text.includes('有效期至：')&&text.includes('（北京时间）'));
  hidden.push(code);
  await clean(p);
  await p.evaluate(ok=>{window.failCopy=!ok;},canCopy);
  await dialog(p).locator('[data-copy]').click();
  if(canCopy){
    assert.ok(await p.evaluate(text=>{const same=window.copied===text;delete window.copied;return same;},text));
  }else{
    assert.ok(await area.evaluate(el=>el.selectionStart===0 && el.selectionEnd===el.value.length));
  }
  await dialog(p).locator('footer [data-dismiss]').click();
  await area.waitFor({state:'detached'});
  assert.ok(await element.evaluate(el=>!el.value&&!el.defaultValue),'关闭必须清空邀请');
  await element.dispose();
  return {text,code};
}
async function issue(p,name,role,login){
  await p.locator('#page [data-ad=invite]').click();
  await type(dialog(p),'name',name);
  await dialog(p).locator('[name=role]').selectOption(role);
  await type(dialog(p),'username',login);
  await submit(p);
  const result=await readInvitation(p,true);
  await p.locator('tr',{hasText:login}).first().waitFor();
  return result;
}
async function run(){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'shuangti-onboarding-'));
  const options={host:'127.0.0.1',port:0,dataDir:tmp.path,publicURL:''};
  let browser,production,demo;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.ST_BROWSER||process.env.CHROMIUM_PATH||undefined});
    production=await start({...options,demo:false,refreshUnclaimed:true});
    demo=await start({...options,demo:true});
    const first=production.initialInvite.code;
    hidden.push(first);
    const config=await fetch(production.url+'/api/config').then(res=>res.json());
    const support=config.roles?.includes('leader');
    async function page(service=production,route='/',override){
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:820}});
      p.setDefaultTimeout(6500);
      p.on('pageerror',e=>errors.push(e.name));
      p.on('console',msg=>channel.push(msg.text()));
      p.on('request',r=>{
        channel.push(r.url());
        if(r.method()==='POST'&&/\/api\/(?:login|activate)$/.test(r.url()))posts.push(r.url());
      });
      await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
        async writeText(t){if(window.failCopy)throw new Error('denied');window.copied=t;}
      }}));
      await p.route(/^https?:/,r=>{
        if(r.request().url().startsWith(service.url+'/'))return r.continue();
        errors.push('external');return r.abort();
      });
      if(override)await p.route(/[/]api[/]config$/,r=>r.fulfill({json:override}));
      await p.goto(service.url+route);
      await p.locator('.entry').waitFor();
      return p;
    }
    const admin=await page(production,'/admin/?obsidian=1');
    assert.ok(channel.some(t=>t.includes('bootstrap-ready')));
    await dispatch(admin,'st-bootstrap',{code:first});
    assert.equal(await admin.locator('[name=code]').count(),0);
    assert.equal(posts.length,0);
    await confirmSecret(admin);await clean(admin);await latest(admin);
    await staff(admin);
    await admin.locator('[data-ad=teacher-window]').click();
    assert.ok(channel.some(t=>t.includes('teacher-window')));
    const local=await issue(admin,'示例联席','assistant',username);
    assert.ok(local.text.includes('身份：联席老师')&&local.text.includes('仅限本机联调')&&local.text.includes('本机地址：'+production.url));

    const teacher=await page();
    for(const [width,theme] of [[320,'night'],[390,'ocean'],[768,'linen'],[1280,'linen']]){
      await teacher.setViewportSize({width,height:800});
      await teacher.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      assert.ok(await teacher.locator('.entry').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    const before=posts.length;
    await teacher.click('[data-role=lead]');await teacher.click('[data-activate]');
    await paste(teacher,local.text);
    assert.match(await teacher.locator('.invite-paste .error').innerText(),/切换身份/);
    await teacher.click('[data-identity]');
    for(const wrong of [local.text+'\n账号：other',local.text+'\n身份：主讲老师',
      local.text.replace(production.url,'http://127.0.0.1:8'),local.text.replace('联席老师','管理员'),
      local.text.replace('一次性邀请码：','未知字段：'),local.text+'\n机构连接码：'+cloudCode]){
      await paste(teacher,wrong);
      await teacher.locator('.invite-paste .error').waitFor();
      assert.equal(await teacher.locator('[name=code]').count(),0);
    }
    await paste(teacher,local.text);
    assert.equal(await teacher.locator('[name=username]').inputValue(),username);
    assert.ok(await teacher.locator('[name=code]').inputValue()===local.code);
    await clean(teacher);
    await confirmSecret(teacher);
    await type(teacher,'again',secret.trim());
    await latest(teacher);
    assert.match(await teacher.locator('#credentials [data-error]').innerText(),/不一致/);
    await type(teacher,'again',secret);
    await teacher.route(/[/]api[/]config$/,r=>r.fulfill({json:{...config,demo:true}}),{times:1});
    await latest(teacher);
    await teacher.locator('#credentials [data-error]').filter({hasText:'机构已切换'}).waitFor();
    assert.equal(posts.length,before);
    assert.ok(!await teacher.locator('[name=code]').inputValue());
    await paste(teacher,local.text);
    await confirmSecret(teacher);await latest(teacher);
    await teacher.locator('#course-picker').waitFor();
    assert.equal(posts.length,before+1);
    await clean(teacher);
    await teacher.close();

    const returning=await page();
    await returning.click('[data-role=assistant]');
    await type(returning,'username',username);await type(returning,'password',secret);
    await latest(returning);await returning.locator('#course-picker').waitFor();
    await returning.close();
    await admin.locator('tr',{hasText:username}).locator('[data-ad=staff]').click();
    await dialog(admin).locator('[data-ad=reissue]').click();await submit(admin);
    const changed=await readInvitation(admin,false);
    assert.ok(changed.code!==local.code);
    const reset=await page();
    await reset.click('[data-role=assistant]');await reset.click('[data-activate]');
    await type(reset,'username',username);
    await type(reset,'code',local.code);
    await confirmSecret(reset,nextSecret);await latest(reset);
    await reset.locator('#credentials [data-error]').filter({hasText:'重新签发'}).waitFor();
    await type(reset,'code',changed.code);
    await latest(reset);await reset.locator('#course-picker').waitFor();
    await clean(reset);
    await reset.close();

    const cloud={...config,cloudCode};
    const cloudAdmin=await page(production,'/admin/?obsidian=1',cloud);
    await type(cloudAdmin,'username','admin');await type(cloudAdmin,'password',secret);
    await latest(cloudAdmin);await staff(cloudAdmin);
    const lead=await issue(cloudAdmin,'示例主讲','lead','fixture.lead');
    assert.ok(lead.text.includes('身份：主讲老师')&&lead.text.includes('机构连接码：'+cloudCode));
    assert.ok(!lead.text.includes('本机地址')&&!lead.text.includes(production.url));
    const connected=await page(production,'/?obsidian=1',cloud);
    assert.ok(channel.some(t=>t.includes('invitation-ready')));
    const count=posts.length;
    await dispatch(connected,'st-invitation',{text:lead.text});
    assert.equal(await connected.locator('[name=username]').inputValue(),'fixture.lead');
    assert.equal(await connected.locator('[name=password]').inputValue(),'');
    assert.equal(posts.length,count);
    await clean(connected);
    const previous=await connected.locator('[name=code]').elementHandle();
    await connected.click('[data-identity]');
    assert.ok(await previous.evaluate(el=>!el.value));
    await previous.dispose();
    await paste(connected,lead.text.replace(cloudCode,'STC1-'+'b'.repeat(56)));
    await connected.locator('.invite-paste .error').filter({hasText:'当前机构不符'}).waitFor();
    await paste(connected,lead.text);
    await confirmSecret(connected);
    await latest(connected);await connected.locator('#course-picker').waitFor();
    await clean(connected);
    assert.ok(await connected.evaluate(async()=>{
      const {formatInvitation,parseInvitation}=await import('/invitation.js');
      const address='https://school.example.org';
      const target={address,mode:'https',cloudCode:''},code='A'.repeat(30);
      const original=formatInvitation(target,{user:{role:'lead',username:'fixture.lead'},code,expiresAt:new Date()});
      const a=parseInvitation(original);
      const b=parseInvitation([address+'/','双提工作台 · 联席老师','账号　fixture.assistant','一次性邀请码　'+code,
        '有效期至　2027/1/2 23:01:00','选择对应身份，点击「首次使用或重置密码」设置自己的密码。'].join('\n'));
      return a.address===address&&a.mode==='https'&&a.code===code&&b.role==='assistant';
    }));
    await connected.close();

    const legacy={...config};delete legacy.roles;
    const outdated=await page(production,'/',legacy);
    assert.equal(await outdated.locator('[data-role=leader]').count(),0);
    await outdated.close();
    const oldAdmin=await page(production,'/admin/',legacy);
    await type(oldAdmin,'username','admin');await type(oldAdmin,'password',secret);
    await latest(oldAdmin);await staff(oldAdmin);
    await oldAdmin.click('[data-ad=invite]');
    assert.equal(await dialog(oldAdmin).locator('[value=leader]').count(),0);
    await oldAdmin.close();

    if(support){
      const leader=await issue(admin,'示例组长','leader','fixture.leader');
      assert.ok(leader.text.includes('身份：组长'));
      const team=await page();
      await team.click('[data-role=leader]');await team.click('[data-activate]');
      await paste(team,leader.text);await confirmSecret(team);
      await latest(team);await team.locator('#course-picker').waitFor();
      await clean(team);await team.close();
      await admin.click('.rail-nav [data-nav=terms]');
      await admin.click('#page [data-ad=term]');await submit(admin);
      await admin.locator('dialog[open]').waitFor({state:'hidden'});
      await admin.click('.rail-nav [data-nav=classes]');
      await admin.click('#page [data-ad=class]');
      const leadChoices=await dialog(admin).locator('[name=leadId]').textContent();
      assert.ok(leadChoices.includes('示例主讲')&&!leadChoices.includes('示例组长'));
      await type(dialog(admin),'name','测试班');await submit(admin);
      await admin.locator('dialog[open]').waitFor({state:'hidden'});
      await admin.click('.rail-nav [data-nav=roster]');
      await admin.click('#page [data-ad=student]');
      const advisors=dialog(admin).locator('[name=assistantId]');
      const labels=await advisors.textContent();
      assert.ok(labels.includes('示例组长')&&labels.includes('示例联席')&&!labels.includes('示例主讲'));
      const key=await advisors.locator('option',{hasText:'示例组长'}).getAttribute('value');
      await advisors.selectOption(key);
      await type(dialog(admin),'name','测试学员');await type(dialog(admin),'code','fixture-01');
      await submit(admin);
      await admin.locator('tr',{hasText:'测试学员'}).filter({hasText:'示例组长'}).waitFor();
    }

    const preview=await page(demo,'/?obsidian=1');
    await preview.click('[data-connect]');
    assert.ok(channel.some(t=>t.includes('"action":"connect"')));
    const demoStart=posts.length;
    await dispatch(preview,'st-invitation',{text:local.text});
    await preview.click('[data-role=assistant]');
    assert.equal(await preview.locator('input,textarea,[data-activate]').count(),0);
    assert.equal(posts.length,demoStart);
    await preview.locator('[data-demo]').first().click();
    await preview.locator('#course-picker').waitFor();
    await clean(preview);
    const demoAdmin=await page(demo,'/admin/?obsidian=1');
    await demoAdmin.locator('[data-demo]').first().click();
    await staff(demoAdmin);
    assert.equal(await demoAdmin.locator('[data-ad=teacher-window]').count(),0);
    const sample=await issue(demoAdmin,'虚构教师','lead','fixture.demo');
    assert.ok(sample.text.includes('仅限本机体验') && !sample.text.includes('机构连接码：'));
    assert.ok(await demoAdmin.evaluate(async text=>{
      const {parseInvitation}=await import('/invitation.js');
      try{parseInvitation(text);return false;}catch{return true;}
    },sample.text));
    await clean(demoAdmin);
    assert.deepEqual(errors,[]);
    console.log('注册与邀请测试通过，覆盖首次开通、私发邀请、身份和机构校验、激活、再次登录、重签、旧版兼容、示例隔离'+(support?'及组长分配。':'。'));
  }finally{
    await browser?.close();
    await production?.close();await demo?.close();
    assert.equal(path.dirname(tmp.path),path.resolve(os.tmpdir()));
    assert.match(path.basename(tmp.path),/^shuangti-onboarding-[\w-]+$/);
    tmp.remove();
  }
}

run().catch(error=>{
  let message=error.stack||error.message;
  for(const secret of hidden)message=message.replaceAll(secret,'***');
  console.error(message.replace(/[A-Fa-f0-9]{30}|STC1-[A-Za-z0-9_-]+/g,'***').slice(0,900));
  process.exitCode=1;
});
