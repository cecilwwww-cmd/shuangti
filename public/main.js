import {$,$$,E,APP,icon,brand,btn,toast,modal,stored,closeDialogs,hostCommand,embedded,visit,isAdminApp,connection,safeId} from './base.js';
import {chooseRole,login,confirmCourse} from './auth.js';
import {shell,installShell,showMessageCount,nav,notifyTask,renderShared} from './shell.js';
import {renderDesk} from './desk.js';
import {renderAssignment} from './assignment.js';
import {renderLead} from './lead.js';
import {renderAdmin} from './admin/admin.js';
import {renderLearning} from './learning/index.js';

const palettes=['linen','ocean','night'];
const preference=embedded?new URLSearchParams(location.search).get('theme'):null;
if(palettes.includes(preference)){
  stored.set('theme',preference);
  const url=new URL(location.href);url.searchParams.delete('theme');
  history.replaceState(null,'',url.pathname+url.search+url.hash);
}
document.documentElement.dataset.theme=palettes.includes(stored.get('theme'))?stored.get('theme'):'linen';
const root=$('#app');
const isLearning=new Set(['students','student','boards','qa','assessment','records']);
const frameToken='st.role.'+(isAdminApp?'admin':'teacher');
let serial=0,source=null,cleanup,clock,listener,active=false,pending=false,inflight=null,pollTimer=null;
let pingTime=0,badAttempts=0,requestNo=0,lastAccepted=0,route=0,busyRoute=0;
const needsRecords=view=>['student','students','records'].includes(view);
const ctx={
  role:isAdminApp?'admin':'', view:'home', params:{}, state:{}, config:{}, classId:'',
  firstCode:'', escape:E,icon,api,refresh,toast,switchTerm,go,signOut,afterLogin,settings:{},live:true,
  get readonly(){return this.role==='lead'||!this.state.term||!!this.state.term.archived;},
  get aiEnabled(){return !!this.config.aiEnabled;},
  get canSend(){return !!this.state.term&&!this.state.term.archived;},
  blobUrl:id=>`/api/files/${safeId(id)}?role=${ctx.role}`,
  analyze:async record=>api('/api/analyze',{id:record.id,termId:ctx.state.term.id,version:record.version,epoch:ctx.state.students.find(x=>x.id===record.studentId)?.epoch}),
  notifyTask:(student,record)=>notifyTask(ctx,student,record)
};
function flagLive(ok) {
  ctx.live=ok;
  if(ok){badAttempts=0;pingTime=Date.now();}
  const el=$('#net');
  if(el){el.hidden=ok;el.textContent=ok?'':'连接中断 · 重试';}
}
async function api(path,body,method=body===undefined?'GET':'POST',extra={}){
  if(!path.startsWith('/api/'))throw new Error('请求地址无效');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),path==='/api/analyze'?80000:30000);
  const role=ctx.role, mySerial=serial;
  const headers={...extra,Accept:'application/json','X-Role':role};
  if(body!==undefined)headers['Content-Type']='application/json';
  let res,obj;
  try{
    res=await fetch(path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers,
      body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});
    obj=await res.json();
  }catch{
    if(mySerial===serial)flagLive(false);
    throw new Error(method==='GET'?'暂时连不上工作台，请检查网络后重试。':'尚未确认保存结果，请保留内容并在联网后核对。');
  }finally{clearTimeout(timeout);}
  if(mySerial!==serial)throw new Error('页面已切换，请重新查看。');
  if(!res.ok){
    const err=Object.assign(new Error(obj.error||'请求失败，请稍后重试。'),{status:res.status,code:obj.code});
    if(res.status===401 && active && path!=='/api/password' && path!=='/api/logout')expire('登录已失效，请重新登录。');
    throw err;
  }
  flagLive(true);return obj;
}
function finish(){
  if(typeof cleanup==='function')cleanup();cleanup=undefined;listener?.abort();listener=null;
}
function stop(){
  active=false;serial++;route++;busyRoute=0;inflight=null;source?.close();source=null;clearInterval(clock);clearTimeout(pollTimer);
  finish();closeDialogs();pending=false;ctx.view='home';ctx.params={};ctx.classId='';ctx.state={};ctx.settings={};
  document.title=APP;
}
function expire(notice){
  sessionStorage.removeItem(frameToken);stop();login(ctx,ctx.role,false,notice);
}
async function signOut(){
  try {await api('/api/logout',{});}
  catch(e){if(e.status!==401){toast('未能退出，请恢复连接后再试。');return;}}
  sessionStorage.removeItem(frameToken);stop();chooseRole(ctx);
}
function hasEdits(){
  return !!$('dialog[open],#page [data-editing]') || !!document.activeElement?.closest('#page input,#page textarea,[contenteditable="true"],#page select,.tool-search input');
}
// Drafts live only in this authenticated tab. A live classroom update should
// never turn an in-progress personal reminder into an empty input.
function restoreTodo(){
  const form=$('#quick-todo');
  if(!form)return;
  const fields=form.elements;
  const saved=ctx.settings.quick;
  if(saved){
    fields.text.value=saved.text;fields.due.value=saved.due;
    if(saved.key)form.dataset.saveKey=saved.key;
  }
  const remember=()=>{ctx.settings.quick={text:fields.text.value,due:fields.due.value,key:form.dataset.saveKey};};
  form.addEventListener('input',remember);
  form.addEventListener('submit',remember);
  form.addEventListener('reset',()=>{delete ctx.settings.quick;});
}
function render(){
  if(!active)return;
  const prev=$('#scroll')?.scrollTop||0;
  finish();listener=new AbortController();
  root.innerHTML=shell(ctx);
  installShell(ctx,listener.signal);
  const page=$('#page');
  try{
    if(isLearning.has(ctx.view))cleanup=renderLearning(ctx,page);
    else if(['messages','tasks','links'].includes(ctx.view))cleanup=renderShared(ctx,page);
    else if(ctx.role==='leader'&&ctx.view==='assignment')cleanup=renderAssignment(ctx,page);
    else if(isAdminApp)cleanup=renderAdmin(ctx,page);
    else if(ctx.role==='lead')cleanup=renderLead(ctx,page);
    else {cleanup=renderDesk(ctx,page);restoreTodo();}
    if(typeof cleanup!=='function')cleanup=undefined;
  }catch(err){
    console.error('工作台页面加载失败',err);cleanup=undefined;
    page.innerHTML=`<section class="vacant"><strong>暂时无法打开这一页</strong><button class="btn" data-nav="home">返回工作台</button></section>`;
  }
  flagLive(ctx.live);$('#scroll').scrollTop=prev;pending=false;
}
async function go(view,params={}){
  if(!active)return;
  const allowed=nav(ctx).map(i=>i[0]);
  if(!allowed.includes(view)&&view!=='student'&&view!=='links'&&view!=='records')view='home';
  const intent=++route;
  closeDialogs();
  busyRoute=0;
  if(isAdminApp&&needsRecords(view)&&ctx.state.compact){
    const page=$('#page');busyRoute=intent;
    page.setAttribute('aria-busy','true');
    const hint=setTimeout(()=>{if(route===intent)toast('正在载入当前课程的学生档案…');},550);
    try{
      if(!await loadState(ctx.state.term?.id,'detail',view,intent)||!active||intent!==route)return;
    }catch(e){if(intent===route&&active)toast(e.message);return;}
    finally{clearTimeout(hint);page.removeAttribute('aria-busy');if(busyRoute===intent)busyRoute=0;}
  }
  ctx.view=view;ctx.params=params||{};
  if($('#scroll'))$('#scroll').scrollTop=0;
  render();
  const heading=$('#page h1')||$('#page');
  if(heading&&!$('dialog[open]')){heading.tabIndex=-1;heading.focus({preventScroll:true});}
}
// Keep routes in the current account and term only. The host echoes an opaque
// key to the originating page, never a URL, user ID, or task content.
function openNotice(key){
  if(!active||busyRoute||typeof key!=='string')return false;
  const kind=key.split('.')[0],target=ctx.settings.notices?.get(kind);
  if(!target||target.key!==key||target.me!==ctx.state.me.id||target.term!==ctx.state.term?.id)return false;
  ctx.settings.notices.delete(kind);
  if(!embedded)window.focus();
  if(hasEdits())toast('已保留当前编辑内容，请完成编辑后再查看提醒。');
  else ctx.go(target.view,target.params);
  return true;
}
if(embedded)window.addEventListener('st-notification',event=>{
  if(openNotice(event.detail))event.preventDefault();
});
function desktopNotice(kind,text,view,params={}){
  if(!text)return;
  try{
    const key=kind+'.'+crypto.randomUUID();
    const notices=ctx.settings.notices??=new Map();
    notices.set(kind,{key,view,params,me:ctx.state.me.id,term:ctx.state.term?.id});
    if(!hostCommand('notify',{text,key})&&window.Notification?.permission==='granted'){
      const notice=new Notification(APP,{body:text,tag:'shuangti-'+kind});
      notice.onclick=event=>{event?.preventDefault();openNotice(key);};
    }
  }catch{/* Desktop reminders are optional. Keep the in-app alert and sync. */}
}
function notify(state){
  const mine=state.me.id;
  const oldMessages=new Set(ctx.state.messages.map(m=>m.id));
  const count=state.messages.filter(m=>m.toId===mine&&!m.read&&!oldMessages.has(m.id)).length;
  const oldTasks=new Map(ctx.state.tasks.map(t=>[t.id,t]));
  const tasks=state.tasks.filter(t=>t.toId===mine&&!t.done&&!oldTasks.has(t.id)).length;
  const replies=state.tasks.filter(t=>{
    const old=oldTasks.get(t.id);
    return t.fromId===mine&&old&&((t.done&&!old.done)||t.feedback!==old.feedback);
  }).length;
  const previousIds=new Set(ctx.state.students.map(p=>p.id));
  const assigned=state.students.filter(s=>s.active!==false&&!previousIds.has(s.id)).length;
  const links=state.links.filter(l=>l.active!==false&&l.fromId!==mine&&!ctx.state.links.some(p=>p.id===l.id&&p.active!==false)).length;
  const pupils=assigned&&['assistant','leader'].includes(ctx.role);
  const other=[count?`${count} 条新消息`:'',pupils?`${assigned} 位新学生`:'',links?`${links} 份新资料`:''].filter(Boolean).join('，');
  const incoming=tasks?`${tasks} 项新任务`:'',outgoing=replies?`${replies} 项任务有反馈`:'';
  const desc=[incoming,outgoing,other].filter(Boolean).join('，');
  if(!desc)return;
  toast(desc);
  if(stored.get('notify.'+mine)==='yes'){
    desktopNotice('other',other,count?'messages':pupils?'students':'links');
    desktopNotice('in',incoming,'tasks',ctx.role==='leader'?{direction:'in',tab:'open'}:{tab:'open'});
    desktopNotice('out',outgoing,'tasks',ctx.role==='leader'?{direction:'out',tab:'all'}:{tab:'all'});
  }
}
// Replace the visible roster immediately after a transfer. Unrelated drafts never
// need to leave this tab. Editors for the transferred student must close first.
function reviseRoster(affected) {
  const remaining=new Map(ctx.state.tasks.map(t=>[t.id,t]));
  const taskStillHere=id=>{
    const t=remaining.get(id);
    return t&&!affected.has(t.studentId);
  };
  for(const id of ctx.settings.feedback?.keys()||[])if(!taskStillHere(id))ctx.settings.feedback.delete(id);
  let closed=false;
  for(const d of $$('dialog.sheet[open]')){
    if(d.dataset.taskId&&!taskStillHere(d.dataset.taskId)||d.querySelector('[data-found-id]')||
       d.dataset.composeTask&&affected.has(d.querySelector('[name=studentId]')?.value)){
      d.close();closed=true;
    }else if(d.dataset.composeTask){
      for(const o of d.querySelectorAll('[name=studentId] option'))if(affected.has(o.value))o.remove();
    }
  }
  const editor=$('dialog.ly-dialog[open][data-editing]');
  if(editor&&editor.dataset.studentId&&!affected.has(editor.dataset.studentId)){
    // Keep a still-authorised teacher's edit in place. Remove the old list
    // behind the modal until it closes, including any stacked record panels.
    for(const panel of $$('dialog.ly-dialog[open]'))if(panel!==editor)panel.close();
    $('.ly-page')?.replaceChildren();
    if(!editor.dataset.rebuild){
      editor.dataset.rebuild='yes';
      editor.addEventListener('close',()=>{if(active&&editor.dataset.rebuild==='yes')render();},{once:true});
    }
    toast('学生分工已更新，正在编辑的内容已保留。');
    return;
  }
  if(editor){editor.dataset.rebuild='';closed=true;}
  finish(); // Capture any in-progress Q&A form before pruning its student ID.
  const drafts=ctx.settings.qaDrafts;
  for(const [key,draft] of drafts||[]){
    if(affected.has(draft.values.studentId)||affected.has(JSON.parse(key)[2])){
      drafts.delete(key);closed=true;
    }
  }
  if(ctx.view==='student'&&affected.has(ctx.params.id)){
    ctx.view='home';ctx.params={};
  }else if(ctx.view==='qa'&&affected.has(ctx.params.studentId))ctx.params={};
  toast(closed?'分工已更新，已关闭涉及转交学生的内容。':'已按最新分工更新学生名单。');
  render();
}
async function loadState(id,mode='manual',target=ctx.view,intent=route){
  const ticket=++requestNo,stamp=serial;
  const query=new URLSearchParams();
  if(id)query.set('termId',id);
  const compact=isAdminApp&&!needsRecords(target);
  if(compact)query.set('compact','1');
  if(mode==='live'&&id&&id===ctx.state.term?.id&&!!ctx.state.compact===compact){
    query.set('knownUser',ctx.state.me.id);
    query.set('knownVersion',String(ctx.state.version));
  }
  let state;
  try{state=await api('/api/state'+(query.size?'?'+query:''));}
  catch(err){
    if(!id||![403,404].includes(err.status))throw err;
    if(mode==='switch')throw new Error('所选课程已不可用，请重新选择或联系管理员。');
    state=await api('/api/state'+(compact?'?compact=1':''));
  }
  if(ticket<lastAccepted||stamp!==serial||intent!==route)return false;
  if(state.unchanged)return false;
  lastAccepted=ticket;
  if(state.me.role!==ctx.role)throw new Error('当前账号没有这一身份的授权。');
  if(active&&state.me.id!==ctx.state.me?.id){expire('浏览器中账号已切换，请重新登录。');return false;}
  const same=ctx.state.term?.id===state.term?.id;
  if(mode==='live'&&same&&ctx.state.version===state.version&&!!state.compact===!!ctx.state.compact)return false;
  const reset=active&&(!same||(!ctx.state.term?.archived&&state.term?.archived));
  // A refresh after saving can reach the same revision before the event stream.
  if(active&&!reset&&mode!=='switch'&&ctx.state.version!==state.version)notify(state);
  const affected=new Set();
  if(active&&!reset&&ctx.role!=='admin'){
    const epochs=new Map(state.students.map(s=>[s.id,s.epoch]));
    for(const old of ctx.state.students)if(epochs.get(old.id)!==old.epoch)affected.add(old.id);
  }
  if(ctx.classId&&!state.classes.some(c=>c.id===ctx.classId))ctx.classId='';
  Object.assign(ctx.state,state);
  if(reset)ctx.settings={};
  if(reset&&mode!=='switch'){
    closeDialogs();ctx.params={};ctx.view='home';ctx.classId='';
    toast('课程已更新，已按最新权限显示。');render();return false;
  }
  if(affected.size&&mode!=='switch'){reviseRoster(affected);return false;}
  return true;
}
async function refresh(redraw=true){
  if(!active)return;
  const changed=await loadState(ctx.state.term?.id);
  if(changed&&redraw)render();
  return ctx.state;
}
function syncSoon(){
  if(!active)return;
  clearTimeout(pollTimer);
  if(inflight||busyRoute){pollTimer=setTimeout(syncSoon,300);return;}
  const stamp=serial;
  inflight=loadState(ctx.state.term?.id,'live').then(changed=>{
    if(!active||stamp!==serial)return;
    if(changed||pending){
      if(hasEdits()){
        // Update read-only details without rebuilding a form or losing typed work.
        pending=true;showMessageCount(ctx);
        if(changed)for(const panel of $$('dialog[open][data-watch]'))panel.dispatchEvent(new Event('st-live'));
      }
      else render();
    }
  }).catch(()=>{if(active&&stamp===serial&&++badAttempts>1)flagLive(false);}).finally(()=>{if(stamp===serial)inflight=null;});
}
function subscribe(){
  source?.close();clearInterval(clock);
  source=new EventSource('/api/events?role='+ctx.role);
  source.onmessage=e=>{
    pingTime=Date.now();
    try{if(JSON.parse(e.data).version===ctx.state.version&&ctx.live)return;}catch{}
    clearTimeout(pollTimer);
    pollTimer=setTimeout(syncSoon,180);
  };
  source.onerror=()=>{if(active){clearTimeout(pollTimer);pollTimer=setTimeout(syncSoon,750);}};
  clock=setInterval(()=>{if(!source||source.readyState!==1||Date.now()-pingTime>45000)syncSoon();},12000);
}
async function switchTerm(id){
  const old=active;
  if(!ctx.state.me)return;
  if(id&&ctx.state.term?.id!==id){
    const intent=++route;busyRoute=intent;
    try{if(!await loadState(id,'switch','home',intent))return;}
    finally{if(busyRoute===intent)busyRoute=0;}
  }
  if(old)closeDialogs();
  ctx.classId='';ctx.view='home';ctx.params={};
  ctx.settings={};active=true;sessionStorage.setItem(frameToken,JSON.stringify({role:ctx.role,term:ctx.state.term?.id||'',who:ctx.state.me.id}));
  if($('#scroll'))$('#scroll').scrollTop=0;
  render();subscribe();
}
async function afterLogin(me,resumeTerm,restore=false){
  await loadState(resumeTerm);
  if(me?.id!==ctx.state.me.id)throw new Error('登录信息已切换，请重新进入。');
  if(isAdminApp||restore)await switchTerm(ctx.state.term?.id);
  else confirmCourse(ctx);
}
async function start(){
  try{
    const query=new URLSearchParams(location.hash.slice(1));
    if(isAdminApp&&query.has('activate')){ctx.firstCode=query.get('activate');history.replaceState(null,'',location.pathname+location.search);}
    ctx.config=await api('/api/config');
    const previous=JSON.parse(sessionStorage.getItem(frameToken)||'null');
    if(previous&&!ctx.firstCode&&(ctx.config.roles||['lead','assistant','admin']).includes(previous.role)&&(previous.role==='admin')===isAdminApp){
      ctx.role=previous.role;
      try {await afterLogin({id:previous.who},previous.term,true);return;}catch{sessionStorage.removeItem(frameToken);stop();}
    }
    const url=new URL(location.href);
    const role=url.searchParams.get('practice');
    if(role){
      url.searchParams.delete('practice');
      history.replaceState(null,'',url.pathname+url.search+url.hash);
      if(ctx.config.demo===true&&!isAdminApp&&url.searchParams.get('teacherTab')==='1'&&
        !url.searchParams.has('institution')&&['assistant','lead','leader'].includes(role)){
        const user=ctx.config.accounts.find(u=>u.role===role);
        if(user){
          try{
            ctx.role=role;
            const {me}=await api('/api/login',{username:user.username,password:user.password,role});
            await afterLogin(me,undefined,true);
            if(role==='leader')await go('assignment');
            return;
          }catch{stop();toast('请点体验身份进入示例班。');}
        }
      }
    }
    chooseRole(ctx);
  }catch{
    const meeting=embedded&&new URLSearchParams(location.search).get('meeting')==='1';
    root.innerHTML=`<section class="splash">${brand()}<p>${meeting?'暂时连不上同网演示。若主持人已结束演示，请退出并恢复原连接。':'暂时无法连接服务'}</p>
      ${btn('','重新连接','id="retry"','primary')}
      ${btn('',meeting?'退出同网演示':'更换机构地址','id="change"')}
      ${embedded?btn('package-open','软件更新','data-release','text'):''}</section>`;
    $('#retry').onclick=start;
    $('#change').onclick=meeting?()=>hostCommand('local'):connection;
    if(embedded)$('[data-release]',root).onclick=()=>hostCommand('release');
  }
}
window.addEventListener('online',syncSoon);
window.addEventListener('offline',()=>flagLive(false));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncSoon();});
function catchUp(){if(pending)setTimeout(()=>{if(pending&&!hasEdits())render();},120);}
document.addEventListener('focusout',catchUp);
document.addEventListener('close',catchUp,true);
start();
