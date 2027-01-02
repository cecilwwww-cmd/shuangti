'use strict';

// Requires Playwright plus either its Chromium or ST_BROWSER pointing to a Chromium executable.
// Runs against an isolated demo database, without account credentials or external services.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {crc32,deflateRawSync}=require('node:zlib');
const {start}=require('../server/index.cjs');

const local=path.join(__dirname,'learning-check.local.out');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.ST_BROWSER||(fs.existsSync(edge)?edge:undefined);
const pageSize={width:1440,height:900};

function zip(files) {
  const rows=[],entries=[];
  let offset=0;
  for(const [name,file] of files) {
    const bytes=Buffer.from(name);
    const payload=deflateRawSync(file);
    const item=Buffer.alloc(30+bytes.length);
    item.writeUInt32LE(0x04034b50,0);
    item.writeUInt16LE(20,4); item.writeUInt16LE(0x800,6); item.writeUInt16LE(8,8);
    item.writeUInt32LE(crc32(file),14); item.writeUInt32LE(payload.length,18);
    item.writeUInt32LE(file.length,22); item.writeUInt16LE(bytes.length,26); bytes.copy(item,30);
    const entry=Buffer.alloc(46+bytes.length);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20,4);
    item.copy(entry,6,4,30); entry.writeUInt32LE(offset,42);bytes.copy(entry,46);
    entries.push(entry); rows.push(item,payload);
    offset+=item.length+payload.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length,8); end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(Buffer.concat(entries).length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...rows,...entries,end]);
}

async function main() {
  fs.mkdirSync(local,{recursive:true});
  const dir=fs.mkdtempDisposableSync(path.join(local,'demo-'));
  const temp=dir.path, aiCalls=[];
  const service=await start({port:0,demo:true,host:'127.0.0.1',dataDir:temp,
    analyze:async (record,image)=>{
      aiCalls.push({title:record.title,hasImage:image.startsWith('data:image/png;base64,')});
      return {title:'静摩擦力练习',body:aiCalls.length===1?'先判断相对运动趋势。':'假设表面光滑，找出相对运动趋势。',extra:{topics:['静摩擦力'],parts:[
        {no:'第1问',answer:'沿斜面向上',response:'无',status:'未作答'},
        {no:'第2问',answer:'B',response:'A',status:'错误',reason:'误判方向'}]}};
    }
  });
  const failures=[],requests=[];
  let page,browser;
  async function login(role,term='秋') {
    const p=await browser.newPage({locale:'zh-CN',viewport:pageSize});
    p.setDefaultTimeout(7000);
    p.on('pageerror',e=>{failures.push(e.message);console.error(e.message);});
    p.on('request',req=>{
      const u=new URL(req.url());
      if (u.pathname.startsWith('/api/')) requests.push(req.method()+' '+u.pathname);
    });
    await p.goto(service.url);
    await p.locator('[data-role="'+role+'"]').click();
    await p.locator('[data-demo="0"]').click();
    await p.locator('[data-season="'+term+'"]').click();
    await p.locator('[data-pick]').click();
    await p.locator('.rail-nav').waitFor();
    return p;
  }
  const snap=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:path.join(local,name+'.png'),animations:'disabled'});
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('#page,.ly-page')].filter(el=>el.scrollWidth>el.clientWidth+3).map(el=>el.className+' +'+(el.scrollWidth-el.clientWidth)));
    assert.deepEqual(overflow,[],name+' should fit the content width '+overflow.join(','));
  };
  const at=selector=>page.locator(selector);
  const nav=view=>at('.rail-nav button[data-nav="'+view+'"]').click();
  const student=(id='A101')=>at('.ly-roster [data-student="'+id+'"] .ly-name').click();
  const tab=t=>at('[data-la="profile-tab"][data-value="'+t+'"]').click();
  const waitImage=async selector=>page.waitForFunction(s=>document.querySelector(s)?.naturalWidth>0,selector);
  const summary=async expected=>{
    await page.waitForFunction(text=>document.querySelector('[data-summary]')?.innerText===text &&
      !document.querySelector('[data-la="clear"]')?.disabled,expected);
  };
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--disable-extensions']});
    page=await login('assistant');
    await nav('students');await at('.ly-roster').waitFor();
    assert.equal(await at('.ly-roster tbody tr').count(),10);
    await snap('01-roster');
    await at('.ly-search input').fill('A101');assert.equal(await at('.ly-roster tbody tr').count(),1);
    await student();await at('[data-la="lens"]').first().waitFor();
    await snap('02-overview');
    for(const k of ['change','scene','chapters']) await at('[data-la="lens"][data-value="'+k+'"]').click();
    await at('[data-chapter="4"]').first().click();await snap('03-chapters');
    await at('[data-cross="高一"][data-chapter="1"]').first().click();
    assert.match(await at('[data-tab-body]').innerText(),/P91/);
    await tab('boards');
    await waitImage('.ly-picture img');await snap('04-board');
    await at('.ly-picture').first().click();
    await waitImage('.ly-photo-screen img');await page.keyboard.press('Escape');
    await at('[data-la="edit"][data-id="board-A101"]').click();
    await at('.ly-editor [name="answer"]').first().fill('方向与趋势相反，$\\theta$');
    await at('.ly-editor [name="reason"]').first().fill('保留试做步骤，检查 $f=\\mu N$。');
    await at('.ly-editor [type="submit"]').click();
    await at('.ly-editor').waitFor({state:'detached'});
    await at('.ly-gallery .katex').first().waitFor();
    await at('[data-la="open"][data-id="board-A101"]').click();
    await waitImage('dialog .ly-picture img');
    await at('dialog [data-history] summary').click();await at('dialog [data-history] section').first().waitFor();
    await page.keyboard.press('Escape');
    await tab('errors');await at('.ly-error').first().waitFor();
    for(const k of ['qa','topics','family','assessment','records']) {
      await tab(k);await at('[data-tab-body] h2').first().waitFor();
    }
    console.log('学生列表、八页档案、双提章节、原图、修订历史和公式通过');
    await nav('qa');await at('[data-clip]').waitFor();await snap('05-qa');
    await at('[name="studentId"]').selectOption('A101');
    const png=Buffer.from(await page.evaluate(()=>{
      const c=document.createElement('canvas');c.width=430;c.height=100;
      const g=c.getContext('2d');g.fillStyle='#eef5ff';g.fillRect(0,0,430,100);g.fillStyle='#153857';
      g.font='20px sans-serif';g.fillText('图 A　怎样判断摩擦力的方向？',25,55);
      return c.toDataURL('image/png').split(',')[1];
    }),'base64');
    await page.evaluate(base64=>{
      const dt=new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(base64),v=>v.charCodeAt(0))],'image.png',{type:'image/png'}));
      document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
    },png.toString('base64'));
    await waitImage('.ly-qa-preview img');
    await at('[name="title"]').fill('企微截图答疑测试');await at('[name="questionText"]').fill('怎样判断摩擦力方向？');
    await at('[name="hint"]').fill('先想象接触面光滑。');
    await at('[data-content] details summary').click();await at('[name="lesson"]').fill('6');
    await at('.ly form [type="submit"]').click();await at('.ly-history').waitFor();
    assert.match(await at('.ly-history').innerText(),/企微截图答疑测试/);
    await waitImage('.ly-history .ly-picture img');await snap('06-qa-profile');
    console.log('企微截图粘贴、答疑归档及个人档案复查通过');
    await nav('boards');await at('[data-drop]').waitFor();await snap('07-collect');
    const folder=path.join(temp,'第16讲 课中2');
    fs.mkdirSync(folder);
    const names=['1_小禾.png','2_沐川.png','3_予安.png'];
    for(const name of names) fs.writeFileSync(path.join(folder,name),png);
    await at('[data-directory]').setInputFiles(folder);
    await summary('已归档 2 张 · 仅预览 1 张');
    assert.equal(await at('select[name="assign"] option[value="A103"]').count(),0);
    await at('[data-la="clear"]').click();
    const buffer=zip(names.map(name=>['第16讲 课中2/'+name,png]));
    await at('[data-files]').setInputFiles({name:'classin.zip',mimeType:'application/zip',buffer});
    await summary('已归档 0 张 · 已跳过重复 2 张 · 仅预览 1 张');
    await snap('08-zip');
    await at('.ly-upload-row select[name="assign"]').selectOption('A105');
    await at('[data-la="assign"]').click();
    await summary('已归档 1 张 · 已跳过重复 2 张');
    await at('[data-la="clear"]').click();
    await at('[data-la="batch"][data-value="期末测评"]').click();
    await page.evaluate(base64=>{
      const dt=new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(base64),v=>v.charCodeAt(0))],'A101_小禾.png',{type:'image/png'}));
      document.querySelector('[data-drop]').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
    },png.toString('base64'));
    await summary('已归档 1 张');
    await at('[data-output] [data-la="open"]').click();
    assert.match(await at('dialog').innerText(),/期末测评/);await page.keyboard.press('Escape');
    console.log('ClassIn 文件夹、ZIP、手动选择、范围外预览、去重与测评图片拖放通过');
    await nav('assessment');
    const gate=at('[data-gate="4"][data-id="A101"]');
    await gate.click();
    await at('dialog button[value="合格"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-gate="4"][data-id="A101"]')?.innerText.includes('合格'));
    await snap('09-gates');
    await nav('records');await at('[name="student"]').selectOption('A101');
    assert.match(await at('[data-list]').innerText(),/企微截图答疑测试/);
    await nav('students');await student();
    await page.evaluate(()=>document.documentElement.dataset.theme='linen');
    await page.setViewportSize({width:1280,height:720});await snap('10-linen');
    await page.setViewportSize({width:400,height:820});await snap('11-small-overview');
    await tab('boards');await snap('12-small-board');
    await page.setViewportSize(pageSize);
    const assistant=page;
    page=await login('lead');
    const readOnly=async()=>assert.equal(await at('.ly [data-la="edit"],.ly [data-la="ask"],.ly [data-la="collect"],.ly [data-la="legacy"],.ly [data-la="gates"],.ly [data-la="score"],.ly [data-gate],.ly input[type=file],.ly form').count(),0);
    await nav('boards');await at('[data-la="open"][data-id="board-A101"]').click();
    await waitImage('dialog .ly-picture img');
    assert.match(await at('dialog').innerText(),/方向符号 · 错误/);
    await at('dialog [data-history] summary').click();await at('dialog [data-history] section').first().waitFor();
    assert.match(await at('dialog [data-history]').innerText(),/过程建模 · 正确/);
    await readOnly();await page.keyboard.press('Escape');
    await nav('qa');await at('[data-recent]').waitFor();
    assert.match(await at('[data-recent]').innerText(),/企微截图答疑测试/);
    await readOnly();
    await nav('assessment');await at('[data-grades] table').waitFor();
    assert.match(await at('[data-grades] tr').filter({hasText:'A101'}).innerText(),/合格/);
    await readOnly();
    await nav('records');await at('[name="type"]').selectOption('note');
    await at('[name="type"]').selectOption('homework');await readOnly();
    await nav('students');await student();
    // 用两次独立登录核对八页档案，排除编辑和发任务按钮，保留原图、原记录和各项文字。
    const visibleFields=p=>p.locator('[data-tab-body]').evaluate(node=>{
      const copy=node.cloneNode(true);
      for(const button of copy.querySelectorAll('[data-la="edit"],[data-la="ask"],[data-la="collect"],[data-la="task"],[data-la="gates"]')) button.remove();
      return {text:copy.textContent.replace(/\s+/g,''),
        images:[...copy.querySelectorAll('img')].map(img=>new URL(img.src).pathname),
        records:[...copy.querySelectorAll('[data-la="open"]')].map(el=>el.dataset.id)};
    });
    for(const k of ['overview','boards','errors','qa','topics','family','assessment','records']) {
      await Promise.all([tab(k),assistant.locator('[data-la="profile-tab"][data-value="'+k+'"]').click()]);
      assert.deepEqual(await visibleFields(page),await visibleFields(assistant),k);
      await readOnly();
      if(k==='overview'){
        await Promise.all([page,assistant].map(p=>p.locator('[data-la="lens"][data-value="chapters"]').click()));
        assert.deepEqual(await visibleFields(page),await visibleFields(assistant),'章节');
      }
    }
    await assistant.locator('[data-la="profile-tab"][data-value="boards"]').click();
    await tab('qa');await at('.ly-history').waitFor();
    assert.match(await at('.ly-history').innerText(),/企微截图答疑测试/);
    assert.equal(await at('.ly [data-la="edit"],.ly [data-la="ask"],.ly [data-la="collect"]').count(),0);
    assert.ok(await at('.ly [data-la="task"]').count());await snap('13-lead');
    await tab('boards');
    await assistant.locator('[data-la="edit"][data-id="board-A101"]').click();
    await assistant.locator('.ly-editor [name="body"]').fill('联席修订后，主讲自动收到。');
    await assistant.locator('.ly-editor [type="submit"]').click();
    await at('.ly-gallery').getByText('联席修订后，主讲自动收到。').waitFor();
    assert.equal(await at('.ly [data-la="edit"]').count(),0);
    console.log('周测、筛选、双色外观、主讲只读及跨会话实时更新通过');
    page=await login('assistant','春');await nav('students');await student('old-A101');
    await tab('qa');await at('.ly-history').waitFor();
    assert.doesNotMatch(await at('.ly-history').innerText(),/企微截图答疑测试/);
    assert.equal(await at('.ly [data-la="edit"],.ly [data-la="ask"],.ly [data-la="collect"]').count(),0);
    assert.ok(!requests.some(x=>x.includes('/api/analyze')));
    assert.equal(aiCalls.length,0);
    console.log('历史学期隔离、归档只读、未授权不向 AI 发送通过');
    page=assistant;
    await nav('boards');
    await at('[name="autoAi"]').check();
    const example={name:'第17讲_课中1_A101_小禾.png',mimeType:'image/png',buffer:png};
    await at('[data-files]').setInputFiles(example);
    await summary('已归档 1 张');
    assert.equal(aiCalls.length,1);assert.equal(aiCalls[0].hasImage,true);
    await at('[data-output] [data-la="open"]').click();
    await at('dialog').getByText('AI 初稿').waitFor();
    assert.equal(await at('dialog .ly-answer').count(),2);
    assert.match(await at('dialog').innerText(),/未作答/);
    await at('dialog [data-la="edit"]').click();
    await at('.ly-editor [data-la="analyze"]').click();
    await at('.ly-editor [data-la="accept-ai"]').click();
    await at('.ly-editor [name="reason"]').last().fill('老师补充说明');
    await at('.ly-editor [type="submit"]').click();
    await at('.ly-editor').waitFor({state:'detached'});
    await nav('students');await student();await tab('errors');
    await at('.ly-error').getByText('老师补充说明').waitFor();
    assert.equal(await at('.ly-error').filter({hasText:'老师补充说明'}).locator('.ly-answer').count(),2);
    assert.equal(aiCalls.length,2);
    assert.deepEqual(failures,[]);
    console.log('仅本地模拟 AI 回调，初稿归档、重新分析、教师修改、同题多问与未作答归错题通过');
  } catch(error) {
    if(page) {
      console.error((await page.locator('body').innerText()).slice(-650));
      await page.screenshot({path:path.join(local,'failure.png')});
    }
    throw error;
  } finally {
    await browser?.close();
    await service.close();
    dir.remove();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
