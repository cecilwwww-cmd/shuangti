'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const models=require('../server/assistant-model.cjs');
const runtime=require('../server/assistant-runtime.cjs');
const adapter=require('../server/assistant.cjs');

const backend='opencode',deviceSlot='obsidian-copilot:device-id:v1';
const executable=process.platform==='win32'?'opencode.exe':'opencode';
const chosen={baseModelId:'deepseek/deepseek-chat',effort:null};
const prior={baseModelId:'other/previous',effort:'high'};

// Exercise the real adapter. The plugin store, binaries, Copilot and provider
// calls remain in memory, including the separate raw and hydrated save paths.
function fixture(t){
  const controller=new AbortController(),device=randomUUID(),other=randomUUID(),key=randomUUID();
  const home=path.resolve('/fake-home'),folder=path.join(home,'plugins','shuangti-sync');
  const bin={version:'1.2.3',path:path.join(home,'.obsidian-copilot',backend,'1.2.3','bin',executable)};
  const files=new Set([bin.path]),calls=[],writes=[],events=[];
  const raw={theme:'original',agentMode:{activeBackend:backend,backends:{opencode:{keep:true}},
    deviceProfiles:{[device]:{codex:{binaryPath:'other-tool'},opencode:{probeSessionId:randomUUID(),envOverrides:{EXAMPLE:'keep'}}},
      [other]:{opencode:{binaryPath:'different-machine'}}}}};
  const state={raw,device,selected:null,preferred:null,active:null,starting:null,installed:false,reads:0};
  const here=()=>state.raw.agentMode.deviceProfiles[device].opencode;
  const app={plugins:{plugins:{}},loadLocalStorage(k){assert.equal(k,deviceSlot);return state.device;}};
  t.mock.method(os,'homedir',()=>home);
  t.mock.method(fs,'existsSync',p=>files.has(p));
  t.mock.method(runtime,'isOwnPath',p=>p===bin.path);
  t.mock.method(runtime,'ensureRuntime',async options=>{
    calls.push('download');
    assert.equal(options.folder,folder);
    assert.equal(options.signal,controller.signal);
    assert.ok(!JSON.stringify(options).includes(key));
    options.onProgress({phase:'download',received:1,total:1});
    await state.download?.();
    return bin;
  });
  class Plugin {
    async saveData(data){
      assert.equal(this,cp);
      calls.push('write');
      writes.push(structuredClone(data));
      state.raw=structuredClone(data);
      await state.written?.();
    }
  }
  class Copilot extends Plugin {
    manifest={version:'4.1.1'};
    async saveData(){assert.fail('raw data must bypass Copilot dehydrateDeviceProfile');}
    async loadData(){state.read?.(++state.reads);return structuredClone(state.raw);}
    async loadSettings(){calls.push('reload');state.installed=files.has(here().binaryPath);}
    async whenStarted(){await state.startup?.();}
    isStarted(){return true;}
    async activateAgentView(right){assert.equal(right,true);calls.push('view');return {};}
  }
  const cp=new Copilot();
  app.plugins.plugins.copilot=cp;
  cp.app=app;
  const chat={internalId:randomUUID(),backendId:backend};
  const manager=cp.agentSessionManager={
    isBackendInstalled(id){assert.equal(id,backend);return state.installed;},
    getStartingBackendId:()=>state.starting,getIsStarting:()=>!!state.starting,
    getActiveSession:()=>state.active,getPreloadStatus:()=>'ready',
    getSeedSelection(id,hint){assert.equal(id,backend);return hint||state.preferred||state.selected;},
    async getOrCreateActiveSession(){calls.push('default');state.active=chat;return chat;},
    async createSession(id,scope,seed){
      assert.equal(id,backend);assert.equal(scope,undefined);assert.deepEqual(seed,chosen);
      calls.push('seeded');return chat;
    },
    setActiveSession(id){assert.equal(id,chat.internalId);calls.push('focus');state.active=chat;}
  };
  t.mock.method(models,'usableSelection',plugin=>{assert.equal(plugin,cp);return state.selected;});
  t.mock.method(models,'enrollment',(plugin,id)=>{
    calls.push('preflight');assert.equal(plugin,cp);assert.equal(id,'deepseek');state.preflight?.();
  });
  const inventory={data:[{id:'deepseek-chat'}]};
  t.mock.method(models,'listModels',async(id,value,signal)=>{
    calls.push('auth');assert.equal(id,'deepseek');assert.ok(value===key);assert.equal(signal,controller.signal);
    await state.validate?.();
    return inventory;
  });
  t.mock.method(models,'chooseModel',(id,body)=>{
    assert.equal(id,'deepseek');assert.equal(body,inventory);return body.data[0].id;
  });
  t.mock.method(models,'enroll',async(plugin,id,value,model)=>{
    calls.push('enroll');assert.equal(plugin,cp);assert.ok(value===key);assert.equal(id,'deepseek');
    assert.equal(model,'deepseek-chat');state.selected=chosen;await state.enroll?.();return chosen;
  });
  const ctx={cp,app,folder,signal:controller.signal,onProgress:event=>events.push(event),
    writeRaw:(plugin,data)=>Plugin.prototype.saveData.call(plugin,data)};
  const install=()=>{here().binaryPath=bin.path;state.installed=true;};
  const connect=()=>adapter.connect(ctx,'deepseek',key);
  t.after(()=>assert.ok(!JSON.stringify({writes,events,raw:state.raw}).includes(key)));
  return {controller,ctx,cp,app,manager,state,device,other,here,calls,events,writes,files,bin,install,connect};
}

test('首次连接先鉴权，再向当前设备登记已验证的运行程序，最后打开右侧会话',async t=>{
  const f=fixture(t),expected=structuredClone(f.state.raw);
  assert.equal(await adapter.prepare(f.ctx),'key');
  assert.deepEqual(f.calls,[]);
  await f.connect();
  Object.assign(expected.agentMode.deviceProfiles[f.device].opencode,{
    binarySource:'managed',binaryPath:f.bin.path,binaryVersion:f.bin.version
  });
  assert.deepEqual(f.writes,[expected]);
  assert.deepEqual(f.calls,['preflight','auth','download','write','reload','enroll','default','view']);
  assert.equal(f.events[0].phase,'key');
  assert.equal(f.events.at(-1).phase,'chat');
});

test('已配模型只补程序，下载期间的其他设置改动和其他设备配置保留',async t=>{
  const f=fixture(t),other=structuredClone(f.state.raw.agentMode.deviceProfiles[f.other]);
  f.state.selected=chosen;
  f.bin.path=path.join(f.ctx.folder,'runtime',executable);
  f.files.add(f.bin.path);
  f.state.download=()=>{f.state.raw.theme='changed';f.here().envOverrides.EXTRA='new';};
  assert.equal(await adapter.prepare(f.ctx),'runtime');
  await adapter.connect(f.ctx);
  assert.deepEqual(f.calls,['download','write','reload','default','view']);
  assert.equal(f.here().binarySource,'custom');
  assert.equal(f.here().binaryPath,f.bin.path);
  assert.equal(f.here().envOverrides.EXTRA,'new');
  assert.equal(f.state.raw.theme,'changed');
  assert.deepEqual(f.state.raw.agentMode.deviceProfiles[f.other],other);
});

test('可用配置、已有会话、另一个后端和其他插件版本都只打开 Copilot 原界面',async t=>{
  const f=fixture(t);
  for(const setup of [
    ()=>{f.install();f.state.selected=chosen;},
    ()=>{f.state.selected=null;f.state.active={backendId:'claude'};},
    ()=>{f.state.active=null;f.state.starting=backend;},
    ()=>{f.state.starting=null;f.state.raw.agentMode.activeBackend='codex';},
    ()=>{f.state.raw.agentMode.activeBackend=backend;f.cp.manifest.version='4.2.0';}
  ]){
    setup();
    assert.equal(await adapter.prepare(f.ctx),'open');
    await f.connect();
    assert.deepEqual(f.calls.splice(0),['view']);
  }
  assert.deepEqual(f.writes,[]);
});

test('已有程序时不下载，新模型与原默认不同则仅为新会话指定模型',async t=>{
  const f=fixture(t);
  f.install();f.state.preferred=prior;
  await f.connect();
  assert.deepEqual(f.calls,['preflight','auth','enroll','seeded','focus','view']);
  assert.deepEqual(f.state.preferred,prior);
  assert.deepEqual(f.writes,[]);
});

test('Copilot 启动失败和未就绪时不读写配置或启动聊天',async t=>{
  const f=fixture(t);
  f.state.startup=()=>{throw new Error('startup failed');};
  await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_STARTUP'});
  f.state.startup=null;
  f.cp.isStarted=()=>false;
  await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_STARTUP'});
  f.cp.isStarted=()=>true;f.cp.agentSessionManager=null;
  await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_STARTUP'});
  assert.deepEqual(f.calls,[]);
});

test('设备和配置格式异常、失效的自定义路径及环境变量覆盖均在联网前拦截',async t=>{
  const f=fixture(t);
  for(const value of ['unknown','__proto__','constructor','',null]){
    f.state.device=value;
    await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_PROFILE'});
  }
  f.state.device=f.device;
  for(const data of [[],{agentMode:[]},{agentMode:{deviceProfiles:[]}},
    {agentMode:{deviceProfiles:{[f.device]:{opencode:'broken'}}}}]){
    assert.throws(()=>adapter.readProfile(data,f.device),{code:'ST_AI_PROFILE'});
  }
  Object.assign(f.here(),{binarySource:'custom',binaryPath:path.resolve('/third-party',executable)});
  await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_CUSTOM'});
  await assert.rejects(f.connect(),{code:'ST_AI_CUSTOM'});
  f.install();
  f.here().envOverrides.OPENCODE_CONFIG_CONTENT='{}';
  await assert.rejects(adapter.prepare(f.ctx),{code:'ST_AI_EXISTING'});
  await assert.rejects(f.connect(),{code:'ST_AI_EXISTING'});
  assert.deepEqual(f.calls,[]);
});

test('同名通道冲突和鉴权失败均不会下载、写配置或打开会话',async t=>{
  const f=fixture(t);
  f.state.preflight=()=>{throw models.problem('ST_AI_EXISTING');};
  await assert.rejects(f.connect(),{code:'ST_AI_EXISTING'});
  assert.deepEqual(f.calls.splice(0),['preflight']);
  f.state.preflight=null;
  f.state.validate=()=>{throw models.problem('ST_AI_AUTH_FAILED');};
  await assert.rejects(f.connect(),{code:'ST_AI_AUTH_FAILED'});
  assert.deepEqual(f.calls,['preflight','auth']);
  assert.deepEqual(f.writes,[]);
});

test('程序下载失败或返回不可用路径时不写配置和密钥',async t=>{
  const f=fixture(t);
  f.state.download=()=>{throw models.problem('ST_ASSISTANT_NETWORK');};
  await assert.rejects(f.connect(),{code:'ST_ASSISTANT_NETWORK'});
  assert.deepEqual(f.calls.splice(0),['preflight','auth','download']);
  f.state.download=null;f.files.clear();
  await assert.rejects(f.connect(),{code:'ST_ASSISTANT_VERIFY'});
  assert.deepEqual(f.calls,['preflight','auth','download']);
  assert.deepEqual(f.writes,[]);
});

for(const [hook,last] of [['validate','auth'],['download','download'],['written','write'],['enroll','enroll']]){
  test('取消后停止后续步骤，最后完成 '+last,async t=>{
    const f=fixture(t);
    f.state[hook]=()=>f.controller.abort();
    await assert.rejects(f.connect(),{code:'ABORT_ERR'});
    assert.equal(f.calls.at(-1),last);
    assert.ok(!f.calls.includes('view'));
    if(last==='auth'||last==='download')assert.deepEqual(f.writes,[]);
  });
}

test('安装期间原插件卸载，旧请求不得对新插件操作',async t=>{
  const f=fixture(t);
  f.state.download=()=>{f.app.plugins.plugins.copilot={};};
  await assert.rejects(f.connect(),{code:'ABORT_ERR'});
  assert.deepEqual(f.calls,['preflight','auth','download']);
});

test('安装期间已有聊天启动，直接显示原聊天，不覆盖其设置',async t=>{
  const f=fixture(t),active={backendId:'claude',internalId:randomUUID()};
  f.state.download=()=>{f.state.active=active;};
  await f.connect();
  assert.equal(f.state.active,active);
  assert.deepEqual(f.calls,['preflight','auth','download','view']);
});

test('写入前再次读到不同配置，保留后来的改动并退出',async t=>{
  const f=fixture(t);
  f.state.selected=chosen;
  f.state.read=count=>{if(count===3)f.state.raw.theme='updated';};
  await assert.rejects(adapter.connect(f.ctx),{code:'ST_AI_CHANGED'});
  assert.equal(f.state.raw.theme,'updated');
  assert.deepEqual(f.calls,['download']);
  assert.deepEqual(f.writes,[]);
});

for(const phase of ['validate','download']){
  test('准备时设备变更不得把密钥或运行程序登记到另一设备 '+phase,async t=>{
    const f=fixture(t);
    if(phase==='validate')f.install();
    f.state[phase]=()=>{f.state.device=f.other;};
    const before=structuredClone(f.state.raw);
    await assert.rejects(f.connect(),{code:'ST_AI_CHANGED'});
    assert.deepEqual(f.state.raw,before);
    assert.deepEqual(f.writes,[]);
    assert.ok(!f.calls.includes('enroll'));
    assert.ok(!f.calls.includes('view'));
  });
}

test('模型已被禁用或界面无法打开时报告错误',async t=>{
  const f=fixture(t);
  f.manager.getSeedSelection=()=>prior;
  await assert.rejects(adapter.open(f.ctx,chosen),{code:'ST_AI_CONFIG'});
  assert.deepEqual(f.calls,[]);
  f.cp.activateAgentView=async()=>null;
  await assert.rejects(adapter.open(f.ctx),{code:'ST_AI_STARTUP'});
});

test('等待预加载时用户自行打开聊天，保留该聊天并跳过新建',async t=>{
  const f=fixture(t),active={backendId:'claude',internalId:randomUUID()};
  let ticks=0;
  f.manager.getPreloadStatus=()=>ticks?'ready':'pending';
  t.mock.method(globalThis,'setTimeout',fn=>{ticks++;f.state.active=active;queueMicrotask(fn);});
  await adapter.open(f.ctx,chosen);
  assert.equal(ticks,1);
  assert.equal(f.state.active,active);
  assert.deepEqual(f.calls,['view']);
});

test('检测后原模型已不可用，不沿用过期状态下载程序',async t=>{
  const f=fixture(t);
  f.state.selected=chosen;
  assert.equal(await adapter.prepare(f.ctx),'runtime');
  f.state.selected=null;
  await assert.rejects(adapter.connect(f.ctx),{code:'ST_AI_CHANGED'});
  assert.deepEqual(f.calls,[]);
});

test('验证期间出现自定义配置，不把用户凭据交给该通道',async t=>{
  const f=fixture(t);
  f.install();
  f.state.validate=()=>{f.here().envOverrides.OPENCODE_CONFIG_CONTENT='{}';};
  await assert.rejects(f.connect(),{code:'ST_AI_EXISTING'});
  assert.deepEqual(f.calls,['preflight','auth']);
  assert.deepEqual(f.writes,[]);
});

test('写入后 Copilot 仍未识别程序，不登记模型或打开空会话',async t=>{
  const f=fixture(t);
  f.cp.loadSettings=async()=>{f.calls.push('reload');};
  await assert.rejects(f.connect(),{code:'ST_AI_PROFILE'});
  assert.deepEqual(f.calls,['preflight','auth','download','write','reload']);
});

test('等待插件启动期间用户取消，不读取模型或写入程序配置',async t=>{
  const f=fixture(t);
  f.state.startup=()=>f.controller.abort();
  await assert.rejects(adapter.prepare(f.ctx),{code:'ABORT_ERR'});
  assert.deepEqual(f.calls,[]);
});
