// 本地虚构课堂，所有资源由 Playwright 在内存中应答，不访问机构服务。
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.ST_BROWSER||(existsSync(edge)?edge:undefined);
const browser=await chromium.launch({executablePath,headless:true});
try {
  const page=await browser.newPage({viewport:{width:1160,height:820}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if(origin==='https://attendance.invalid' && pathname==='/') return route.fulfill({contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html lang="zh-CN" data-theme="linen"><meta charset="utf-8">'+
      '<link rel="stylesheet" href="/shell.css"><link rel="stylesheet" href="/learning/index.css">'+
      '<link rel="stylesheet" href="/night.css"><div id="mount" style="padding:16px"></div></html>'});
    if(origin==='https://attendance.invalid' && /^\/(?:learning\/)?[a-z-]+\.(?:css|js)$/.test(pathname)) {
      return route.fulfill({contentType:pathname.endsWith('.css')?'text/css':'text/javascript',
        body:readFileSync(new URL('../public'+pathname,import.meta.url))});
    }
    errors.push(pathname);
    return route.abort();
  });
  await page.goto('https://attendance.invalid/');
  await page.evaluate(async()=>{
    const {renderLearning}=await import('/learning/index.js');
    const classes=[{id:'one',name:'虚构甲班',leadId:'lead',secondaryLeadId:'mine'},{id:'two',name:'虚构乙班',leadId:'otherLead'}];
    const students=['青禾','小沐','子砚','清予'].map((name,i)=>({
      id:'s'+i,name,code:'A00'+i,classId:i<3?'one':'two',assistantId:i===2?'other':'mine',active:true
    }));
    const score=(studentId,id='g'+studentId)=>({id,studentId,type:'assessment',stage:'三关',date:'2026-12-28',title:'期末测评',extra:{
      origin:'旧档案',week:'第二周',weekStart:'2026-12-28',
      gateDates:['2026-12-28','2026-12-30','2026-12-31','2027-01-02','2027-01-02','2027-01-03','2027-01-04'],
      gateTimes:Array(7).fill('20:00–20:30'),
      gates:['合格','','不合格','','','',''],attendance:['到场','未参加','到场','待核','未标记','待核','到场'],
      gateReview:['合格','未标记','不合格','待核','未标记','待核','待核']
    }});
    const first=score('s0','first');
    first.date=first.extra.weekStart='2026-12-21';first.extra.week='第一周';
    first.extra.gateDates=['2026-12-22','2026-12-23','2026-12-24','2026-12-26','2026-12-26','2026-12-27','2026-12-28'];
    const follow={id:'note',studentId:'s0',type:'family',stage:'沟通与后续',date:'2027-01-06',
      body:'已核对补交安排。请在周五前补上第二关。',extra:{week:'第二周',weekStart:'2026-12-28'}};
    const records=[score('s0'),score('s2'),score('s3'),first,follow,
      {...follow,id:'other-note',studentId:'s2',body:'其他联席名下记录'}];
    let dispose;
    window.show=({role='assistant',archived=false,classId='',view='assessment',params={},empty=false}={})=>{
      dispose?.();
      const state={me:{id:'mine',role},features:{multiLead:true,multiAssistant:true},term:{id:'test',archived},
        students,records:empty?[]:records,classes,users:[]};
      dispose=renderLearning({state,view,params,classId,icon:name=>name==='chevron-left'?'‹':'›',go:(view,params)=>window.show({role,archived,classId,view,params})},
        document.getElementById('mount'));
    };
    window.show();
  });
  const at=selector=>page.locator(selector);
  const nav=mode=>at('[data-la="assessment-view"][data-value="'+mode+'"]').click();
  const fit=async()=>assert.equal(await at('.ly-page').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  assert.equal(await at('[data-gate="0"]').count(),3);
  await nav('attendance');
  assert.equal(await at('.ly-attendance tbody tr').count(),3);
  assert.doesNotMatch(await at('.ly-page').innerText(),/子砚|其他联席名下记录/);
  assert.equal(await at('.ly-attendance thead time').count(),7);
  assert.equal(await at('.ly-attendance thead time').last().getAttribute('datetime'),'2027-01-04');
  assert.match(await at('[data-att-stats]').innerText(),/到场 6 人次/);
  assert.match(await at('[data-att-stats]').innerText(),/未参加 2 人次/);
  assert.equal(await at('[data-la="att-next"]').isDisabled(),true);
  await fit();
  await at('[data-la="att-prev"]').click();
  assert.equal(await at('select[name=attendanceWeek]').inputValue(),'2026-12-21');
  assert.equal(await at('.ly-att-follow').count(),0);
  await at('[data-la="att-next"]').click();
  await at('select[name=group]').selectOption('one');
  assert.equal(await at('.ly-attendance tbody tr').count(),2);
  await at('[name=attendanceRound]').selectOption('1');
  await at('[name=attendanceState]').selectOption('未参加');
  assert.equal(await at('.ly-attendance tbody tr').count(),1);
  assert.match(await at('[data-att-stats]').innerText(),/未参加 1 人次/);
  await at('[name=attendanceRound]').selectOption('4');
  assert.equal(await at('.ly-attendance tbody tr').count(),0);
  await at('[name=attendanceState]').selectOption('无出勤记录');
  assert.match(await at('.ly-attendance tbody').innerText(),/小沐/);
  await at('[name=attendanceState]').selectOption('有跟进');
  await at('[name=search]').fill('A000');
  await at('.ly-att-follow').click();
  assert.match(await at('dialog').innerText(),/已核对补交安排/);
  await page.keyboard.press('Escape');
  await nav('grades');
  assert.equal(await at('[data-gate="0"]').count(),1);
  assert.equal(await at('[name=anchor]').inputValue(),'2026-12-28');
  await page.evaluate(()=>window.show({role:'lead',classId:'one',archived:true}));
  assert.equal(await at('.ly-attendance tbody tr').count(),3);
  assert.doesNotMatch(await at('.ly-page').innerText(),/清予/);
  assert.match(await at('.ly-page').innerText(),/其他联席名下记录/);
  await at('.ly-att-follow').first().click();
  assert.equal(await at('[data-la="edit"],[data-la="gates"],[data-la="score"],[data-gate]').count(),0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:780});
  for(const theme of ['linen','night','ocean']) {
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    await fit();
    assert.equal(await at('.ly-attendance tbody td').first().evaluate(el=>getComputedStyle(el).position),'sticky');
  }
  const visible=selector=>at(selector).first().evaluate(el=>{
    const box=el.getBoundingClientRect(), panel=el.closest('.ly-scroll').getBoundingClientRect();
    return box.left>=panel.left && box.right<=panel.right+1;
  });
  assert.equal(await visible('.ly-att-missing small'),true);
  await at('[name=attendanceRound]').selectOption('6');
  assert.equal(await visible('.ly-att-current'),true);
  await at('[name=attendanceRound]').selectOption('-1');
  await at('.ly-attendance .ly-name').first().click();
  await at('.ly-att-person summary').click();
  assert.equal(await at('.ly-att-person tbody tr').count(),2);
  assert.equal(await at('[data-la="gates"]').count(),0);
  await fit();
  await page.evaluate(()=>window.show({role:'lead'}));
  await nav('attendance');
  assert.equal(await at('.ly-attendance tbody tr').count(),3);
  assert.doesNotMatch(await at('.ly-page').innerText(),/清予|虚构乙班/);
  assert.equal(await at('[data-la="edit"],[data-gate],[data-la="score"]').count(),0);
  await page.evaluate(()=>window.show({empty:true}));
  assert.equal(await at('[data-la="assessment-view"]').count(),0);
  assert.equal(await at('[data-gate="0"]').count(),3);
  assert.deepEqual(errors,[]);
  console.log('出勤与跟进总表通过周次、班级、权限、排期、筛选、个人档案和三种主题检查。');
} finally {
  await browser.close();
}
