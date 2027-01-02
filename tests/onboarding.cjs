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
let issued=0;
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
  return !window.dispatchEvent(new CustomEvent(name,{detail,cancelable:true}));
},[key,detail]);
async function command(p,button,action){
  const [message]=await Promise.all([
    p.waitForEvent('console',m=>m.text().startsWith('shuangti-host:')),button.click()
  ]);
  assert.deepEqual(JSON.parse(message.text().slice('shuangti-host:'.length)),action);
}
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
async function practice(p){
  const choice=dialog(p);
  await choice.locator('[data-invite-connect]').waitFor();
  assert.equal(await choice.locator('[name=username],.ad-invite,[data-local-code]').count(),0);
  await choice.locator('[data-invite-practice]').click();
}
async function readPractice(p,role,login){
  const card=p.locator('dialog[open] [data-local-invite]');
  await card.waitFor();
  const element=await card.elementHandle();
  assert.equal(await card.locator('[data-local-role]').textContent(),role==='leader'?'组长':'联席老师');
  assert.equal(await card.locator('[data-local-username]').textContent(),login);
  assert.equal(await dialog(p).locator('.ad-invite,[data-copy]').count(),0);
  assert.ok(!/https?:\/\/|127\.0\.0\.1|机构连接码：/.test(await dialog(p).innerText()));
  const code=await card.locator('[data-local-code]').textContent();
  assert.ok(/^[0-9a-f]{30}$/i.test(code));
  hidden.push(code);
  await command(p,dialog(p).locator('[data-local-teacher]'),{action:'teacher-window'});
  assert.ok(await card.isVisible(),'打开独立教师端后应保留本机练习卡供核对');
  await dialog(p).locator('footer [data-dismiss]').click();
  await card.waitFor({state:'detached'});
  assert.ok(await element.evaluate(el=>[...el.querySelectorAll('dd')].every(field=>!field.textContent)),'关闭后必须清空练习卡');
  await element.dispose();
  await clean(p);
  return {code};
}
async function issue(p,name,role,login,local=false){
  await p.locator('#page [data-ad=invite]').click();
  if(local)await practice(p);
  await type(dialog(p),'name',name);
  await dialog(p).locator('[name=role]').selectOption(role);
  await type(dialog(p),'username',login);
  await submit(p);
  const result=local?await readPractice(p,role,login):await readInvitation(p,true);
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
    async function page(service=production,route='/',override,{failConfig=false}={}){
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:820}});
      p.setDefaultTimeout(6500);
      p.on('pageerror',e=>errors.push(e.name));
      p.on('console',msg=>channel.push(msg.text()));
      p.on('request',r=>{
        channel.push(r.url());
        if(r.method()==='POST'&&/\/api\/(?:login|activate)$/.test(r.url()))posts.push(r.url());
        if(r.method()==='POST'&&/\/api\/users(?:\/[^/]+\/invite)?$/.test(r.url()))issued++;
      });
      await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
        async writeText(t){if(window.failCopy)throw new Error('denied');window.copied=t;}
      }}));
      await p.route(/^https?:/,r=>{
        if(r.request().url().startsWith(service.url+'/'))return r.continue();
        errors.push('external');return r.abort();
      });
      if(override)await p.route(/[/]api[/]config$/,r=>r.fulfill({json:override}));
      if(failConfig)await p.route(/[/]api[/]config$/,r=>r.fulfill({status:503,json:{error:'模拟断线'}}),{times:1});
      await p.goto(service.url+route);
      await p.locator(failConfig?'.splash #retry':'.entry').waitFor();
      return p;
    }
    for(const route of ['/','/?obsidian=1','/admin/?obsidian=1','/?obsidian=1&meeting=1']){
      const p=await page(production,route,null,{failConfig:true});
      const embedded=route.includes('obsidian=1'),meeting=route.includes('meeting=1');
      const update=p.getByRole('button',{name:'软件更新'});
      assert.equal(await update.count(),embedded?1:0);
      assert.equal(await p.locator('#change').innerText(),meeting?'退出同网演示':'更换机构地址');
      if(embedded){
        await command(p,update,{action:'release'});
        await command(p,p.locator('#change'),meeting?{action:'local'}:{action:'connect',url:''});
      }
      await p.locator('#retry').click();
      await p.locator('.entry').waitFor();
      assert.equal(posts.length,0);
      await clean(p);
      await p.close();
    }
    // The recovery screens already emitted ready/connect messages.
    channel.length=0;
    const admin=await page(production,'/admin/?obsidian=1');
    assert.equal(await admin.locator('h1').innerText(),'连接你的机构');
    assert.equal(await admin.locator('#credentials').count(),0);
    await command(admin,admin.getByRole('button',{name:'软件更新'}),{action:'release'});
    await command(admin,admin.locator('[data-connect]'),{action:'connect',url:''});
    assert.ok(!channel.some(t=>t.includes('bootstrap-ready')));
    assert.equal(posts.length,0);
    await command(admin,admin.locator('[data-local-practice]'),{action:'bootstrap-ready'});
    await dispatch(admin,'st-bootstrap',{code:first});
    assert.equal(await admin.locator('[name=code]').count(),0);
    assert.equal(posts.length,0);
    await confirmSecret(admin);await clean(admin);await latest(admin);
    await staff(admin);
    await command(admin,admin.locator('[data-ad=teacher-window]'),{action:'teacher-window'});
    await admin.locator('#page [data-ad=invite]').click();
    await command(admin,dialog(admin).locator('[data-invite-connect]'),{action:'connect',url:''});
    assert.equal(issued,0,'选择连接机构不能创建本机老师账号');
    if(await dialog(admin).isVisible())await dialog(admin).locator('[data-dismiss]').last().click();
    const local=await issue(admin,'示例联席','assistant',username,true);
    assert.equal(issued,1);

    const teacher=await page();
    for(const [width,theme] of [[320,'night'],[390,'ocean'],[768,'linen'],[1280,'linen']]){
      await teacher.setViewportSize({width,height:800});
      await teacher.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      assert.ok(await teacher.locator('.entry').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    const before=posts.length;
    await teacher.click('[data-role=assistant]');await teacher.click('[data-activate]');
    await type(teacher,'username',username);await type(teacher,'code',local.code);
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
    await type(teacher,'username',username);await type(teacher,'code',local.code);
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
    await dialog(admin).locator('[data-ad=reissue]').click();await practice(admin);
    assert.equal(issued,1,'选择本机练习后仍须确认重签');
    await submit(admin);
    const changed=await readPractice(admin,'assistant',username);
    assert.equal(issued,2);
    assert.ok(changed.code!==local.code);
    const reset=await page();
    await reset.click('[data-role=assistant]');await reset.click('[data-activate]');
    await type(reset,'username',username);
    await type(reset,'code',local.code);
    await confirmSecret(reset,nextSecret);await latest(reset);
    const invalidInvite=reset.locator('#credentials [data-error]');
    await invalidInvite.waitFor();
    const inviteHint=await invalidInvite.innerText();
    assert.match(inviteHint,/已有账号，去登录.*原密码.*重新签发/);
    await type(reset,'code',changed.code);
    await latest(reset);await reset.locator('#course-picker').waitFor();
    await clean(reset);
    await reset.close();

    const cloud={...config,cloudCode};
    const cloudAdmin=await page(production,'/admin/?obsidian=1&institution=1',cloud);
    assert.equal(await cloudAdmin.locator('[data-local-practice]').count(),0);
    await type(cloudAdmin,'username','admin');await type(cloudAdmin,'password',secret);
    await latest(cloudAdmin);await staff(cloudAdmin);
    const lead=await issue(cloudAdmin,'示例主讲','lead','fixture.lead');
    assert.ok(lead.text.includes('身份：主讲老师')&&lead.text.includes('机构连接码：'+cloudCode));
    assert.ok(!lead.text.includes('本机地址')&&!lead.text.includes(production.url));
    const beforeReady=channel.length;
    const connected=await page(production,'/?obsidian=1&institution=1',cloud);
    const ready=channel.slice(beforeReady).filter(t=>t.startsWith('shuangti-host:'))
      .map(t=>JSON.parse(t.slice('shuangti-host:'.length))).find(cmd=>cmd.action==='invitation-ready');
    assert.equal(ready?.ack,1,'新版注册页应声明可确认邀请送达');
    const count=posts.length;
    assert.equal(await dispatch(connected,'st-invitation',{text:lead.text}),true,'有效邀请必须向宿主确认已接收');
    assert.equal(await connected.locator('[name=username]').inputValue(),'fixture.lead');
    assert.ok(await connected.locator('[name=code]').inputValue()===lead.code);
    assert.equal(await connected.locator('[name=password]').inputValue(),'');
    assert.equal(posts.length,count);
    await clean(connected);
    const previous=await connected.locator('[name=code]').elementHandle();
    await connected.click('[data-identity]');
    assert.ok(await previous.evaluate(el=>!el.value));
    await previous.dispose();
    const wrongSchool=lead.text.replace(cloudCode,'STC1-'+'b'.repeat(56));
    assert.equal(await dispatch(connected,'st-invitation',{text:wrongSchool}),false,'机构不符时不能确认送达');
    assert.equal(await connected.locator('[name=code]').count(),0);
    assert.equal(posts.length,count);
    await paste(connected,wrongSchool);
    await connected.locator('.invite-paste .error').filter({hasText:'当前机构不符'}).waitFor();
    const legacyLocal=['双提工作台 · 仅限本机联调','本机地址：'+production.url,'身份：联席老师',
      '账号：fixture.old','一次性邀请码：'+'B'.repeat(30)].join('\n');
    await paste(connected,legacyLocal);
    await connected.locator('.invite-paste .error').filter({hasText:'其他电脑无法使用'}).waitFor();
    for(const wrong of [lead.text+'\n账号：other',lead.text+'\n身份：联席老师',
      lead.text.replace('主讲老师','管理员'),lead.text.replace('一次性邀请码：','未知字段：'),
      lead.text+'\n本机地址：'+production.url]){
      await paste(connected,wrong);
      await connected.locator('.invite-paste .error').waitFor();
      assert.equal(await connected.locator('[name=code]').count(),0);
    }
    await connected.click('[data-role=assistant]');await connected.click('[data-activate]');
    await paste(connected,lead.text);
    assert.match(await connected.locator('.invite-paste .error').innerText(),/切换身份/);
    await connected.click('[data-identity]');
    await paste(connected,lead.text);
    assert.equal(posts.length,count,'核对或粘贴邀请不可自动登录');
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

    // A new computer already knows the institution, but has no invitation or session.
    const fresh=await page(production,'/?obsidian=1&institution=1',cloud);
    assert.equal(await fresh.locator('h1').innerText(),'选择身份登录');
    assert.match(await fresh.locator('.invite-paste summary').innerText(),/首次注册.*重置密码.*粘贴完整邀请/);
    await fresh.click('[data-role=lead]');
    assert.equal(await fresh.locator('[name=code],[name=again],.invite-paste').count(),0);
    await type(fresh,'username','fixture.lead');await type(fresh,'password',secret);
    const beforeLogin=posts.length;
    const [loginRequest]=await Promise.all([
      fresh.waitForRequest(r=>r.method()==='POST'&&/\/api\/(?:login|activate)$/.test(r.url())),
      latest(fresh)
    ]);
    await fresh.locator('#course-picker').waitFor();
    assert.deepEqual(posts.slice(beforeLogin),[production.url+'/api/login']);
    assert.deepEqual(Object.keys(loginRequest.postDataJSON()).sort(),['password','role','username']);
    await clean(fresh);
    await fresh.close();

    // Even a used invitation opens registration. The error must not identify the account.
    const used=await page(production,'/?obsidian=1&institution=1',cloud);
    assert.equal(await dispatch(used,'st-invitation',{text:lead.text}),true);
    const rejected=used.locator('#credentials [data-error]');
    await confirmSecret(used,nextSecret);
    await latest(used);await rejected.waitFor();
    assert.equal(await rejected.innerText(),inviteHint);
    await type(used,'username','fixture.unknown');
    await latest(used);await rejected.waitFor();
    assert.equal(await rejected.innerText(),inviteHint);
    const beforeSwitch=posts.length;
    const previousForm=await used.locator('#credentials').elementHandle();
    const switchMode=used.locator('[data-activate]'),account=used.locator('[name=username]');
    assert.equal(await switchMode.innerText(),'已有账号，去登录');
    await switchMode.click();
    assert.equal(await account.inputValue(),'fixture.unknown','仅沿用本次输入的账号');
    assert.ok(await previousForm.evaluate(form=>[...form.querySelectorAll('input,textarea')].every(el=>!el.value)));
    await previousForm.dispose();
    assert.equal(await used.locator('[name=code],[name=again],textarea').count(),0);
    assert.equal(await used.locator('[name=password]').inputValue(),'');
    assert.ok(await used.evaluate(()=>!JSON.stringify([location.href,sessionStorage,localStorage,document.body.innerHTML]).includes('fixture.unknown')));
    await clean(used);
    await command(used,used.locator('[data-connect]'),{action:'connect',url:''});
    assert.equal(await account.inputValue(),'','更换机构时清空账号');
    await switchMode.click();await type(used,'username','bad name');await switchMode.click();
    assert.equal(await account.inputValue(),'','无效账号不沿用');
    await switchMode.click();await type(used,'username',' Fixture.Lead ');await switchMode.click();
    assert.equal(await account.inputValue(),'fixture.lead');
    await used.click('[data-identity]');await used.click('[data-role=assistant]');
    assert.equal(await account.inputValue(),'','切换身份后清空账号');
    await used.click('[data-identity]');await paste(used,lead.text);
    await switchMode.click();
    assert.equal(await account.inputValue(),'fixture.lead');
    assert.equal(posts.length,beforeSwitch,'切换登录时不能自动提交');
    await type(used,'password',secret);await latest(used);
    await used.locator('#course-picker').waitFor();
    assert.deepEqual(posts.slice(beforeSwitch),[production.url+'/api/login']);
    await clean(used);await used.close();

    await cloudAdmin.locator('tr',{hasText:'fixture.lead'}).locator('[data-ad=staff]').click();
    await dialog(cloudAdmin).locator('[data-ad=reissue]').click();
    await submit(cloudAdmin);
    const renewed=await readInvitation(cloudAdmin,false);
    assert.ok(renewed.code!==lead.code&&renewed.text.includes('机构连接码：'+cloudCode));
    assert.ok(!renewed.text.includes(production.url));

    const legacy={...config};delete legacy.roles;
    const outdated=await page(production,'/',legacy);
    assert.equal(await outdated.locator('[data-role=leader]').count(),0);
    await outdated.close();
    const oldAdmin=await page(production,'/admin/',legacy);
    assert.equal(await oldAdmin.locator('[data-local-practice]').count(),0);
    await type(oldAdmin,'username','admin');await type(oldAdmin,'password',secret);
    await latest(oldAdmin);await staff(oldAdmin);
    await oldAdmin.click('[data-ad=invite]');
    await practice(oldAdmin);
    await dialog(oldAdmin).locator('[name=role]').waitFor();
    assert.equal(await dialog(oldAdmin).locator('[value=leader]').count(),0);
    await oldAdmin.close();

    if(support){
      const leader=await issue(admin,'示例组长','leader','fixture.leader',true);
      const team=await page();
      await team.click('[data-role=leader]');await team.click('[data-activate]');
      await type(team,'username','fixture.leader');await type(team,'code',leader.code);await confirmSecret(team);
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

    const web=await page(demo);
    assert.equal(await web.locator('[data-connect]').innerText(),'连接机构');
    assert.match(await web.locator('.entry-connect + .hint').innerText(),/HTTPS 地址.*原密码.*首次注册/);
    assert.doesNotMatch(await web.locator('.entry').innerText(),/机构连接码/);
    await web.click('[data-connect]');
    await dialog(web).locator('[name=address][type=url]').waitFor();
    await web.close();
    const preview=await page(demo,'/?obsidian=1');
    const connect=preview.locator('.entry-connect [data-connect].primary');
    assert.equal(await connect.innerText(),'连接机构');
    assert.match(await preview.locator('.entry-connect + .hint').innerText(),/已有账号.*机构连接码.*原密码.*首次注册.*粘贴完整邀请/);
    await preview.setViewportSize({width:360,height:760});
    assert.ok(await preview.locator('.entry').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await command(preview,connect,{action:'connect',url:''});
    const demoStart=posts.length;
    assert.equal(await dispatch(preview,'st-invitation',{text:lead.text}),false,'示例库不能接收正式机构邀请');
    assert.equal(await dispatch(preview,'st-invitation',{text:legacyLocal}),false,'示例库不能接收本机练习邀请');
    await preview.click('[data-role=assistant]');
    assert.equal(await preview.locator('input,textarea,[data-activate]').count(),0);
    assert.equal(await connect.innerText(),'连接机构');
    assert.match(await preview.locator('.entry-connect + .hint').innerText(),/已有账号.*原密码/);
    assert.equal(posts.length,demoStart);
    await preview.locator('[data-demo]').first().click();
    await preview.locator('#course-picker').waitFor();
    await clean(preview);
    const demoAdmin=await page(demo,'/admin/?obsidian=1');
    assert.equal(await demoAdmin.locator('[data-local-practice]').count(),0);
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
    console.log('注册与邀请测试通过，覆盖断线更新与重试、首次开通、本机练习、机构邀请接收确认、身份和机构校验、激活、再次登录、重签、旧版兼容、示例隔离'+(support?'及组长分配。':'。'));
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
