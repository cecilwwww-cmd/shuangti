'use strict';
// node tests/assignment-shared.cjs. All writes stay in a fresh loopback demo.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');

const executablePath=[process.env.CHROMIUM_PATH,process.env.ST_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&fs.existsSync(p));
async function run(){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-teaming-'));
  let service,browser;
  try{
    service=await start({host:'127.0.0.1',port:0,demo:true,publicURL:'',dataDir:temp.path});
    browser=await chromium.launch({executablePath,headless:true,args:['--mute-audio']});
    const errors=[];
    async function login(role){
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:900},reducedMotion:'reduce'});
      p.setDefaultTimeout(9000);
      p.on('pageerror',e=>errors.push(String(e)));
      await p.addInitScript(()=>{window.AudioContext=window.webkitAudioContext=undefined;});
      await p.route('**/*',route=>{
        if(route.request().url().startsWith(service.url+'/'))return route.continue();
        errors.push('非本机请求');return route.abort();
      });
      await p.goto(service.url);
      await p.click('[data-role='+role+']');
      await p.click('[data-demo="0"]');
      await p.click('[data-pick]');
      await p.waitForSelector('#page h1');
      return p;
    }
    const p=await login('leader');
    const request=(url='/api/state',data)=>p.evaluate(async ({url,data})=>{
      const response=await fetch(url,{headers:{'X-Role':'leader','Content-Type':'application/json'},
        method:data?'POST':'GET',body:JSON.stringify(data)});
      if(!response.ok)throw Error('HTTP '+response.status);
      return response.json();
    },{url,data});
    const pair=async id=>{
      const row=(await request()).assignment.students.find(s=>s.id===id);
      return [row.assistantId,row.secondaryAssistantId||null];
    };
    const check=id=>p.check('[data-as-student='+id+']');
    const main='dialog[open] [name=assistantId]',second='dialog[open] [name=secondaryAssistantId]';
    const submit=async()=>{
      await p.click('dialog[open] button[type=submit]');
      await p.locator('dialog[open]').waitFor({state:'hidden'});
      await p.waitForFunction(()=>!document.querySelector('[data-as-student]:checked'));
    };
    const fits=async()=>{
      for(const width of [1440,1141,740,620,390,320]){
        await p.setViewportSize({width,height:820});
        const bad=await p.evaluate(()=>[...document.querySelectorAll('#page,#scroll,.as-tools,.as-sheet,.as-card,.as-who,.as-row,.as-checklist,dialog[open]')]
          .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className));
        assert.deepEqual(bad,[],width+'px');
      }
      await p.setViewportSize({width:1440,height:900});
    };
    await p.click('.rail-nav [data-nav=assignment]');
    await p.click('[data-as-browse=lu]:not([data-as-class])');
    const ids=['A101','A102','A105','A106','A108','B201','B202','B204','B206'];
    for(const id of ids)await check(id);
    await p.click('[data-as-share]');
    await p.selectOption(second,'gu');
    assert.match(await p.textContent('[data-as-review]'),/更新 9 位/);
    await fits();
    await submit();
    await p.waitForSelector('[data-as-shared]');
    await p.click('[data-as-shared]');
    assert.equal(await p.locator('[data-as-student]').count(),9);
    assert.equal(await p.locator('.as-who .co-teacher').count(),9);
    const snapshot=await request();
    assert.equal(snapshot.students.length,0);
    assert.equal(snapshot.assignment.students.length,16);
    assert.equal(snapshot.assignment.students.filter(s=>s.secondaryAssistantId==='gu').length,9);
    await fits();
    await p.selectOption('#as-owner','gu');
    assert.equal(await p.locator('[data-as-student]').count(),15);
    await p.click('[data-as-view=cards]');
    assert.equal(await p.textContent('[data-as-card=gu] .as-number strong'),'15');
    assert.equal(await p.textContent('[data-as-card=lu] .as-number strong'),'10');
    await p.click('[data-as-card=gu] [data-as-group=class-a] summary');
    await p.locator('[data-as-card=gu] .as-members .co-teacher').first().waitFor();
    await fits();
    const lead=await login('lead');
    assert.match(await lead.textContent('.lead-byline'),/16 位学生，2 位负责老师/);
    await lead.click('.rail-nav [data-nav=classes]');
    assert.equal(await lead.locator('[data-profile=A101]').count(),2);
    assert.equal(await lead.locator('.student-buttons .co-teacher').count(),18);
    await lead.close();
    console.log('✓ 九人共带，两个班总数 16，双方负责数分别为 10、15，名单和班级按人去重');

    await p.click('[data-as-view=list]');
    await check('A101');await p.click('[data-as-transfer]');
    await p.selectOption(main,'gu');
    assert.match(await p.textContent('[data-as-review]'),/交换/);
    await submit();
    assert.deepEqual(await pair('A101'),['gu','lu']);
    await check('A102');await p.click('[data-as-transfer]');
    await p.selectOption(main,'lin');await p.selectOption(second,'lin');
    assert.ok(await p.isDisabled('dialog[open] button[type=submit]'));
    await p.selectOption(second,':keep');await submit();
    assert.deepEqual(await pair('A102'),['lin','gu']);
    await check('A101');await check('A102');
    await p.click('[data-as-share]');
    await p.locator('[data-as-alert]').filter({hasText:'分批设置共带'}).waitFor();
    await p.click('[data-as-clear]');
    await check('A105');await p.click('[data-as-share]');
    await p.selectOption(second,':single');await submit();
    assert.deepEqual(await pair('A105'),['lu',null]);
    await check('A108');await p.click('[data-as-unassign]');
    assert.match(await p.textContent('dialog[open]'),/两位老师的分配都会取消/);
    await submit();
    assert.deepEqual(await pair('A108'),[null,null]);
    console.log('✓ 顺序互换、保留共带、禁止同一老师两次、混合选择拦截、移除一人和撤销两人');

    await check('A106');await p.click('[data-as-share]');
    await p.selectOption(second,'lin');
    const row=(await request()).assignment.students.find(s=>s.id==='A106');
    await request('/api/students/transfer',{termId:'autumn',assistantId:'gu',
      students:[{id:row.id,epoch:row.epoch,secondaryAssistantId:null}]});
    await submit();
    await p.locator('[data-as-alert]').filter({hasText:'重新勾选'}).waitFor();
    assert.deepEqual(await pair('A106'),['gu',null]);
    await p.click('[data-as-dismiss]');
    await check('A107');await p.click('[data-as-share]');
    await p.selectOption(second,'lu');
    await p.route('**/api/students/transfer',r=>r.fulfill({json:{students:[{id:'A107',assistantId:'gu'}]}}),{times:1});
    await submit();
    await p.locator('[data-as-alert]').filter({hasText:'不一致'}).waitFor();
    assert.deepEqual(await pair('A107'),['gu',null]);
    console.log('✓ 并发转交不覆盖，回执缺少共带老师时不声称成功');

    // Simulate v2.1.0 at the browser boundary without changing the database.
    const old=await request();
    delete old.features;delete old.classDuties;
    for(const s of [...old.students,...old.assignment.students])delete s.secondaryAssistantId;
    await p.route('**/api/state*',r=>r.fulfill({json:old}));
    await p.reload();
    await p.click('.rail-nav [data-nav=assignment]');
    await p.click('[data-as-view=list]');
    assert.equal(await p.locator('[data-as-shared],[data-as-share]').count(),0);
    await check('A107');await p.click('[data-as-transfer]');
    assert.equal(await p.locator(second).count(),0);
    await p.selectOption(main,'lu');
    let payload;
    await p.route('**/api/students/transfer',r=>{
      payload=r.request().postDataJSON();return r.fulfill({json:{students:[]}});
    },{times:1});
    await submit();
    assert.deepEqual(Object.keys(payload.students[0]).sort(),['epoch','id']);
    assert.deepEqual(errors,[]);
    console.log('✓ 旧服务隐藏共带入口，仍按原格式转交');
  }finally{await browser?.close();await service?.close();temp.remove();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
