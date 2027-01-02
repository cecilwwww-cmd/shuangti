
'use strict';
// 在临时空库中走完主控台建档、组长导入全过程。仅访问本机，不使用现有账号或笔记。
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {start}=require('../server/index.cjs');

async function main() {
  const parent=fs.realpathSync(os.tmpdir()),temp=fs.mkdtempDisposableSync(path.join(parent,'shuangti-legacy-setup-ui-'));
  let service,browser;
  try {
    const sample={format:'shuangti-legacy-v1',privateOnly:true,ownerName:'示例组长',
      term:{year:2026,season:'秋',subject:'高中物理',phase:'正式'},
      students:[{name:'星禾',className:'高二晨光',legacyStudentId:'student-'+'b'.repeat(24),
        records:[{sourceId:'sample',type:'note',date:'2026-09-14',stage:'出勤',title:'课堂笔记',body:'本周出勤'}]}]};
    const folder=path.join(temp.path,'示例迁移包');
    fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(sample));
    service=await start({port:0,host:'127.0.0.1',demo:false,publicURL:'',dataDir:temp.path});
    const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser=await chromium.launch({headless:true,executablePath:process.env.ST_BROWSER || (fs.existsSync(edge)?edge:undefined),
      args:['--disable-background-networking','--disable-extensions']});
    const errors=[],writes=[];
    async function newPage() {
      const p=await browser.newPage({locale:'zh-CN',viewport:{width:1310,height:840}});
      p.setDefaultTimeout(16000);
      p.on('pageerror',error=>errors.push(error.message));
      await p.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==new URL(service.url).origin)return route.abort();
        if(req.method()==='POST' && !['/api/login','/api/activate'].includes(url.pathname))writes.push(url.pathname);
        // 模拟建班时的网络延迟，让空库切换到正式学期的实时更新先到达。
        if(url.pathname==='/api/classes')await new Promise(resolve=>setTimeout(resolve,450));
        await route.continue();
      });
      return p;
    }
    const page=await newPage(),password=randomUUID();
    await page.goto(service.url+'/admin/#activate='+service.initialInvite.code);
    await page.locator('[name=password]').fill(password);
    await page.locator('[name=again]').fill(password);
    await page.locator('.login-submit').click();
    await page.locator('[data-ad=legacy-setup]').first().waitFor();
    const add=await page.request.post(service.url+'/api/users',{headers:{'X-Role':'admin'},data:{
      username:'sample.group',name:sample.ownerName,role:'leader'}});
    assert.equal(add.status(),200);
    const teacher=await newPage(),invitation=await add.json(),teacherPassword=randomUUID();
    const activate=await teacher.request.post(service.url+'/api/activate',{headers:{'X-Role':'leader'},data:{
      role:'leader',username:invitation.user.username,code:invitation.code,password:teacherPassword}});
    assert.equal(activate.status(),200);
    const open=async()=>{
      await page.locator('#page [data-ad=legacy-setup]').first().click();
      await page.locator('[data-setup-folder]').setInputFiles(folder);
      await page.locator('[data-legacy-leader]').waitFor();
    };
    await open();
    assert.equal(await page.locator('[data-legacy-leader]').inputValue(),invitation.user.id);
    const setup=page.locator('dialog.ad-legacy'),commit=setup.locator('[data-setup-commit]');
    await setup.locator('summary').first().click();
    assert.ok(await commit.isDisabled());
    assert.doesNotMatch(await setup.innerText(),/本周出勤|课堂笔记/);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await setup.locator('.sheet-body').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    if(process.env.ST_LEGACY_SHOTS)await page.screenshot({path:path.join(process.env.ST_LEGACY_SHOTS,'legacy-setup.png')});
    await setup.locator('[data-legacy-ack]').check();
    assert.deepEqual(writes,[]);
    await commit.click();
    await page.getByText('名单已准备好',{exact:true}).waitFor();
    assert.deepEqual(writes,['/api/backups','/api/terms','/api/classes','/api/students/batch']);
    await page.locator('dialog[open] footer [data-dismiss]').click();
    await page.setViewportSize({width:1310,height:840});
    await page.locator('.rail-nav [data-nav=roster]').click();
    await open();
    await setup.getByText(/新增 0 人/).waitFor();
    assert.equal(await commit.count(),0);
    assert.equal(writes.length,4);
    // 用隔离的组长会话打开同一份迁移包，核对原始日期和类型，不再建班。
    await teacher.goto(service.url);
    await teacher.locator('[data-role=leader]').click();
    await teacher.locator('[name=username]').fill(invitation.user.username);
    await teacher.locator('[name=password]').fill(teacherPassword);
    await teacher.locator('.login-submit').click();
    await teacher.locator('[data-season="秋"]').click();
    await teacher.locator('[data-pick]').click();
    await teacher.locator('.rail-nav [data-nav=students]').click();
    await teacher.locator('[data-la=legacy]').click();
    await teacher.locator('[data-legacy-folder]').setInputFiles(folder);
    await teacher.locator('[data-la=legacy-review]').click();
    await teacher.locator('[data-consent]').check();
    if(process.env.ST_LEGACY_SHOTS)await teacher.screenshot({path:path.join(process.env.ST_LEGACY_SHOTS,'legacy-teacher.png')});
    await teacher.locator('[data-la=legacy-write]').click();
    await teacher.locator('[data-legacy-counts]').filter({hasText:'已写入 1'}).waitFor();
    const response=await teacher.request.get(service.url+'/api/state',{headers:{'X-Role':'leader'}});
    const {classes,students,records}=await response.json();
    assert.ok(classes.every(c=>!c.leadId && !c.secondaryLeadId));
    assert.equal(students.length,1);assert.equal(records.length,1);
    assert.equal(records[0].body,'本周出勤');assert.equal(records[0].authorId,invitation.user.id);
    assert.deepEqual(writes,['/api/backups','/api/terms','/api/classes','/api/students/batch','/api/records']);
    assert.deepEqual(errors,[]);
    console.log('主控建班与组长导入测试通过，覆盖空库、备份顺序、分工复查、手机宽度与重复选包。');
  } finally {
    await browser?.close();
    await service?.close();
    assert.equal(path.dirname(fs.realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-legacy-setup-ui-[\w-]+$/);
    temp.remove();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
