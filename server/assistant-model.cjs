'use strict';
// Loaded by the desktop plugin only. The webview and sync service never receive credentials.
const https=require('node:https');
const providers=Object.freeze({
  deepseek:Object.freeze({displayName:'DeepSeek',providerType:'openai-compatible',catalogProviderId:'deepseek',
    baseUrl:'https://api.deepseek.com',list:'/models',keys:'https://platform.deepseek.com/api_keys'}),
  google:Object.freeze({displayName:'Gemini',providerType:'google',catalogProviderId:'google',
    baseUrl:'https://generativelanguage.googleapis.com',list:'/v1beta/models?pageSize=1000',keys:'https://aistudio.google.com/apikey'})
});
const problem=code=>Object.assign(new Error(code),{code});
function provider(id){
  if(!Object.hasOwn(providers,id))throw problem('ST_AI_PROVIDER');
  return providers[id];
}

// List the account's models without sending a prompt. Never put a key into a URL or
// follow a redirect with credentials. Only fixed first-party destinations are used.
function listModels(id,key,signal){
  const spec=provider(id);
  if(typeof key!=='string'||!/^[!-~]{8,1024}$/.test(key))throw problem('ST_AI_AUTH_FAILED');
  const headers=id==='google'?{'x-goog-api-key':key}:{Authorization:'Bearer '+key};
  return new Promise((resolve,reject)=>{
    let finished=false,req,timeout;
    function finish(code,result){
      if(finished)return;
      finished=true;
      clearTimeout(timeout);
      if(code){reject(problem(code));req?.destroy();}
      else resolve(result);
    }
    const failure=()=>finish(signal?.aborted?'ABORT_ERR':'ST_AI_NETWORK');
    try{
      req=https.get(spec.baseUrl+spec.list,{headers,signal,agent:false},response=>{
        const status=response.statusCode;
        if(status!==200){
          finish([400,401,403].includes(status)?'ST_AI_AUTH_FAILED':status===429?'ST_AI_RATE':'ST_AI_NETWORK');
          response.destroy();
          return;
        }
        let length=0;const blocks=[];
        response.on('data',chunk=>{
          length+=chunk.length;
          if(length>2*1024*1024)return finish('ST_AI_MODELS');
          blocks.push(chunk);
        });
        response.once('error',failure);
        response.once('aborted',failure);
        response.once('end',()=>{
          if(finished)return;
          try{finish(null,JSON.parse(Buffer.concat(blocks).toString('utf8')));}
          catch{finish('ST_AI_MODELS');}
        });
      });
      req.once('error',failure);
      timeout=setTimeout(failure,16000);
    }catch{failure();}
  });
}

function chooseModel(id,body){
  provider(id);
  let model;
  if(id==='deepseek'){
    const available=new Set((Array.isArray(body?.data)?body.data:[]).map(row=>row?.id));
    const first=['deepseek-flash','deepseek-v4-flash','deepseek-chat','deepseek-v4-pro','deepseek-reasoner'];
    model=first.find(m=>available.has(m))||[...available].find(m=>typeof m==='string'&&/^deepseek-v[\d.]+-(flash|pro)$/.test(m));
  }else{
    const options=(Array.isArray(body?.models)?body.models:[])
      .filter(row=>row?.supportedGenerationMethods?.includes?.('generateContent'))
      .map(row=>String(row?.name||'').replace(/^models\//,''))
      .filter(name=>/^gemini-\d+(?:\.\d+)?-(?:flash|flash-lite|pro)(?:-\d{3})?$/.test(name))
      .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));
    model=options.find(m=>/-flash(?:-\d{3})?$/.test(m))||options.find(m=>m.includes('flash-lite'))||options[0];
  }
  if(!model)throw problem('ST_AI_MODELS');
  return model;
}

function matchingModel(cp,id,model){
  const known=cp.modelManagement.catalogService?.getProvider?.(id)?.models?.[model];
  if(known?.id===model&&!known.isEmbedding)return known;
  // Model IDs are kept exactly as the provider lists them, without a provider prefix.
  return {id:model,displayName:model.replace(/^deepseek-/,'DeepSeek ').replace(/^gemini-/,'Gemini ')
    .replace(/-/g,' ').replace(/\b(flash|lite|pro|chat)\b/g,word=>word[0].toUpperCase()+word.slice(1))};
}

function hasKey(app,row){
  if(!row?.apiKeyKeychainId)return false;
  // Check the reference only. Do not read or duplicate the credential.
  try{
    const keys=app.secretStorage?.listSecrets?.();
    return !Array.isArray(keys)||keys.includes(row.apiKeyKeychainId);
  }catch{return true;}
}
function usableSelection(cp){
  const pick=cp.agentSessionManager?.getSeedSelection?.('opencode');
  if(!pick?.baseModelId)return null;
  const entries=cp.modelManagement?.backendConfigRegistry?.resolveEnabled?.('opencode')||[];
  for(const entry of entries){
    if(entry.state!=='ok')continue;
    const p=entry.provider,model=entry.configuredModel?.info?.id;
    if(!p||p.origin?.kind!=='byok')continue;
    if(pick.baseModelId!==(p.origin.catalogProviderId||p.providerId)+'/'+model)continue;
    if((p.requiresApiKey!==false||p.apiKeyKeychainId)&&!hasKey(cp.app,p))return null;
  }
  return pick;
}
function enrollment(cp,id){
  const spec=provider(id);
  const {providerRegistry,configuredModelRegistry}=cp.modelManagement;
  const native=providerRegistry.listByOrigin('agent').filter(row=>row.origin?.agentType==='opencode');
  if(native.some(row=>configuredModelRegistry.listByProvider(row.providerId)
    .some(m=>m.info?.id?.startsWith(id+'/'))))throw problem('ST_AI_EXISTING');
  const existing=providerRegistry.listByOrigin('byok').filter(row=>row.origin?.catalogProviderId===id);
  if(existing.length){
    const row=existing[0];
    // Do not route an official credential to an existing proxy, or replace a working key.
    const shared=row.apiKeyKeychainId&&providerRegistry.list?.().some(entry=>
      entry.providerId!==row.providerId&&entry.apiKeyKeychainId===row.apiKeyKeychainId);
    if(shared||existing.length!==1||row.providerType!==spec.providerType||
      row.baseUrl?.replace(/\/$/,'')!==spec.baseUrl||row.requiresApiKey===false||hasKey(cp.app,row)||
      Object.keys(row.extras||{}).length||row.enableCors)throw problem('ST_AI_EXISTING');
    return row;
  }
  return null;
}

async function enroll(cp,id,key,model){
  const {displayName,catalogProviderId,providerType,baseUrl}=provider(id);
  const existing=enrollment(cp,id);
  const info=matchingModel(cp,id,model);
  const api=cp.modelManagement;
  if(existing){
    // A moved vault can retain the model metadata without this device's secret.
    const pid=existing.providerId;
    const prior=api.configuredModelRegistry.getByWireId(pid,model);
    await api.providerRegistry.setApiKey(pid,key);
    const ref=prior?.configuredModelId||await api.configuredModelRegistry.add({providerId:pid,info});
    await api.backendConfigRegistry.enableModel('opencode',ref);
  }else{
    await api.setup.byok.setupProvider({displayName,catalogProviderId,providerType,baseUrl,
      apiKey:key,requiresApiKey:true,enableCors:false,models:[info],autoEnrollIn:['opencode']});
  }
  const manager=cp.agentSessionManager;
  const selected={baseModelId:id+'/'+model,effort:null};
  if(manager.getSeedSelection('opencode',selected)?.baseModelId!==selected.baseModelId)throw problem('ST_AI_CONFIG');
  if(!manager.getDefaultSelection?.('opencode')&&!manager.getActiveSession?.()&&!manager.getIsStarting?.()
    &&!manager.getSessions?.().length&&!manager.getLiveChatInputIds?.().length){
    await manager.persistDefaultSelection?.('opencode',selected);
  }
  return selected;
}

module.exports={problem,provider,providers,listModels,chooseModel,usableSelection,enrollment,enroll};
