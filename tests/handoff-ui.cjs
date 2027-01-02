
'use strict';
// Playwright + Edge/Chromium. 仅操作隔离的本机演示服务，包含 1,000 条虚构文字和一张原图。
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {start}=require('../server/index.cjs');

const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const course={year:2028,season:'秋',phase:'正式',subject:'高中物理'};
async function fixture(service,folder) {
  const cfg=await (await fetch(service.url+'/api/config')).json();
  const headers={'Content-Type':'application/json','X-Role':'admin'};
  async function post(name,data) {
    const res=await fetch(service.url+'/api/'+name,{method:'POST',headers,body:JSON.stringify(data)});
    if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
    const value=await res.json();
    assert.equal(res.status,200,name+' '+(value.error||''));
    return value;
  }
  await post('login',cfg.accounts.find(a=>a.role==='admin'));
  const owner=cfg.accounts.find(a=>a.role==='leader');
  const {term:{id:termId}}=await post('terms',course);
  const {class:room}=await post('classes',{termId,name:'高一示例班',leadId:'zhou'});
  const {students}=await post('students/batch',{termId,students:Array.from({length:25},(_,i)=>({
    classId:room.id,name:'示例学生'+String(i+1).padStart(2,'0'),code:'X'+(i+101),assistantId:i%2?'gu':'lu'
  }))});
  const pack={format:'shuangti-legacy-v1',institutionalHandoff:true,ownerName:owner.name,
    ownerUsername:owner.username,term:course,students:students.map((s,i)=>({
      name:s.name,code:s.code,className:room.name,targetUsername:s.assistantId,
      records:Array.from({length:40},(_,n)=>({type:'qa',sourceId:'qa-'+i+'-'+n,date:'2028-09-07',title:'浮力练习 '+n,body:'分析物体受到的力。'}))
    }))};
  pack.students[0].records.unshift({type:'board',sourceId:'original-picture',title:'受力分析',date:'2028-09-08',
    image:'images/示例.png',stage:'课中1',lesson:'1',body:'注意浮力的方向。'});
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(pack));
  fs.writeFileSync(path.join(folder,'images','示例.png'),pixel);
  return {termId,students,owner};
}
async function main() {
  const parent=fs.realpathSync(os.tmpdir()),temp=fs.mkdtempDisposableSync(path.join(parent,'shuangti-handoff-ui-'));
  let service,browser;
  try {
    service=await start({port:0,host:'127.0.0.1',demo:true,publicURL:'',dataDir:temp.path});
    const folder=path.join(temp.path,'虚构历史交接');
    const {termId,students,owner}=await fixture(service,folder);
    const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser=await chromium.launch({headless:true,
      executablePath:process.env.ST_BROWSER || (fs.existsSync(edge)?edge:undefined),
      args:['--disable-background-networking','--disable-extensions']});
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1350,height:840}});
    page.setDefaultTimeout(20000);
    const errors=[],writes=[],reads=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==new URL(service.url).origin)return route.abort();
      if(req.method()==='POST' && url.pathname!=='/api/login') {
        const payload=req.postDataJSON();
        writes.push({route:url.pathname,count:payload.records?.length || 1,term:payload.term,termId:payload.termId});
      }
      if(req.method()==='GET' && url.pathname==='/api/state')reads.push(url.searchParams);
      await route.continue();
    });
    await page.goto(service.url+'/admin/');
    await page.locator('[data-demo="0"]').click();
    await page.locator('.rail-nav [data-nav=roster]').click();
    const open=page.locator('#page [data-ad=handoff]');
    await open.click();
    reads.length=0;
    const panel=page.locator('dialog.ad-handoff'),action=k=>panel.locator('[data-handoff="'+k+'"]');
    await panel.locator('[data-handoff-folder]').setInputFiles(folder);
    const status=panel.locator('[data-handoff-counts]');
    await status.filter({hasText:'待交接 1001'}).waitFor();
    assert.match(await panel.innerText(),/2028 年秋 · 正式/);
    await panel.locator('summary').first().click();
    await panel.locator('[data-handoff-record="0"]').click();
    await page.waitForFunction(()=>document.querySelector('.ad-ho-preview img')?.naturalWidth===1);
    await page.getByRole('button',{name:'返回核对'}).click();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await panel.locator('.sheet-body').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    if(process.env.ST_LEGACY_SHOTS)await page.screenshot({path:path.join(process.env.ST_LEGACY_SHOTS,'handoff-preview.png')});
    await page.setViewportSize({width:1350,height:840});
    await action('review').click();
    assert.ok(await action('submit').isDisabled());
    await panel.locator('[data-handoff-confirm]').check();
    assert.equal(writes.length,0);
    await action('submit').click();
    await status.filter({hasText:'已交接 1001'}).waitFor({timeout:90000});
    assert.equal(writes[0].route,'/api/backups');
    assert.equal(writes.length,27);
    assert.ok(writes.slice(1).every(w=>w.route==='/api/records/handoff' && w.termId===termId && w.term.phase==='正式' && w.count<=40));
    assert.equal(writes.slice(1).reduce((n,w)=>n+w.count,0),1001);
    const full=reads.filter(q=>q.get('compact')!=='1').length;
    assert.equal(full,1,'整个交接过程只在预览时下载一次完整档案');
    assert.equal(reads.filter(q=>q.get('compact')==='1' && !q.has('knownVersion')).length,2);
    const live=reads.length-full-2;
    await panel.locator('footer [data-dismiss]').click();
    // 从当前正式学期直接进入学生档案，查看的是服务器保存的图片，不能复用本地的预览地址。
    const first=students[0];
    await page.locator('[data-ad=profile][data-key="'+first.id+'"]').click();
    await page.locator('[data-la=profile-tab][data-value=boards]').click();
    await page.locator('.ly-gallery .ly-picture').first().click();
    await page.waitForFunction(()=>document.querySelector('.ly-photo-screen img')?.naturalWidth===1);
    const url=await page.locator('.ly-photo-screen img').getAttribute('src');
    assert.match(url,/^\/api\/files\/[\w-]+\?role=admin$/);
    const image=await page.request.get(service.url+url);
    assert.deepEqual(await image.body(),pixel);
    const state=await (await page.request.get(service.url+'/api/state?termId='+termId,{headers:{'X-Role':'admin'}})).json();
    assert.equal(state.records.length,1001);
    assert.ok(state.records.every(r=>r.authorId===owner.username));
    assert.ok(state.students.every(s=>s.assistantId===students.find(st=>st.id===s.id).assistantId && s.epoch===1));
    assert.deepEqual(errors,[]);
    console.log('主控交接 1001 条通过，26 批，全量 '+full+' 次，精简核对 2 次，额外实时精简同步 '+live+' 次。管理员原图字节一致。');
  } finally {
    await browser?.close();
    await service?.close();
    assert.equal(path.dirname(fs.realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-handoff-ui-[\w-]+$/);
    temp.remove();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
