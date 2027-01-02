'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {EventEmitter}=require('node:events');
const https=require('node:https');
const ai=require('../server/assistant-model.cjs');

// No real requests, keychain, or vault. Each request gets a fresh, disposable value.
function transport(t){
  const calls=[];
  t.mock.method(https,'get',(url,options,onResponse)=>{
    const req=new EventEmitter();
    req.destroy=()=>{req.destroyed=true;};
    const abort=()=>req.emit('error',new Error('cancelled'));
    if(options.signal?.aborted)queueMicrotask(abort);
    else options.signal?.addEventListener('abort',abort,{once:true});
    calls.push({url,options,req,reply(status,...chunks){
      const response=new EventEmitter();
      response.statusCode=status;
      response.destroy=()=>{response.destroyed=true;};
      onResponse(response);
      for(const chunk of chunks)if(!response.destroyed)response.emit('data',Buffer.from(chunk));
      if(!response.destroyed)response.emit('end');
    }});
    return req;
  });
  return calls;
}

const ds='deepseek-v4-flash',gem='gemini-2.5-flash';
const generate=name=>({name:'models/'+name,supportedGenerationMethods:['generateContent']});
const fixtures=[
  {id:'deepseek',model:ds,type:'openai-compatible',host:'https://api.deepseek.com',path:'/models',
    body:{data:[{id:'other'},{id:'deepseek-v4-pro'},{id:ds}]}},
  {id:'google',model:gem,type:'google',host:'https://generativelanguage.googleapis.com',
    path:'/v1beta/models?pageSize=1000',body:{models:[generate('gemini-2.5-pro'),
      generate('gemini-2.5-flash-preview'),generate('gemini-2.0-flash'),generate(gem),
      {name:'models/gemini-9-flash',supportedGenerationMethods:['embedContent']}]}}
];

for(const {id,model,host,path,body} of fixtures)test(id+' 只向官方接口发送认证头，读取分块返回的模型列表',async t=>{
  const calls=transport(t),value=randomUUID(),controller=new AbortController();
  const result=ai.listModels(id,value,controller.signal);
  assert.equal(calls.length,1);
  const {url,options,reply}=calls[0];
  assert.equal(url,host+path);
  assert.ok(!url.includes(value));
  assert.equal(options.signal,controller.signal);
  assert.equal(options.agent,false);
  assert.deepEqual(options.headers,id==='google'?{'x-goog-api-key':value}:{Authorization:'Bearer '+value});
  const json=JSON.stringify(body);
  reply(200,json.slice(0,9),json.slice(9));
  assert.equal(ai.chooseModel(id,await result),model);
});

test('不跟随重定向，鉴权、限流、网络和不可用模型错误均不回显凭据',async t=>{
  const calls=transport(t),value=randomUUID();
  for(const [status,code] of [[400,'ST_AI_AUTH_FAILED'],[401,'ST_AI_AUTH_FAILED'],[403,'ST_AI_AUTH_FAILED'],
    [429,'ST_AI_RATE'],[302,'ST_AI_NETWORK'],[503,'ST_AI_NETWORK'],[200,'ST_AI_MODELS']]){
    const before=calls.length,job=ai.listModels('deepseek',value);
    calls.at(-1).reply(status,value);
    await assert.rejects(job,err=>err.code===code&&err.message===code&&!String(err.stack).includes(value));
    assert.equal(calls.length,before+1);
    assert.ok(calls.at(-1).req.destroyed);
  }
  const oversized=ai.listModels('google',value);
  calls.at(-1).reply(200,Buffer.alloc(2*1024*1024+1,32),'{}');
  await assert.rejects(oversized,{code:'ST_AI_MODELS'});
  const interrupted=ai.listModels('google',value);
  calls.at(-1).req.emit('error',new Error(value));
  await assert.rejects(interrupted,{code:'ST_AI_NETWORK',message:'ST_AI_NETWORK'});
});

test('取消后销毁请求，即使随后收到有效响应也不再继续',async t=>{
  const calls=transport(t),controller=new AbortController();
  const job=ai.listModels('deepseek',randomUUID(),controller.signal);
  controller.abort();
  calls[0].reply(200,JSON.stringify(fixtures[0].body));
  await assert.rejects(job,{code:'ABORT_ERR'});
  assert.ok(calls[0].req.destroyed);
});

test('请求超时后释放连接，迟到的模型列表无效',async t=>{
  const calls=transport(t);
  let expire;
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
    assert.ok(ms>0&&ms<=30000);
    expire=fn;
  });
  const pending=ai.listModels('google',randomUUID());
  expire();
  calls[0].reply(200,JSON.stringify(fixtures[1].body));
  await assert.rejects(pending,{code:'ST_AI_NETWORK'});
  assert.ok(calls[0].req.destroyed);
});

test('未知渠道、非法输入和不支持对话的模型不进入配置',t=>{
  const calls=transport(t);
  for(const id of ['__proto__','constructor','https://proxy.invalid/']){
    assert.throws(()=>ai.listModels(id,randomUUID()),{code:'ST_AI_PROVIDER'});
  }
  for(const value of ['',undefined,[randomUUID()],randomUUID()+'\r\n',randomUUID().repeat(32)]){
    assert.throws(()=>ai.listModels('google',value),{code:'ST_AI_AUTH_FAILED'});
  }
  assert.equal(calls.length,0);
  assert.throws(()=>ai.chooseModel('google',{models:[generate('gemini-2.5-flash-image')]}),{code:'ST_AI_MODELS'});
  assert.throws(()=>ai.chooseModel('deepseek',{data:[{id:'other/channel'}]}),{code:'ST_AI_MODELS'});
});

// Mirror the Copilot 4.1.1 registries. Enabled lists hold UUIDs, while a session
// selects a provider/model wire ID. A migrated pointer may outlive its secret.
function copilot(){
  const providers=[],models=[],secrets=new Map(),writes=[],defaults=[];
  const enabled={chat:[randomUUID()],opencode:[]};
  const state={active:null,sessions:[],liveInputs:[],starting:false,preferred:null};
  const catalog={};
  const app={secretStorage:{listSecrets:()=>[...secrets.keys()],getSecret:()=>assert.fail('unexpected read')}};
  function addProvider(fields={}){
    const row={providerId:randomUUID(),displayName:'DeepSeek',providerType:'openai-compatible',
      origin:{kind:'byok',catalogProviderId:'deepseek'},requiresApiKey:true,
      baseUrl:fixtures[0].host,apiKeyKeychainId:null,...fields};
    providers.push(row);return row;
  }
  const providerRegistry={
    list:()=>providers.slice(),
    listByOrigin:kind=>providers.filter(p=>p.origin.kind===kind),
    get:id=>providers.find(p=>p.providerId===id),
    async setApiKey(id,value){
      const row=this.get(id);
      row.apiKeyKeychainId??=randomUUID();
      secrets.set(row.apiKeyKeychainId,value);
      writes.push(id);
    }
  };
  const configuredModelRegistry={
    listByProvider:id=>models.filter(m=>m.providerId===id),
    getByWireId:(pid,id)=>models.find(m=>m.providerId===pid&&m.info.id===id),
    async add({providerId,info}){
      assert.ok(providerRegistry.get(providerId));
      assert.equal(this.getByWireId(providerId,info.id),undefined);
      const configuredModelId=randomUUID();
      models.push({configuredModelId,providerId,info});return configuredModelId;
    }
  };
  const backendConfigRegistry={
    get:b=>({enabledModels:enabled[b]}),
    async enableModel(b,id){
      assert.ok(models.some(m=>m.configuredModelId===id));
      if(!enabled[b].includes(id))enabled[b].push(id);
    },
    resolveEnabled:b=>enabled[b].map(configuredModelId=>{
      const configuredModel=models.find(m=>m.configuredModelId===configuredModelId);
      const provider=providerRegistry.get(configuredModel?.providerId);
      return provider?{state:'ok',provider,configuredModel,configuredModelId}:{state:'broken',configuredModelId};
    })
  };
  const setup={byok:{async setupProvider({apiKey,catalogProviderId,models:infos,autoEnrollIn=['chat','opencode'],...fields}){
    assert.ok(fields.displayName);
    assert.ok(fields.providerType);
    assert.ok(fields.baseUrl);
    assert.equal(fields.requiresApiKey,true);
    const {providerId}=addProvider({...fields,origin:{kind:'byok',catalogProviderId}});
    await providerRegistry.setApiKey(providerId,apiKey);
    const configuredModelIds=[];
    for(const info of infos){
      const id=await configuredModelRegistry.add({providerId,info});
      configuredModelIds.push(id);
      for(const b of autoEnrollIn)await backendConfigRegistry.enableModel(b,id);
    }
    return {providerId,configuredModelIds};
  }}};
  const modelManagement={providerRegistry,configuredModelRegistry,backendConfigRegistry,setup,
    catalogService:{getProvider:id=>catalog[id]}};
  const agentSessionManager={
    getActiveSession:()=>state.active,getSessions:()=>state.sessions,getIsStarting:()=>state.starting,
    getLiveChatInputIds:()=>state.liveInputs,
    getDefaultSelection:()=>state.preferred,
    async persistDefaultSelection(b,pick){assert.equal(b,'opencode');defaults.push(pick);state.preferred=pick;},
    getSeedSelection(b,preferred){
      const choices=[];
      for(const {state:status,provider:p,configuredModel:m} of backendConfigRegistry.resolveEnabled(b)){
        if(status!=='ok')continue;
        if(p.origin.kind==='agent')choices.push(m.info.id);
        else if(p.apiKeyKeychainId||p.requiresApiKey===false)choices.push((p.origin.catalogProviderId||p.providerId)+'/'+m.info.id);
      }
      return [preferred,state.preferred].find(s=>s&&choices.includes(s.baseModelId))??
        (choices.length?{baseModelId:choices[0],effort:null}:null);
    }
  };
  return {cp:{app,modelManagement,agentSessionManager},providers,models,secrets,writes,defaults,
    state,enabled,catalog,addProvider,addModel:async (p,id)=>configuredModelRegistry.add({providerId:p.providerId,info:{id,displayName:id}})};
}

for(const {id,model,type,host} of fixtures)test(id+' 初次配置使用官方 BYOK 字段，只启用 OpenCode',async()=>{
  const f=copilot(),value=randomUUID(),chat=[...f.enabled.chat];
  const info={id:model,displayName:'Catalog model',toolCall:true,modalities:{input:['text'],output:['text']}};
  f.catalog[id]={models:{[model]:info}};
  const result=await ai.enroll(f.cp,id,value,model);
  assert.deepEqual(result,{baseModelId:id+'/'+model,effort:null});
  assert.deepEqual(f.defaults,[result]);
  assert.deepEqual(ai.usableSelection(f.cp),result);
  assert.equal(f.providers.length,1);
  const p=f.providers[0];
  assert.deepEqual(p.origin,{kind:'byok',catalogProviderId:id});
  assert.equal(p.providerType,type);
  assert.equal(p.baseUrl,host);
  assert.equal(p.requiresApiKey,true);
  assert.equal(p.enableCors,false);
  assert.equal(f.secrets.get(p.apiKeyKeychainId),value);
  assert.deepEqual(f.models[0].info,info);
  assert.deepEqual(f.enabled,{chat,opencode:[f.models[0].configuredModelId]});
  assert.ok(!JSON.stringify([f.providers,f.models,f.defaults]).includes(value));
});

test('已有密钥、代理、同名多通道及自定义参数都不得被二次配置覆盖',async()=>{
  for(const fields of [{baseUrl:'https://proxy.invalid/v1'},{enableCors:true},{extras:{custom:true}},
    {requiresApiKey:false},{providerType:'google'},'present','duplicate']){
    const f=copilot(),p=f.addProvider(typeof fields==='string'?{}:fields);
    if(fields==='present'){p.apiKeyKeychainId=randomUUID();f.secrets.set(p.apiKeyKeychainId,randomUUID());}
    if(fields==='duplicate')f.addProvider();
    const before=structuredClone(f.providers);
    await assert.rejects(ai.enroll(f.cp,'deepseek',randomUUID(),ds),{code:'ST_AI_EXISTING'});
    assert.deepEqual(f.providers,before);
    assert.deepEqual(f.writes,[]);
    assert.deepEqual(f.models,[]);
    assert.deepEqual(f.defaults,[]);
  }
});

test('同步来的密钥指针还被代理通道引用时拒绝补钥，避免两个通道共享同一凭据',async()=>{
  const f=copilot(),pointer=randomUUID();
  const p=f.addProvider({apiKeyKeychainId:pointer});
  const custom=f.addProvider({origin:{kind:'byok'},baseUrl:'https://proxy.invalid/v1',apiKeyKeychainId:pointer});
  f.enabled.opencode.push(await f.addModel(p,ds),await f.addModel(custom,'custom'));
  const before=structuredClone([f.providers,f.models,f.enabled]);
  await assert.rejects(ai.enroll(f.cp,'deepseek',randomUUID(),ds),{code:'ST_AI_EXISTING'});
  assert.deepEqual([f.providers,f.models,f.enabled],before);
  assert.deepEqual(f.writes,[]);
  assert.equal(f.secrets.size,0);
});

test('不能确认系统中密钥已缺失时保护原有引用',async()=>{
  for(const listSecrets of [undefined,()=>{throw new Error('unavailable');}]){
    const f=copilot(),pointer=randomUUID();
    f.addProvider({apiKeyKeychainId:pointer});
    f.cp.app.secretStorage.listSecrets=listSecrets;
    await assert.rejects(ai.enroll(f.cp,'deepseek',randomUUID(),ds),{code:'ST_AI_EXISTING'});
    assert.deepEqual(f.writes,[]);
  }
});

test('真正无需密钥的本地模型能继续使用，原有配置不变',async()=>{
  const f=copilot();
  const p=f.addProvider({origin:{kind:'byok'},displayName:'Local',requiresApiKey:false,baseUrl:'http://127.0.0.1:11434/v1'});
  f.enabled.opencode.push(await f.addModel(p,'local'));
  const before=structuredClone([f.providers,f.models,f.enabled]);
  assert.deepEqual(ai.usableSelection(f.cp),{baseModelId:p.providerId+'/local',effort:null});
  assert.deepEqual([f.providers,f.models,f.enabled],before);
  assert.deepEqual(f.writes,[]);
});

test('允许免密的通道如果曾绑定密钥，换机后密钥丢失也不可用',async()=>{
  const f=copilot(),pointer=randomUUID();
  const p=f.addProvider({origin:{kind:'byok'},displayName:'Local',requiresApiKey:false,
    baseUrl:'http://127.0.0.1:11434/v1',apiKeyKeychainId:pointer});
  f.enabled.opencode.push(await f.addModel(p,'local'));
  f.secrets.set(pointer,randomUUID());
  assert.equal(ai.usableSelection(f.cp).baseModelId,p.providerId+'/local');
  f.secrets.clear();
  assert.equal(ai.usableSelection(f.cp),null);
  assert.equal(p.apiKeyKeychainId,pointer);
  assert.deepEqual(f.writes,[]);
});

test('OpenCode 已自行管理同名模型时，即使还有缺钥的通道也不覆盖',async()=>{
  for(const moved of [false,true]){
    const f=copilot(),p=f.addProvider({origin:{kind:'agent',agentType:'opencode'},requiresApiKey:false});
    f.enabled.opencode.push(await f.addModel(p,'deepseek/'+ds));
    if(moved)f.addProvider({apiKeyKeychainId:randomUUID()});
    const original=ai.usableSelection(f.cp);
    assert.equal(original.baseModelId,'deepseek/'+ds);
    await assert.rejects(ai.enroll(f.cp,'deepseek',randomUUID(),ds),{code:'ST_AI_EXISTING'});
    assert.deepEqual(ai.usableSelection(f.cp),original);
    assert.deepEqual(f.writes,[]);
  }
});

test('只和官方服务重名的自定义通道保留独立地址、密钥、启用状态和默认模型',async()=>{
  const f=copilot(),secret=randomUUID();
  const p=f.addProvider({origin:{kind:'byok'},baseUrl:'https://proxy.invalid/v1',apiKeyKeychainId:randomUUID()});
  f.secrets.set(p.apiKeyKeychainId,secret);
  const ref=await f.addModel(p,'custom');
  f.enabled.opencode.push(ref);
  f.state.preferred={baseModelId:p.providerId+'/custom',effort:null};
  const before=structuredClone(p),original=ai.usableSelection(f.cp);
  assert.equal(original.baseModelId,p.providerId+'/custom');
  try{await ai.enroll(f.cp,'deepseek',randomUUID(),ds);}
  catch(err){assert.equal(err.code,'ST_AI_EXISTING');}
  assert.deepEqual(f.cp.modelManagement.providerRegistry.get(p.providerId),before);
  assert.equal(f.secrets.get(p.apiKeyKeychainId),secret);
  assert.ok(!f.writes.includes(p.providerId));
  assert.ok(f.enabled.opencode.includes(ref));
  assert.deepEqual(ai.usableSelection(f.cp),original);
  assert.deepEqual(f.defaults,[]);
});

test('迁移设备后仅补回缺失密钥，复用模型 UUID，保留原模型及普通聊天设置',async()=>{
  const f=copilot(),value=randomUUID(),pointer=randomUUID(),chat=[...f.enabled.chat];
  const p=f.addProvider({apiKeyKeychainId:pointer,baseUrl:fixtures[0].host+'/'});
  await f.addModel(p,'deepseek-chat');
  const existing=await f.addModel(p,ds);
  f.enabled.opencode.push(existing);
  const before=structuredClone(f.models);
  assert.equal(ai.usableSelection(f.cp),null);
  const selected=await ai.enroll(f.cp,'deepseek',value,ds);
  assert.deepEqual(f.writes,[p.providerId]);
  assert.equal(f.secrets.get(pointer),value);
  assert.equal(f.providers.length,1);
  assert.deepEqual(f.models,before);
  assert.deepEqual(f.enabled,{chat,opencode:[existing]});
  assert.deepEqual(ai.usableSelection(f.cp),selected);
});

test('换机补钥时模型清单有变化，仅追加新模型并保留旧模型',async()=>{
  const f=copilot(),p=f.addProvider({apiKeyKeychainId:randomUUID()});
  const oldRef=await f.addModel(p,'deepseek-chat');
  f.enabled.opencode.push(oldRef);
  const old=structuredClone(f.models[0]);
  const result=await ai.enroll(f.cp,'deepseek',randomUUID(),ds);
  assert.equal(result.baseModelId,'deepseek/'+ds);
  assert.equal(f.models.length,2);
  assert.deepEqual(f.models[0],old);
  assert.equal(f.models[1].providerId,p.providerId);
  assert.equal(f.models[1].info.id,ds);
  assert.ok(f.models[1].info.displayName);
  assert.deepEqual(f.enabled.opencode,[oldRef,f.models[1].configuredModelId]);
});

test('原有默认、活动及后台会话、启动中的会话和带草稿的标签保持不变',async()=>{
  for(const prior of [{preferred:{baseModelId:'other/model',effort:'high'}},{active:{backendId:'opencode'}},
    {sessions:[{backendId:'opencode',chatInputId:randomUUID()}]},{liveInputs:[randomUUID()]},{starting:true}]){
    const f=copilot();
    Object.assign(f.state,prior);
    const before=structuredClone(f.state);
    await ai.enroll(f.cp,'deepseek',randomUUID(),ds);
    assert.deepEqual(f.state,before);
    assert.deepEqual(f.defaults,[]);
  }
});
