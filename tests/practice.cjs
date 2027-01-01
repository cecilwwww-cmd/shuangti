'use strict';
// These labels and the automatic entry action must be confined to the demo.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=process.env.ST_TEST_BUNDLE?path.resolve(process.env.ST_TEST_BUNDLE):path.resolve(__dirname,'..');
const {start}=require(path.join(root,'server/index.cjs'));
const executablePath=process.env.ST_BROWSER||process.env.CHROMIUM_PATH;
async function run(){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-practice-'));
  let demo,real,browser,room;
  try {
    demo=await start({demo:true,dataDir:temp.path,port:0});
    real=await start({demo:false,dataDir:temp.path,port:0});
    browser=await chromium.launch({executablePath,headless:true});
    const errors=[];
    async function tab(base,query,events=[]){
      const page=await browser.newPage({locale:'zh-CN',viewport:{width:1360,height:850}});
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>errors.push(e.name));
      page.on('console',message=>{
        if(message.text().startsWith('shuangti-host:'))events.push(JSON.parse(message.text().slice(14)).action);
      });
      await page.route(/^https?:/,route=>new URL(route.request().url()).origin===base?
        route.continue():(errors.push('external request'),route.abort()));
      await page.goto(base+'/?obsidian=1&theme=linen'+query);
      return page;
    }
    const events=[];
    const home=await tab(demo.url,'',events);
    await home.locator('[data-practice]').click();
    assert(events.includes('practice'));
    const pages={};
    const nav=(p,name)=>p.locator('#rail [data-nav="'+name+'"]').first().click();
    for(const role of ['leader','assistant','lead']){
      const p=pages[role]=await tab(demo.url,'&teacherTab=1&practice='+role);
      await p.locator('#rail').waitFor();
      assert(!new URL(p.url()).searchParams.has('practice'));
      const got=await p.evaluate(async role=>(await (await fetch('/api/state',{headers:{'X-Role':role}})).json()).me.role,role);
      assert.equal(got,role);
    }
    const {lead,assistant,leader}=pages;
    await Promise.all([nav(assistant,'students'),nav(lead,'students')]);
    const row=p=>p.locator('tr[data-student="A103"]');
    assert.equal(await row(assistant).count(),0);
    await row(lead).filter({hasText:'顾书宁'}).waitFor();
    await leader.locator('#as-search').fill('A103');
    await leader.locator('[data-as-student="A103"]').check();
    await leader.locator('[data-as-transfer]').click();
    await leader.locator('dialog[open] [name=assistantId]').selectOption('lu');
    await leader.locator('dialog[open] [type=submit]').click();
    await row(assistant).waitFor();
    await row(lead).filter({hasText:'陆知夏'}).waitFor();
    const sample=await tab(real.url,'&teacherTab=1&practice=leader');
    await sample.locator('[data-role=leader]').waitFor();
    assert.equal(await sample.locator('[data-practice],#rail,[data-demo]').count(),0);
    assert.deepEqual(await sample.context().cookies(),[]);
    // The Windows fallback opens three tabs in one default browser. Cookies
    // for multiple roles on the same origin must not redirect each other.
    room=await require('../tools/meeting/practice.cjs').classroom(root);
    const shared=await browser.newContext({locale:'zh-CN'});
    const views={};
    for(const [role,label] of [['lead','主讲老师'],['assistant','联席老师'],['leader','组长']]){
      const p=views[role]=await shared.newPage();
      p.setDefaultTimeout(8000);
      p.on('pageerror',e=>errors.push(e.name));
      assert.equal(new URL(room.tabs[role]).hostname,'127.0.0.1');
      await p.goto(room.tabs[role]);
      await p.locator('#rail').waitFor();
      assert((await p.title()).includes(label));
    }
    await nav(views.assistant,'students');
    await nav(views.lead,'students');
    await row(views.lead).filter({hasText:'顾书宁'}).waitFor();
    await views.leader.locator('#as-search').fill('A103');
    await views.leader.locator('[data-as-student="A103"]').check();
    await views.leader.locator('[data-as-transfer]').click();
    await views.leader.locator('dialog[open] [name=assistantId]').selectOption('lu');
    await views.leader.locator('dialog[open] [type=submit]').click();
    await row(views.assistant).waitFor();
    await row(views.lead).filter({hasText:'陆知夏'}).waitFor();
    await shared.close();
    assert.deepEqual(errors,[]);
    console.log('三人演练使用独立会话，A103 转交自动同步，正式库无自动登录。');
  }finally{
    await browser?.close();
    await Promise.all([demo?.close(),real?.close(),room?.close()]);
    temp.remove();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
