import {$,$$,E,APP,icon,brand,btn,toast,modal,stored,closeDialogs,hostCommand,embedded,visit,isAdminApp,connection,safeId} from './base.js';
import {chooseRole,login,confirmCourse} from './auth.js';
import {shell,installShell,showMessageCount,nav,notifyTask,renderShared} from './shell.js';
import {hasQueuedMessages,clearQueuedMessages} from './sharing.js';
import {prepareDeviceLogin} from './device-login.js';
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
let reconnectTimer=null,streamAttempts=0,pollAt=0,retryAt=0,lastSync=0;
let hintTimer=null,failureEpoch=0;
const backoff=n=>Math.min(30000,1200*2**Math.min(n,5))+Math.floor(Math.random()*350);
const needsRecords=view=>['student','students','records'].includes(view);
const ctx={
  role:isAdminApp?'admin':'', view:'home', params:{}, state:{}, config:{}, classId:'',
  firstCode:'', escape:E,icon,api,refresh,toast,switchTerm,go,signOut,afterLogin,settings:{},live:true,
  get readonly(){return this.role==='lead'||!this.state.term||!!this.state.term.archived;},
  get aiEnabled(){return !!this.config.aiEnabled;},
  get canSend(){return !!this.state.term&&!this.state.term.archived;},
  syncSoon:()=>scheduleSync(180),
  blobUrl:id=>`/api/files/${safeId(id)}?role=${ctx.role}`,
  analyze:async record=>api('/api/analyze',{id:record.id,termId:ctx.state.term.id,version:record.version,epoch:ctx.state.students.find(x=>x.id===record.studentId)?.epoch}),
  notifyTask:(student,record)=>notifyTask(ctx,student,record)
};
function paintNetwork(){
  const el=$('#net');
  if(!el)return;
  el.hidden=ctx.live||hintTimer!==null;
  const button=$('.sync-control button');
  if(button)button.title=el.hidden?'刷新':'正在自动重连，点击立即刷新';
}
function lostContact(){
  if(!active)return;
  failureEpoch++;
  if(ctx.live){
    ctx.live=false;
    hintTimer=setTimeout(()=>{hintTimer=null;paintNetwork();},12000);
  }
  scheduleSync(1200);
}
function confirmed(epoch,notifyRecovery=true){
  // An earlier request can finish after a newer outage. Only a fresh,
  // authenticated state response can release this tab's recovery listeners.
  if(epoch!==failureEpoch)return;
  const recovered=active&&!ctx.live&&notifyRecovery;
  lastSync=Date.now();retryAt=badAttempts=0;ctx.live=true;
  clearTimeout(hintTimer);hintTimer=null;paintNetwork();
  if(recovered)window.dispatchEvent(new Event('st-sync-restored'));
}
async function api(path,body,method=body===undefined?'GET':'POST',extra={},timeoutMs){
  if(!path.startsWith('/api/'))throw new Error('请求地址无效');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),timeoutMs??(path==='/api/analyze'?80000:30000));
  const role=ctx.role, mySerial=serial;
  const headers={...extra,Accept:'application/json','X-Role':role};
  if(body!==undefined)headers['Content-Type']='application/json';
  let res,obj;
  try{
    res=await fetch(path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers,
      body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});
    obj=await res.json();
  }catch{
    if(mySerial===serial)lostContact();
    if(mySerial!==serial)throw new Error('页面已切换，请重新查看。');
    throw Object.assign(new Error(method==='GET'?'暂时连不上工作台，请检查网络后重试。':'尚未确认保存结果，请保留内容并在联网后核对。'),{network:true,status:0});
  }finally{clearTimeout(timeout);}
  if(mySerial!==serial)throw new Error('页面已切换，请重新查看。');
  if(!res.ok){
    if(res.status===408||res.status===429||res.status>=500)lostContact();
    const err=Object.assign(new Error(obj.error||'请求失败，请稍后重试。'),{status:res.status,code:obj.code});
    if(res.status===401 && active && path!=='/api/password' && path!=='/api/logout')expire('登录已失效，请重新登录。');
    throw err;
  }
  return obj;
}
function finish(){
  if(typeof cleanup==='function')cleanup();cleanup=undefined;listener?.abort();listener=null;
}
function stop(){
  ctx.settings.alerts?.dispose();
  clearQueuedMessages(ctx);
  active=false;serial++;route++;busyRoute=0;inflight=null;source?.close();source=null;clearInterval(clock);clearTimeout(pollTimer);
  clearTimeout(reconnectTimer);clearTimeout(hintTimer);
  reconnectTimer=hintTimer=pollTimer=null;retryAt=badAttempts=streamAttempts=0;
  ctx.live=true;failureEpoch++;
  finish();closeDialogs();pending=false;ctx.view='home';ctx.params={};ctx.classId='';ctx.state={};ctx.settings={};
  document.title=APP;
}
function expire(notice){
  if(hasQueuedMessages(ctx))notice+=' 未确认的消息已停止补发，登录后请核对「已发送」。';
  sessionStorage.removeItem(frameToken);stop();login(ctx,ctx.role,false,notice);
}
function confirmLeaving(label){
  if(!hasQueuedMessages(ctx))return true;
  return new Promise(resolve=>modal('还有消息未确认送达',
    '<p>继续会停止补发并清空本页发件箱。已发送的消息不会撤回，建议先查看「消息」。</p>',
    {submit:label,close:'留在这里',onSubmit:()=>resolve(true),onClose:()=>resolve(false)}));
}
async function signOut(){
  const stamp=serial;
  if(!await confirmLeaving('继续退出')||stamp!==serial||!active)return;
  try{await ctx.forgetLogin?.();}
  catch{toast('未能清除本机登录，请在 Obsidian 的双提设置中清除保持登录。');return;}
  if(stamp!==serial)return;
  clearQueuedMessages(ctx);
  sessionStorage.removeItem(frameToken);
  try {await api('/api/logout',{});}
  catch(e){
    if(stamp!==serial)return;
    if(e.status!==401){
      if(!ctx.canRemember){toast('未能退出，请恢复连接后再试。');return;}
      stop();chooseRole(ctx);toast('已退出本机并清除保持登录。网络中断，服务器会话将在到期后失效。');return;
    }
  }
  if(stamp!==serial)return;
  stop();chooseRole(ctx);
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
  paintNetwork();$('#scroll').scrollTop=prev;pending=false;
  ctx.settings.alerts?.viewed();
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
    // The teacher workbench makes a single sound for a batch. Keep the
    // optional operating-system banners from making a second sound.
    const options=isAdminApp?{}:{silent:true};
    if(!hostCommand('notify',{text,key,...options})&&window.Notification?.permission==='granted'){
      const notice=new Notification(APP,{body:text,tag:'shuangti-'+kind,...options});
      notice.onclick=event=>{event?.preventDefault();openNotice(key);};
    }
  }catch{/* Desktop reminders are optional. Keep the in-app alert and sync. */}
}
// A temporarily hidden task can reappear when a student is reassigned.
// Remember only IDs, for this authenticated page and course, never content.
function arrivals(kind,rows,mine){
  const known=ctx.settings.knownItems??={};
  const seen=known[kind]??=new Set(ctx.state[kind].map(row=>row.id));
  const fresh=[];
  for(const row of rows){
    if(seen.has(row.id))continue;
    seen.add(row.id);
    if(row.toId===mine&&row.fromId!==mine&&!row.read&&!row.done)fresh.push(row.id);
  }
  return fresh;
}
function notify(state){
  const mine=state.me.id;
  const messages=arrivals('messages',state.messages,mine);
  const assignedTasks=arrivals('tasks',state.tasks,mine);
  const count=messages.length,tasks=assignedTasks.length;
  const oldTasks=new Map(ctx.state.tasks.map(t=>[t.id,t]));
  const replies=state.tasks.filter(t=>{
    const old=oldTasks.get(t.id);
    return t.fromId===mine&&t.toId!==mine&&old&&((t.done&&!old.done)||t.feedback!==old.feedback);
  }).length;
  const previousIds=new Set(ctx.state.students.map(p=>p.id));
  const assigned=state.students.filter(s=>s.active!==false&&!previousIds.has(s.id)).length;
  const links=state.links.filter(l=>l.active!==false&&l.fromId!==mine&&!ctx.state.links.some(p=>p.id===l.id&&p.active!==false)).length;
  const pupils=assigned&&['assistant','leader'].includes(ctx.role);
  const other=[count?`${count} 条新消息`:'',pupils?`${assigned} 位新学生`:'',links?`${links} 份新资料`:''].filter(Boolean).join('，');
  const incoming=tasks?`${tasks} 项新任务`:'',outgoing=replies?`${replies} 项任务有反馈`:'';
  const desc=[incoming,outgoing,other].filter(Boolean).join('，');
  if(!desc)return;
  if(tasks||count)ctx.settings.alerts?.receive(assignedTasks,messages);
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
    showMessageCount(ctx);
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
  const ticket=++requestNo,stamp=serial,epoch=failureEpoch;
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
  if(state.unchanged===true){
    if(query.get('knownUser')!==ctx.state.me?.id||id!==ctx.state.term?.id||
       query.get('knownVersion')!==String(ctx.state.version))return false;
    lastAccepted=ticket;confirmed(epoch);
    return false;
  }
  if(state.me.role!==ctx.role)throw new Error('当前账号没有这一身份的授权。');
  if(active&&state.me.id!==ctx.state.me?.id){expire('浏览器中账号已切换，请重新登录。');return false;}
  lastAccepted=ticket;
  const same=ctx.state.term?.id===state.term?.id;
  if(mode==='live'&&same&&ctx.state.version===state.version&&!!state.compact===!!ctx.state.compact){
    confirmed(epoch);return false;
  }
  const reset=active&&(!same||(!ctx.state.term?.archived&&state.term?.archived));
  // A refresh after saving can reach the same revision before the event stream.
  if(active&&!reset&&mode!=='switch'&&ctx.state.version!==state.version&&state.term&&!state.term.archived)notify(state);
  const affected=new Set();
  if(active&&!reset&&ctx.role!=='admin'){
    const epochs=new Map(state.students.map(s=>[s.id,s.epoch]));
    for(const old of ctx.state.students)if(epochs.get(old.id)!==old.epoch)affected.add(old.id);
  }
  if(ctx.classId&&!state.classes.some(c=>c.id===ctx.classId))ctx.classId='';
  // Older institution servers omit unsupported fields after an update or rollback.
  for(const key of ['classDuties','features','assignment'])if(!(key in state))delete ctx.state[key];
  Object.assign(ctx.state,state);
  if(reset){
    ctx.settings.alerts?.dispose();
    if(hasQueuedMessages(ctx))toast('课程已变化，已停止补发。请核对原课程的「已发送」。');
    clearQueuedMessages(ctx);ctx.settings={};
  }
  confirmed(epoch,!reset&&mode!=='switch');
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
  else if(changed)showMessageCount(ctx);
  return changed&&ctx.live?ctx.state:null;
}
// Keep the earliest requested refresh. A burst of heartbeats must not keep
// postponing it, and a later notification during a read needs one more pass.
function scheduleSync(delay=0){
  if(!active)return;
  const now=Date.now(),at=Math.max(now+delay,retryAt);
  if(pollTimer!==null&&pollAt<=at)return;
  clearTimeout(pollTimer);
  pollAt=at;pollTimer=setTimeout(syncSoon,at-now);
}
function syncSoon(){
  if(!active)return;
  clearTimeout(pollTimer);pollTimer=null;
  if(Date.now()<retryAt){scheduleSync();return;}
  if(inflight||busyRoute){scheduleSync(350);return;}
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
  }).catch(()=>{
    if(!active||stamp!==serial)return;
    retryAt=Date.now()+backoff(badAttempts++);
    if(ctx.live)lostContact();
    scheduleSync();
  }).finally(()=>{if(stamp===serial)inflight=null;});
}
function streamLost(stream){
  if(!active||stream!==source)return;
  source=null;stream?.close();
  // A broken push channel does not mean state reads or writes are offline.
  scheduleSync(450);
  reconnectTimer=setTimeout(connectStream,backoff(streamAttempts++));
}
function connectStream(){
  clearTimeout(reconnectTimer);reconnectTimer=null;
  if(!active)return;
  source?.close();source=null;
  const began=pingTime=Date.now();
  let stream;
  try{stream=source=new EventSource('/api/events?role='+ctx.role);}
  catch{streamLost(null);return;}
  stream.onmessage=e=>{
    if(!active||stream!==source)return;
    pingTime=Date.now();
    // Some intermediaries repeatedly accept a connection, then cut it.
    // Reset backoff only after a sustained connection with real messages.
    if(pingTime-began>=18000)streamAttempts=0;
    try{if(JSON.parse(e.data).version===ctx.state.version&&ctx.live)return;}catch{}
    scheduleSync(180);
  };
  stream.onerror=()=>streamLost(stream);
}
function subscribe(){
  clearInterval(clock);clearTimeout(pollTimer);pollTimer=null;
  streamAttempts=0;connectStream();
  clock=setInterval(()=>{
    const now=Date.now();
    // Old servers send version heartbeats every 20 s. Replace silent or
    // permanently closed streams, even when the browser never fired error.
    if(source&&(source.readyState===2||now-pingTime>48000))streamLost(source);
    const degraded=!source||source.readyState!==1||streamAttempts||!ctx.live;
    if(!inflight&&now-lastSync>=(degraded?10000:60000))scheduleSync();
  },5000);
}
function wakeSync(online=false){
  if(!active)return;
  if(online)retryAt=0;
  if(!source||source.readyState===2||Date.now()-pingTime>48000)connectStream();
  syncSoon();
}
async function switchTerm(id){
  const old=active;
  if(!ctx.state.me)return;
  if(id&&ctx.state.term?.id!==id){
    const stamp=serial,from=ctx.state.term?.id;
    if(old&&(!await confirmLeaving('继续切换')||stamp!==serial||ctx.state.term?.id!==from))return;
    if(old)clearQueuedMessages(ctx);
    const intent=++route;busyRoute=intent;
    try{if(!await loadState(id,'switch','home',intent))return;}
    finally{if(busyRoute===intent)busyRoute=0;}
  }
  if(old)closeDialogs();
  ctx.classId='';ctx.view='home';ctx.params={};
  if(!old)ctx.settings={};
  active=true;sessionStorage.setItem(frameToken,JSON.stringify({role:ctx.role,term:ctx.state.term?.id||'',who:ctx.state.me.id}));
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
    const device=embedded&&!isAdminApp&&new URLSearchParams(location.search).get('deviceLogin')==='1'?
      prepareDeviceLogin(ctx):null;
    const previous=JSON.parse(sessionStorage.getItem(frameToken)||'null');
    if(previous&&!ctx.firstCode&&(ctx.config.roles||['lead','assistant','admin']).includes(previous.role)&&(previous.role==='admin')===isAdminApp){
      ctx.role=previous.role;
      try {await afterLogin({id:previous.who},previous.term,true);return;}catch{sessionStorage.removeItem(frameToken);stop();}
    }
    if(device&&await device.resume(afterLogin,stop))return;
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
window.addEventListener('online',()=>wakeSync(true));
window.addEventListener('offline',lostContact);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)wakeSync();});
function catchUp(){if(pending)setTimeout(()=>{if(pending&&!hasEdits())render();},120);}
document.addEventListener('focusout',catchUp);
document.addEventListener('close',catchUp,true);
start();
