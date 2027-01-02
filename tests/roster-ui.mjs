// Optional browser test. Uses synthetic sheets and a local in-memory API stub.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {xlsx} from './sheets-fixture.mjs';

function twoSheets(nameA,textA,nameB,textB) {
  const xml=text=>'<worksheet><sheetData>'+text.split('\n').map(line=>'<row>'+line.split('\t').map(
    value=>'<c t="inlineStr"><is><t>'+value+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
  return xlsx([
    ['xl/workbook.xml','<workbook><sheets><sheet id="A" name="'+nameA+'"/><sheet id="B" name="'+nameB+'"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="A" Target="a.xml"/><Relationship Id="B" Target="b.xml"/></Relationships>'],
    ['xl/a.xml',xml(textA)],['xl/b.xml',xml(textB)]
  ]);
}

const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.ST_BROWSER||undefined});
try{
  const page=await browser.newPage({locale:'zh-CN'});
  page.setDefaultTimeout(5000);
  const errors=[],remote=[];
  page.on('pageerror',error=>errors.push(error.message));
  const styles=['shell','work','admin/admin','admin/roster','night'];
  const html='<!doctype html><html lang="zh-CN" data-theme="linen"><head><meta charset="utf-8">'+
    styles.map(f=>`<link rel="stylesheet" href="/${f}.css">`).join('')+
    '<script src="/vendor/lucide.min.js"></script></head><body data-surface="admin"></body></html>';
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin==='https://roster.invalid'){
      if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html'});
      if(/^\/[a-z0-9/.-]+\.(?:js|css)$/.test(url.pathname)){
        const file=new URL('../public'+url.pathname,import.meta.url);
        return route.fulfill({body:readFileSync(file),contentType:file.pathname.endsWith('.css')?'text/css':'text/javascript'});
      }
    }
    remote.push(url.href);return route.abort();
  });
  await page.goto('https://roster.invalid');
  await page.evaluate(async()=>{
    const {openRoster}=await import('/admin/roster-ui.js');
    const old={name:'已有联席',role:'assistant',id:'old',username:'old.ta',active:true};
    const state=window.rosterState={term:{id:'T',year:2027,season:'寒',subject:'演示学科'},users:[old],classes:[],students:[],classDuties:[]};
    window.writes=[];window.viewed=[];
    window.start=()=>openRoster({state,config:{app:'shuangti',demo:false,accounts:[]},
      async commitRoster(plan,progress) {
        window.writes.push(plan);
        progress({done:1,total:2,label:'备份完成'});
        await new Promise(resolve=>{window.release=resolve;});
        const created=plan.teachers.filter(t=>t.create);
        return {created:plan.students.length,skipped:plan.summary.skipped,newTeachers:created.length,
          newClasses:plan.summary.classes,invites:[old,...created].map(user=>({user,code:'fixture-invitation'}))};
      },
      showRosterInvite(target,result){
        window.viewed.push([target.mode,result.user.username,result.code==='fixture-invitation']);
      }});
  });
  const ui=page.locator('dialog.ad-roster');
  const item=name=>ui.locator('[data-roster-'+name+']');
  const open=async()=>{await page.evaluate(()=>{window.start();});await item('pick').waitFor();};
  const close=async()=>{await ui.locator('header [data-dismiss]').click();await ui.waitFor({state:'detached'});};
  const paste=async text=>{await item('paste').fill(text);await item('preview').click();await item('summary').waitFor();};
  const download=async button=>{
    const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
    const text=readFileSync(await file.path(),'utf8');
    assert.match(file.suggestedFilename(),/\.csv$/);
    await file.delete();
    return text;
  };
  const checkView=async stage=>{
    for(const [theme,width] of [['linen',1200],['ocean',390],['night',320]]){
      await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      await page.setViewportSize({width,height:width>500?850:660});
      const overflow=await ui.evaluate(d=>Math.max(...[d,...d.querySelectorAll('.sheet-body,footer,.ad-roster-body')].map(e=>e.scrollWidth-e.clientWidth)));
      assert.ok(overflow<=2,stage+' overflow '+theme+' '+overflow);
    }
    await page.setViewportSize({width:1280,height:850});
    await page.evaluate(()=>{document.documentElement.dataset.theme='linen';});
  };

  await open();
  await checkView('source');
  const template=await download(item('template'));
  assert.match(template,/学生姓名/);
  assert.doesNotMatch(template,/邀请|已有联席/);
  await item('file').setInputFiles({name:'旧格式.xls',mimeType:'application/vnd.ms-excel',buffer:Buffer.from('test')});
  await ui.locator('[data-error]:visible').waitFor();
  assert.match(await ui.innerText(),/另存/);
  const headers='年级\t班级\t主讲老师\t联席老师\t跟课\t学生姓名\t学号';
  const row='高一\t虚构甲班\t演示主讲\t已有联席\t是\t同学甲\t001';
  await paste(headers.replace('学生姓名','自定义列')+'\n'+row);
  assert.ok(await item('commit').isDisabled());
  await ui.locator('[data-roster-field=name]').selectOption('5');
  assert.match(await item('table').innerText(),/001/);
  assert.ok(await item('commit').isEnabled());
  await item('back').click();
  assert.match(await item('paste').inputValue(),/自定义列/);

  await paste([headers,row,'高一\t虚构甲班\t演示主讲\t新联席甲、新联席乙\t否\t同学乙\t002',
    '高二\t虚构乙班\t主讲甲、主讲乙\t新联席乙\t是\t同学丙\t003'].join('\n'));
  assert.ok(await item('commit').isDisabled());
  await item('assistant').selectOption({label:'新联席甲'});
  assert.match(await item('leads').innerText(),/升级服务/);
  assert.equal(await item('lead').locator('option[value=joint]').count(),0);
  await item('lead').selectOption({label:'主讲乙'});
  await item('duties').locator('summary').click();
  assert.match(await item('table').innerText(),/同学丙/);
  await item('duty').first().selectOption('qa');
  assert.match(await item('duties').innerText(),/仅答疑 2/);
  await item('classes').locator('summary').click();
  await item('none').click();
  assert.ok(await item('commit').isDisabled());
  await item('class').first().check();
  assert.doesNotMatch(await item('table').innerText(),/同学丙/);
  await item('all').click();
  assert.match(await item('table').innerText(),/同学丙/);
  await item('accounts').locator('summary').click();
  await ui.getByRole('button',{name:'核对演示主讲的账号'}).click();
  await page.locator('[name=username]').fill('lead.test');
  await page.locator('button[type=submit]').click();
  assert.match(await item('accounts').innerText(),/lead.test/);
  await checkView('review');
  await close();
  assert.equal(await page.evaluate(()=>window.writes.length),0);

  await open();
  await paste([headers,...Array.from({length:51},(_,i)=>row.replace('同学甲','虚构同学'+i).replace('001','F'+i))].join('\n'));
  await item('table').getByText('下一页').click();
  assert.match(await item('table').innerText(),/虚构同学25/);
  await item('query').fill('F50');
  assert.equal(await item('table').locator('tbody tr').count(),1);
  assert.match(await item('table').innerText(),/虚构同学50/);
  await close();

  // Two lead accounts require explicit confirmation on supported services.
  await page.evaluate(()=>{window.rosterState.features={multiLead:true};});
  await open();
  const pair=n=>['高二','联讲班'+n,'演示主讲、另一主讲','已有联席','是','示例'+n,'P'+n].join('\t');
  await paste([headers,pair(1),pair(2),pair(3)].join('\n'));
  assert.ok(await item('commit').isDisabled());
  await item('lead').first().selectOption({label:'演示主讲'});
  await item('joint').click();
  assert.equal(await item('lead').first().locator('option:checked').innerText(),'演示主讲');
  assert.equal(await item('lead').last().inputValue(),'joint');
  assert.equal(await item('table').locator('tbody tr').first().locator('td').nth(2).textContent(),'演示主讲');
  assert.match(await item('table').locator('tbody tr').last().locator('td').nth(2).textContent(),/另一主讲/);
  await item('ack').check();
  assert.ok(await item('commit').isEnabled());
  await item('joint').click();
  assert.ok(await item('commit').isDisabled());
  assert.equal(await item('lead').last().inputValue(),'');
  await item('ready').check();
  assert.equal(await item('lead').count(),3);
  await item('lead').last().selectOption('joint');
  assert.match(await item('summary').innerText(),/新增学生\s*2/);
  await close();

  // A handover applies to one class and one unordered choice of teachers.
  // A per-student exception stays in force if the batch selection changes.
  await open();
  const handover=(n,cls='甲')=>['高一','虚构'+cls+'班','演示主讲',n%2?'联席乙、联席甲':'联席甲、联席乙',
    '','练习学生'+n,'H'+n].join('\t');
  await paste([headers,...Array.from({length:17},(_,i)=>handover(i)),handover(17,'乙')].join('\n'));
  assert.equal(await item('handover').count(),2);
  assert.match(await item('handovers').innerText(),/升级服务/);
  assert.equal(await item('handover').locator('option[value=shared]').count(),0);
  assert.match(await item('handovers').innerText(),/17 行/);
  await item('handover').first().selectOption({label:'联席乙'});
  assert.match(await item('summary').innerText(),/新增学生\s*17/);
  assert.match(await item('assistant').first().locator('option:checked').innerText(),/随本组 · 联席乙/);
  assert.doesNotMatch(await item('assistant').last().locator('option:checked').innerText(),/随本组/);
  await item('assistant').first().selectOption({label:'联席甲'});
  await item('handover').first().selectOption('');
  assert.equal(await item('assistant').first().locator('option:checked').innerText(),'联席甲');
  assert.match(await item('summary').innerText(),/新增学生\s*1\b/);
  await item('handover').first().selectOption({label:'联席乙'});
  assert.equal(await item('assistant').first().locator('option:checked').innerText(),'联席甲');
  await close();

  // Exactly two teachers may share a student on upgraded institutions.
  await page.evaluate(()=>{window.rosterState.features.multiAssistant=true;});
  await open();
  const mixed=[headers,...Array.from({length:26},(_,i)=>handover(i,i<17?'甲':'乙'))].join('\n');
  await paste(mixed);
  assert.equal(await item('handover').count(),2);
  await item('handover').first().selectOption({label:'联席甲'});
  await item('share').click();
  assert.equal(await item('handover').last().inputValue(),'shared');
  assert.equal(await item('handover').first().locator('option:checked').innerText(),'联席甲');
  assert.match(await item('summary').innerText(),/新增学生\s*26/);
  assert.match(await item('summary').innerText(),/其中共带\s*9/);
  await item('assistant').first().selectOption('shared');
  assert.match(await item('summary').innerText(),/其中共带\s*10/);
  await item('handover').last().selectOption({label:'联席乙'});
  assert.match(await item('summary').innerText(),/其中共带\s*1\b/);
  await item('assistant').first().selectOption('');
  await item('handover').first().selectOption('');
  await item('handover').last().selectOption('');
  await item('share').click();
  assert.match(await item('summary').innerText(),/其中共带\s*26/);
  await item('handover').first().selectOption({label:'联席乙'});
  assert.match(await item('summary').innerText(),/其中共带\s*9/);
  await item('duties').locator('summary').click();
  assert.match(await item('duties').innerText(),/共带学生在全班只算一人/);
  await checkView('shared assignments');
  await close();

  const book=twoSheets('一班',headers+'\n'+row,'二班',headers+'\n'+row.replace('甲班','乙班').replace('同学甲','同学乙').replace('001','002'));
  await open();
  await item('file').setInputFiles({name:'虚构工作簿.xlsx',mimeType:'application/octet-stream',buffer:book});
  await item('include').first().waitFor();
  assert.equal(await ui.locator('[data-roster-include]:checked').count(),1);
  await item('include').last().check();
  assert.equal(await item('table').locator('tbody tr').count(),2);
  await item('columns').locator('summary').click();
  await item('sheet').selectOption('0');
  assert.equal(await item('header').inputValue(),'1');
  await close();

  await open();
  const report=twoSheets('班级汇总','年级\t班级\t主联席（排课）\n高一\t虚构甲班\t已有联席','学生明细',headers+'\n'+row);
  await item('file').setInputFiles({name:'虚构排课.xlsx',mimeType:'application/octet-stream',buffer:report});
  await item('include').first().waitFor();
  assert.ok(await item('include').last().isChecked());
  assert.ok(!await item('include').first().isChecked());
  assert.match(await ui.innerText(),/自动提供排课参考/);
  await item('duties').locator('summary').click();
  assert.match(await item('duties').innerText(),/排课主联席 · 已有联席/);
  await close();

  await open();
  const content=[headers+'\t备注',row+'\t无需导入的信息',
    '高一\t虚构甲班\t演示主讲\t\t否\t=1+1\t002\t不能导出的内容',
    '高二\t虚构乙班\t另一个主讲\t\t\t<img src=x>\t003\t其他'].join('\n');
  await item('pick').evaluate((el,text)=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File([text],'演示.tsv'));
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  },content);
  await item('ready').waitFor();
  assert.equal(await ui.locator('img').count(),0);
  await item('pending').check();
  assert.equal(await item('table').locator('tbody tr').count(),2);
  await item('pending').uncheck();
  const csv=await download(item('download'));
  assert.match(csv,/'=1\+1/);
  assert.doesNotMatch(csv,/不能导出的内容|同学甲|邀请码/);
  assert.ok(await item('commit').isDisabled());
  await item('ready').check();
  assert.ok(await item('commit').isDisabled());
  await item('ack').check();
  await item('commit').click();
  await item('progress').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await ui.isVisible());
  assert.match(await item('progress').innerText(),/1 \/ 2/);
  const [saved]=await page.evaluate(()=>{window.release();return window.writes;});
  assert.deepEqual(saved.students.map(x=>x.name),['同学甲']);
  assert.deepEqual(saved.teachers.filter(t=>t.create).map(t=>t.name),['演示主讲']);
  await item('result').waitFor();
  assert.equal(await item('invite').count(),1);
  assert.doesNotMatch(await ui.innerHTML(),/fixture-invitation/);
  assert.doesNotMatch(await download(item('download')),/fixture-invitation/);
  await checkView('result');
  await ui.locator('footer [data-dismiss]').click();
  const guard=page.locator('dialog[open]:not(.ad-roster)');
  await guard.getByText('返回查看',{exact:true}).click();
  await item('invite').click();
  assert.ok(await item('invite').isDisabled());
  assert.deepEqual(await page.evaluate(()=>window.viewed),[['https',saved.teachers.find(t=>t.create).username,true]]);
  await close();
  await page.evaluate(()=>{
    const s=window.rosterState;
    s.users.push({id:'lead',name:'演示主讲',username:'lead.example',role:'lead',active:true});
    s.classes=[{id:'C',name:'高一 虚构甲班',leadId:'lead'}];
    s.students=[{id:'S',classId:'C',assistantId:'old',name:'同学甲',code:'001',active:true}];
    s.classDuties=[{classId:'C',assistantId:'old',kind:'follow'}];
  });
  await open();
  await paste(headers+'\n'+row);
  assert.ok(await item('commit').isDisabled());
  await item('duties').locator('summary').click();
  await item('duty').selectOption('qa');
  await item('ack').check();
  assert.ok(await item('commit').isEnabled());
  assert.equal(await item('commit').textContent(),'仅保存分工');
  await close();
  await page.evaluate(()=>{delete window.rosterState.classDuties;});
  await open();
  await paste(headers+'\n'+row);
  assert.ok(await item('commit').isDisabled());
  assert.match(await ui.innerText(),/无法单独保存跟课分工/);
  await close();
  assert.deepEqual(errors,[]);
  assert.deepEqual(remote,[]);
  await page.close();
  await demoImport(browser);
  console.log('Roster UI passed: sheets, ownership, account privacy, themes, isolated demo import and repeat import.');
}finally{await browser.close();}

// Exercise the actual admin entry point, backup, invitations, and repeat import
// against an isolated loopback-only demo database. Never contact an institution.
async function demoImport(browser) {
  const {start}=createRequire(import.meta.url)('../server/index.cjs');
  const temp=mkdtempDisposableSync(join(tmpdir(),'shuangti-import-'));
  let app,page;
  try{
    app=await start({host:'127.0.0.1',port:0,dataDir:temp.path,publicURL:'',demo:true});
    page=await browser.newPage({locale:'zh-CN',viewport:{width:1360,height:920}});
    page.setDefaultTimeout(12000);
    const errors=[],writes=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==app.url)return route.abort();
      if(req.method()==='POST')writes.push(url.pathname);
      return route.continue();
    });
    const getState=async()=>{
      const response=await page.request.get(app.url+'/api/state?compact=1',{headers:{'X-Role':'admin'}});
      assert.equal(response.status(),200);
      return response.json();
    };
    await page.goto(app.url+'/admin/');
    await page.locator('[data-demo]').click();
    await page.locator('.ad-stats').waitFor();
    const ui=page.locator('dialog.ad-roster');
    const item=name=>ui.locator('[data-roster-'+name+']');
    const data=[
      ['年级','班级','主讲','联席','跟课','学生','学号'],
      ['高二','虚构联讲甲班','联合甲、联合乙','练习联席','是','练习学生甲','DEMO-A1'],
      ['高二','虚构联讲甲班','联合甲、联合乙','lu','否','练习学生乙','DEMO-A2'],
      ['高二','虚构联讲乙班','联合甲、联合乙','练习联席','否','练习学生丙','DEMO-B1'],
      ...Array.from({length:26},(_,i)=>['高二',i<17?'虚构联讲甲班':'虚构联讲乙班',
        '联合甲、联合乙',i%2?'gu、lu':'lu、gu','','交接演练'+i,'DEMO-H'+i])
    ].map(c=>c.join('\t')).join('\n');
    const preview=async()=>{
      await page.locator('#page [data-ad=stars]').click();
      await item('paste').fill(data);
      await item('preview').click();
      await item('summary').waitFor();
    };
    const save=async()=>{
      if(await item('ack').isVisible())await item('ack').check();
      await item('commit').click();
      await item('result').waitFor();
      assert.equal(await item('result').textContent(),'导入完成',await ui.innerText());
    };
    const close=async()=>{await ui.locator('footer [data-dismiss]').click();await ui.waitFor({state:'detached'});};
    const before=await getState();
    writes.length=0;
    await preview();
    assert.ok(await item('commit').isDisabled());
    await item('joint').click();
    await item('handover').first().selectOption({label:'lu'});
    await item('share').click();
    assert.match(await item('summary').innerText(),/其中共带\s*9/);
    assert.deepEqual(writes,[]);
    await save();
    assert.equal(writes[0],'/api/backups');
    assert.equal(await item('invite').count(),3);
    assert.match(await ui.innerText(),/已保存分工\s*3/);
    assert.match(await ui.innerText(),/其中共带\s*9/);
    assert.equal(await page.locator('textarea.ad-invite').count(),0);
    const after=await getState();
    assert.equal(after.students.length,before.students.length+29);
    assert.equal(after.classes.length,before.classes.length+2);
    assert.equal(after.users.length,before.users.length+3);
    const added=after.students.filter(s=>s.code.startsWith('DEMO-'));
    const owner=after.users.find(t=>t.name==='练习联席');
    assert.equal(added.find(s=>s.code==='DEMO-A1').assistantId,owner.id);
    assert.equal(added.find(s=>s.code==='DEMO-A2').assistantId,after.users.find(t=>t.username==='lu').id);
    const shared=added.filter(s=>s.secondaryAssistantId);
    const transferred=added.filter(s=>s.code.startsWith('DEMO-H')&&!s.secondaryAssistantId);
    assert.equal(shared.length,9);assert.equal(transferred.length,17);
    const {accounts}=await (await page.request.get(app.url+'/api/config')).json();
    for(const username of ['lu','gu']){
      const context=await browser.newContext();
      try{
        const {password,role}=accounts.find(t=>t.username===username);
        const login=await context.request.post(app.url+'/api/login',{data:{role,username,password}});
        assert.ok(login.ok());
        const response=await context.request.get(app.url+'/api/state',{headers:{'X-Role':role}});
        assert.ok(response.ok());
        const {students}=await response.json();
        const visible=new Set(students.map(s=>s.id));
        assert.ok(shared.every(s=>visible.has(s.id)));
        assert.ok(transferred.every(s=>visible.has(s.id)===(username==='lu')));
        assert.ok(!visible.has(added.find(s=>s.code==='DEMO-B1').id));
      }finally{await context.close();}
    }
    const classes=after.classes.filter(c=>c.name.includes('虚构联讲'));
    assert.equal(classes.length,2);
    for(const c of classes){
      assert.ok(c.leadId&&c.secondaryLeadId&&c.leadId!==c.secondaryLeadId);
      assert.deepEqual([c.leadId,c.secondaryLeadId].map(id=>after.users.find(t=>t.id===id).name).sort(),['联合乙','联合甲']);
    }
    let activated=false;
    for(const button of await item('invite').all()){
      await button.click();
      const invite=page.locator('dialog[open]:not(.ad-roster)');
      const area=invite.locator('textarea.ad-invite');
      await area.waitFor();
      assert.ok(await area.evaluate(e=>e.value.includes('一次性邀请码')&&e.value.includes('仅限本机体验')));
      // Activate one synthetic assistant in its own cookie jar. It may see
      // exactly two pupils, even though the same classes contain 27 others.
      const invitation=await area.inputValue();
      if(invitation.includes('账号：'+owner.username+'\n')){
        const code=invitation.match(/一次性邀请码：([0-9A-F]{30})/)?.[1];
        assert.ok(code);
        const context=await browser.newContext();
        try{
          const created=await context.request.post(app.url+'/api/activate',{data:{
            username:owner.username,role:'assistant',code,password:crypto.randomUUID()
          }});
          assert.ok(created.ok());
          const response=await context.request.get(app.url+'/api/state',{headers:{'X-Role':'assistant'}});
          assert.ok(response.ok());
          const state=await response.json();
          assert.deepEqual(state.students.map(s=>s.code).sort(),['DEMO-A1','DEMO-B1']);
          activated=true;
        }finally{await context.close();}
      }
      const handle=await area.elementHandle();
      await invite.locator('footer [data-dismiss]').click();
      await invite.waitFor({state:'detached'});
      assert.ok(await handle.evaluate(e=>!e.value));
      await handle.dispose();
    }
    assert.ok(activated);
    await close();
    const checked=await getState();
    writes.length=0;
    await page.locator('.rail-nav [data-nav=roster]').click();
    await page.locator('.view-roster').waitFor();
    await preview();
    assert.ok(await item('handover').last().isDisabled());
    await item('handover').first().selectOption({label:'lu'});
    assert.ok(await item('commit').isDisabled());
    assert.match(await item('summary').innerText(),/跳过\s*29/);
    assert.deepEqual(writes,[]);
    await item('duties').locator('summary').click();
    await item('duty').first().selectOption('review');
    assert.equal(await item('commit').textContent(),'仅保存分工');
    await save();
    assert.equal(await item('invite').count(),0);
    assert.deepEqual(writes,['/api/backups','/api/class-duties']);
    await close();
    const final=await getState();
    assert.deepEqual(final.students,after.students);
    assert.deepEqual(final.classes,after.classes);
    assert.deepEqual(final.users,checked.users);
    assert.ok(final.classDuties.some(d=>classes.some(c=>c.id===d.classId)&&d.kind==='review'));

    // Three classes name a different lecturer in one detail row. Only the
    // matched class-wide lecturer receives lead access, never the outlier.
    const detail=['年级\t班级\t课次\t主讲\t联席（全部）\t学生\t学号'];
    const summary=['年级\t班级\t课次\t主讲\t主联席（排课）'];
    for(const c of ['甲','乙','丙']){
      const slot=['高一','兼任班'+c,'周日 14:00-16:00'];
      summary.push([...slot,'兼任演练','兼任演练'].join('\t'));
      for(const n of [1,2,3])detail.push([...slot,n===3?'差异主讲':'兼任演练',
        '兼任演练','兼任练习生'+c+n,'DUAL-'+c+n].join('\t'));
    }
    const accountBook=twoSheets('班级汇总',summary.join('\n'),'学生明细',detail.join('\n'));
    const previewAccounts=async()=>{
      await page.locator('#page [data-ad=stars]').click();
      await item('file').setInputFiles({name:'虚构兼任.xlsx',mimeType:'application/octet-stream',buffer:accountBook});
      await item('summary').waitFor();
    };
    writes.length=0;
    await previewAccounts();
    assert.ok(await item('commit').isDisabled());
    assert.equal(await item('leads').isVisible(),false);
    for(const role of ['assistant','lead']){
      await ui.locator('[data-roster-teacher][data-account-role="'+role+'"]').click();
      const editor=page.locator('dialog[open]:not(.ad-roster)');
      await editor.locator('[name=username]').fill('demo.dual.'+role);
      await editor.locator('button[type=submit]').click();
      await editor.waitFor({state:'detached'});
      if(role==='assistant')assert.ok(await item('commit').isDisabled());
    }
    assert.match(await item('summary').innerText(),/新增学生\s*9/);
    assert.match(await item('notices').innerText(),/班级汇总/);
    await item('duties').locator('summary').click();
    assert.equal(await item('duties').getByText(/1 行明细不同/).count(),3);
    assert.equal(await item('table').locator('tbody tr').count(),9);
    assert.equal(await item('table').getByText(/明细主讲.*差异主讲.*班级汇总/).count(),3);
    for(const row of await item('table').locator('tbody tr').all()){
      assert.equal(await row.locator('[data-label=主讲]').textContent(),'兼任演练');
    }
    assert.deepEqual(writes,[]);
    await save();
    assert.equal(await item('invite').count(),2);
    const dualState=await getState();
    assert.equal(dualState.users.length,final.users.length+2);
    assert.ok(!dualState.users.some(t=>t.name==='差异主讲'));
    const byRole=role=>dualState.users.find(t=>t.username==='demo.dual.'+role&&t.role===role);
    const mixedClasses=dualState.classes.filter(c=>c.name.includes('兼任班'));
    assert.equal(mixedClasses.length,3);
    assert.ok(mixedClasses.every(c=>c.leadId===byRole('lead').id&&!c.secondaryLeadId));
    const dualStudents=dualState.students.filter(s=>s.code.startsWith('DUAL-'));
    assert.equal(dualStudents.length,9);
    assert.ok(dualStudents.every(s=>s.assistantId===byRole('assistant').id));
    await ui.locator('footer [data-dismiss]').click();
    await page.getByRole('button',{name:'确认关闭'}).click();
    await ui.waitFor({state:'detached'});
    writes.length=0;
    await previewAccounts();
    assert.match(await item('summary').innerText(),/跳过\s*9/);
    assert.match(await item('summary').innerText(),/新建老师账号\s*0/);
    assert.ok(await item('commit').isDisabled());
    assert.deepEqual(writes,[]);
    await ui.locator('header [data-dismiss]').click();
    await ui.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
  }finally{
    if(page)await page.close();
    if(app)await app.close();
    temp.remove();
  }
}
