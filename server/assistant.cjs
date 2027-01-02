'use strict';
// Desktop-only adapter for the unmodified Copilot bundled with the teacher vault.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const models=require('./assistant-model.cjs');
const runtime=require('./assistant-runtime.cjs');
const {problem}=models;
const OPENCODE='opencode',DEVICE='obsidian-copilot:device-id:v1';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function check(ctx){
  if(ctx.signal.aborted||ctx.app.plugins?.plugins?.copilot!==ctx.cp)throw problem('ABORT_ERR');
  if(ctx.boundDevice&&ctx.app.loadLocalStorage(DEVICE)!==ctx.boundDevice)throw problem('ST_AI_CHANGED');
}
async function waitForStartup(ctx){
  if(ctx.cp.whenStarted){
    let timer;
    try{
      await Promise.race([ctx.cp.whenStarted(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(problem('ST_AI_STARTUP')),35000);
      })]);
    }catch{throw problem('ST_AI_STARTUP');}
    finally{clearTimeout(timer);}
  }
  check(ctx);
  if(ctx.cp.isStarted?.()===false||!ctx.cp.agentSessionManager)throw problem('ST_AI_STARTUP');
}
function session(manager){
  return manager.getStartingBackendId?.()||manager.getActiveSession?.()?.backendId;
}
function record(v){return !!v&&typeof v==='object'&&!Array.isArray(v);}
function readProfile(data,device){
  const mode=data?.agentMode??{};
  const profiles=mode.deviceProfiles??{};
  const here=profiles[device]??{};
  const settings=here.opencode??mode.backends?.opencode??{};
  if(![data,mode,profiles,here,settings].every(record))throw problem('ST_AI_PROFILE');
  return {mode,profiles,here,settings};
}
async function snapshot(ctx){
  check(ctx);
  const {app,cp}=ctx;
  const data=(await cp.loadData())??{};
  const device=app.loadLocalStorage(DEVICE);
  check(ctx);
  const {mode,profiles,here,settings}=readProfile(data,device);
  const manager=cp.agentSessionManager;
  const running=session(manager);
  if(running||(mode.activeBackend&&mode.activeBackend!==OPENCODE))return {native:true};
  if(!device||typeof device!=='string'||['__proto__','constructor','prototype','unknown'].includes(device))throw problem('ST_AI_PROFILE');
  const selected=models.usableSelection(cp);
  const configured=settings.binaryPath;
  const present=typeof configured==='string'&&!!configured&&fs.existsSync(configured);
  const installed=present&&manager.isBackendInstalled?.(OPENCODE)!==false;
  if(installed&&selected)return {native:true};
  // A newer third-party plugin can still use its own UI. Do not guess its storage format.
  if(cp.manifest?.version!=='4.1.1')return {native:true};
  if(!installed&&configured&&settings.binarySource==='custom'&&!runtime.isOwnPath(configured,ctx.folder)&&
    !/[\\/]shuangti-sync[\\/]runtime[\\/]opencode(?:\.exe)?$/i.test(configured))throw problem('ST_AI_CUSTOM');
  return {data,device,mode,profiles,here,settings,installed,selected};
}
function allowsKeys(state){
  if(state.settings?.envOverrides?.OPENCODE_CONFIG_CONTENT)throw problem('ST_AI_EXISTING');
}
async function prepare(ctx){
  await waitForStartup(ctx);
  const state=await snapshot(ctx);
  if(state.native)return 'open';
  if(!state.selected){
    allowsKeys(state);
    return 'key';
  }
  return 'runtime';
}
function putRuntime(state,bin){
  const {mode,profiles,here,data,device}=state;
  const managed=path.join(os.homedir(),'.obsidian-copilot','opencode',bin.version,'bin',process.platform==='win32'?'opencode.exe':'opencode');
  const binarySource=path.relative(managed,bin.path)===''?'managed':'custom';
  return {...data,agentMode:{...mode,deviceProfiles:{...profiles,[device]:{...here,
    opencode:{...here.opencode,binaryPath:bin.path,binaryVersion:bin.version,binarySource}}}}};
}
async function register(ctx,bin){
  // A download can take minutes. Re-read the current profile, including other devices
  // and in-flight edits. Never hydrate or re-save an old snapshot through cp.saveData.
  const state=await snapshot(ctx);
  if(state.native||state.installed)return state;
  if(ctx.cp.agentSessionManager.getIsStarting?.())throw problem('ST_AI_CHANGED');
  if(!path.isAbsolute(bin.path)||!fs.existsSync(bin.path))throw problem('ST_ASSISTANT_VERIFY');
  const next=putRuntime(state,bin);
  const now=(await ctx.cp.loadData())??{};
  check(ctx);
  if(JSON.stringify(now)!==JSON.stringify(state.data)||ctx.app.loadLocalStorage(DEVICE)!==state.device||
     session(ctx.cp.agentSessionManager))throw problem('ST_AI_CHANGED');
  // Plugin.prototype.saveData is the same raw snapshot writer used by Copilot's
  // own bootstrap. Its override expects *hydrated* device and license fields.
  await ctx.writeRaw(ctx.cp,next);
  check(ctx);
  await ctx.cp.loadSettings();
  check(ctx);
  if(ctx.cp.agentSessionManager.isBackendInstalled?.(OPENCODE)===false)throw problem('ST_AI_PROFILE');
  return state;
}

async function open(ctx,selection){
  check(ctx);
  const {cp}=ctx,manager=cp.agentSessionManager;
  if(selection&&!session(manager)){
    // Provider changes can briefly restart a preloaded backend. Let Copilot finish
    // that work before requesting a chat, and never interrupt an existing one.
    for(let n=0;n<120&&manager.getPreloadStatus?.(OPENCODE)==='pending';n++){
      await pause(100);check(ctx);
    }
    if(!session(manager)&&!manager.getIsStarting?.()){
      const seed=manager.getSeedSelection(OPENCODE,selection);
      if(seed?.baseModelId!==selection.baseModelId)throw problem('ST_AI_CONFIG');
      const preferred=manager.getSeedSelection(OPENCODE);
      const chat=preferred?.baseModelId===selection.baseModelId?
        await manager.getOrCreateActiveSession():await manager.createSession(OPENCODE,undefined,selection);
      check(ctx);
      if(!manager.getActiveSession?.()&&chat?.internalId)manager.setActiveSession?.(chat.internalId);
    }
  }
  check(ctx);
  const leaf=await cp.activateAgentView(true);
  if(leaf===null)throw problem('ST_AI_STARTUP');
}

async function connect(ctx,id,key){
  let state=await snapshot(ctx);
  if(state.native)return open(ctx);
  // Neither a late download nor key verification may mutate another device profile.
  ctx={...ctx,boundDevice:state.device};
  check(ctx);
  const {cp,signal,onProgress,folder}=ctx;
  let model;
  if(id){
    allowsKeys(state);
    models.enrollment(cp,id);
    onProgress({phase:'key'});
    const inventory=await models.listModels(id,key,signal);
    check(ctx);
    model=models.chooseModel(id,inventory);
  }else if(!state.selected)throw problem('ST_AI_CHANGED');
  if(!state.installed){
    const bin=await runtime.ensureRuntime({folder,signal,onProgress});
    check(ctx);
    onProgress({phase:'setup'});
    state=await register(ctx,bin);
    if(state.native)return open(ctx);
  }
  check(ctx);
  let selection=state.selected;
  if(model){
    const current=await snapshot(ctx);
    if(current.native)return open(ctx);
    allowsKeys(current);
    onProgress({phase:'setup'});
    if(session(cp.agentSessionManager))throw problem('ST_AI_CHANGED');
    selection=await models.enroll(cp,id,key,model);
  }
  check(ctx);
  onProgress({phase:'chat'});
  await open(ctx,selection);
}

module.exports={prepare,connect,open,readProfile,putRuntime,providers:models.providers};
