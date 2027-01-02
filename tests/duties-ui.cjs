'use strict';
// node tests/duties-ui.cjs with Playwright and a local Chromium browser.
// All accounts, classes and writes live in a disposable loopback demo.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');

const executablePath=[process.env.ST_BROWSER,process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&fs.existsSync(p));

async function run(){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-duties-ui-'));
  let service,browser;
  try{
    service=await start({host:'127.0.0.1',port:0,demo:true,publicURL:'',dataDir:temp.path});
    browser=await chromium.launch({executablePath,headless:true,
      args:['--mute-audio','--disable-background-networking','--disable-extensions']});
    const p=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:900},reducedMotion:'reduce'});
    p.setDefaultTimeout(12000);
    const errors=[],writes=[];
    let legacy=false;
    p.on('pageerror',e=>errors.push(String(e)));
    await p.addInitScript(()=>{window.AudioContext=window.webkitAudioContext=undefined;});
    await p.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==new URL(service.url).origin){errors.push('非本机请求');return route.abort();}
      if(url.pathname==='/api/class-duties'&&req.method()==='POST')writes.push(req.postDataJSON());
      if(legacy&&url.pathname==='/api/state'){
        const response=await route.fetch(),json=await response.json();
        delete json.classDuties;delete json.features;
        for(const c of json.classes||[])delete c.secondaryLeadId;
        for(const st of json.students||[])delete st.secondaryAssistantId;
        return route.fulfill({response,json});
      }
      return route.continue();
    });
    await p.goto(service.url+'/admin/');
    await p.click('[data-demo="0"]');
    await p.waitForSelector('#page h1');
    const request=(url='/api/state',data,method=data?'POST':'GET')=>p.evaluate(async ({url,data,method})=>{
      const r=await fetch(url,{headers:{'X-Role':'admin','Content-Type':'application/json'},
        method,body:JSON.stringify(data)});
      const result=await r.json();
      if(!r.ok)throw Error(result.error||('HTTP '+r.status));
      return result;
    },{url,data,method});
    const termId='autumn';
    const {user:other}=await request('/api/users',{role:'lead',username:'fixture.second',name:'合成共同主讲'});
    const {class:room}=await request('/api/classes',{termId,name:'演示共带班',leadId:'zhou',secondaryLeadId:other.id});
    const classId=room.id;
    // 12 active pupils, 9 jointly taught. The exited pupil must not turn 2 into 3.
    const students=Array.from({length:13},(_,i)=>({name:'合成同学'+i,code:'DUTY-'+i,classId,
      assistantId:'lu',secondaryAssistantId:i<7?'lin':i<9||i===12?'gu':null,active:i!==12}));
    await request('/api/students/batch',{termId,students});
    const before=await request();
    assert.equal(before.students.filter(s=>s.classId===classId&&s.active&&s.secondaryAssistantId).length,9);
    const name=id=>before.users.find(u=>u.id===id).name;
    const enter=async()=>{
      await p.reload();
      await p.click('.rail-nav [data-nav=classes]');
      await p.locator('#page .ad-table').waitFor();
    };
    const button=id=>p.locator('#page [data-ad=duties][data-key="'+id+'"]');
    const sheet=p.getByRole('dialog',{name:'跟课分工'});
    const open=async(id=classId)=>{await button(id).click();await sheet.waitFor();};
    const close=async()=>{await sheet.locator('header [data-dismiss]').click();await sheet.waitFor({state:'hidden'});};
    const pick=id=>sheet.getByRole('combobox',{name:name(id)+'的分工',exact:true});
    const submit=sheet.getByRole('button',{name:'保存分工'});
    const save=async()=>{
      await submit.click();
      await sheet.waitFor({state:'hidden'});
    };
    const check=async(id,count,label,source='suggested')=>{
      const row=sheet.locator('.ad-row').filter({has:p.getByText(name(id),{exact:true})});
      assert.equal(await row.locator('.ad-name small').textContent(),id+' · '+count+' 人');
      assert.equal(await row.locator('[data-duty-source="'+source+'"]').textContent(),label);
    };
    const duty=(assistantId,kind,previous=null)=>({classId,assistantId,kind,previous});
    const persisted=async expected=>{
      const current=await request();
      const byId=(a,b)=>a.assistantId.localeCompare(b.assistantId);
      assert.deepEqual(current.classDuties.sort(byId),expected.map(({previous,...row})=>row).sort(byId));
      assert.deepEqual(current.classes,before.classes);
      assert.deepEqual(current.students,before.students);
    };
    await enter();
    await p.selectOption('[data-filter=leadId]',other.id);
    await button(classId).waitFor();
    const filtered=p.locator('.ad-table tbody tr');
    assert.equal(await filtered.count(),1);
    const fields=(await filtered.locator('td').allTextContents()).map(s=>s.trim());
    assert.equal(fields[0],room.name);
    assert.ok(fields[1].includes(name('zhou'))&&fields[1].includes(other.name));
    assert.deepEqual(fields.slice(2,4),['3 人','12 人']);
    await open();
    assert.match(await sheet.innerText(),/12 位学生 · 3 位负责老师/);
    await check('lu',12,'跟课建议');await check('lin',7,'跟课建议');await check('gu',2,'仅答疑建议');
    for(const id of ['lu','gu','lin'])assert.equal(await pick(id).inputValue(),'');
    for(const width of [1440,740,390,320]){
      await p.setViewportSize({width,height:820});
      const bad=await sheet.locator('.sheet-body,.ad-row').evaluateAll(nodes=>nodes
        .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className));
      assert.deepEqual(bad,[],width+'px');
    }
    await p.setViewportSize({width:1440,height:900});
    await save();
    assert.equal(writes.length,0);
    console.log('✓ 共同主讲可筛选本班，9 人共带只计 12 位学生，人数 12、7、2，沿用建议不写入');

    await open();
    await pick('lin').selectOption('qa');
    await pick('gu').selectOption('follow');
    await save();
    const first=[duty('lin','qa'),duty('gu','follow')];
    assert.deepEqual(writes,[{termId,duties:first}]);
    await persisted(first);
    await enter();await open();
    await check('lu',12,'跟课建议');
    await check('lin',7,'仅答疑','confirmed');await check('gu',2,'跟课','confirmed');
    assert.equal(await pick('lin').inputValue(),'qa');
    assert.equal(await pick('gu').inputValue(),'follow');
    await pick('gu').selectOption('review');await save();
    const revision=duty('gu','review','follow');
    assert.equal(writes.length,2);
    assert.deepEqual(writes[1],{termId,duties:[revision]});
    await persisted([first[0],revision]);
    await enter();await open();
    await check('gu',2,'待核对','confirmed');await close();
    await open('class-a');
    await check('gu',3,'跟课建议');
    await close();
    console.log('✓ 手动分工覆盖建议，刷新后保留，再改只提交变动项，其他班与学生归属不变');

    await open();
    await pick('gu').selectOption('follow');
    const concurrent=duty('gu','qa','review');
    await request('/api/class-duties',{termId,duties:[concurrent]});
    await submit.click();
    await sheet.getByRole('alert').filter({hasText:'刷新'}).waitFor();
    assert.equal(writes.length,3);
    await persisted([first[0],concurrent]);
    await close();
    await enter();await open();
    await check('gu',2,'仅答疑','confirmed');await close();
    console.log('✓ 保存前发现其他管理员已修改，过期窗口未覆盖对方的结果');

    legacy=true;
    await enter();await open('class-a');
    await check('gu',3,'跟课建议');
    assert.match(await sheet.innerText(),/更新机构服务后可以保存分工/);
    assert.equal(await sheet.locator('select,button[type=submit]').count(),0);
    await close();
    legacy=false;
    await request('/api/terms/'+termId,{archived:true},'PATCH');
    await enter();await open();
    await check('gu',2,'仅答疑','confirmed');
    assert.equal(await sheet.locator('select,button[type=submit]').count(),0);
    await close();
    assert.equal(writes.length,3);
    assert.deepEqual(errors,[]);
    console.log('✓ 旧服务只展示建议，封存学期只读，均未提交分工');
  }finally{await browser?.close();await service?.close();temp.remove();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
