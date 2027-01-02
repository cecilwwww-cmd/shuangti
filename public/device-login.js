import {hostCommand,toast} from './base.js';

// The embedded teacher page can ask the host to remember a *successful* login.
// Neither the request logged by the host bridge nor the one-use reply contains
// a password. Only the submitting page can return its form through the guest IPC.
const staff=new Set(['assistant','lead','leader']);
export function prepareDeviceLogin(ctx){
  const url=new URL(location.href),cfg=ctx.config;
  if(url.origin!=='http://127.0.0.1:'+url.port||!url.port||url.pathname!=='/'||
     url.searchParams.get('obsidian')!=='1'||url.searchParams.get('institution')!=='1'||
     url.searchParams.has('teacherTab')||url.searchParams.has('meeting')||url.searchParams.has('practice')||
     cfg?.app!=='shuangti'||cfg.demo!==false||!/^STC1-[\w-]{56}$/.test(cfg.cloudCode)||
     !Array.isArray(cfg.accounts)||cfg.accounts.length)return null;
  const here=()=>ctx.config===cfg&&location.origin===url.origin&&location.pathname===url.pathname;
  function ask(op,value){
    if(!here())return Promise.reject(Error('页面已切换'));
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID(),controller=new AbortController();
      let taken=false;
      const done=reply=>{
        clearTimeout(timer);controller.abort();value=null;
        if(here()&&reply?.ok)resolve(reply);
        else reject(Error('本机登录设置未完成'));
      };
      const timer=setTimeout(()=>done(null),4500);
      if(op==='save')window.addEventListener('st-device-collect',ev=>{
        if(taken||!here()||ev.detail?.id!==id)return;
        taken=true;ev.detail.value=value;value=null;
      },{signal:controller.signal});
      window.addEventListener('st-device-result',ev=>{
        if(ev.detail?.id===id)done(ev.detail);
      },{signal:controller.signal});
      if(!hostCommand('device-login',{op,id}))done(null);
    });
  }
  ctx.canRemember=true;
  ctx.forgetLogin=()=>ask('forget');
  ctx.rememberLogin=record=>record.remember?ask('save',record):ask('forget');
  return {async resume(afterLogin,stop){
    let saved;
    try{saved=await ask('resume');}
    catch{return false;}
    if(!saved.ticket||!here()||!staff.has(saved.role)||!cfg.roles?.includes(saved.role))return false;
    ctx.role=saved.role;
    let me;
    try{
      // The authenticated local child replaces the empty body. Its ticket is
      // single-use and valid on this exact channel for only a few seconds.
      ({me}=await ctx.api('/api/login',{},'POST',{'X-ST-Login':saved.ticket},15000));
    }catch(err){
      ctx.role='';
      if([400,401,403].includes(err.status)){
        await ctx.forgetLogin().catch(()=>{});
        toast('保存的登录已失效，请用当前密码登录。');
      }else toast('暂时未能自动登录，请检查网络或手动登录。');
      return false;
    }
    if(!here()||me?.id!==saved.userId||me?.role!==saved.role||!me.id){
      await ctx.forgetLogin().catch(()=>{});
      await ctx.api('/api/logout',{}).catch(()=>{});
      ctx.role='';toast('账号或身份有变，请重新登录。');return false;
    }
    try{await afterLogin(me,saved.termId,true);return true;}
    catch(err){
      stop();ctx.role='';
      if(err.status===401||err.status===403)await ctx.forgetLogin().catch(()=>{});
      toast('课程暂未加载，请稍后登录。');return false;
    }
  }};
}
