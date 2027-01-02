'use strict';
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');

function setup(obsidian={}){
  const out={};
  const context={
    module:out,
    require(name) {
      if(name==='electron')return {shell:{}};
      if(name==='obsidian')return {Plugin:class {},ItemView:class {},Modal:class {},PluginSettingTab:class {},...obsidian};
      if(!name.startsWith('node:'))throw new Error('Unexpected dependency');
      return require(name);
    },
    URL,URLSearchParams, setTimeout,clearTimeout
  };
  vm.runInNewContext(readFileSync(require.resolve('../plugin/main.js'),'utf8')+
    '\nmodule.exports.test={root,remember,newest,WorkPage,ConfigTab,JoinInstitution};',context);
  return out.exports;
}

test('机构地址只保留允许的根地址，不永久保存临时本机端口',async()=>{
  const Host=setup();
  const {root,remember}=Host.test;
  assert.equal(root('https://school.example.org:443/'),'https://school.example.org');
  const withUser=new URL('https://example.org');withUser.username='demo';
  for(const url of ['https://school.example.org/path','https://example.org?test=ok','http://example.org',
    withUser.href,'file:///','https://example.org#activate=unused']){
    assert.throws(()=>root(url));
    assert.equal(remember(url),'');
  }
  for(const url of ['http://localhost:4317','http://127.0.0.1:4321','http://[::1]:4317']){
    assert.ok(root(url));assert.equal(remember(url),'');
  }
  const host=new Host();
  host.prefs={origin:'http://127.0.0.1:4317',theme:'linen'};
  let disk;
  host.saveData=data=>{disk=data;};
  host.chrome=()=>{};
  await host.handle({action:'theme',theme:'night'});
  assert.equal(disk.theme,'night');
  assert.equal(disk.origin,'');assert.equal(host.prefs.origin,'http://127.0.0.1:4317');
  await host.handle({action:'theme',theme:'typo'});
  assert.equal(host.prefs.theme,'night');
  host.prefs.origin='https://school.example.org';
  await host.save();assert.equal(disk.origin,'https://school.example.org');
});

test('版本提示对比 beta、rc 与正式版，跳过无效标签',()=>{
  const {newest}=setup().test;
  assert.equal(newest(['v2.1.0-beta.10','v2.1.0-beta.3','old','v2.0.0'],'2.1.0-beta.2'),'v2.1.0-beta.10');
  assert.equal(newest(['v2.1.0-beta.14','v2.1.0-rc.2','v2.1.0'],'2.1.0-rc.1'),'v2.1.0');
  assert.equal(newest(['v2.1.0','v2.1.0-rc.9','v2.0.0'],'2.1.0'),'2.1.0');
});

test('主控台不会响应聊天请求，教师从独立插件直接打开聊天面板',async()=>{
  const Host=setup();
  const host=new Host();
  let opens=0;
  host.app={plugins:{plugins:{copilot:{activateAgentView:async flag=>{if(flag) opens++;}}}}};
  host.chrome=()=>{};
  host.control=true;
  await host.handle({action:'copilot'});assert.equal(opens,0);
  host.control=false;
  await host.handle({action:'copilot'});assert.equal(opens,1);
});

test('恢复演练标签只记角色，不保留会话，也不能带进机构',async()=>{
  const {WorkPage}=setup().test;
  for(const patch of [{},{channel:{}},{control:true},{prefs:{origin:'https://school.example.org'}},{invalidProfile:true}]){
    const host={prefs:{},...patch},view=new WorkPage({},host,true);
    let calls=0;view.generation=1;view.loadPage=()=>{calls++;};
    for(const state of [{practice:'admin'},{practice:'constructor'},{practice:['leader']},null])await view.setState(state);
    assert.equal(calls,0);
    await view.setState({practice:'leader'});
    await view.setState({practice:'leader'});
    const allowed=Object.keys(patch).length===0;
    assert.equal(calls,allowed?1:0);
    assert.deepEqual({...view.getState()},allowed?{practice:'leader'}:{});
    if(allowed)assert.equal(view.getDisplayText(),'演练 · 组长');
  }
});

// Capture the real button handlers without a browser, a vault, or a transport.
function meetingFixture(initial){
  const dialogs=[],buttons=new Map(),saves=[];
  const box={
    empty:()=>buttons.clear(),
    createDiv(){return this;},createSpan(){return this;},
    createEl(tag,{text}={}){
      const el={};
      if(tag==='button')buttons.set(text,()=>el.onclick());
      return el;
    }
  };
  class Setting {
    setName(){return this;}
    setDesc(){return this;}
    addToggle(){return this;}
    addButton(build){
      build({setButtonText(label){this.label=label;return this;},onClick(fn){buttons.set(this.label,fn);}});
      return this;
    }
  }
  const Host=setup({Setting,setIcon(){},Modal:class {open(){dialogs.push(this);}}});
  const host=new Host();
  host.manifest={version:'fixture'};
  host.folder='fixture';
  host.prefs={...initial,theme:'linen'};
  host.pages=()=>[];
  host.saveData=async saved=>{saves.push({...saved});};
  host.makeChannel=code=>({
    code,begun:false,stopped:false,info:()=>'fixture',
    begin(){this.begun=true;},shutdown(){this.stopped=true;}
  });
  if(initial.cloudCode)host.channel=host.makeChannel(initial.cloudCode);
  const exit=async route=>{
    buttons.clear();
    if(route==='workbench')await host.handle({action:'local'});
    if(route==='settings'){
      const settings=new Host.test.ConfigTab(host);
      settings.containerEl=box;settings.display();
    }
    if(route==='failed'){
      const page=new Host.test.WorkPage({},host);
      page.contentEl=box;page.message('fixture','fixture',true);
    }
    if(route==='channel'){
      // Use the real error screen but never start a browser, process or socket.
      const mod={};
      vm.runInNewContext(readFileSync(require.resolve('../server/cloud.cjs'),'utf8'),{
        module:mod,process:{platform:'win32'},
        require(name){
          if(name==='node:path')return require(name);
          if(name==='node:fs'||name==='node:child_process'||name==='node:crypto')return {};
          if(name==='./cloud-profile.cjs'||name==='./meeting-profile.cjs')return {decode:code=>({code})};
          throw Error('Unexpected dependency');
        }
      });
      const channel=mod.exports(host,{setIcon(){}},host.prefs.cloudCode);
      channel.state='network';
      channel.render({contentEl:box,generation:0});
    }
    if(route!=='workbench'){
      assert.ok(!buttons.has('返回本机'));
      assert.ok(buttons.has('退出同网演示'));
      await buttons.get('退出同网演示')();
    }
    const question=dialogs.pop();
    assert.equal(question?.heading,'退出同网演示');
    assert.equal(question.label,'退出演示');
    return question;
  };
  return {host,saves,exit};
}

for(const [name,initial] of [
  ['机构码',{origin:'http://127.0.0.1:45678',cloudCode:'STC1-fixture',localOnly:false}],
  ['HTTPS',{origin:'https://school.example.org',cloudCode:'',localOnly:false}],
  ['本机',{origin:'',cloudCode:'',localOnly:true}],
  ['首次打开的本机',{origin:'',cloudCode:'',localOnly:false}],
  ['本机联调',{origin:'http://127.0.0.1:45679',cloudCode:'',localOnly:false}]
]){
  test('同网演示退出确认和恢复原连接 · '+name,async()=>{
    for(const route of ['workbench','settings','failed','channel']){
      const {host,saves,exit}=meetingFixture(initial);
      const original=host.channel;
      await host.change('','STL1-fixture');
      if(original)assert.equal(original.stopped,true);
      const meeting=host.channel;
      if(route!=='channel')host.prefs.origin='http://127.0.0.1:51234';
      host.prefs.theme='night';
      await host.save();
      const cancelled=await exit(route);
      assert.equal(host.channel,meeting);
      assert.ok(!meeting.stopped);
      assert.equal(saves.length,2);
      const dialog=await exit(route);
      assert.notEqual(cancelled,dialog);
      await dialog.onConfirm();
      assert.equal(host.meetingReturn,null);
      assert.equal(meeting.stopped,true);
      assert.equal(host.prefs.cloudCode,initial.cloudCode);
      assert.equal(host.prefs.localOnly,initial.localOnly);
      assert.equal(host.prefs.origin,initial.cloudCode?'':initial.origin);
      assert.equal(host.prefs.theme,'night');
      if(initial.cloudCode){
        assert.notEqual(host.channel,original);
        assert.equal(host.channel.code,initial.cloudCode);
        assert.equal(host.channel.begun,true);
      }else assert.equal(host.channel,null);
      assert.equal(saves.length,3);
      for(const saved of saves){
        assert.equal(saved.cloudCode,initial.cloudCode);
        assert.equal(saved.origin,initial.origin.startsWith('https:')?initial.origin:'');
        assert.equal(saved.localOnly,initial.localOnly);
      }
    }
  });
}

test('更换同网演示后旧确认失效，写入失败可在原会场重试',async()=>{
  const {host,exit}=meetingFixture({origin:'https://school.example.org',cloudCode:'',localOnly:false});
  await host.change('','STL1-fixture');
  const old=await exit('settings');
  await host.change('','STL1-another');
  const active=host.channel;
  await old.onConfirm();
  assert.equal(host.channel,active);
  const question=await exit('channel');
  const save=host.saveData;
  host.saveData=async()=>{throw Error('fake write failure');};
  await assert.rejects(question.onConfirm(),/fake write failure/);
  assert.equal(host.channel,active);
  assert.equal(host.prefs.cloudCode,'STL1-another');
  assert.ok(!active.stopped);
  host.saveData=save;
  await question.onConfirm();
  assert.equal(host.prefs.origin,'https://school.example.org');
  assert.equal(host.meetingReturn,null);
});

test('机构弹窗拦截旧本机邀请，不切换当前机构、保存端口或覆盖尚未处理的邀请',async()=>{
  const controls=[];
  function widget(type,props={}){
    const node={type,text:props.text||'',value:'',dataset:{},disabled:false,focus(){},
      setText(value){this.text=value;},createEl:widget,createDiv:cls=>widget('div',cls),
      click(){if(!this.disabled)return this.onclick?.();},empty(){},classList:{add(){}}};
    controls.push(node);
    return node;
  }
  const Host=setup({Modal:class {
    constructor(){this.contentEl=widget('main');this.titleEl=widget('title');this.modalEl=widget('div');}
    close(){this.closed=true;this.onClose();}
  }});
  const host=new Host(),pending={invitation:'previous'},channel={state:'ready'},changes=[];
  Object.assign(host,{profiles:require('../server/cloud-profile.cjs'),prefs:{origin:'https://school.example.org'},
    control:false,pending,channel,partition:'previous',change:async(...args)=>changes.push(args)});
  const dialog=host.joinDialog=new Host.test.JoinInstitution(host);
  dialog.onOpen();
  const input=dialog.input,go=controls.find(x=>x.type==='button'&&x.text==='确认连接');
  const local='双提工作台 · 仅限本机联调\n本机地址：http://127.0.0.1:52146\n身份：联席老师\n账号：test.teacher\n一次性邀请码：'+'A'.repeat(30);
  for(const value of [local,'http://127.0.0.1:52146',local+'\n机构地址：https://other.example.org']){
    input.value=value;input.oninput();assert.ok(go.disabled);await go.click();
    assert.ok(controls.some(c=>c.dataset.error==='true'&&/机构/.test(c.text)&&!c.text.includes('52146')));
    assert.equal(changes.length,0);assert.equal(host.pending,pending);assert.equal(host.channel,channel);
    assert.equal(host.partition,'previous');assert.equal(host.prefs.origin,'https://school.example.org');
  }
  const official=local.replace('仅限本机联调','教师邀请').replace('本机地址：http://127.0.0.1:52146','机构地址：https://school.example.org');
  input.value=official;input.oninput();assert.equal(go.disabled,false);await go.click();
  assert.deepEqual(changes,[['https://school.example.org','',official]]);
  assert.equal(input.value,'');assert.equal(host.joinDialog,null);
});
