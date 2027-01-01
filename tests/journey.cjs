'use strict';
// Playwright + Chromium. All uploads and edits stay in a disposable local demo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {start} = require('../server/index.cjs');

async function main() {
  const dir=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'shuangti-journey-'));
  const service=await start({demo:true,host:'127.0.0.1',port:0,dataDir:dir.path});
  const executablePath=[process.env.CHROMIUM_PATH,process.env.ST_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
  let browser;
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking']});
    const page=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1440,height:900}});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route(/^https?:/,route=>{
      if(route.request().url().startsWith(service.url+'/'))return route.continue();
      errors.push('外部请求');return route.abort();
    });
    const at=selector=>page.locator(selector);
    const nav=view=>at('.rail-nav [data-nav="'+view+'"]').click();
    const state=()=>page.evaluate(async()=>(await fetch('/api/state',{headers:{'X-Role':'assistant'}})).json());
    const progress=name=>at('.week-list button').filter({hasText:name});
    await page.goto(service.url);
    await at('[data-role="assistant"]').click();
    await at('[data-demo="0"]').click();
    await at('[data-season="秋"]').click();
    await at('[data-pick]').click();
    await at('.week-list').waitFor();
    const initial=await state();
    const monday=initial.records.find(r=>r.stage==='三关').date;
    const offset=n=>new Date(Date.parse(monday)+86400000*n).toISOString().slice(0,10);
    await nav('assessment');
    const conflict='测评版本冲突，请刷新后重试。';
    const gate=at('[data-gate="4"][data-id="A101"]');
    const held=page.waitForRequest(req=>req.method()==='PATCH'&&req.url().includes('/api/records/'));
    const release=Promise.withResolvers();
    await page.route('**/api/records/*',async route=>{
      await release.promise;
      await route.fulfill({status:409,json:{error:conflict}});
    },{times:1});
    await gate.click();
    await at('dialog button[value="合格"]').click();
    await held;
    await page.keyboard.press('Escape');
    await at('dialog').waitFor({state:'detached'});
    release.resolve();
    await at('#feedback.visible').waitFor();
    assert.match(await at('#feedback').innerText(),/测评版本冲突/);
    assert.doesNotMatch(await at('#feedback').innerText(),/已保存/);
    assert.equal(await gate.innerText(),'—');
    console.log('✓ 保存过程中按 Esc，延迟的 409 仍显示失败原因');

    await at('[data-la="prev"]').click();
    await at('[data-la="class"][data-value="class-b"]').click();
    await at('[data-la="collect-assessment"]').click();
    assert.equal(await at('[name="classId"]').inputValue(),'class-b');
    assert.equal(await at('[name="date"]').inputValue(),offset(-7));
    assert.equal(await at('[name="date"]').isVisible(),true);
    assert.match(await at('[data-form]').innerText(),new RegExp(offset(-7)+' 至 '+offset(-1)));
    assert.match(await at('[data-destination]').innerText(),/高一物理 B 班/);
    await at('[name="date"]').fill(monday);
    assert.equal(await at('[name="date"]').evaluate(el=>el.validity.rangeOverflow),true);
    await at('[name="date"]').fill(offset(-7));
    const png=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]),'base64');
    const image=name=>({name:name+'.png',mimeType:'image/png',buffer:png});
    const upload=async(files,summary)=>{
      await at('[data-files]').setInputFiles(files);
      await page.waitForFunction(text=>document.querySelector('[data-summary]')?.innerText===text&&
        !document.querySelector('[data-la="clear"]').disabled,summary);
    };
    await upload([image('B201_安澜'),image('A101_小禾')],'已归档 1 张 · 仅预览 1 张');
    assert.deepEqual(await at('[name=assign] option').evaluateAll(opts=>opts.map(o=>o.value).filter(Boolean).sort()),
      initial.students.filter(s=>s.classId==='class-b').map(s=>s.id).sort());
    const originals=(await state()).records.filter(r=>r.type==='assessment'&&r.fileId);
    assert.deepEqual(originals.map(r=>[r.studentId,r.date]),[['B201',offset(-7)]]);
    assert.equal(await at('[data-recent] .ly-record-line strong').innerText(),'安澜');
    await at('[name="classId"]').selectOption('class-a');
    assert.equal(await at('[data-recent] .ly-record-line').count(),0);
    await at('[name="classId"]').selectOption('class-b');
    await at('[data-la="all-boards"]').click();
    assert.equal(await at('[data-la="class"][aria-pressed="true"]').getAttribute('data-value'),'class-b');
    assert.equal(await at('[name="anchor"]').inputValue(),offset(-7));
    console.log('✓ 上周 B 班归档到该周，A 班只预览，手动名单仅列 B 班');

    await nav('home');
    for (const [label,outcome,expected] of [['测评未登记','未登记',4],['三关尚未全部通过','未过三关',3]]) {
      const link=progress(label);
      assert.equal(await link.locator('b').innerText(),expected+' 人');
      await link.click();
      assert.equal(await at('[name="anchor"]').inputValue(),monday);
      assert.equal(await at('[name="outcome"]').inputValue(),outcome);
      assert.equal(await at('[data-grades] tbody tr').count(),expected);
      await at('[name="outcome"]').selectOption('');
      assert.equal(await at('[data-grades] tbody tr').count(),10);
      await nav('home');
    }
    const review=progress('小黑板尚未讲评');
    assert.equal(await review.locator('b').innerText(),'0 张');
    await review.click();
    assert.equal(await at('[data-ly-count]').innerText(),'0 条');
    await at('[data-la="clear-review"]').click();
    assert.equal(await at('[data-ly-count]').innerText(),(await state()).records.length+' 条');
    console.log('✓ 首页三项进度与目标人数和张数相同，含空列表和取消筛选');

    await nav('boards');
    await upload([image('A101_小禾'),image('B201_安澜')],'已归档 2 张');
    await at('[data-la="clear"]').click();
    await at('.ly-batch-meta summary').click();
    await at('[name="date"]').fill(offset(-7));
    await at('[name="question"]').fill('2');
    await upload(image('B201_安澜'),'已归档 1 张');
    await nav('home');
    assert.equal(await review.locator('b').innerText(),'2 张');
    await at('#class-filter').selectOption('class-b');
    assert.equal(await review.locator('b').innerText(),'1 张');
    await review.click();
    assert.equal(await at('[data-ly-count]').innerText(),'1 条');
    assert.equal(await at('[data-list] .ly-record-line strong').innerText(),'安澜');
    await at('[name="type"]').selectOption('assessment');
    assert.equal(await at('[data-review]').count(),0);
    await nav('home');
    await progress('测评未登记').click();
    assert.deepEqual(await at('[data-grades] .ly-name').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),['B206']);
    await at('[data-id="B206"][data-gate="0"]').click();
    await at('dialog button[value="合格"]').click();
    await at('[data-grades] .ly-empty').waitFor();
    await nav('home');
    assert.equal(await progress('测评未登记').locator('b').innerText(),'0 人');
    console.log('✓ B 班已排除上周及其他班级的未讲评记录，登记成功后人数同步更新');

    const keys=[];
    await page.route('**/api/todos',route=>{
      keys.push(route.request().headers()['idempotency-key']);
      if(keys.length<=3)return route.fulfill({status:409,json:{error:'请重试 '+keys.length}});
      return route.continue();
    });
    const todo=at('#quick-todo [name="text"]');
    const submit=at('#quick-todo button[type="submit"]');
    await todo.fill('检查归档');
    for(let i=1;i<=3;i++){
      if(i===3)await todo.fill('复查作答');
      await submit.click();
      await at('#feedback').getByText('请重试 '+i).waitFor();
    }
    await at('#quick-todo [name="due"]').fill(offset(7));
    await submit.click();
    await page.getByText('复查作答',{exact:true}).waitFor();
    assert.equal(await todo.inputValue(),'');
    assert.ok(keys[0]);
    assert.equal(keys[0],keys[1]);assert.notEqual(keys[1],keys[2]);assert.notEqual(keys[2],keys[3]);
    console.log('✓ 快速待办原样重试沿用保存标识，改内容或日期后更新，成功后清空');
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await service.close();
    dir.remove();
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
