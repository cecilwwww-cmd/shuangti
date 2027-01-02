import {$,$$,E,ROLE,icon,empty,tag,btn,ibtn,modal,ask,option,when,safeId,contacts,avatar,formField,pickLabel,day,dateShort,toast,visit,relevant,personName,studentName,className} from './base.js';
import {lessonOf,questionOf} from './learning/model.js';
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
export function teachingScope(ctx,role=''){
  const classId=ctx.role==='lead'?(ctx.classId||''):'';
  const students=relevant(ctx.state,classId);
  const people=role==='assistant'?contacts(ctx.state).filter(u=>u.role==='assistant'||u.role==='leader')
    .sort((a,b)=>Number(a.role==='leader')-Number(b.role==='leader')):contacts(ctx.state,role);
  if(!classId)return {classId,students,people};
  const ids=new Set(students.map(p=>p.assistantId));
  return {classId,students,people:people.filter(u=>u.role==='leader'||u.role==='assistant'&&ids.has(u.id))};
}
function scopeHint(ctx,classId,task=false){
  if(!classId)return '';
  return `<p class="hint">可以选择组长和「${E(className(ctx.state,classId))}」的联席${task?'和学生':''}。跨班发送请先在顶部选择「全部班级」。</p>`;
}
function checkScope(ctx,originalClass,toIds,studentId=''){
  if(!originalClass)return;
  const {classId,people,students}=teachingScope(ctx);
  const allowed=new Set(people.map(u=>u.id));
  if(originalClass!==classId||toIds.some(id=>!allowed.has(id))||
    (studentId&&!students.some(p=>p.id===studentId&&p.assistantId===toIds[0]))){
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
  const s=ctx.state,{classId,students,people}=teachingScope(ctx,ctx.role==='leader'?'':'assistant'),send=request(ctx,'tasks');
  const leader=ctx.role==='leader';
  if(leader&&(student||record))return toast('请从「发任务」分配普通任务，学生原题由对应主讲发给负责老师。');
  const multiple=!student&&!record&&ctx.config?.roles?.includes('leader')&&people.length>1;
  if(!people.length&&ctx.role==='leader')return toast('请先在主控台邀请老师并开设班级。');
  if(classId&&!people.length)return toast('当前班级还没有可联系的联席，请先核对分工。');
  if(classId&&student&&!students.some(p=>p.id===student.id&&p.assistantId===student.assistantId)){
    return toast('这名学生的班级或联席已变更，请重新核对分工。');
  }
  const target=student?.assistantId||who||(leader?'':people[0]?.id);
  if(leader&&target&&!people.some(u=>u.id===target))return toast('这位老师已不在本期可接收名单中。');
  const info=recipientInfo(people),labels=people.map((u,i)=>[u.id,u.name+' · '+info[i]]);
  if(leader)labels.unshift(['','选择接收老师']);
  if(!leader&&(!people.some(p=>p.id===target)||student&&!student.assistantId))return toast('请先在主控台为学生分配在岗联席。');
  const title=student?`跟进${student.name}的${record?(lessonOf(record)||'')+(questionOf(record)||record.title||'作答')+'订正':'学习进度'}`:'';
  const d=modal('发任务',
    `${scopeHint(ctx,classId,true)}${pickLabel('接收人',labels,target,'toId')}
    ${multiple?`<button class="small-link recipient-mode" type="button" data-multiple>${icon('users-round',16)} 同时发给多人</button>
      <div data-task-people hidden>${recipients(ctx,people,[target])}<p class="hint"><span data-selected-count aria-live="polite"></span>每位老师独立反馈。${leader?'':'涉及具体学生时，请单独发给负责老师。'}</p></div>`:''}
    ${leader?'':'<label class="field">关联学生（可选）<select name="studentId"></select></label>'}
    ${record?`<div class="hint">${icon('link',15)} 将带上原记录 · ${E(record.title)}</div>`:''}
    ${formField('title','任务',title,'required maxlength="200" placeholder="例如，查看第 4 题的订正"')}
    ${formField('body','补充说明（可选）','','rows="3" maxlength="5000" placeholder="需要反馈哪些内容？"','textarea')}
    ${formField('due','截止日期',day(1),'','date')}`,
    {submit:'发送任务',onSubmit:async(v,form)=>{
      const multi=multiple&&form.dataset.multi==='yes';
      const toIds=multi?selected(form):[form.elements.toId.value];
      const studentId=leader||multi?'':form.elements.studentId.value||'';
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
    const entries=current.classId===classId?current.students.filter(x=>x.assistantId===sel.value):[];
    pupil.innerHTML=option('','不关联学生')+entries.map(x=>option(x.id,`${x.name} · ${x.code} · ${className(ctx.state,x.classId)}`,student?.id)).join('');
  }
  if(!leader){
    sel.onchange=list;list();
    if(student){sel.disabled=true;pupil.disabled=true;}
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
export function sendMessage(ctx,toId=''){
 if(!ctx.canSend)return;
 const {classId,people}=teachingScope(ctx),post=request(ctx,'messages');
 if(classId&&toId&&!people.some(u=>u.id===toId))return toast('这位老师不在当前班级，请先在顶部选择「全部班级」再回复。');
 if(classId&&!people.length)return toast('当前班级还没有可联系的联席，请先核对分工。');
 if(!people.length)return toast('当前课程还没有可联系的老师。');
 const d=modal('发消息',scopeHint(ctx,classId)+recipients(ctx,people,[toId])+formField('title','标题','','required maxlength="200" placeholder="例如，周五课前提醒"')+formField('body','消息内容','','required rows="5" maxlength="5000"','textarea'),
 {submit:'发送消息',onSubmit:async(v,form)=>{
   const toIds=selected(form);checkScope(ctx,classId,toIds);
   await post({title:v.title,body:v.body,toIds});await ctx.refresh();toast(`已发送给 ${toIds.length} 位老师`);
 }});
 d.dataset.composeMessage='true';
 setupRecipients(d);
}
export function renderMessages(ctx,page){
 const s=ctx.state,mine=s.me.id,tab=ctx.params.tab||'in',inbox=s.messages.filter(m=>m.toId===mine);
 const rows=s.messages.filter(m=>tab==='out'?m.fromId===mine:m.toId===mine).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 page.innerHTML=`<div class="page-heading"><h1>消息</h1>${ctx.canSend?btn('send','发消息','data-send','primary'):''}</div>
    ${ctx.role==='lead'&&ctx.classId&&ctx.canSend?'<p class="hint">这里显示本学期全部消息。可以发给组长和当前班级的联席。</p>':''}
    <section class="card work-panel">${tabs([['in','收件箱',inbox.filter(m=>!m.read).length],['out','已发送']],tab)}
    <div class="inbox-list">${rows.map(m=>`<button class="taskrow" data-msg="${E(m.id)}">${avatar(personName(s,tab==='out'?m.toId:m.fromId,'管理员'))}<span class="row-grow"><strong>${E(m.title)}</strong><small>${E(tab==='out'?'发给 '+personName(s,m.toId):personName(s,m.fromId,'主控台'))}　${E(when(m.createdAt))}</small></span>${tag(m.read?'已读':'未读',m.read?'quiet':'')}${icon('chevron-right',15)}</button>`).join('')||empty('没有消息',tab==='out'?'发给老师的通知会保存在这里。':'新消息会自动出现在这里。','mail-open')}</div></section>`;
 page.onclick=e=>{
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
