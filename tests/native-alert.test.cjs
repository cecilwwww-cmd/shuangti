'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {EventEmitter}=require('node:events');
const vm=require('node:vm');
const source=readFileSync(require.resolve('../plugin/main.js'),'utf8');
const noop=()=>{},dot='st-sync-attention';
function element(){
  const classes=new Set();
  return {classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)},red:()=>classes.has(dot)};
}

// Real WorkPage event handlers with synthetic windows only. No Obsidian
// installation, profile, shell, OS notification or real clock is accessed.
async function fixture(t,{platform='win32',reduce=false,remote=true,direct=false,focused=false}={}){
  t.mock.timers.enable({apis:['setTimeout']});
  const mod={},owner=new EventTarget(),ribbon=element(),notices=[],calls=[],frames=[],overlays=[];
  const dock={badge:'',getBadge(){return this.badge;},setBadge(value){this.badge=value;},
    bounce(kind){calls.push(kind);return 41;},cancelBounce(id){calls.push(id);}};
  const win=Object.assign(new EventEmitter(),{
    focused,isFocused(){return this.focused;},isMinimized:()=>true,
    flashFrame:on=>frames.push(on),setOverlayIcon:(image,label)=>overlays.push([image,label]),
    restore:()=>calls.push('restore'),focus:()=>calls.push('focus')
  });
  const electron=remote?{remote:{getCurrentWindow:()=>win,app:{dock}},
    nativeImage:{createFromDataURL:data=>({data})}}:{};
  if(direct)Object.assign(owner,{electron,electronWindow:win});
  const ctx={beginPath:noop,arc:noop,stroke:noop,fill:noop};
  const document=owner.document={defaultView:owner,body:{...element(),dataset:{}},hasFocus:()=>win.focused,
    createElement(type){
      if(type==='canvas')return {getContext:()=>ctx,toDataURL(){return [this.width,this.height,ctx.fillStyle];}};
      return Object.assign(new EventTarget(),{
        setAttribute(k,v){if(k==='src')this.url=v;},getURL(){return this.url;},
        executeJavaScript:async()=>true
      });
    }};
  owner.matchMedia=()=>({matches:reduce});
  owner.focus=()=>calls.push('dom-focus');
  vm.runInNewContext(source+'\nmodule.exports.WorkPage=WorkPage;',{
    module:mod,window:owner,document,process:{platform},URL,setTimeout,clearTimeout,
    Notification:class{constructor(title,options){Object.assign(this,{title,...options});notices.push(this);}},
    require(name){
      if(name==='obsidian')return {Plugin:class{},ItemView:class{constructor(leaf){this.leaf=leaf;}},
        Modal:class{},PluginSettingTab:class{},Notice:class{}};
      if(name==='electron')return direct?{}:electron;
      if(name==='node:path'||name==='node:crypto')return require(name);
      if(name==='node:fs'||name==='node:child_process')return {};
      throw Error('Unexpected dependency '+name);
    }
  });
  const host=Object.assign(new mod.exports(),{
    attentionRibbon:ribbon,app:{workspace:{revealLeaf:async()=>calls.push('reveal')}},
    prefs:{origin:'https://fixture.invalid'},manifest:{version:'fixture'},chrome:noop
  });
  async function page(ownerDocument=document){
    const tab=element(),leaf={tabHeaderEl:tab},view=new mod.exports.WorkPage(leaf,host,true);
    view.contentEl={ownerDocument,empty:noop,appendChild:noop};
    view.message=noop;
    await view.loadPage();
    const web=view.web;
    function send(cmd,meta={}){
      web.dispatchEvent(Object.assign(new Event('console-message'),{
        message:'shuangti-host:'+JSON.stringify(cmd),sourceId:'https://fixture.invalid/base.js',...meta
      }));
    }
    return {web,tab,leaf,view,send,signal:(active=true)=>send({action:'attention',active})};
  }
  return {host,ribbon,owner,win,dock,notices,calls,frames,overlays,page,...await page()};
}

test('Windows 失焦只闪一次，红点短暂明灭后保持，回到窗口立即清除',async t=>{
  const p=await fixture(t,{direct:true});
  p.signal();p.signal();
  assert.deepEqual(p.frames,[true]);
  assert.deepEqual(p.calls,[]);
  assert.deepEqual(p.overlays,[[{data:[16,16,'#ea243d']},'双提工作台有新任务或消息']]);
  assert.ok(p.tab.red()&&p.ribbon.red());
  for(let i=0;i<6;i++)t.mock.timers.tick(600);
  assert.deepEqual(p.overlays.map(([icon])=>!!icon),[true,false,true,false,true,false,true]);
  t.mock.timers.tick(60000);
  assert.equal(p.overlays.length,7);
  p.win.emit('focus');
  assert.deepEqual(p.frames,[true,false]);
  assert.deepEqual(p.overlays.at(-1),[null,'']);
  assert.ok(!p.tab.red()&&!p.ribbon.red());
  assert.equal(p.win.listenerCount('focus'),0);
});

test('多个教师标签共用窗口，已查看的标签不会提前取消其他人的提醒',async t=>{
  const p=await fixture(t),second=await p.page();
  p.signal();second.signal();p.signal(false);
  assert.ok(!p.tab.red()&&second.tab.red()&&p.ribbon.red());
  assert.deepEqual(p.frames,[true]);
  await second.view.onClose();
  t.mock.timers.tick(60000);
  assert.deepEqual(p.frames,[true,false]);
  assert.equal(p.overlays.length,2);
  assert.ok(!p.ribbon.red());
});

test('前台不闪任务栏，正在看的工作台不加红点，后台标签可单独提示',async t=>{
  const p=await fixture(t,{focused:true});
  p.host.app.workspace.activeLeaf=p.leaf;
  p.signal();
  assert.ok(!p.tab.red()&&!p.ribbon.red());
  const other=await p.page();
  other.signal();
  assert.ok(other.tab.red());
  assert.deepEqual(p.frames,[]);
  assert.deepEqual(p.overlays,[]);
  other.signal(false);
  assert.ok(!p.ribbon.red());
});

test('macOS Dock 红标和跳动随聚焦停止，已有和后来出现的其他角标原样保留',async t=>{
  const p=await fixture(t,{platform:'darwin'});
  p.signal();
  assert.equal(p.dock.badge,'•');
  p.owner.dispatchEvent(new Event('focus'));
  assert.equal(p.dock.badge,'');
  assert.deepEqual(p.calls,['critical',41]);
  assert.deepEqual(p.frames,[]);
  p.dock.badge='7';p.signal();assert.equal(p.dock.badge,'7');p.signal(false);
  assert.equal(p.dock.badge,'7');
  p.dock.badge='';p.signal();p.dock.badge='8';p.signal(false);
  assert.equal(p.dock.badge,'8');
});

test('独立窗口共用 Dock 红标，原窗口清除后保留另一个窗口的提醒',async t=>{
  const p=await fixture(t,{platform:'darwin',direct:true});
  const popup=Object.assign(new EventTarget(),{electron:p.owner.electron});
  popup.document={...p.owner.document,defaultView:popup};
  const other=await p.page(popup.document);
  p.signal();other.signal();
  p.owner.dispatchEvent(new Event('focus'));
  assert.ok(!p.tab.red()&&other.tab.red()&&p.ribbon.red());
  assert.equal(p.dock.badge,'•');
  popup.dispatchEvent(new Event('pagehide'));
  assert.equal(p.dock.badge,'');
  assert.ok(!p.ribbon.red());
});

test('系统减少动态效果时只显示静态红点，换机构或卸载后清除',async t=>{
  const p=await fixture(t,{reduce:true});
  p.signal();t.mock.timers.tick(5000);
  assert.equal(p.overlays.length,1);
  assert.deepEqual(p.frames,[]);
  p.view.web=null;
  assert.ok(!p.tab.red());
  assert.deepEqual(p.overlays.at(-1),[null,'']);
  const other=await p.page();
  other.signal();p.host.onunload();other.signal();
  assert.ok(!other.tab.red()&&!p.ribbon.red());
  assert.equal(p.win.listenerCount('focus'),0);
});

test('原生接口不可用时保留 Obsidian 红点，拒绝外部来源、旧页、任意正文和伪布尔值',async t=>{
  const p=await fixture(t,{remote:false});
  const cmd={action:'attention',active:true};
  p.send(cmd,{sourceId:'https://other.invalid/base.js'});
  p.send(cmd,{isMainFrame:false});
  p.send({...cmd,text:'private'});
  p.signal('true');
  const url=p.web.url;
  p.web.url='https://other.invalid/';p.signal();p.web.url=url;
  assert.ok(!p.tab.red());
  p.signal();
  assert.ok(p.tab.red());
  p.owner.dispatchEvent(new Event('focus'));
  assert.ok(!p.tab.red());
  await p.view.loadPage();p.signal();
  assert.ok(!p.tab.red());
  assert.deepEqual(p.notices,[]);
});

test('图标失败不阻断闪动，通知静音防重响，仅点击且工作台接收后恢复窗口',async t=>{
  const p=await fixture(t);
  p.win.setOverlayIcon=()=>{throw Error('unsupported');};
  p.signal();
  p.send({action:'notify',text:'1 项新任务',key:'in.00000000-0000-4000-8000-000000000001',silent:true});
  assert.equal(p.notices[0].silent,true);
  assert.deepEqual(p.calls,[]);
  p.web.executeJavaScript=async()=>false;
  await p.notices[0].onclick();
  assert.deepEqual(p.calls,[]);
  assert.deepEqual(p.frames,[true]);
  p.web.executeJavaScript=async()=>true;
  await p.notices[0].onclick();
  assert.deepEqual(p.frames,[true,false]);
  assert.deepEqual(p.calls,['reveal','restore','focus','dom-focus']);
});

test('真实网页提醒经原有桥到达宿主，混合一批只闪一次，账号退出清除且不传任何标识或内容',async t=>{
  const p=await fixture(t),messages=[];
  const document=Object.assign(new EventTarget(),{body:{dataset:{}},querySelectorAll:()=>[]});
  const sandbox=vm.createContext({
    window:new EventTarget(),document,navigator:{},location:new URL(p.web.getURL()),URLSearchParams,
    AbortController,performance,console:{info(message){
      messages.push(message);
      p.web.dispatchEvent(Object.assign(new Event('console-message'),{message,sourceId:'https://fixture.invalid/base.js'}));
    }}
  });
  for(const file of ['../public/base.js','../public/alerts.js']){
    const script=readFileSync(require.resolve(file),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
    vm.runInContext(script,sandbox);
  }
  const ctx={state:{me:{id:'private-teacher'},
    tasks:[{id:'private-task',toId:'private-teacher',title:'private-title'}],
    messages:[{id:'private-message',toId:'private-teacher',body:'private-body'}]}};
  const alerts=sandbox.createAlerts(ctx);
  alerts.receive(['private-task'],['private-message']);alerts.paint(1);
  assert.ok(p.tab.red());
  alerts.dispose();
  assert.deepEqual(p.frames,[true,false]);
  assert.deepEqual(messages.map(s=>JSON.parse(s.slice('shuangti-host:'.length))),[
    {action:'attention',active:true},{action:'attention',active:false}
  ]);
  assert.equal(p.notices.length,0);
});
