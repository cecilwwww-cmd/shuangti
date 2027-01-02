
'use strict';
// node tests/legacy-ui.cjs  (Playwright + Chromium/Edge). 只启动隔离的本机演示服务。
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const {start}=require('../server/index.cjs');

const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const sha=createHash('sha256').update(pixel).digest('hex');
const sample={
  format:'shuangti-legacy-v1',ownerUsername:'lu',term:{year:2026,season:'秋',subject:'高中物理'},
  students:[
    {name:'小禾',code:'A101',records:[
      {sourceId:'demo-picture',type:'board',date:'2026-09-07',lesson:'4',stage:'课中1',question:'2',
        image:'images/原图.png',imageSha256:sha,title:'浮力题',body:'先标出重力方向。'},
      {sourceId:'demo-message',type:'qa',date:'2026-09-07',title:'<img src=x onerror=alert(1)>',extra:{questionText:'为什么浮着？'}},
      {sourceId:'demo-attendance',type:'note',stage:'出勤',date:'2026-09-07',title:'课堂出勤',body:'已出勤'}
    ]},
    {name:'沐川',records:[{sourceId:'skipped',type:'qa',date:'2026-09-07',title:'选择跳过'}]},
    {name:'小满',records:[{sourceId:'missing-file',type:'board',date:'2026-09-07',title:'缺图',image:'images/no.png'}]},
    {name:'未分配示例',grade:'高一',className:'高一乙班',records:[
      {sourceId:'elsewhere',type:'note',date:'2026-09-07',title:'私人信息',body:'不能出现在建档表'}]}
  ]
};

async function main() {
  const parent=fs.realpathSync(os.tmpdir()),temp=fs.mkdtempDisposableSync(path.join(parent,'shuangti-legacy-ui-'));
  let service,browser,unblock;
  try {
    const folder=path.join(temp.path,'演示迁移包');
    fs.mkdirSync(path.join(folder,'images'),{recursive:true});
    fs.writeFileSync(path.join(folder,'images','原图.png'),pixel);
    const manifest=path.join(folder,'manifest.json');
    fs.writeFileSync(manifest,JSON.stringify({...sample,ownerUsername:'wrong'}));
    service=await start({port:0,host:'127.0.0.1',publicURL:'',demo:true,dataDir:temp.path});
    const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    const executablePath=process.env.ST_BROWSER || (fs.existsSync(edge)?edge:undefined);
    browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking','--disable-extensions']});
    const errors=[],posts=[];
    let first;
    const firstRequest=new Promise(resolve=>first=resolve);
    const released=new Promise(resolve=>unblock=resolve);
    async function login(role) {
      const page=await browser.newPage({locale:'zh-CN',viewport:{width:1230,height:810}});
      page.setDefaultTimeout(12000);
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==new URL(service.url).origin)return route.abort();
        if(req.method()==='POST' && url.pathname!=='/api/login') {
          posts.push({path:url.pathname,body:req.postDataJSON()});
          if(posts.length===1){first();await released;}
        }
        await route.continue();
      });
      await page.goto(service.url);
      await page.locator('[data-role="'+role+'"]').click();
      await page.locator('[data-demo="0"]').click();
      await page.locator('[data-season="秋"]').click();
      await page.locator('[data-pick]').click();
      await page.locator('.rail-nav button[data-nav="students"]').click();
      await page.locator('.ly-roster').waitFor();
      return page;
    }
    const page=await login('assistant');
    const open=()=>page.locator('[data-la="legacy"]').click();
    const panel=page.locator('dialog.ly-legacy');
    const action=name=>panel.locator('[data-la="legacy-'+name+'"]');
    const folderInput=panel.locator('[data-legacy-folder]');
    const summary=panel.locator('[data-legacy-counts]');
    const fits=async()=>assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'导入向导超出页面宽度');
    const setFolder=()=>folderInput.setInputFiles(folder);
    const waitCount=text=>summary.filter({hasText:text}).waitFor();
    const confirm=async()=>{
      await action('review').click();
      assert.ok(await action('write').isDisabled());
      await panel.locator('[data-consent]').check();
      await action('write').click();
    };
    await open();await setFolder();
    await panel.locator('[role=alert]').filter({hasText:'账号不一致'}).waitFor();
    assert.equal(await action('write').count(),0);
    fs.writeFileSync(manifest,JSON.stringify(sample));
    await setFolder();await waitCount('待导入 4');
    await fits();
    await page.setViewportSize({width:390,height:844});
    await fits();
    await panel.locator('[data-preview="0"]').click();
    await page.waitForFunction(()=>document.querySelector('.legacy-records img')?.naturalWidth===1);
    assert.equal(await panel.locator('.legacy-records img').count(),1);
    assert.match(await panel.innerText(),/为什么浮着/);
    await action('back').click();
    const [download]=await Promise.all([page.waitForEvent('download'),action('csv').click()]);
    const csv=fs.readFileSync(await download.path(),'utf8');
    assert.match(csv,/未分配示例/);assert.doesNotMatch(csv,/私人信息|不能出现在建档表|小禾/);
    await panel.locator('[data-match="1"]').selectOption('');
    await waitCount('待导入 3');
    assert.equal(posts.length,0);
    await confirm();
    await Promise.race([firstRequest,action('pause').waitFor({state:'detached'}).then(()=>{throw new Error('首条未开始');})]);
    await action('pause').click();unblock();
    await waitCount('已写入 1');
    assert.equal(posts.length,1);
    await action('refresh').click();await waitCount('待导入 2');
    await confirm();await waitCount('已写入 2');
    assert.deepEqual(posts.map(x=>x.path),['/api/records','/api/records','/api/records']);
    assert.ok(posts.every(x=>x.body.studentId==='A101'));
    assert.equal(posts[0].body.image,'data:image/png;base64,'+pixel.toString('base64'));
    await panel.locator('.ly-modal-foot [data-la="close"]').click();
    await panel.waitFor({state:'detached'});
    const result=await page.request.get(service.url+'/api/state?termId=autumn',{headers:{'X-Role':'assistant'}});
    const saved=(await result.json()).records.filter(r=>r.extra.legacySourceId);
    assert.equal(saved.length,3);
    const image=saved.find(r=>r.fileId);
    const bytes=await page.request.get(service.url+'/api/files/'+image.fileId+'?role=assistant');
    assert.deepEqual(await bytes.body(),pixel);
    await page.setViewportSize({width:1230,height:810});
    await page.reload();
    await page.locator('.rail-nav button[data-nav="students"]').click();
    await open();await setFolder();await waitCount('已存在 3');
    await panel.locator('[data-match="1"]').selectOption('');
    assert.equal(await action('review').count(),0);
    assert.equal(posts.length,3);
    const lead=await login('lead');
    assert.equal(await lead.locator('[data-la="legacy"]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('旧档案浏览器测试通过，覆盖账号预检、手机预览、原图、只导出名单、暂停、续传、查重和主讲只读。');
  } finally {
    unblock?.();
    await browser?.close();
    await service?.close();
    assert.equal(path.dirname(fs.realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-legacy-ui-[\w-]+$/);
    temp.remove();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
