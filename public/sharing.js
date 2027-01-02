import {$,$$,E,ROLE,icon,empty,tag,btn,ibtn,modal,ask,option,when,safeId,contacts,avatar,formField,pickLabel,day,dateShort,toast,visit,relevant,personName,studentName,className} from './base.js';
import {lessonOf,questionOf} from './learning/model.js';
import {teachingClasses,studentAssistantIds,isStudentAssistant} from './class-leads.js';
function request(ctx,type){
  const termId=ctx.state.term.id,key=crypto.randomUUID();
  return async (data,id='')=>{
    if(termId!==ctx.state.term?.id||!ctx.canSend)throw new Error('学期已切换或封存，请回到工作台。');
    return ctx.api('/api/'+type+(id?'/'+safeId(id):''),{...data,termId},id?'PATCH':'POST',id?{}:{'Idempotency-Key':key});
  };
}
export function tabs(items,active,attr='data-tab'){
  return `<div class="switches">${items.map(([id,title,count])=>`<button type="button" ${attr}="${E(id)}" aria-pressed="${id===active}">${E(title)}${count==null?'':`<span>${count}</span>`}</button>`).join('')}</div>`;
}
// 一名联席可以兼带多个班。接收人和可关联学生都从当前班的在读名单计算。
const sharedRoster=ctx=>ctx.role==='lead'&&(ctx.state.features?.multiLead===true||ctx.state.features?.multiAssistant===true);
export function teachingScope(ctx,role=''){
  const classId=ctx.role==='lead'?(ctx.classId||''):'';
  const students=relevant(ctx.state,classId);
  const multi=sharedRoster(ctx);
  if(multi&&classId&&!teachingClasses(ctx.state).some(c=>c.id===classId))return {classId,students:[],people:[]};
  const people=role==='assistant'?contacts(ctx.state).filter(u=>u.role==='assistant'||u.role==='leader')
    .sort((a,b)=>Number(a.role==='leader')-Number(b.role==='leader')):contacts(ctx.state,role);
  // A second lead is displayed on the roster, never added as a recipient.
  if(!classId&&!multi)return {classId,students,people};
  const ids=new Set(students.flatMap(p=>studentAssistantIds(ctx.state,p)));
  return {classId,students,people:people.filter(u=>u.role==='leader'||u.role==='assistant'&&ids.has(u.id))};
}
function scopeHint(ctx,classId,task=false){
  if(!classId)return '';
  return `<p class="hint">可以选择组长和「${E(className(ctx.state,classId))}」的联席${task?'和学生':''}。跨班发送请先在顶部选择「全部班级」。</p>`;
}
function checkScope(ctx,originalClass,toIds,studentId=''){
  if(!originalClass&&!sharedRoster(ctx)&&!(ctx.role==='lead'&&studentId))return;
  const {classId,people,students}=teachingScope(ctx);
  const allowed=new Set(people.map(u=>u.id));
  if(originalClass!==classId||toIds.some(id=>!allowed.has(id))||
    (studentId&&!students.some(p=>p.id===studentId&&isStudentAssistant(ctx.state,p,toIds[0])))){
    throw new Error('班级或联席分工已更新，请保留内容并重新核对接收人和学生。');
  }
}
// The assignment list is a directory, not permission to share student records.
function recipientInfo(people,showLogin=false){
  const names=new Map();
  for(const p of people)names.set(p.name,(names.get(p.name)||0)+1);
  return people.map(p=>{
    const extra=names.get(p.name)>1?p.username||p.id.slice(-6):showLogin&&p.username;
    return ROLE[p.role]+(extra?' · '+extra:'');
  });
}
export function sendTask(ctx,student,record,who='') {
  if(!ctx.canSend||ctx.role==='assistant')return;
  const s=ctx.state,{classId,students,people:available}=teachingScope(ctx,ctx.role==='leader'?'':'assistant'),send=request(ctx,'tasks');
  const leader=ctx.role==='leader';
  if(leader&&(student||record))return toast('请从「发任务」分配普通任务，学生原题由对应主讲发给负责老师。');
  const currentStudent=student&&students.find(p=>p.id===student.id);
  const epoch=student?.epoch;
  if(student&&(!currentStudent||currentStudent.epoch!==epoch||currentStudent.classId!==student.classId||
       currentStudent.assistantId!==student.assistantId||currentStudent.secondaryAssistantId!==student.secondaryAssistantId)||
    record&&(!student||record.studentId!==student.id)){
    return toast('这名学生的班级或联席已变更，请重新核对分工。');
  }
  // A student or an original record must go to exactly one current teacher.
  // Keep the student fixed and let the lead choose between both assignees.
  const people=student?available.filter(u=>isStudentAssistant(s,currentStudent,u.id)):available;
  const choose=!!student&&people.length>1;
  const multiple=!student&&!record&&ctx.config?.roles?.includes('leader')&&people.length>1;
  if(!people.length&&ctx.role==='leader')return toast('请先在主控台邀请老师并开设班级。');
  if(classId&&!people.length)return toast('当前班级还没有可联系的联席，请先核对分工。');
  const target=who||(leader||choose?'':people[0]?.id);
  if(leader&&target&&!people.some(u=>u.id===target))return toast('这位老师已不在本期可接收名单中。');
  const info=recipientInfo(people),labels=people.map((u,i)=>[u.id,u.name+' · '+info[i]]);
  if(leader||choose)labels.unshift(['','选择接收老师']);
  if(!leader&&(!people.length||target&&!people.some(p=>p.id===target)))return toast('请先在主控台为学生分配在岗联席。');
  const title=student?`跟进${student.name}的${record?(lessonOf(record)||'')+(questionOf(record)||record.title||'作答')+'订正':'学习进度'}`:'';
  const d=modal('发任务',
    `${choose?'<p class="hint">两位老师共带这名学生。请选择一位接收任务。</p>':student?'':scopeHint(ctx,classId,true)}${pickLabel('接收人',labels,target,'toId')}
    ${multiple?`<button class="small-link recipient-mode" type="button" data-multiple>${icon('users-round',16)} 同时发给多人</button>
      <div data-task-people hidden>${recipients(ctx,people,[target])}<p class="hint"><span data-selected-count aria-live="polite"></span>每位老师独立反馈。${leader?'':'涉及具体学生时，请单独发给负责老师。'}</p></div>`:''}
    ${leader?'':`<label class="field">关联学生${student?'':'（可选）'}<select name="studentId"></select></label>`}
    ${record?`<div class="hint">${icon('link',15)} 将带上原记录 · ${E(record.title)}</div>`:''}
    ${formField('title','任务',title,'required maxlength="200" placeholder="例如，查看第 4 题的订正"')}
    ${formField('body','补充说明（可选）','','rows="3" maxlength="5000" placeholder="需要反馈哪些内容？"','textarea')}
    ${formField('due','截止日期',day(1),'','date')}`,
    {submit:'发送任务',onSubmit:async(v,form)=>{
      const multi=multiple&&form.dataset.multi==='yes';
      const toIds=multi?selected(form):[form.elements.toId.value];
      const studentId=leader||multi?'':student?.id||form.elements.studentId.value||'';
      if(student){
        if(!toIds[0])throw new Error('请选择一位接收老师。');
        if(!people.some(u=>u.id===toIds[0])||ctx.state.students.find(x=>x.id===student.id)?.epoch!==epoch)
          throw new Error('班级或联席分工已更新，请重新核对接收人和学生。');
      }
      if(leader){
        const available=new Set(contacts(ctx.state).map(u=>u.id));
        if(!toIds[0])throw new Error('请选择接收老师。');
        if(toIds.some(id=>!available.has(id)))throw new Error('可联系的老师已变化，请重新核对接收人。');
      }
      checkScope(ctx,classId,toIds,studentId);
      const item={title:v.title,body:v.body,due:v.due};
      const delivered=multi?'已发给 '+toIds.length+' 位老师':'已发送给'+personName(s,toIds[0],'老师');
      await send(multi?{...item,toIds}:leader?{...item,toId:toIds[0]}:{...item,toId:toIds[0],studentId,recordId:record?.id||''});
      if(leader){
        if(ctx.view==='home')ctx.settings.deskTaskDir='out';
        if(ctx.view==='tasks')ctx.params={direction:'out',tab:'all'};
      }
      // A network error after a successful POST must not suggest a second send.
      try{await ctx.refresh();toast(delivered);}
      catch{toast(delivered+'。列表暂未刷新，恢复连接后请查看已发任务。');}
    }});
  d.dataset.composeTask='true';
  const sel=$('[name=toId]',d),pupil=$('[name=studentId]',d);
  function list(){
    const current=teachingScope(ctx,'assistant');
    const entries=current.classId===classId?current.students.filter(x=>
      (!student||x.id===student.id)&&(student&&choose&&!sel.value||isStudentAssistant(ctx.state,x,sel.value))):[];
    pupil.innerHTML=(student?'':option('','不关联学生'))+entries.map(x=>option(x.id,`${x.name} · ${x.code} · ${className(ctx.state,x.classId)}`,student?.id)).join('');
  }
  if(!leader){
    sel.onchange=list;list();
    if(student){sel.disabled=!choose;pupil.disabled=true;}
  }
  if(multiple){
    const toggle=$('[data-multiple]',d),group=$('[data-task-people]',d),form=$('form',d);
    const count=$('[data-selected-count]',group),boxes=$$('[name=recipient]',group);
    const updateCount=()=>{count.textContent='已选 '+boxes.filter(b=>b.checked).length+' 人 · ';};
    setupRecipients(d);
    group.addEventListener('change',updateCount);
    group.addEventListener('click',e=>{if(e.target.closest('[data-set-group]'))updateCount();});
    toggle.setAttribute('aria-expanded','false');
    toggle.onclick=()=>{
      const multi=group.hidden;
      group.hidden=!multi;
      form.dataset.multi=multi?'yes':'no';
      sel.closest('label').hidden=multi;
      sel.disabled=multi;
      if(pupil)pupil.closest('label').hidden=multi;
      toggle.setAttribute('aria-expanded',String(multi));
      toggle.textContent=multi?'单独发给一位老师':'同时发给多人';
      if(multi){
        for(const item of boxes)item.checked=item.value===sel.value;
        updateCount();
      }else if(leader){
        const checked=boxes.filter(b=>b.checked);
        sel.value=checked.length===1?checked[0].value:'';
        sel.focus();
      }
    };
  }
}
export const taskList=(ctx,tasks,compact=false)=>{
  const s=ctx.state;
  return `<div class="inbox-list ${compact?'compact':''}">${tasks.map(t=>{
    const late=!t.done&&t.due&&t.due<day(0);
    const who=t.toId===s.me.id?personName(s,t.fromId,'主控台'):'发给 '+personName(s,t.toId,'联席老师');
    const status=t.done?'已完成':late?'已逾期':t.feedback?'已反馈':'待完成';
    return `<button class="taskrow" data-task="${E(t.id)}">
       <span class="task-symbol ${t.done?'complete':late?'late':''}">${icon(t.done?'circle-check':'clipboard-list',18)}</span>
       <span class="row-grow"><strong>${E(t.title)}</strong><small>${E([who,studentName(s,t.studentId),t.due?dateShort(t.due)+' 截止':''].filter(Boolean).join(' · '))}</small>
       ${!compact&&t.feedback?`<span class="task-feedback">反馈　${E(t.feedback)}</span>`:''}</span>
       ${tag(status,t.done?'green':late?'amber':'')}${icon('chevron-right',15)}</button>`;
  }).join('')}</div>`;
};
function taskSummary(t){
  return tag(t.done?'已完成':t.feedback?'已反馈':'待完成',t.done?'green':'')+'<small>'+E(when(t.createdAt))+'</small>';
}
export function openTask(ctx,t){
  if(!t)return;
  const s=ctx.state,editable=t.toId===s.me.id&&ctx.canSend&&['assistant','leader','lead'].includes(ctx.role);
  const submit=editable?request(ctx,'tasks'):null;
  const person=studentName(s,t.studentId);
  const drafts=ctx.settings.feedback??=new Map();
  const draft=drafts.get(t.id);
  const changed=(base,current)=>base.feedback!==current.feedback||base.done!==current.done||base.completedAt!==current.completedAt;
  const d=modal('任务详情',`<div class="between" data-task-status>${taskSummary(t)}</div>
    <h3>${E(t.title)}</h3><p class="note">${E(t.body)}</p>
    <div class="metadata"><span>${E(personName(s,t.fromId,'主控台'))} → ${E(personName(s,t.toId))}</span>${t.due?`<span>截止 ${E(t.due)}</span>`:''}</div>
    ${person?btn('book-user','查看'+person+(t.recordId?'的原记录':'的档案'),'data-student'):''}
    ${editable?`<div class="notice-band" data-new-feedback role="status" hidden>
       <p>这项任务在别处更新了。已为你保留下方草稿，请核对最新反馈。</p>
       <p class="note" data-remote-feedback></p>
       <div class="inline wrap">${btn('','采用最新反馈','data-use-latest','text')}${btn('','继续编辑草稿','data-use-draft','text')}</div>
     </div>`+formField('feedback','反馈给发起人',t.feedback,'rows="4" placeholder="写下处理情况或学生的订正结果" maxlength="4000"','textarea')+
      `<label class="tickline"><input type="checkbox" name="done" checked>标记完成</label>`:
      `<h3>处理反馈</h3><p class="note" data-live-feedback aria-live="polite">${E(t.feedback||(t.done?'已完成':'暂未反馈'))}</p><small data-live-date>${t.completedAt?E(when(t.completedAt))+' 完成':''}</small>`}`,
    {submit:editable?'提交反馈':'',onSubmit:async({feedback},form)=>{
      if(!form.querySelector('[data-new-feedback]').hidden)throw new Error('请先核对来自其他设备的最新反馈。');
      const done=form.elements.done.checked;
      if(!done&&!feedback&&!t.done)throw new Error('请填写进度或标记完成。');
      await submit({done,feedback},t.id);drafts.delete(t.id);
      try{await ctx.refresh();toast('反馈已同步');}
      catch{toast('反馈已提交。恢复连接后请刷新列表。');}
    }});
  d.dataset.taskId=t.id;
  d.dataset.watch='task';
  function showCurrent(){
    if(!editable){
      $('[data-live-feedback]',d).textContent=t.feedback||(t.done?'已完成':'暂未反馈');
      $('[data-live-date]',d).textContent=t.completedAt?when(t.completedAt)+' 完成':'';
      return;
    }
    const fields=$('form',d).elements,copy=drafts.get(t.id);
    const hint=$('[data-new-feedback]',d);
    hint.hidden=!copy||!changed(copy.original,t);
    $('[data-error]',d).hidden=true;
    if(!hint.hidden){
      $('[data-remote-feedback]',d).textContent=(t.done?'已完成':'进行中')+(t.feedback?' · '+t.feedback:'');
    }else if(!copy){
      fields.feedback.value=t.feedback||'';
      fields.done.checked=t.done||!t.feedback;
    }
  }
  d.addEventListener('st-live',()=>{
    const next=ctx.state.tasks.find(row=>row.id===t.id);
    if(!next){d.close();return;}
    if(!changed(t,next))return;
    t=next;
    $('[data-task-status]',d).innerHTML=taskSummary(t);
    showCurrent();
  });
  if(editable){
    const fields=$('form',d).elements;
    if(draft){fields.feedback.value=draft.feedback;fields.done.checked=draft.done;}
    const keep=original=>drafts.set(t.id,{original,done:fields.done.checked,feedback:fields.feedback.value});
    d.addEventListener('input',()=>keep(drafts.get(t.id)?.original||t));
    $('[data-use-latest]',d).onclick=()=>{drafts.delete(t.id);showCurrent();};
    $('[data-use-draft]',d).onclick=()=>{keep(t);showCurrent();fields.feedback.focus();};
    showCurrent();
  }
  if(person)$('[data-student]',d).onclick=()=>{ctx.classId='';ctx.go('student',{id:t.studentId,recordId:t.recordId});};
}
export function renderTasks(ctx,page){
  const mine=ctx.role==='assistant',leader=ctx.role==='leader',s=ctx.state;
  const direction=leader&&ctx.params.direction==='out'?'out':'in';
  const all=s.tasks.filter(t=>!leader||(direction==='out'?t.fromId:t.toId)===s.me.id)
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const filter=ctx.params.tab||(direction==='out'?'all':'open');
  const items=all.filter(t=>filter==='all'||(filter==='done'?t.done:!t.done));
  const states=tabs([['open','进行中',all.filter(t=>!t.done).length],['done','已完成',all.filter(t=>t.done).length],['all','全部',all.length]],filter);
  const byDirection=leader?`<div class="task-direction" role="group" aria-label="任务方向">
    <button data-direction="in" aria-pressed="${direction==='in'}">收到的</button>
    <button data-direction="out" aria-pressed="${direction==='out'}">我发出的</button>
  </div>`:'';
  const hint=all.length||!ctx.canSend?'':leader?
    (direction==='in'?'其他老师发给你的任务会显示在这里。':'点击「发任务」选择老师，发送后可在这里查看每个人的反馈。'):
    mine?'收到的任务会出现在这里。':'可以从学生的原题直接发起任务。';
  page.innerHTML=`<div class="page-heading"><h1>${mine?'收到的任务':ctx.role==='admin'?'任务管理':'任务与反馈'}</h1>${mine||!ctx.canSend?'':btn('plus','发任务','data-send','primary')}</div>
    ${ctx.role==='lead'&&ctx.classId&&ctx.canSend?'<p class="hint">这里显示本学期全部任务。可发给组长和当前班级的联席。</p>':''}
    <section class="card work-panel">${leader?`<div class="between task-filters">${byDirection}${states}</div>`:states}
    ${items.length?taskList(ctx,items):empty(all.length?(filter==='done'?'暂无已完成的任务':'暂无进行中的任务'):'这里还没有任务',hint,'list-checks')}</section>`;
  page.onclick=e=>{
    const next=e.target.closest('[data-direction]')?.dataset.direction;
    if(leader&&next&&next!==direction)return ctx.go('tasks',{direction:next});
    const key=e.target.closest('[data-tab]')?.dataset.tab;
    if(key)return ctx.go('tasks',leader?{direction,tab:key}:{tab:key});
    if(e.target.closest('[data-send]'))return sendTask(ctx);
    openTask(ctx,all.find(t=>t.id===e.target.closest('[data-task]')?.dataset.task));
  };
}

function recipients(ctx,items,selected=[],allowAll=false){
 const info=recipientInfo(items,true);
 const group=(value,title)=>`<button type="button" class="small-link" data-set-group="${value}">${title}</button>`;
 return `<fieldset class="people"><legend>接收人</legend>
    <div class="inline wrap">${ctx.role!=='assistant'?group('assistant',ctx.role==='lead'&&ctx.classId?'本班全部联席':'全部联席'):''}${items.some(u=>u.role==='leader')?group('leader','全部组长'):''}${['admin','leader'].includes(ctx.role)&&items.some(u=>u.role==='lead')?group('lead','全部主讲'):''}${group('all','全选')}${group('none','清空')}</div>
    ${allowAll?' <label class="tickline"><input type="checkbox" name="broadcast"> 分发给所有老师，含以后新开通的账号</label>':''}
    <div class="people-box">${items.map((u,i)=>`<label class="tickline"><input type="checkbox" name="recipient" value="${E(u.id)}" data-r="${E(u.role)}" ${selected.includes(u.id)?'checked':''}><span>${E(u.name)} <small>${E(info[i])}</small></span></label>`).join('')}</div>
  </fieldset>`;
}
function setupRecipients(d,broadcast=false){
 const all=$('[name=broadcast]',d),boxes=$$('[name=recipient]',d);
 function paint(){boxes.forEach(b=>{b.disabled=!!all?.checked;});}
 if(all){all.checked=broadcast;all.onchange=paint;paint();}
 for(const b of $$('[data-set-group]',d))b.onclick=()=>{
   const g=b.dataset.setGroup;
   if(all)all.checked=false;paint();
   boxes.forEach(c=>c.checked=g==='all'||c.dataset.r===g);
 };
}
function selected(form){
  if(form.elements.broadcast?.checked)return [];
  const ids=$$('[name=recipient]:checked',form).map(n=>n.value);
  if(!ids.length)throw new Error('请至少选择一位接收人。');return ids;
}
// A message lives only in the authenticated page that composed it. The server
// retains an account's request keys for 24 hours, including multi-recipient POSTs.
const outboxes=new WeakMap();
const maxMessageAge=23*60*60*1000;
export function hasQueuedMessages(ctx){return !!outboxes.get(ctx)?.items.size;}
function currentSender(ctx,sender){
  return sender.session===ctx.settings&&sender.role===ctx.role&&sender.role===ctx.state.me?.role&&
    sender.id===ctx.state.me?.id&&sender.termId===ctx.state.term?.id&&ctx.canSend;
}
export function clearQueuedMessages(ctx){
  const box=outboxes.get(ctx);
  if(!box)return;
  outboxes.delete(ctx);
  for(const item of box.items.values())clearTimeout(item.timer);
  box.items.clear();
  window.removeEventListener('st-sync-restored',box.wake);
  window.removeEventListener('beforeunload',box.warn);
  box.badge.remove();
  paintOutbox(ctx);
}
function messageBox(ctx,sender){
  const box={sender,items:new Map(),badge:document.createElement('button')};
  box.badge.type='button';
  box.badge.className='btn soft message-pending';
  box.badge.onclick=()=>ctx.go('messages',{tab:'out'});
  document.body.append(box.badge);
  box.warn=e=>{e.preventDefault();e.returnValue=true;};
  box.wake=()=>{
    for(const item of box.items.values()){
      // A successful state check followed by another 5xx must not make a loop.
      if(item.state!=='waiting'||item.paused||!item.network||Date.now()-item.lastWake<30000)continue;
      item.lastWake=Date.now();
      void deliver(ctx,box,item);
    }
  };
  window.addEventListener('st-sync-restored',box.wake);
  window.addEventListener('beforeunload',box.warn);
  outboxes.set(ctx,box);
  return box;
}
function paintOutbox(ctx){
  const box=outboxes.get(ctx),items=box?[...box.items.values()]:[];
  if(box){
    const failed=items.filter(item=>item.state==='failed').length;
    const waiting=items.some(item=>item.state==='waiting');
    box.badge.textContent=`消息 · ${failed||items.length} 条${failed?'需核对':waiting?'待确认':'发送中'}`;
  }
  const panel=$('[data-message-outbox]');
  if(!panel)return;
  panel.hidden=!items.length;
  panel.innerHTML=items.length?`<h2>发件箱</h2><p class="hint">待发消息仅保留在当前工作台。请保持工作台打开。</p>`+items.map(item=>{
    const {title,toIds}=item.data,sending=item.state==='sending',id=item.key;
    const status=sending?'正在发送':item.state==='waiting'?'暂未确认送达，将自动重试':item.reason;
    return `<div class="message-delivery" data-message-state="${item.state}">
      <button type="button" class="row-grow" data-view-message="${id}"><strong>${E(title)}</strong><small>${toIds.length} 位老师 · ${E(status)}</small></button>
      ${sending?'':`<div class="inline">${item.expired?'':btn('','重试',`data-retry-message="${id}"`,'text')}${btn('','移除',`data-discard-message="${id}"`,'text')}</div>`}
    </div>`;
  }).join(''):'';
}
function removeMessage(ctx,box,item){
  if(outboxes.get(ctx)!==box||!box.items.delete(item.key))return;
  clearTimeout(item.timer);
  if(box.items.size)paintOutbox(ctx);
  else clearQueuedMessages(ctx);
}
function expiredMessage(item){
  const age=Date.now()-item.created;
  return age<0||age>=maxMessageAge;
}
async function deliver(ctx,box,item){
  if(outboxes.get(ctx)!==box||!box.items.has(item.key)||item.paused||item.state==='sending')return;
  const {sender}=box,{data,key}=item;
  function current(){
    if(outboxes.get(ctx)!==box||!box.items.has(key))return false;
    if(currentSender(ctx,sender))return true;
    clearQueuedMessages(ctx);return false;
  }
  if(!current())return;
  clearTimeout(item.timer);
  item.state='sending';paintOutbox(ctx);
  try{
    // Cookie identity can change in another tab. The unchanged response is
    // granted only for the same authenticated account, term and revision.
    const query=new URLSearchParams({termId:data.termId,knownUser:sender.id,knownVersion:ctx.state.version});
    if(ctx.state.compact)query.set('compact','1');
    const check=await ctx.api('/api/state?'+query,undefined,'GET',{},10000);
    if(!current())return;
    const state=check?.unchanged===true?ctx.state:check;
    if(!state?.me?.id||!state.me.role||!state.term?.id||!Array.isArray(state.users)||!Array.isArray(state.students)){
      throw Object.assign(new Error('未能核对当前账号和课程。'),{status:502});
    }
    if(state.me.id!==sender.id||state.me.role!==sender.role||state.term.id!==sender.termId){
      clearQueuedMessages(ctx);toast('账号或课程已切换，已停止补发。请核对「已发送」。');ctx.syncSoon();return;
    }
    const allowed=new Set(teachingScope({state,role:sender.role,classId:item.classId}).people.map(p=>p.id));
    if(state.term.archived||!data.toIds.every(id=>allowed.has(id))){
      throw Object.assign(new Error('学期或分工已更新，请核对接收人。'),{status:403});
    }
    if(expiredMessage(item))throw Object.assign(new Error('超过补发时限。'),{status:409});
    const result=await ctx.api('/api/messages',data,'POST',{'Idempotency-Key':key},10000);
    if(!current())return;
    const sent=result?.messages,recipients=new Set(data.toIds);
    if(!Array.isArray(sent)||sent.length!==recipients.size||
       !sent.every(m=>m.fromId===sender.id&&m.termId===data.termId&&recipients.delete(m.toId))){
      throw Object.assign(new Error('回执不完整。'),{status:502});
    }
  }catch(err){
    if(!current())return;
    const status=err.status;
    item.expired=expiredMessage(item);
    item.network=!status||status===408;
    if(!item.expired&&(item.network||status===429||status>=500)){
      item.state='waiting';
      const delay=Math.min(30000,1500*2**Math.min(item.attempts++,5));
      item.nextAt=Date.now()+delay;
      item.timer=setTimeout(()=>deliver(ctx,box,item),delay);
      if(item.attempts===1)toast('消息暂未确认送达，将自动重试。可在「消息」里查看。');
    }else{
      item.state='failed';
      item.reason=item.expired?'已停止补发，请核对「已发送」。':'发送失败 · '+err.message;
      toast('消息未确认送达，请在「消息」里核对。');
    }
    paintOutbox(ctx);return;
  }
  // A subsequent refresh failure cannot turn a confirmed POST into a new send.
  removeMessage(ctx,box,item);
  toast(`已发送给 ${data.toIds.length} 位老师`);
  ctx.syncSoon();
}
function enqueueMessage(ctx,sender,classId,data){
  if(!currentSender(ctx,sender))throw new Error('账号或学期已切换，请重新查看。');
  if(hasQueuedMessages(ctx)&&!currentSender(ctx,outboxes.get(ctx).sender))clearQueuedMessages(ctx);
  const box=outboxes.get(ctx)||messageBox(ctx,sender);
  const recipients=new Set(data.toIds);
  for(const item of box.items.values()){
    if(item.data.title===data.title&&item.data.body===data.body&&item.data.toIds.length===recipients.size&&
       item.data.toIds.every(id=>recipients.has(id)))return toast('同一条消息正在发件箱中，请勿重复发送。');
  }
  const item={key:crypto.randomUUID(),classId,data,created:Date.now(),attempts:0,lastWake:-Infinity};
  box.items.set(item.key,item);
  void deliver(ctx,box,item);
}
function outboxAction(ctx,target){
  const a=target.closest('[data-retry-message],[data-discard-message],[data-view-message]')?.dataset;
  if(!a)return false;
  const box=outboxes.get(ctx),item=box?.items.get(a.retryMessage||a.discardMessage||a.viewMessage);
  if(!item||!currentSender(ctx,box.sender))return true;
  if(a.retryMessage)void deliver(ctx,box,item);
  else if(a.discardMessage){
    // Do not race the user's decision with a timer or a recovery notification.
    item.paused=true;clearTimeout(item.timer);
    const confirm=ask('移除待发消息','移除后将停止补发。已经送达的消息不会撤回，请先核对「已发送」。','移除',()=>removeMessage(ctx,box,item));
    confirm.addEventListener('close',()=>{
      if(outboxes.get(ctx)!==box||!box.items.has(item.key))return;
      item.paused=false;
      if(item.state==='waiting')item.timer=setTimeout(()=>deliver(ctx,box,item),Math.max(0,item.nextAt-Date.now()));
    },{once:true});
  }else{
    const {title,body,toIds}=item.data;
    modal('待发消息',`<h3>${E(title)}</h3><small>发给 ${E(toIds.map(id=>personName(ctx.state,id,'已不可联系')).join('、'))}</small><p class="note">${E(body)}</p>`);
  }
  return true;
}
export function sendMessage(ctx,toId=''){
 if(!ctx.canSend)return;
 const {classId,people}=teachingScope(ctx);
 const sender={session:ctx.settings,role:ctx.role,id:ctx.state.me.id,termId:ctx.state.term.id};
 if(classId&&toId&&!people.some(u=>u.id===toId))return toast('这位老师不在当前班级，请先在顶部选择「全部班级」再回复。');
 if(classId&&!people.length)return toast('当前班级还没有可联系的联席，请先核对分工。');
 if(!people.length)return toast('当前课程还没有可联系的老师。');
 const d=modal('发消息',scopeHint(ctx,classId)+recipients(ctx,people,[toId])+formField('title','标题','','required autocomplete="off" maxlength="200" placeholder="例如，周五课前提醒"')+formField('body','消息内容','','required autocomplete="off" rows="5" maxlength="5000"','textarea'),
 {submit:'发送消息',onSubmit:async(v,form)=>{
   const toIds=selected(form);checkScope(ctx,classId,toIds);
   if(!v.title||!v.body)throw new Error('请填写标题和消息内容。');
   if(toIds.length>1000)throw new Error('每次最多选择 1000 位老师。');
   enqueueMessage(ctx,sender,classId,Object.freeze({title:v.title,body:v.body,toIds:Object.freeze(toIds),termId:sender.termId}));
 }});
 d.dataset.composeMessage='true';
 setupRecipients(d);
}
export function renderMessages(ctx,page){
 const s=ctx.state,mine=s.me.id,tab=ctx.params.tab||'in',inbox=s.messages.filter(m=>m.toId===mine);
 const rows=s.messages.filter(m=>tab==='out'?m.fromId===mine:m.toId===mine).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 page.innerHTML=`<div class="page-heading"><h1>消息</h1>${ctx.canSend?btn('send','发消息','data-send','primary'):''}</div>
    ${ctx.role==='lead'&&ctx.classId&&ctx.canSend?'<p class="hint">这里显示本学期全部消息。可以发给组长和当前班级的联席。</p>':''}
    <section class="card work-panel" data-message-outbox aria-live="polite" hidden></section>
    <section class="card work-panel">${tabs([['in','收件箱',inbox.filter(m=>!m.read).length],['out','已发送']],tab)}
    <div class="inbox-list">${rows.map(m=>`<button class="taskrow" data-msg="${E(m.id)}">${avatar(personName(s,tab==='out'?m.toId:m.fromId,'管理员'))}<span class="row-grow"><strong>${E(m.title)}</strong><small>${E(tab==='out'?'发给 '+personName(s,m.toId):personName(s,m.fromId,'主控台'))}　${E(when(m.createdAt))}</small></span>${tag(m.read?'已读':'未读',m.read?'quiet':'')}${icon('chevron-right',15)}</button>`).join('')||empty('没有消息',tab==='out'?'发给老师的通知会保存在这里。':'新消息会自动出现在这里。','mail-open')}</div></section>`;
 paintOutbox(ctx);
 page.onclick=e=>{
   if(outboxAction(ctx,e.target))return;
   const type=e.target.closest('[data-tab]')?.dataset.tab;
   if(type)return ctx.go('messages',{tab:type});
   if(e.target.closest('[data-send]'))return sendMessage(ctx);
   const m=rows.find(n=>n.id===e.target.closest('[data-msg]')?.dataset.msg);
   if(!m)return;
   const contact=ctx.canSend&&tab==='in'&&contacts(s).some(u=>u.id===m.fromId);
   const reply=contact&&teachingScope(ctx).people.some(u=>u.id===m.fromId);
   const replyHint=contact&&!reply?'<p class="hint">这位老师不在当前班级。回复前，请在顶部选择「全部班级」。</p>':'';
   const d=modal('消息详情',`<h3>${E(m.title)}</h3><small>${E(personName(s,m.fromId,'主控台'))} → ${E(personName(s,m.toId))}　${E(when(m.createdAt))}</small><p class="note">${E(m.body)}</p>${reply?btn('reply','回复','data-reply'):replyHint}`);
   if(reply)$('[data-reply]',d).onclick=()=>{d.close();sendMessage(ctx,m.fromId);};
   if(!m.read&&tab==='in'&&ctx.canSend)request(ctx,'messages')({read:true},m.id).then(()=>ctx.refresh()).catch(err=>toast(err.message));
 };
}
export function editLink(ctx,kind,link=null){
 if(!ctx.canSend)return;
 const admin=ctx.role==='admin',canShare=admin||ctx.role==='leader',people=contacts(ctx.state),send=request(ctx,'links');
 const personal=link&&link.toIds?.length===1&&link.toIds[0]===ctx.state.me.id;
 const title=link?'编辑链接':canShare?'分发资料':kind==='feishu'?'添加飞书链接':'添加网址链接';
 const d=modal(title,pickLabel('放到哪里',[['feishu','飞书链接'],['web','网址链接']],kind,'kind')+
   formField('title','名称',link?.title,'required maxlength="120" placeholder="侧栏显示的名称"')+
   formField('url','链接地址',link?.url,'required placeholder="https://"','url')+
   (canShare?(admin?'':`<label class="tickline" data-personal><input type="checkbox" name="personal" ${personal?'checked':''}> 只添加到我的侧栏</label>`)+
   recipients(ctx,people,link?.toIds||[],admin):'<p class="hint">个人添加的链接仅自己可见。</p>'),
   {submit:canShare&&!link?'分发到侧栏':'保存',onSubmit:async(v,form)=>{
     const onlySelf=!admin&&(v.kind!=='feishu'||form.elements.personal?.checked);
     const toIds=canShare?(onlySelf?[ctx.state.me.id]:selected(form)):undefined;
     await send({title:v.title,kind:v.kind,url:v.url,toIds},link?.id);await ctx.refresh();
     toast(canShare&&!onlySelf?'已分发到老师的工作台':'链接已保存');
   }});
 if(canShare){
   setupRecipients(d,admin&&link?.toIds?.length===0);
   if(!admin){
     const kindField=$('[name=kind]',d),personalField=$('[name=personal]',d);
     const paint=()=>{
       const web=kindField.value!=='feishu',privateLink=web||personalField.checked;
       $('[data-personal]',d).hidden=web;
       $('.people',d).hidden=privateLink;
       $('button[type=submit]',d).textContent=privateLink?'保存到我的侧栏':link?'保存并同步':'分发到侧栏';
     };
     kindField.onchange=paint;personalField.onchange=paint;paint();
   }
 }
}
export function renderLinks(ctx,page){
 const list=ctx.state.links.filter(l=>l.active!==false);
 const publish=['admin','leader'].includes(ctx.role);
 const scope=l=>l.fromId!==ctx.state.me.id?'机构分发':
   !publish||(l.toIds?.length===1&&l.toIds[0]===ctx.state.me.id)?'个人添加':
   l.toIds?.length?l.toIds.length+' 位老师':'全体老师';
 page.innerHTML=`<div class="page-heading"><h1>${publish?'资料分发':'资料链接'}</h1>${ctx.canSend?btn('plus',publish?'分发链接':'添加链接','data-add-link="feishu"','primary'):''}</div>
  <section class="card work-panel">${list.map(l=>`<div class="taskrow"><button class="row-grow" data-link="${E(l.id)}"><strong>${icon(l.kind==='feishu'?'link-2':'globe',16)} ${E(l.title)}</strong><small>${E(l.kind==='feishu'?'飞书链接':'网址链接')} · ${scope(l)}</small></button>${ctx.canSend&&l.fromId===ctx.state.me.id?ibtn('pencil','编辑链接',`data-edit="${E(l.id)}"`)+ibtn('trash-2','移除链接',`data-remove="${E(l.id)}"`):''}</div>`).join('')||empty('还没有资料','分发的链接将自动出现在老师的工作台侧栏。','link-2')}</section>`;
 page.onclick=e=>{
   const a=e.target.closest('button');if(!a)return;
   const l=list.find(l=>l.id===(a.dataset.edit||a.dataset.remove));if(!l)return;
   if(a.dataset.edit)return editLink(ctx,l.kind,l);
   ask('移除链接','确认移除「'+l.title+'」？已分发的入口也会移除。','确认移除',async()=>{await request(ctx,'links')({active:false},l.id);await ctx.refresh();});
 };
}
