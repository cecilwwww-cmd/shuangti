'use strict';
const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');

function setup(){
  const out={};
  const context={
    module:out,
    require(name) {
      if(name==='electron')return {shell:{}};
      if(name==='obsidian')return {Plugin:class {},ItemView:class {},Modal:class {},PluginSettingTab:class {}};
      if(!name.startsWith('node:'))throw new Error('Unexpected dependency');
      return require(name);
    },
    URL,URLSearchParams, setTimeout,clearTimeout
  };
  vm.runInNewContext(readFileSync(require.resolve('../plugin/main.js'),'utf8')+
    '\nmodule.exports.test={root,remember,newest,WorkPage};',context);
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
