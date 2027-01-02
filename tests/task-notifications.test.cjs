'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {setImmediate:tick}=require('node:timers/promises');
const vm=require('node:vm');
const source=file=>readFileSync(require.resolve(file),'utf8');
const noop=()=>{};
const mine='private-account',course='private-course';
const sent={id:'a',fromId:mine,toId:'teacher',done:false,feedback:''};
const incoming={id:'b',fromId:'teacher',toId:mine,title:'private-task',done:false};

// Exercise the real startup, live state comparison and route changes. Network,
// rendering, persistent storage and the operating system stay in memory.
async function page({role='leader',embedded=false,fail=false}={}){
  const notices=[],alerts=[],window=new EventTarget(),document=new EventTarget();
  const ui={focus:noop},fixture={notices,alerts,window,editing:false};
  let state={me:{id:mine,role},term:{id:course},version:1,tasks:[sent],messages:[],links:[],students:[],classes:[]};
  class Notification {
    static permission='granted';
    constructor(title,options){
      if(fail)throw Error('disabled');
      Object.assign(this,{title,...options});notices.push(this);
    }
  }
  Object.assign(window,{Notification,focus:noop});
  document.documentElement={dataset:{}};
  const sandbox=vm.createContext({
    window,document,Notification,CustomEvent,Event,URLSearchParams,URL,AbortController,crypto,
    hasQueuedMessages:()=>false,clearQueuedMessages:noop,
    location:new URL('https://fixture.invalid/'),APP:'双提工作台',embedded,isAdminApp:false,
    setTimeout,clearTimeout,setInterval:noop,clearInterval:noop,EventSource:class{close(){}},
    sessionStorage:{getItem:()=>JSON.stringify({role,who:mine,term:course}),setItem:noop,removeItem:noop},
    stored:{get:key=>key==='notify.'+mine?'yes':null},toast:text=>alerts.push(text),
    hostCommand:(action,data)=>{if(embedded)fixture.send({action,...data});return embedded;},
    fetch:async url=>{
      const id=new URL(url,'https://fixture.invalid/').searchParams.get('termId');
      if(id)state.term={id};
      return {ok:true,json:async()=>url==='/api/config'?{roles:[role]}:structuredClone(state)};
    },
    $:s=>['#app','#page','#scroll'].includes(s)?ui:s.startsWith('dialog[open]')&&fixture.editing,
    $$:()=>[],closeDialogs:()=>{fixture.editing=false;},nav:()=>[['home'],['tasks'],['messages']],
    shell:()=>'',installShell:ctx=>{fixture.ctx=ctx;},showMessageCount:noop,renderShared:noop,
    renderDesk:noop,renderLead:noop,renderAdmin:noop,icon:noop,E:noop,chooseRole:noop,console
  });
  vm.runInContext(source('../public/main.js').replace(/^import .*$/gm,''),sandbox);
  await tick();
  assert.equal(fixture.ctx?.state.me.id,mine);
  fixture.next=async (patch,manual=false)=>{
    state={...state,...patch,version:state.version+1};
    if(manual)await fixture.ctx.refresh();
    else window.dispatchEvent(new Event('online'));
    await tick();
    assert.equal(fixture.ctx.state.version,state.version);
  };
  if(embedded)await attachHost(fixture,sandbox);
  return fixture;
}

async function attachHost(fixture,sandbox){
  const mod={},web=new EventTarget(),leaf={},revealed=[];
  vm.runInNewContext(source('../plugin/main.js')+'\nmodule.exports.WorkPage=WorkPage;',{
    module:mod,URL,setTimeout,clearTimeout,Notification:sandbox.Notification,
    require:name=>name==='obsidian'?{ItemView:class{constructor(l){this.leaf=l;}},Plugin:class{},
      Modal:class{},PluginSettingTab:class{},Notice:class{}}:name==='electron'?{}:require(name)
  });
  const host=new mod.exports();
  Object.assign(host,{prefs:{origin:sandbox.location.origin},manifest:{version:'fixture'},chrome:noop,
    app:{workspace:{revealLeaf:l=>revealed.push(l)}}});
  const view=new mod.exports.WorkPage(leaf,host,true);
  view.message=noop; // Ignore the host's startup splash.
  web.setAttribute=(name,value)=>{if(name==='src')web.href=value;};
  web.getURL=()=>web.href;
  web.executeJavaScript=async code=>vm.runInContext(code,sandbox);
  view.contentEl={ownerDocument:{createElement:()=>web},empty:noop,appendChild:noop};
  await view.loadPage();
  fixture.send=cmd=>web.dispatchEvent(Object.assign(new Event('console-message'),{
    message:'shuangti-host:'+JSON.stringify(cmd)
  }));
  Object.assign(fixture,{web,view,leaf,revealed});
}

for(const embedded of [false,true])test((embedded?'桌面':'浏览器')+'混合提醒分流，进度变更和完成各只提醒一次',async()=>{
  const p=await page({embedded}),progress={...sent,feedback:'private-feedback'};
  await p.next({tasks:[progress,incoming],messages:[{id:'m',toId:mine,body:'private-message'}]});
  assert.deepEqual(p.notices.map(n=>n.body),['1 条新消息','1 项新任务','1 项任务有反馈']);
  assert.equal(new Set(p.notices.map(n=>n.tag)).size,3);
  assert.doesNotMatch(JSON.stringify(p.notices),/private-|fixture\.invalid/);
  await p.notices[0].onclick();
  assert.equal(p.ctx.view,'messages');
  await p.notices[1].onclick();
  assert.equal(p.ctx.view,'tasks');
  assert.deepEqual({...p.ctx.params},{direction:'in',tab:'open'});
  await p.notices[2].onclick();
  assert.deepEqual({...p.ctx.params},{direction:'out',tab:'all'});
  if(embedded)assert.deepEqual(p.revealed,[p.leaf,p.leaf,p.leaf]);
  await p.next({});
  assert.equal(p.notices.length,3);
  await p.next({tasks:[{...progress,done:true},incoming]});
  assert.equal(p.notices.length,4);
  assert.equal(p.notices[3].body,'1 项任务有反馈');
});

test('手动刷新先看到进度时不漏报，随后自动同步不重复',async()=>{
  const p=await page();
  await p.next({tasks:[{...sent,feedback:'已收集'}]},true);
  assert.equal(p.notices.length,1);
  p.window.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(p.notices.length,1);
});

test('正在编辑、切换课程和退出登录时旧通知不跳页，原标签失效后不再唤起',async()=>{
  const p=await page({embedded:true});
  p.editing=true;
  await p.next({tasks:[sent,incoming]});
  await p.notices[0].onclick();
  assert.ok(p.editing);
  assert.equal(p.ctx.view,'home');
  assert.equal(p.revealed.length,1);
  p.editing=false;
  await p.next({tasks:[{...sent,feedback:'进度一'},incoming]});
  await p.ctx.switchTerm('different');
  assert.equal(p.ctx.state.term.id,'different');
  await p.notices[1].onclick();
  assert.equal(p.ctx.view,'home');
  assert.equal(p.revealed.length,1);
  await p.next({tasks:[{...sent,feedback:'进度二'},incoming]});
  await p.ctx.signOut();
  await p.notices[2].onclick();
  assert.equal(p.revealed.length,1);
});

test('宿主拒绝未经允许的正文、参数、地址和已关闭标签',async()=>{
  const p=await page({embedded:true});
  p.send({action:'notify',text:'private-feedback'});
  p.send({action:'notify',text:'1 项新任务',key:'https://fixture.invalid/'});
  assert.equal(p.notices.length,0);
  await p.next({tasks:[sent,incoming]});
  p.web.href='https://other.invalid/';
  await p.notices[0].onclick();
  p.web.href='https://fixture.invalid/';
  await p.view.onClose();
  await p.notices[0].onclick();
  assert.equal(p.revealed.length,0);
  assert.equal(p.ctx.view,'home');
});

test('旧工作台仍可发固定计数提醒，不传随机串时不跳转',async()=>{
  const p=await page({embedded:true});
  p.send({action:'notify',text:'1 条新消息，2 项新任务'});
  assert.equal(p.notices[0].body,'1 条新消息，2 项新任务');
  assert.equal(p.notices[0].onclick,undefined);
});

test('其他角色不传方向，系统通知异常不阻断工作台同步',async()=>{
  const p=await page({role:'lead'});
  await p.next({tasks:[{...sent,done:true}]});
  await p.notices[0].onclick();
  assert.deepEqual({...p.ctx.params},{tab:'all'});
  const blocked=await page({fail:true});
  await blocked.next({tasks:[sent,incoming]});
  assert.equal(blocked.alerts.at(-1),'1 项新任务');
  assert.equal(blocked.ctx.state.tasks.length,2);
});
