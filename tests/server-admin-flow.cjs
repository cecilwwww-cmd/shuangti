'use strict';

// Run this optional browser test with Playwright and ST_BROWSER pointing at Chrome or Edge.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { start } = require('../server/index.cjs');

async function auditAdmin(){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'shuangti-admin-'));
  const options={host:'127.0.0.1',port:0,dataDir:temp.path,publicURL:''};
  let app=await start({...options,demo:false,refreshUnclaimed:true});
  let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.ST_BROWSER || undefined});
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
    page.setDefaultTimeout(6000);
    const errors=[];
    let duplicate=false,userWrites=0;
    page.on('request',req=>{
      if(req.method()==='POST' && /^\/api\/users(?:\/[\w-]+\/invite)?$/.test(new URL(req.url()).pathname))userWrites++;
    });
    page.on('pageerror',err=>errors.push(err.message));
    page.on('response',res=>{
      if(res.url()===app.url+'/api/users'&&res.status()===409)duplicate=true;
    });
    page.on('console',msg=>{
      if(msg.type()==='error'&&!msg.text().includes('status of 409'))errors.push(msg.text().slice(0,180));
    });
    await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')?route.continue():route.abort());
    const click=selector=>page.locator(selector).first().click();
    const ad=action=>click('#page [data-ad="'+action+'"]');
    const go=async view=>{
      if(await page.locator('.rail-nav [data-nav="'+view+'"]').isVisible())await click('.rail-nav [data-nav="'+view+'"]');
      else {await click('[data-trigger="rail"]');await click('.rail-nav [data-nav="'+view+'"]');}
      await page.locator('.view-'+view).waitFor();
    };
    const visible=async label=>page.getByText(label,{exact:true}).filter({visible:true}).first().waitFor();
    const sheet=page.locator('dialog[open]').last();
    const enter=(name,value)=>sheet.locator('[name="'+name+'"]').fill(value);
    const choose=(name,value)=>sheet.locator('[name="'+name+'"]').selectOption(value);
    const submit=async()=>{
      await sheet.locator('button[type=submit]').click();
      await page.locator('dialog[open]').first().waitFor({state:'hidden'});
    };
    const save=async name=>{
      if(process.env.ST_ADMIN_SHOTS) {
        fs.mkdirSync(process.env.ST_ADMIN_SHOTS,{recursive:true});
        await page.screenshot({path:path.join(process.env.ST_ADMIN_SHOTS,'admin-'+name+'.png')});
      }
      const bad=await page.locator('#scroll').evaluate(e=>e.scrollWidth-e.clientWidth);
      assert(bad<=2,name+' horizontal overflow '+bad);
    };
    // Empty production-like store, confined to a disposable test directory.
    await page.goto(app.url+'/admin/#activate='+app.initialInvite.code);
    await page.locator('[name=again]').waitFor();
    assert(!page.url().includes('#'));
    assert.equal(await page.locator('html').getAttribute('data-theme'),'linen');
    await click('[data-activate]');
    assert.equal(await page.locator('[name=code]').count(),0);
    assert.equal(await page.locator('[name=username]').inputValue(),'');
    await click('[data-activate]');
    assert.equal(await page.locator('[name=code]').count(),0);
    assert.ok(!await page.evaluate(code=>document.body.innerHTML.includes(code),app.initialInvite.code),'本机开通码不能写到页面');
    assert.equal(await page.locator('[name=username]').inputValue(),'admin');
    assert.equal(await page.locator('[data-demo]').count(),0);
    await page.locator('[name=password]').fill('Temporary browser fixture 25');
    await page.locator('[name=again]').fill('Temporary browser fixture 25');
    await click('.login-submit');
    await visible('准备新学期');
    await save('first-use');
    await ad('term');
    await enter('year','2027');
    await choose('season','春');
    await submit();
    await page.locator('.ad-step .ok').first().waitFor();
    // Choosing the institution path or dismissing the prompt never creates a local account.
    const cancel=()=>sheet.locator('footer [data-dismiss]').click();
    const practice=()=>sheet.locator('[data-invite-practice]').click();
    await ad('invite');
    assert.equal(await sheet.locator('[data-invite-connect].primary').count(),1);
    assert.equal(await sheet.locator('[name=username], [type=submit]').count(),0);
    await cancel();
    await ad('invite');
    await sheet.locator('[data-invite-connect]').click();
    await sheet.locator('[name=address]').waitFor();
    await cancel();
    assert.equal(userWrites,0);

    // Cancel while the last target check is in flight. The stale form cannot issue a code.
    await ad('invite');
    await practice();
    await enter('name','取消练习');
    await enter('username','cancel.test');
    const configURL=app.url+'/api/config';
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route(configURL,async route=>{await held;await route.continue();},{times:1});
    const checking=page.waitForRequest(configURL);
    const checked=page.waitForResponse(configURL);
    try{
      await sheet.locator('button[type=submit]').click();
      await checking;
      await cancel();
    }finally{release();}
    await (await checked).finished();
    await ad('invite');
    await practice();
    assert.equal(userWrites,0);
    await enter('name','首位联席');
    await enter('username','first.assistant');
    await sheet.locator('button[type=submit]').click();
    await sheet.locator('[data-local-invite]').waitFor();
    assert.equal(userWrites,1);
    assert.equal(await sheet.locator('.ad-invite,[data-copy],textarea').count(),0);
    assert.ok(!/https?:|127\.0\.0\.1|localhost|本机地址|机构连接码|复制邀请/.test(await sheet.innerText()));
    const localCode=await sheet.locator('[data-local-code]').elementHandle();
    assert.ok(await localCode.evaluate(el=>/^[A-F0-9]{30}$/.test(el.textContent)));
    const [teacher]=await Promise.all([page.context().waitForEvent('page'),sheet.locator('[data-local-teacher]').click()]);
    await teacher.locator('[data-role=assistant]').waitFor();
    assert.ok(teacher.url()===app.url+'/');
    await teacher.close();
    await cancel();
    await page.locator('[data-local-invite]').waitFor({state:'detached'});
    assert.ok(await localCode.evaluate(el=>!el.textContent));
    await localCode.dispose();
    await ad('class');
    await enter('name','首个测试班');
    await submit();
    await ad('batch');
    await sheet.locator('[name=assistantId]').selectOption({index:1});
    await enter('rows','F1\t初见');
    await submit();
    await go('roster');
    await visible('初见');
    await visible('首位联席');
    await go('staff');
    const reissue=async()=>{
      await page.locator('tr',{hasText:'首位联席'}).locator('[data-ad=staff]').click();
      await sheet.locator('[data-ad=reissue]').click();
    };
    await reissue();
    await sheet.locator('[data-invite-connect]').click();
    await sheet.locator('[name=address]').waitFor();
    await cancel();
    await reissue();
    await practice();
    await sheet.getByText(/旧密码和原邀请码会立即失效/).waitFor();
    await cancel();
    assert.equal(userWrites,1);

    await page.goto('about:blank');
    await app.close();
    app=await start({...options,demo:true});
    await page.goto(app.url+'/admin/');
    await click('[data-demo]');
    await page.locator('.ad-stats').waitFor();
    await save('home');
    await ad('inspect');
    await page.locator('.ly dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    for(const view of ['terms','staff','classes','roster','audit']){
      await go(view);
      if(view==='audit')await visible('尚无快照，可点击右上角创建第一份。');
      await save(view);
    }
    await ad('snapshot');
    await page.locator('.ad-copy').first().waitFor();

    await go('staff');
    await ad('invite');
    await enter('name','测试联席');
    await enter('username','temporary.1');
    await sheet.locator('button[type=submit]').click();
    await page.locator('.ad-invite').waitFor();
    assert((await page.locator('.ad-invite').inputValue()).includes('temporary.1'));
    await sheet.locator('footer [data-dismiss]').click();
    await visible('测试联席');
    await page.locator('tr',{hasText:'测试联席'}).locator('[data-ad=staff]').click();
    await sheet.locator('[data-ad=disable]').click();
    await submit();
    await visible('已停用');
    await ad('invite');
    await enter('name','重复账号');
    await enter('username','temporary.1');
    await sheet.locator('button[type=submit]').click();
    await sheet.locator('[data-error]').waitFor();
    assert.equal(await sheet.locator('[name=name]').inputValue(),'重复账号');
    await sheet.locator('footer [data-dismiss]').click();

    await go('terms');
    await ad('term');
    await enter('year','2027');
    await choose('season','寒');
    await enter('phase','一期');
    await submit();
    await page.locator('.ad-step').first().waitFor();
    await save('empty');
    await go('classes');
    await ad('class');
    await enter('name','高二物理试验班');
    await choose('leadId','zhou');
    await submit();
    await visible('高二物理试验班');
    await go('roster');
    await ad('batch');
    await choose('assistantId','lu');
    await enter('rows','学号\t姓名\nW01\t新同学\nW02\t另一位');
    await submit();
    await visible('新同学');
    await page.locator('[data-all]').check();
    await ad('transfer');
    await choose('assistantId','gu');
    await submit();
    const row=page.locator('tr',{hasText:'新同学'});
    assert((await row.textContent()).includes('顾书宁'));
    await row.locator('[data-ad=exit]').click();
    await submit();
    await page.locator('[data-filter=status]').selectOption('off');
    await visible('新同学');
    await row.locator('[data-ad=exit]').click();
    await submit();
    await page.locator('[data-filter=status]').selectOption('');
    await visible('新同学');
    await row.locator('[data-ad=student]').click();
    await choose('assistantId','lu');
    await submit();
    assert((await row.textContent()).includes('陆知夏'));

    await go('terms');
    const active=page.locator('.ad-row',{hasText:'一期'});
    await active.locator('[data-ad=archive]').click();
    await submit();
    await page.locator('.notice-band').waitFor();
    await go('roster');
    assert.equal(await page.locator('#page [data-ad=student]').count(),0);
    await go('terms');
    await active.locator('[data-ad=archive]').click();
    await submit();
    await page.locator('.notice-band').waitFor({state:'hidden'});
    await page.locator('.ad-row',{hasText:'秋'}).locator('[data-ad=switch]').click();
    await page.locator('.ad-class').first().waitFor();
    await page.evaluate(()=>document.documentElement.dataset.theme='linen');
    await save('linen');

    for(const width of [1024,768,390]){
      await page.setViewportSize({width,height:800});
      for(const view of ['home','roster','staff','terms','classes','audit']){
        await go(view);
        if(view==='audit')await page.locator('.ad-copy').first().waitFor();
        await save(view+'-'+width);
      }
    }
    assert(duplicate);
    assert.deepEqual(errors,[]);
    console.log('主控台实测通过：账号邀请与停用、错填保留草稿、建班、批量归属、退出恢复、封存解封、快照、双主题和四档窗口');
  }finally{
    await browser?.close();
    await app.close();
    assert.equal(path.resolve(path.dirname(temp.path)),path.resolve(os.tmpdir()));
    assert.match(path.basename(temp.path),/^shuangti-admin-[\w-]+$/);
    temp.remove();
  }
}
auditAdmin().catch(error=>{console.error(error.message.replace(/[A-F0-9]{30}/g,'***').slice(0,650));process.exitCode=1;});
