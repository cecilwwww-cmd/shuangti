'use strict';
// node --test tests/lead-assistant.test.cjs
// Two isolated VMs exercise the real webview command and Obsidian handlers.
// No vault, network, model, credentials or production student data are used.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=file=>readFileSync(require.resolve('../'+file),'utf8');
const plugin=source('plugin/main.js');
const browser=['class-leads','base','shell','main'].map(name=>source('public/'+name+'.js')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'')).join('\n')
  .replace(/^start\(\);$/m,'');
const noop=()=>{};
const remote='https://school.example.org';

async function desktop({control=false,teacherTab=false,origin=''}={}){
  const commands=new Map(),views=new Map(),opens=[],mod={};
  class Plugin {
    loadData(){return origin?{origin}:{localOnly:true};}
    registerView(name,create){views.set(name,create);}
    addCommand(command){commands.set(command.id,command);}
    registerEvent(){} addRibbonIcon(){} addSettingTab(){}
  }
  vm.runInNewContext(plugin,{
    module:mod,URL,URLSearchParams,setTimeout,clearTimeout,
    require(name){
      if(name==='obsidian')return {Plugin,ItemView:class{},Modal:class{},Notice:class{},PluginSettingTab:class{},setIcon:noop};
      if(name==='electron'||name==='node:child_process')return {};
      if(name==='node:path'||name==='node:crypto')return require(name);
      if(name==='node:fs')return {readFileSync(file){
        assert.equal(path.basename(file),'flavor.json');
        return JSON.stringify({edition:control?'control':'teacher'});
      }};
      if(path.basename(name)==='updates.cjs')return {preferences:()=>({})};
      if(['cloud.cjs','cloud-profile.cjs','upgrade.cjs'].includes(path.basename(name)))return {};
      throw Error('Unexpected dependency '+name);
    }
  });
  const host=new mod.exports(),workspace={on:noop,onLayoutReady:noop};
  const copilot={activateAgentView:async(...args)=>{opens.push(args);}};
  Object.assign(host,{
    app:{workspace,vault:{configDir:'.obsidian',adapter:{getBasePath:()=>'fixture'}},plugins:{plugins:{copilot}}},
    manifest:{version:'fixture'},chrome:noop,local:async()=>'http://127.0.0.1:53000'
  });
  await host.onload();
  const view=views.get(teacherTab?'shuangti-sync-teacher':'shuangti-sync')({});
  workspace.activeLeaf={view};
  const listeners={},web={
    setAttribute(key,value){this[key]=value;},getURL(){return this.src;},
    addEventListener(name,fn){listeners[name]=fn;}
  };
  view.contentEl={ownerDocument:{createElement:()=>web},empty:noop,appendChild:noop,
    createDiv(){return this;},createSpan:noop,createEl:()=>({})};
  await view.loadPage();
  const location=new URL(web.getURL());
  const post=message=>listeners['console-message']({message,sourceId:location.href,isMainFrame:true});
  return {commands,opens,location,post,workspace};
}

function guest(role,{location,post},aiEnabled=false){
  const messages=[],dialogs=[],requests=[];
  function panel(){
    const handlers=[];
    return {
      classList:{contains:()=>false,toggle:noop},setAttribute:noop,showModal:noop,
      querySelector:()=>({setAttribute:noop}),close(){this.closed=true;},
      addEventListener(type,fn){if(type==='click')handlers.push(fn);},
      async click(dataset){
        const target={dataset,closest:selector=>selector==='button,a'||selector==='[data-set]'?target:null};
        for(const fn of handlers)await fn({target});
      }
    };
  }
  const desk=panel(),document={
    body:{dataset:{surface:role==='admin'?'admin':'teacher'},append:d=>dialogs.push(d)},
    documentElement:{dataset:{}},createElement:panel,addEventListener:noop,
    querySelector:s=>s==='#desk'?desk:null,querySelectorAll:()=>[]
  };
  // Only skip the browser's automatic login. Keep the real readonly getter,
  // HTML, settings modal, click dispatch and hostCommand serialization.
  const {ctx,shell,installShell}=vm.runInNewContext(browser+'\n({ctx,shell,installShell})',{
    document,window:new EventTarget(),location,URLSearchParams,URL,history:{replaceState:noop},
    matchMedia:()=>({matches:false,addEventListener:noop}),createAlerts:()=>({paint:noop}),
    console:{info(message){messages.push(message);post(message);}},
    fetch(url){requests.push(url);throw Error('Unexpected request');}
  });
  const student={id:'fixture-student',code:'fixture-code',name:'虚构学生',classId:'fixture-class'};
  Object.assign(ctx,{role,params:{id:student.id},view:'student',classId:student.classId,
    config:{aiEnabled,demo:!location.searchParams.has('institution')},
    state:{me:{id:'fixture-teacher',name:'虚构老师',role},term:{id:'fixture-term'},
      classes:[{id:student.classId,name:'虚构班级'}],students:[student],links:[],tasks:[],messages:[],
      records:[{id:'fixture-record',studentId:student.id,body:'虚构个人讲评'}]}});
  const html=shell(ctx);
  installShell(ctx,new AbortController().signal);
  return {ctx,html,messages,requests,desk,dialogs,home:()=>shell({...ctx,view:'home'}),async settings(){
    assert.match(html,/data-trigger="settings"/);
    await desk.click({trigger:'settings'});
    return dialogs.at(-1);
  }};
}

for(const [role,name] of [['lead','主讲'],['assistant','联席'],['leader','组长']]){
  for(const [mode,origin,ai] of [['本机体验','',false],['已启用图片分析的机构',remote,true]]){
    test(name+' · '+mode+' · 顶部和设置入口只打开本机 Copilot，不附带当前档案或请求分析',async()=>{
      const host=await desktop({origin}),ui=guest(role,host,ai);
      const before=structuredClone(ui.ctx.state);
      assert.equal(ui.ctx.config.demo,!origin);
      assert.equal(ui.ctx.readonly,role==='lead');
      assert.equal(ui.ctx.canSend,true);
      assert.match(ui.home(),/data-trigger="copilot"/);
      if(role==='lead'){
        assert.match(ui.home(),/class="crumb">联席看板</);
        for(const view of ['boards','qa','assessment']) assert.ok(ui.home().includes('data-nav="'+view+'"'));
        assert.doesNotMatch(ui.home(),/data-nav="assignment"/);
      }
      assert.equal(ui.html.match(/data-trigger="copilot"/g)?.length,1);
      assert.match(ui.html,/<button[^>]*data-trigger="copilot"[^>]*aria-label="智能助手"/);
      assert.deepEqual(host.opens,[]);
      await ui.desk.click({trigger:'copilot'});
      assert.deepEqual(host.opens,[[true]]);
      const dialog=await ui.settings();
      assert.equal(dialog.innerHTML.match(/data-set="copilot"/g)?.length,1);
      await dialog.click({set:'copilot'});
      assert.equal(dialog.closed,true);
      assert.deepEqual(host.opens,[[true],[true]]);
      assert.deepEqual(ui.messages,Array(2).fill('shuangti-host:{"action":"copilot"}'));
      assert.deepEqual(ui.requests,[]);
      assert.deepEqual(ui.ctx.state,before);
      assert.equal(ui.ctx.readonly,role==='lead');
      ui.ctx.state.term.archived=true;
      assert.ok(ui.ctx.readonly&&!ui.ctx.canSend);
    });
  }
}

test('共同主讲只看到获准的班级，共带学生仍为只读，打开助手不附带教师或学生信息',async()=>{
  const host=await desktop({origin:remote}),ui=guest('lead',host,true);
  const {state}=ui.ctx,room=state.classes[0];
  state.features={multiLead:true,multiAssistant:true};
  state.users=[{id:'other-lead',role:'lead',name:'虚构主讲甲'}];
  Object.assign(room,{leadId:'other-lead',secondaryLeadId:state.me.id});
  state.classes.push({id:'elsewhere',name:'未授权班级',leadId:'elsewhere-lead'});
  Object.assign(state.students[0],{assistantId:'helper-1',secondaryAssistantId:'helper-2'});
  const before=structuredClone(state),toolbar=ui.home();
  assert.match(toolbar,/虚构班级 · 共同主讲 虚构主讲甲、虚构老师（我）/);
  assert.doesNotMatch(toolbar,/未授权班级/);
  assert.ok(ui.ctx.readonly);
  await ui.desk.click({trigger:'copilot'});
  assert.deepEqual(state,before);
  assert.deepEqual(ui.messages,['shuangti-host:{"action":"copilot"}']);
  assert.deepEqual(host.opens,[[true]]);
  assert.deepEqual(ui.requests,[]);
  assert.ok(ui.ctx.readonly);
  delete room.secondaryLeadId;
  assert.doesNotMatch(ui.home(),/虚构班级|未授权班级/);
});

test('主控台、独立教师标签和三人演练都没有助手入口，宿主也拦截聊天请求',async()=>{
  for(const [role,control,teacherTab] of [
    ['admin',true,false],['lead',true,true],['lead',false,true],['leader',false,true],['assistant',false,true]
  ]){
    const host=await desktop({control,teacherTab}),ui=guest(role,host);
    assert.doesNotMatch(ui.html,/data-trigger="copilot"/);
    const dialog=await ui.settings();
    assert.doesNotMatch(dialog.innerHTML,/data-set="copilot"/);
    await ui.desk.click({trigger:'copilot'});
    await dialog.click({set:'copilot'});
    assert.deepEqual(ui.messages,[]);
    host.post('shuangti-host:{"action":"copilot"}');
    assert.deepEqual(host.opens,[]);
    if(control)assert.ok(!host.commands.has('assistant'));
    else{
      const command=host.commands.get('assistant');
      assert.equal(command.checkCallback(true),false);
      command.checkCallback(false);
      assert.deepEqual(host.opens,[]);
    }
  }
});

test('旧 HTTPS 机构即使没有新版页面，也能从教师端命令面板打开助手',async()=>{
  const host=await desktop({origin:remote});
  assert.equal(host.location.origin,remote);
  const command=host.commands.get('assistant');
  assert.equal(command?.name,'打开智能助手');
  assert.deepEqual(host.opens,[]);
  assert.equal(command.checkCallback(true),true);
  assert.deepEqual(host.opens,[]);
  await command.checkCallback(false);
  assert.deepEqual(host.opens,[[true]]);
  for(const leaf of [null,{view:{getViewType:()=>'markdown'}}]){
    host.workspace.activeLeaf=leaf;
    assert.equal(command.checkCallback(true),false);
    command.checkCallback(false);
    assert.deepEqual(host.opens,[[true]]);
  }
});

test('普通网页预览只展示本机插件说明，不发送学生档案或网络请求',async()=>{
  const ui=guest('lead',{location:new URL(remote),post:assert.fail});
  await ui.desk.click({trigger:'copilot'});
  assert.match(ui.dialogs.at(-1).innerHTML,/Obsidian.*Copilot/);
  assert.deepEqual(ui.messages,[]);
  assert.deepEqual(ui.requests,[]);
});
