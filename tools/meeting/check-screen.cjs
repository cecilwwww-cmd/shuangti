'use strict';
// Run only against the loopback fixture, using a browser context with an
// in-memory mock clipboard. No invitation is ever exported to a real clipboard.
const {chromium}=require('playwright');
const {TRIAL}=require('./room.cjs');
const {panel}=require('./panel.cjs');
const {destination}=require('../../server/cloud-profile.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tls=require('node:tls');
const https=require('node:https');
const crypto=require('node:crypto');
const profile=path.resolve(__dirname,'../..');
const exec=process.env.ST_BROWSER||process.env.CHROMIUM_PATH||undefined;

async function run(){
  const dir=process.env.ST_MEETING_SCREENSHOTS||path.resolve(__dirname,'../../test-results/meeting');
  fs.mkdirSync(dir,{recursive:true});
  const local=await panel(profile,__dirname);
  let browser;
  try{
    assert.equal(typeof local.room,'function');
    assert.equal(local.room(),null);
    const call=(headers)=>fetch(local.url+'/present/start',{method:'POST',headers,body:JSON.stringify({address:TRIAL})});
    assert.equal((await call({'content-type':'application/json'})).status,403);
    assert.equal((await call({'content-type':'application/json','x-shuangti-control':'1',origin:'https://example.test'})).status,403);
    assert.equal((await call({'content-type':'application/json','x-shuangti-control':'1',origin:local.url.replace('127.0.0.1','localhost')})).status,403);
    assert.equal(local.room(),null);
    browser=await chromium.launch({executablePath:exec,headless:true,args:['--disable-background-networking']});
    const ctx=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1366,height:768},serviceWorkers:'block'});
    const errors=[];
    const canary=crypto.randomUUID();
    const observed=[];
    ctx.on('response',res=>{
      if(!res.url().endsWith('/present/status'))return;
      observed.push(res.text().then(raw=>{
        if(raw.includes(canary)||raw.includes('STL1-'))errors.push('status leaked content');
      }).catch(()=>errors.push('status interrupted')));
    });
    await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===local.url)return r.continue();
      errors.push('external');return r.abort();});
    const page=await ctx.newPage();
    page.setDefaultTimeout(25000);
    page.on('pageerror',e=>errors.push(e.name));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.type());});
    await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async t=>{if(window.deny)throw Error();window.stored=t;}}}));
    const shot=async name=>{
      const content=await page.locator('body').innerText();
      assert.ok(!content.includes(canary)&&!content.includes('STL1-')&&!/[a-fA-F0-9]{30}/.test(content));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(dir,name+'.png'),fullPage:true,animations:'disabled',caret:'hide'});
    };
    await page.goto(local.url+'/');
    await page.locator('#intro').waitFor();
    assert.ok(await page.locator('#start').isDisabled());
    await page.locator('.network').click();
    assert.ok(await page.locator('#start').isEnabled());
    await shot('setup');
    await page.locator('#start').click();
    await page.locator('#t-lead').waitFor();
    const room=local.room();
    assert.ok(room);
    await shot('started');
    const contacts={};
    const getInvite=async role=>{
      await page.locator('#t-'+role+' button').click();
      await page.waitForFunction(()=>!!window.stored);
      const text=await page.evaluate(()=>{const text=window.stored;window.stored='';return text;});
      assert.ok(typeof text==='string'&&text===room.invites[role]);
      const d=destination(text);
      assert.ok(d.code===room.code&&d.meeting===true&&d.invitation===text);
      const code=text.match(/一次性邀请码：(\S+)/)[1],username=text.match(/账号：(\S+)/)[1];
      await new Promise((resolve,reject)=>{
        const request=https.request({method:'POST',host:'127.0.0.1',port:room.port,path:'/api/activate',
          headers:{host:room.address+':'+room.port,origin:'https://'+room.address+':'+room.port,
                   'x-role':role,'content-type':'application/json'},
          agent:false,ca:room.cert,checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(room.address,cert),
          rejectUnauthorized:true,signal:AbortSignal.timeout(8000)},res=>{
          contacts[role]=res.headers['set-cookie']?.[0].split(';')[0];
          res.on('error',reject);res.resume();res.on('end',()=>res.statusCode===200?resolve():reject(Error('activate')));
        });
        request.on('error',reject);
        request.end(JSON.stringify({role,username,code,password:crypto.randomUUID()}));
      });
    };
    await getInvite('lead');
    await page.locator('#t-lead.joined').waitFor();
    await page.evaluate(()=>{window.deny=true;});
    await page.locator('#t-assistant button').click();
    await page.locator('#manual[open]').waitFor();
    assert.ok((await page.locator('#manual textarea').inputValue())===room.invites.assistant);
    await page.locator('#manual [data-dismiss]').click();
    await page.waitForFunction(()=>document.querySelector('#manual textarea').value==='');
    await page.evaluate(()=>{window.deny=false;});
    await getInvite('leader');await getInvite('assistant');
    await page.locator('#total',{hasText:'3 / 3'}).waitFor();
    await page.locator('#toast').waitFor({state:'hidden'});
    await shot('registered');
    await page.setViewportSize({width:360,height:740});await shot('small');
    await page.setViewportSize({width:1280,height:900});
    await page.evaluate(()=>{window.deny=true;});
    await page.locator('#t-lead button').click();
    await page.locator('#manual[open]').waitFor();
    assert.ok((await page.locator('#manual textarea').inputValue())===room.code);
    await page.locator('#manual [data-dismiss]').click();
    const api=(role,route,body,method=body?'POST':'GET')=>new Promise((resolve,reject)=>{
      const request=https.request({method,host:'127.0.0.1',port:room.port,path:'/api/'+route,
        headers:{host:room.address+':'+room.port,origin:'https://'+room.address+':'+room.port,
          'x-role':role,'content-type':'application/json',cookie:contacts[role]},
        agent:false,ca:room.cert,checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(room.address,cert),
        rejectUnauthorized:true,signal:AbortSignal.timeout(8000)},res=>{
        let raw='';
        res.on('error',reject);res.on('data',x=>{raw+=x;});
        res.on('end',()=>res.statusCode===200?resolve(JSON.parse(raw)):reject(Error('API failed')));
      });
      request.on('error',reject);request.end(body?JSON.stringify(body):undefined);
    });
    const leader=await api('leader','state');
    const assistantId=(await api('assistant','state')).me.id;
    const student=leader.assignment.students.find(s=>s.code==='A103'),termId=leader.term.id;
    await api('leader','students/transfer',{termId,assistantId,students:[student]});
    await page.locator('#assign.complete').waitFor();
    const batch=await api('lead','tasks',{termId,toIds:[assistantId,leader.me.id],title:canary});
    await page.locator('#tasks.complete').waitFor();
    await page.locator('#feedback:not(.complete) p',{hasText:'组长待写反馈'}).waitFor();
    const reply=(role,done,feedback)=>api(role,'tasks/'+batch.tasks.find(t=>t.toId===(role==='assistant'?assistantId:leader.me.id)).id,
      {termId,done,feedback},'PATCH');
    await reply('leader',true,canary);
    await reply('assistant',true,'  　 ');
    await page.locator('#feedback:not(.complete) p',{hasText:'组长已完成　·　联席待写反馈'}).waitFor();
    await page.locator('#progress-total',{hasText:'2 / 5'}).waitFor();
    await page.mouse.move(1,1);
    await shot('partial');
    await reply('assistant',false,canary);
    await page.locator('#feedback:not(.complete) p',{hasText:'联席待标记完成'}).waitFor();
    await reply('assistant',true,canary);
    await page.locator('#feedback.complete').waitFor();
    await page.locator('#live .lead',{hasText:'把小问编号旁的『未判』改成『错误』，填写讲评与建议，保存。'}).waitFor();
    const a=await api('assistant','state');
    const epoch=a.students.find(s=>s.id===student.id).epoch;
    const {record}=await api('assistant','records',{termId,studentId:student.id,epoch,date:'2026-12-29',type:'board',extra:{status:'错误'}});
    await page.locator('#boards:not(.complete) p',{hasText:'请补写讲评与建议'}).waitFor();
    await shot('marking');
    await api('assistant','records/'+record.id,{termId,epoch,version:record.version,body:canary},'PATCH');
    await page.locator('#boards.complete').waitFor();
    const leadId=(await api('lead','state')).me.id;
    const link={termId,title:canary,url:'https://example.feishu.cn/'+canary,kind:'feishu'};
    await api('leader','links',{...link,toIds:[leadId]});
    await api('leader','links',{...link,toIds:[assistantId]});
    await page.waitForResponse(r=>r.url().endsWith('/present/status')&&r.ok());
    await page.locator('#links:not(.complete)').waitFor();
    await page.locator('#progress-total',{hasText:'4 / 5'}).waitFor();
    const {link:sent}=await api('leader','links',{...link,toIds:[leadId,assistantId]});
    await page.locator('#links.complete').waitFor();
    await page.locator('#progress-total',{hasText:'5 / 5'}).waitFor();
    assert.equal(await page.locator('#progress li.complete').count(),5);
    assert.ok(!(await page.locator('#live').innerText()).includes('已读'));
    await page.locator('#live h1',{hasText:'五步已完成'}).waitFor();
    await shot('progress');
    await page.setViewportSize({width:841,height:730});
    await shot('compact');
    await page.setViewportSize({width:1366,height:768});
    await api('leader','links/'+sent.id,{termId,active:false},'PATCH');
    await page.locator('#links:not(.complete)').waitFor();
    await page.locator('#progress-total',{hasText:'4 / 5'}).waitFor();
    await page.locator('#live h1',{hasText:'三人已注册'}).waitFor();
    await page.locator('#stop').click();
    await page.locator('#confirm [data-dismiss]').click();
    assert.ok(!room.ended);
    await page.locator('#stop').click();await page.locator('#end').click();
    await page.locator('#done').waitFor();
    assert.ok(room.ended);
    assert.ok(observed.length>0);await Promise.all(observed);
    assert.deepEqual(errors,[]);
    console.log('Host controls, access checks, three invitations, activation, five progress indicators, redaction, clipboard fallback, responsive layout and shutdown all OK');
  }finally{await browser?.close();await local.close();}
}
run().catch(e=>{console.error('Error',e.code||e.name,e.message?.split('\n')[0],e.stack?.split('\n').filter(s=>s.includes('.cjs:')).slice(0,2));process.exitCode=1;});
