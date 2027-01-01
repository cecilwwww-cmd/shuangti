'use strict';
// Reassign several students while a teacher is working. Check real SSE updates
// and all three palettes, using no saved profile or external credentials.
const { chromium }=require('playwright');
const { start }=require('../server/index.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const bin=[process.env.ST_BROWSER,process.env.CHROMIUM_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));

async function main(){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-transfer-'));
  let server,browser;
  try{
    server=await start({port:0,dataDir:tmp.path,demo:true});
    browser=await chromium.launch({executablePath:bin});
    const errors=[];
    async function page(isAdmin=false){
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1430,height:920},reducedMotion:'reduce'});
      p.setDefaultTimeout(7200);
      p.on('pageerror',error=>errors.push(error.message));
      await p.goto(server.url+(isAdmin?'/admin/':'/'));
      assert.equal(await p.getAttribute('html','data-theme'),'linen');
      if(!isAdmin)await p.click('[data-role=assistant]');
      await p.click('[data-demo="0"]');
      if(!isAdmin)await p.click('[data-pick]');
      await p.waitForSelector('#page h1');
      return p;
    }
    const a=await page(),admin=await page(true);
    const nav=where=>a.click('.rail-nav [data-nav="'+where+'"]');
    const send=async id=>{
      const result=await admin.evaluate(async id=>{
        const headers={'X-Role':'admin','Content-Type':'application/json'};
        const s=await(await fetch('/api/state',{headers})).json();
        const student=s.students.find(p=>p.id===id);
        const response=await fetch('/api/students/transfer',{method:'POST',headers,body:JSON.stringify({
          termId:s.term.id,assistantId:'gu',students:[{id,epoch:student.epoch}]
        })});
        return response.status;
      },id);
      assert.ok([200,201].includes(result),'transfer '+result);
    };
    const settings=()=>a.click('#rail [data-trigger=settings]');
    for(const wanted of ['night','ocean','linen']){
      await settings();
      await a.click('[data-theme-pick="'+wanted+'"]');
      await a.keyboard.press('Escape');
      await a.reload();await a.waitForSelector('#page h1');
      assert.equal(await a.getAttribute('html','data-theme'),wanted);
    }
    console.log('✓ 第一次打开为米色，三种外观刷新后均保留');
    const todo='#quick-todo input[name=text]';
    await a.fill(todo,'别丢下周备课安排');
    await a.click('.incoming [data-task]');
    const feed='小禾已核对作答';
    await a.fill('[name=feedback]',feed);
    await send('A102');
    await a.locator('#page').getByText('9 位学生',{exact:true}).waitFor();
    assert.equal(await a.inputValue('[name=feedback]'),feed);
    assert.equal(await a.inputValue(todo),'别丢下周备课安排');
    await a.keyboard.press('Escape');
    await nav('qa');
    await a.selectOption('[name=studentId]','A101');
    await a.fill('[name=questionText]','学生甲的答疑草稿');
    await send('A105');
    await a.waitForSelector('select[name=studentId] option[value=A105]',{state:'detached'});
    assert.equal(await a.inputValue('[name=questionText]'),'学生甲的答疑草稿');
    assert.equal(await a.inputValue('[name=studentId]'),'A101');
    await nav('students');
    await a.click('[data-student=A101] .ly-name');
    await a.click('[data-la="profile-tab"][data-value="boards"]');
    await a.click('[data-la="edit"][data-id="board-A101"]');
    const edit=a.locator('.ly-editor [name=answer]').first();
    await edit.fill('尚未提交的讲评');
    await send('B201');
    await a.waitForSelector('dialog[data-rebuild=yes]');
    assert.equal(await edit.inputValue(),'尚未提交的讲评');
    await a.keyboard.press('Escape');
    await a.waitForSelector('[data-la="profile-tab"]');
    console.log('✓ 无关学生转交保留个人待办、任务反馈、答疑和讲评草稿');
    await nav('home');await a.click('.incoming [data-task]');
    assert.equal(await a.inputValue('[name=feedback]'),feed);
    await send('A101');
    await a.waitForSelector('[name=feedback]',{state:'detached'});
    await a.waitForSelector('#quick-todo');
    assert.equal(await a.inputValue(todo),'别丢下周备课安排');
    await nav('qa');
    await a.waitForSelector('[name=studentId]');
    assert.equal(await a.locator('[name=studentId] option[value=A101]').count(),0);
    assert.equal(await a.inputValue('[name=questionText]'),'');
    console.log('✓ 相关学生转交关闭任务，清除已转交档案的答疑草稿');
    await settings();await a.click('[data-set=term]');await a.click('[data-season=春]');
    await a.route('**/api/state?termId=*',route=>route.fulfill({
      status:404,contentType:'application/json',body:'{"error":"该课程不可用"}'
    }),{times:1});
    await a.click('[data-pick]');
    await a.locator('#feedback').filter({hasText:'所选课程已不可用'}).waitFor();
    assert.equal(await a.locator('.notice-band').count(),0);
    await a.keyboard.press('Escape');await nav('home');
    assert.equal(await a.inputValue(todo),'别丢下周备课安排');
    console.log('✓ 目标学期不可用时保持原课程与草稿');
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await server?.close();tmp.remove();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
