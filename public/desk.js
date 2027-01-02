import {$,E,icon,btn,ibtn,modal,ask,formField,day,dateShort,toast,runForm,studentName,safeId,empty,teacherName,relevant,inScope,stored} from './base.js';
import {taskList,openTask,sendTask,tabs} from './sharing.js';
import {types,qas,newestFirst,assessmentRows,monday,pendingBoard} from './learning/model.js';

function trend(list){
  const days=Array.from({length:7},(_,i)=>day(i-6));
  const vals=days.map(d=>list.filter(x=>x.date===d).length),max=Math.max(2,...vals);
  const pts=vals.map((v,i)=>[16+i*53.5,100-84*v/max]);
  const line=pts.reduce((s,[x,y],i)=>i?s+` C ${x-25} ${pts[i-1][1]} ${x-30} ${y} ${x} ${y}`:`M ${x} ${y}`,'');
  return `<svg class="trend" viewBox="0 0 355 140" role="img" aria-label="${E(days.map((d,i)=>dateShort(d)+' 归档 '+vals[i]+' 条').join('，'))}">
  <defs><linearGradient id="water" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#4a9fea" stop-opacity=".31"/><stop offset="100%" stop-color="#aedefe" stop-opacity=".02"/></linearGradient></defs>
  <path fill="url(#water)" d="${line} V115 H16Z"/><path d="${line}" fill="none" stroke="#2575bf" stroke-width="2.6" stroke-linecap="round"/>
  ${pts.map(([x,y],i)=>`<g class="trend-step"><circle cx="${x}" cy="${y}" r="4.1" fill="var(--paper)" stroke="#2575bf" stroke-width="2.2"/><text x="${x}" y="132" font-size="11" text-anchor="middle" fill="var(--muted)">${dateShort(days[i])}</text><text x="${x}" y="${y-10}" font-size="11" fill="var(--brand)" text-anchor="middle" class="plot-val">${vals[i]}</text><rect fill="transparent" x="${x-18}" width="38" height="118"><title>${E(days[i])} 归档 ${vals[i]} 条</title></rect></g>`).join('')}</svg>`;
}
function todoBox(ctx){
  const s=ctx.state,all=s.todos.slice().sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||b.createdAt.localeCompare(a.createdAt));
  const current=all.filter(t=>!t.done&&(!t.due||t.due<=day(0))), waiting=all.filter(t=>!t.done), done=all.filter(t=>t.done);
  const filter=ctx.settings.todo||'today';
  const items=filter==='all'?waiting:filter==='done'?done:current;
  return `<section class="card work-panel todos">
  <div class="between"><h2>个人待办</h2>
    ${tabs([['today','今天',current.length],['all','全部',waiting.length],['done','已完成',done.length]],filter,'data-todo-filter')}</div>
    ${ctx.canSend?`<form id="quick-todo"><input name="text" required aria-label="写下待办" maxlength="1000" placeholder="写下待办，按回车添加"><input aria-label="待办日期" name="due" type="date" value="${day(0)}"><button class="btn soft" type="submit">${icon('plus',16)}添加</button></form>`:''}
    <div class="todo-body">${items.length?items.map(t=>`<div class="todo-row">
    <label class="tickline"><input type="checkbox" ${ctx.canSend?'':'disabled'} data-todo="${E(t.id)}" ${t.done?'checked':''}><span>${E(t.text)}</span></label>
    <small class="${t.due&&t.due<day(0)&&!t.done?'late':''}">${t.due===day(0)?'今天':!t.due?'':(t.due<day(0)&&!t.done?'逾期 · ':'')+dateShort(t.due)}</small>${ctx.canSend?ibtn('pencil','编辑待办',`data-edit-todo="${E(t.id)}"`,16):''}</div>`).join(''):empty(filter==='today'?'今天没有待办':filter==='done'?'还没有完成的待办':'没有待办','','list-checks')}</div>
    </section>`;
}
function editTodo(ctx,t){
 const termId=ctx.state.term.id, url='/api/todos/'+safeId(t.id);
 const d=modal('编辑待办',formField('text','待办内容',t.text,'required maxlength="1000" rows="3"','textarea')+formField('due','日期',t.due,'','date'),
  {foot:btn('trash-2','删除','data-delete','text danger'),submit:'保存',onSubmit:async v=>{await ctx.api(url,{...v,termId},'PATCH');await ctx.refresh();}});
 $('[data-delete]',d).onclick=()=>ask('删除待办','确认删除这条个人待办？','删除',async()=>{
   await ctx.api(url+'?termId='+safeId(termId),undefined,'DELETE');d.close();await ctx.refresh();
 });
}
function deskTasks(ctx,incoming){
 const incomingHint=ctx.canSend?'主讲、组长和管理员发来的任务会在这里显示。':'';
 if(ctx.role!=='leader')return `<div class="between"><h2>收到的任务 ${incoming.length?`<span class="counter">${incoming.length}</span>`:''}</h2>${btn('chevron-right','全部任务','data-nav="tasks"','text reverse')}</div>
  ${incoming.length?taskList(ctx,incoming.slice(0,4),true):empty('暂无进行中的任务',incomingHint,'clipboard-check')}`;
 const {me,tasks}=ctx.state,dir=ctx.settings.deskTaskDir==='out'?'out':'in';
 const sent=tasks.filter(t=>t.fromId===me.id&&!t.done).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const open=dir==='out'?sent:incoming;
 const done=tasks.filter(t=>t.done&&(dir==='out'?t.fromId:t.toId)===me.id).length;
 const hint=dir==='in'?incomingHint:ctx.canSend?'发给老师的任务和反馈会在这里显示。':'';
 return `<div class="stack">
   <div class="between"><h2>任务</h2><div class="inline wrap">
     ${btn('chevron-right','全部任务','data-desk-task-tab="all"','text reverse')}
     ${ctx.canSend?btn('plus','发任务','data-desk-task','primary'):''}
   </div></div>
   <div class="between">
     ${tabs([['in','收到的',incoming.length],['out','我发出的',sent.length]],dir,'data-desk-task-dir')}
     ${done?btn('','已完成 '+done,'data-desk-task-tab="done"','text'):''}
   </div>
 </div>
 ${open.length?taskList(ctx,open.slice(0,4),true):empty('暂无进行中的任务',done?'点击「已完成」查看任务和反馈。':hint,'clipboard-check')}`;
}
export function renderDesk(ctx,page){
 const s=ctx.state, list=inScope(s,ctx.classId).sort(newestFirst),today=day(0),start=monday(today),
 week=list.filter(r=>r.date>=start&&r.date<=today),
 students=relevant(s,ctx.classId),recent=list.filter(r=>r.date>=day(-6)&&r.date<=day(0)),
 boards=week.filter(r=>r.type==='board'), qa=week.filter(r=>qas.has(r.type)),
 tasks=s.tasks.filter(t=>t.toId===s.me.id&&!t.done).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')),
 assessments=assessmentRows(students,week,start),
 count=outcome=>assessments.filter(row=>row.outcome===outcome).length,passed=count('已过三关');
 const details=[['students','users','学生档案',students.length+' 位学生'],['boards','inbox','收小黑板','本周已收 '+boards.length+' 张'],['qa','messages-square','答疑与分析','本周记录 '+qa.length+' 条'],['assessment','clipboard-check','期末测评','已过三关 '+passed+' 人']];
 const hour=new Date().getHours(),greeting=hour<6?'凌晨好':hour<11?'早上好':hour<14?'中午好':hour<18?'下午好':'晚上好';
 const nickname=stored.get('nickname.'+s.me.id)||s.me.name;
 const waiting=s.todos.filter(t=>!t.done&&(!t.due||t.due<=day(0))).length;
 const review={from:start,to:today};
 const progress=[
   ['小黑板尚未讲评',boards.filter(b=>pendingBoard(b,review)).length+' 张','records',{type:'board',review}],
   ['三关尚未全部通过',count('未过三关')+' 人','assessment',{week:start,outcome:'未过三关'}],
   ['测评未登记',count('未登记')+' 人','assessment',{week:start,outcome:'未登记'}]
 ];
 page.innerHTML=`<div class="desk-heading between"><div><h1>${greeting}，${E(teacherName(nickname))} <span class="sun">${icon(hour<6||hour>17?'moon-star':'sun',24)}</span>${ibtn('pencil','修改问候称呼','data-nick',15)}</h1>
 <p>${s.term?.archived?'正在查看历史档案':waiting||tasks.length?`今天还有 <b>${waiting} 项待办</b>，${tasks.length} 项任务待完成。`:s.term?'今天的待办和任务已处理完。':''}</p></div>
 ${ctx.canSend?btn('plus','记一次答疑','data-nav="qa"','primary'):''}</div>
 <div class="shortcuts">${details.map(([v,i,n,info])=>`<button class="card shortcut" data-nav="${v}" ${!ctx.canSend&&v==='qa'?'disabled':''}><span class="shortcut-symbol">${icon(i,23)}</span>${icon('arrow-up-right',16)}<strong>${n}</strong><small>${info}</small></button>`).join('')}</div>
 <div class="columns">
  <div class="column">
  ${todoBox(ctx)}
  <section class="card work-panel incoming">${deskTasks(ctx,tasks)}</section>
  <section class="card work-panel"><div class="between"><h2>最近归档</h2>${btn('chevron-right','全部记录','data-nav="records"','text reverse')}</div>
   <div class="recent-line">${list.slice(0,6).map(r=>`<button data-recent="${E(r.id)}"><span class="tag quiet">${types[r.type]||'记录'}</span><b>${E(studentName(s,r.studentId))}</b><span>${E(r.title)}</span><small>${E(dateShort(r.date))}</small>${icon('chevron-right',14)}</button>`).join('')||empty('还没有教学记录','','files')}</div></section>
  </div>
  <div class="column">
    <section class="card work-panel trend-card">
    <div class="between"><h2>学习记录</h2><small>近 7 天</small></div>
    <div class="small-stats">${[[new Set(recent.map(r=>r.studentId)).size,'有记录的学生'],[recent.filter(r=>r.type==='board').length,'小黑板'],[recent.filter(r=>qas.has(r.type)).length,'答疑']].map(([n,k])=>`<div><strong>${n}</strong><small>${k}</small></div>`).join('')}</div>
    <div class="trend-caption">${icon('chart-no-axes-combined',16)} 每日归档总数</div>${trend(recent)}
    </section>
    <section class="card work-panel"><h2>本周进度</h2>
     <div class="week-list">${progress.map(([label,total],i)=>`<button data-progress="${i}"><span>${label}</span><b>${total}</b>${icon('chevron-right',14)}</button>`).join('')}</div>
    </section>
  </div>
 </div>`;
 const form=$('#quick-todo',page);
 if(form)form.addEventListener('input',()=>{delete form.dataset.saveKey;});
 if(form)form.onsubmit=e=>{e.preventDefault();runForm(form,async v=>{
   const key=form.dataset.saveKey||crypto.randomUUID();form.dataset.saveKey=key;
   await ctx.api('/api/todos',{...v,termId:s.term.id},'POST',{'Idempotency-Key':key});
   ctx.settings.todo=v.due>day(0)?'all':'today'; form.reset();delete form.dataset.saveKey;await ctx.refresh();$('#quick-todo input')?.focus();
 });};
 page.onclick=e=>{
  const el=e.target.closest('button');if(!el)return;
  if(ctx.role==='leader'){
    if(el.hasAttribute('data-desk-task')&&ctx.canSend)return sendTask(ctx);
    const {deskTaskDir,deskTaskTab}=el.dataset;
    if(deskTaskDir){
      if(el.getAttribute('aria-pressed')==='true')return;
      ctx.settings.deskTaskDir=deskTaskDir;
      const panel=$('.incoming',page);
      panel.innerHTML=deskTasks(ctx,tasks);
      $('[data-desk-task-dir][aria-pressed=true]',panel).focus({preventScroll:true});
      return;
    }
    if(deskTaskTab)return ctx.go('tasks',{direction:ctx.settings.deskTaskDir||'in',tab:deskTaskTab});
  }
  if(el.hasAttribute('data-progress')){
    const [,,view,params]=progress[el.dataset.progress];
    return ctx.go(view,params);
  }
  if(el.hasAttribute('data-nick'))return modal('修改问候称呼',formField('value','老师姓名',nickname,'maxlength="24" placeholder="留空以恢复账号姓名"')+'<p class="hint">仅影响本机问候语，账号和授课归属不变。</p>',{submit:'保存',onSubmit:async({value})=>{stored.set('nickname.'+s.me.id,value||null);ctx.go('home');}});
  const {recent,task,todoFilter,editTodo:todo}=el.dataset;
  if(todoFilter){ctx.settings.todo=todoFilter;ctx.go('home');}
  if(recent){const r=list.find(r=>r.id===recent);if(r)ctx.go('student',{id:r.studentId,recordId:recent});}
  if(task)openTask(ctx,s.tasks.find(t=>t.id===task));
  if(todo)editTodo(ctx,s.todos.find(t=>t.id===todo));
 };
 page.onchange=async e=>{
  const id=e.target.dataset.todo;if(!id)return;
  try{await ctx.api('/api/todos/'+safeId(id),{termId:s.term.id,done:e.target.checked},'PATCH');await ctx.refresh();}
  catch(err){e.target.checked=!e.target.checked;toast(err.message);}
 };
}
