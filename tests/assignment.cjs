'use strict';

// Browser regression for the teacher-side team roster. All writes go to a
// temporary, loopback-only demonstration database. Optional evidence via ST_ASSIGN_SHOTS.
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

const executablePath=[process.env.ST_BROWSER,process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));

async function run(){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-assignment-'));
  let browser,server;
  try{
    server=await start({host:'127.0.0.1',port:0,dataDir:tmp.path,demo:true});
    browser=await chromium.launch({executablePath});
    const errors=[];
    async function login(role){
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:900},reducedMotion:'reduce'});
      p.setDefaultTimeout(7000);
      p.on('pageerror',e=>errors.push(String(e)));
      await p.goto(server.url+(role==='admin'?'/admin/':'/'));
      if(role!=='admin')await p.click('[data-role='+role+']');
      await p.click('[data-demo="0"]');
      if(role!=='admin')await p.click('[data-pick]');
      await p.waitForSelector('#page h1');
      return p;
    }
    const admin=await login('admin');
    const request=(url='/api/state',data,method=data?'POST':'GET')=>admin.evaluate(async args=>{
      const r=await fetch(args.url,{method:args.method,headers:{'X-Role':'admin','Content-Type':'application/json'},body:JSON.stringify(args.data)});
      const result=await r.json();
      if(!r.ok)throw new Error(result.error);
      return result;
    },{url,data,method});
    const transfer=async(ids,assistantId)=>{
      const {students,term}=await request();
      return request('/api/students/transfer',{termId:term.id,assistantId,students:ids.map(id=>({id,epoch:students.find(s=>s.id===id).epoch}))});
    };
    await transfer(['A107','B208'],null);
    const leader=await login('leader');
    const shot=async name=>{
      if(!process.env.ST_ASSIGN_SHOTS)return;
      const dir=path.resolve(process.env.ST_ASSIGN_SHOTS);
      fs.mkdirSync(dir,{recursive:true});
      await leader.locator('#feedback.visible').waitFor({state:'hidden'});
      await leader.mouse.move(2,2);
      await leader.screenshot({path:path.join(dir,'assignment-'+name+'.png'),animations:'disabled'});
    };
    const click=selector=>leader.locator(selector).click();
    const check=id=>leader.check('[data-as-student="'+id+'"]');
    const view=type=>click('[data-as-view='+type+']');
    const submit=()=>click('dialog[open] button[type=submit]');
    const theme=async name=>{
      await click('#rail [data-trigger=settings]');
      await click('[data-theme-pick='+name+']');
      await click('dialog[open] [data-dismiss]');
    };
    const fits=async(width,height=830)=>{
      await leader.setViewportSize({width,height});
      const bad=await leader.evaluate(()=>[...document.querySelectorAll('#content,#page,#scroll,.toolbar,.as-card,.as-sheet,.as-row,.as-tools,dialog[open]')]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className+' '+el.scrollWidth+'/'+el.clientWidth));
      assert.deepEqual(bad,[],'横向溢出 '+width+' '+bad.join(', '));
    };
    const nav=()=>click('.rail-nav [data-nav=assignment]');
    await nav();
    assert.equal(await leader.locator('[data-as-card]').count(),3);
    assert.equal(await leader.locator('[data-as-card=lin] .as-number strong').textContent(),'0');
    assert.equal(await leader.locator('[data-as-card=lu] .as-bar span').count(),2);
    assert.match(await leader.textContent('[data-as-waiting]'),/未分配 2 人/);
    await shot('linen');
    await click('[data-as-card=lu] [data-as-group=class-a] summary');
    await leader.locator('[data-as-card=lu] [open]').getByText('A101').waitFor();
    await theme('ocean');await shot('ocean');
    await theme('night');await shot('night');
    await theme('linen');
    await click('[data-as-card=lu] [data-as-group=class-a] summary');
    for(const width of [1141,1050,900,740,620,420,375,320,390])await fits(width);
    await shot('mobile');
    await click('[data-as-waiting]');
    assert.equal(await leader.locator('[data-as-student]').count(),2);
    await leader.check('[data-as-all]');
    assert.ok(await leader.locator('[data-as-unassign]').isDisabled());
    for(const width of [320,390])await fits(width);
    await shot('mobile-list');
    await click('[data-as-transfer]');
    await leader.selectOption('dialog [name=assistantId]','lin');
    assert.match(await leader.textContent('[data-as-review]'),/2 位学生.*林知行/);
    assert.equal(await leader.locator('dialog option[value=zhou], dialog option[value=admin]').count(),0);
    await fits(390);
    await shot('mobile-confirm');
    await submit();
    await leader.getByText('本期学生均已分配',{exact:true}).waitFor();
    assert.deepEqual((await request()).students.filter(s=>s.assistantId==='lin').map(s=>s.id).sort(),['A107','B208']);
    console.log('✓ 三种外观、班级明细、小屏、未分配与转交给自己');
    await fits(1440,900);
    await view('cards');
    await request('/api/users',{role:'assistant',username:'team.fixture',name:'叶星河'});
    const newCard=leader.locator('[data-as-card]').filter({hasText:'叶星河'});
    await newCard.waitFor();
    const newId=await newCard.getAttribute('data-as-card');
    assert.equal(await newCard.locator('.as-number strong').textContent(),'0');
    await newCard.locator('[data-as-assign]').click();
    await leader.fill('#as-search','小禾');
    assert.equal(await leader.locator('[data-as-student]').count(),1);
    await check('A101');
    await leader.fill('#as-search','ｂ２０３');
    await check('B203');
    assert.match(await leader.textContent('[data-as-total]'),/已选 2 人.*本页外 1 人/);
    await leader.fill('#as-search','');
    await shot('list');
    await click('[data-as-transfer]');
    assert.equal(await leader.inputValue('dialog [name=assistantId]'),newId);
    await shot('confirm');
    const before=(await request()).students;
    await submit();
    await leader.locator('label.as-row').filter({hasText:'叶星河'}).first().waitFor();
    const after=(await request()).students;
    assert.deepEqual(after.filter(s=>s.assistantId===newId).map(s=>s.id).sort(),['A101','B203']);
    assert.deepEqual(after.filter(s=>s.assistantId!==newId),before.filter(s=>!['A101','B203'].includes(s.id)));
    await check('A101');
    await click('[data-as-unassign]');
    await leader.keyboard.press('Escape');
    assert.equal((await request()).students.find(s=>s.id==='A101').assistantId,newId);
    await click('[data-as-unassign]');await submit();
    await leader.locator('[data-as-waiting]').waitFor();
    const unassigned=(await request()).students.find(s=>s.id==='A101');
    assert.equal(unassigned.assistantId,null);
    assert.ok(unassigned.active);
    console.log('✓ 新老师零人卡、跨筛选勾选、指定接收人、取消与确认分配，未勾选学生不变');
    await leader.selectOption('#as-class','class-a');
    await leader.fill('#as-search','A10');
    await check('A102');await check('A103');
    await click('[data-as-transfer]');
    await leader.selectOption('dialog [name=assistantId]','lin');
    await leader.route('**/api/students/transfer',async route=>{
      await transfer(['A102'],'gu');
      await route.continue();
    },{times:1});
    await submit();
    await leader.locator('[data-as-alert]').filter({hasText:'重新勾选'}).waitFor();
    const current=(await request()).students;
    assert.equal(current.find(s=>s.id==='A102').assistantId,'gu');
    assert.equal(current.find(s=>s.id==='A103').assistantId,'gu');
    assert.equal(await leader.inputValue('#as-search'),'A10');
    assert.equal(await leader.inputValue('#as-class'),'class-a');
    assert.equal(await leader.locator('[data-as-student]:checked').count(),0);
    await check('A104');
    await leader.locator('#page h1').click();
    await transfer(['A104'],'lu');
    await leader.waitForFunction(()=>document.querySelector('[data-as-student=A104]')?.closest('label').textContent.includes('陆知夏'));
    assert.equal(await leader.locator('[data-as-student]:checked').count(),0);
    assert.equal(await leader.inputValue('#as-search'),'A10');
    assert.ok(await leader.locator('[data-as-alert]').isVisible());
    console.log('✓ 并发冲突整批拦截，实时更新保留筛选并清理失效勾选');
    await click('[data-as-dismiss]');
    await view('cards');
    await leader.selectOption('#as-class','');
    await click('[data-as-assign=gu]');
    await click('[data-as-waiting]');
    await check('A101');
    await click('[data-as-transfer]');
    assert.equal(await leader.inputValue('dialog [name=assistantId]'),'gu');
    await leader.keyboard.press('Escape');
    await view('cards');
    const add=name=>request('/api/users',{role:'assistant',name,username:'fixture.'+name.charCodeAt(0)});
    const {user:team}=await add('江亦辰');
    await add('贺微澜');
    const classroom=async name=>(await request('/api/classes',{termId:'autumn',name,leadId:'zhou'})).class.id;
    const c=await classroom('高二物理 C 班'),d=await classroom('高三物理 D 班');
    const more=[];
    for(const [assistantId,classId,n] of [
      ['lu','class-a',9],['lu',d,4],['gu',c,16],['lin','class-a',7],
      [team.id,'class-b',18],[team.id,d,8],[newId,c,4],[newId,d,9],[null,c,3]
    ]){
      for(let i=0;i<n;i++)more.push({name:'示例同学'+(more.length+1),code:'C'+(300+more.length),assistantId,classId});
    }
    await request('/api/students/batch',{termId:'autumn',students:more});
    await leader.locator('[data-as-waiting]').filter({hasText:'未分配 4 人'}).waitFor();
    await shot('team');
    await theme('night');await shot('team-night');await theme('linen');
    await view('list');
    await leader.check('[data-as-all]');
    await click('[data-as-page="1"]');
    assert.match(await leader.textContent('[data-as-total]'),/已选 80 人.*本页外 80 人/);
    await leader.check('[data-as-all]');
    assert.match(await leader.textContent('[data-as-total]'),/已选 94 人/);
    await click('[data-as-transfer]');
    await leader.selectOption('dialog [name=assistantId]','lu');
    assert.match(await leader.textContent('[data-as-review]'),/分工不变/);
    await leader.keyboard.press('Escape');
    await click('[data-as-clear]');
    await view('cards');
    await add('叶星河');
    await leader.waitForFunction(()=>document.querySelectorAll('[data-as-card]').length===7);
    const sameName=await leader.locator('[data-as-card] h2').filter({hasText:'叶星河'}).allTextContents();
    assert.equal(new Set(sameName).size,2);
    await request('/api/users/'+team.id,{active:false},'PATCH');
    const inactive=leader.locator('[data-as-card="'+team.id+'"]');
    await inactive.getByText('账号已停用').waitFor();
    assert.equal(await inactive.locator('[data-as-assign]').count(),0);
    await inactive.getByRole('button',{name:'查看名单'}).click();
    assert.equal(await leader.locator('[data-as-student]').count(),26);
    await leader.check('[data-as-all]');
    await click('[data-as-transfer]');
    assert.equal(await leader.locator('dialog option[value="'+team.id+'"]').count(),0);
    await leader.keyboard.press('Escape');
    console.log('✓ 预选接收人与未分配筛选、94 人跨页勾选、同名区分、停用老师只可转出');
    await click('.toolbar [data-trigger=term]');await click('[data-season=春]');await click('[data-pick]');
    await leader.waitForSelector('.notice-band');await nav();
    await leader.getByText('本学期已封存',{exact:true}).waitFor();
    assert.equal(await leader.locator('[data-as-card],[data-as-transfer]').count(),0);
    const noTerm=await leader.evaluate(async()=>{
      const {renderAssignment}=await import('/assignment.js');
      const area=document.createElement('section');
      renderAssignment({role:'leader',state:{term:null},canSend:false,settings:{}},area);
      return [area.textContent,area.querySelectorAll('input,select,button').length];
    });
    assert.match(noTerm[0],/尚未开设课程/);
    assert.equal(noTerm[1],0);
    assert.deepEqual(errors,[]);
    console.log('✓ 无学期或已封存时不显示分工名单');
  }finally{await browser?.close();await server?.close();tmp.remove();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
