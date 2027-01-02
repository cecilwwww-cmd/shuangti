import {$,E,icon,btn,ibtn,empty,tag,modal,option,avatar,firstDay,toast,relevant,inScope,studentName,className,personName,dateShort} from './base.js';
import {sendTask,sendMessage,taskList,openTask,teachingScope} from './sharing.js';
import {classDutyIndex,dutyTag} from './duty-view.js';
import {teachingClasses,sharedLeadLabels,studentAssistantIds,isStudentAssistant} from './class-leads.js';
import {isWrong,partsOf,verdictOf,topicsOf,lessonOf,questionOf,newestFirst,qas,types} from './learning/model.js';

const unique=xs=>[...new Set(xs)];
function ownerLabel(state,id,empty='未分配'){
  const name=personName(state,id,empty);
  const duplicate=id&&state.users.some(u=>u.id!==id&&u.name===name&&['assistant','leader'].includes(u.role));
  return duplicate?name+'（'+String(id).slice(-6)+'）':name;
}
function summary(list){
  const boards=list.filter(r=>r.type==='board');
  const withReview=boards.filter(r=>verdictOf(r)!=='未判'||r.body?.trim());
  return {count:boards.length,review:withReview.length,qa:list.filter(r=>qas.has(r.type)).length,
    touched:unique(boards.map(r=>r.studentId)).length,wrong:boards.filter(isWrong).length};
}
function groupsFor(ctx,list,students){
  const rows=new Map();
  const people=new Map(students.map(p=>[p.id,p]));
  for(const r of list){
    const p=people.get(r.studentId);if(!p||r.type!=='board'||!isWrong(r))continue;
    const key=JSON.stringify([p.classId,r.lesson,r.stage,r.question||r.title]);
    if(!rows.has(key))rows.set(key,{p,r,ids:new Set(),items:[]});
    const row=rows.get(key);if(row.ids.has(p.id))continue;
    row.items.push(r);row.ids.add(p.id);
  }
  return [...rows.values()].sort((a,b)=>b.ids.size-a.ids.size);
}
function insights(ctx,page,list,students){
  const choices=unique(list.map(l=>l.lesson).filter(Boolean));
  const current=ctx.params.lesson||'';
  const filter=current?list.filter(r=>r.lesson===current):list;
  const groups=groupsFor(ctx,filter,students),s=ctx.state;
  const stats=summary(filter);
  const selected=groups[Number(ctx.params.row)||0]||groups[0];
  page.innerHTML=`<div class="page-heading"><h1>学情总览</h1>
    <select aria-label="按讲次筛选" class="fit" data-lessons>${option('','全部讲次',current)}${choices.map(l=>option(l,lessonOf({lesson:l}),current)).join('')}</select></div>
    ${summaryStrip(stats,students.length)}
    <div class="insight-grid">
      <section class="card work-panel"><h2>错题分布</h2>
      ${groups.map((g,i)=>`<button class="issue" data-row="${i}" aria-pressed="${selected===g}">
        <span class="row-grow"><strong>${E(g.r.title)}</strong><small>${E([className(s,g.p.classId),lessonOf(g.r),g.r.stage,questionOf(g.r)].filter(Boolean).join(' · '))}</small></span>
        <span class="number">${g.ids.size} 人</span></button>`).join('')||empty('暂无已标记的错题','','notebook-pen')}
      </section>
      <section class="card work-panel">
      ${selected?`<div class="between"><h2>${E(selected.r.title)}</h2>${tag('只读档案')}</div>
        <p class="hint">${E(className(s,selected.p.classId))}　${E(lessonOf(selected.r))}　${E(questionOf(selected.r))}</p>
        ${selected.items.map(r=>{
          const person=students.find(p=>p.id===r.studentId);
          const reasons=unique(partsOf(r).map(p=>p.reason).filter(Boolean));
          const owners=studentAssistantIds(s,person);
          const label=owners.map(id=>ownerLabel(s,id,'待核对')).join('、')||'未分配';
          return `<div class="wrong-row"><div class="between"><b>${E(person.name)} <small>${owners.length===2?'共带 ':''}${E(label)}</small></b>${tag(verdictOf(r),'amber')}</div>
          <p>${E(reasons.join('；')||r.body||'尚未补充错因')}</p>
          <div class="inline">${btn('book-open','查看原题',`data-original="${E(r.id)}"`,'text')}${ctx.canSend&&person.assistantId?btn('send','叮嘱跟进',`data-follow="${E(r.id)}"`,'text'):''}</div></div>`;
        }).join('')}`:empty('等待联席归档','','book-open')}</section>
    </div>
    <section class="card work-panel recent-lead"><h2>本讲教学记录</h2>${recordList(s,filter)}</section>`;
  $('[data-lessons]',page).onchange=e=>ctx.go('insights',{lesson:e.target.value});
}
function summaryStrip(x,total){
 return `<div class="summary-strip card">${[['已收作答的学生',x.touched+' / '+total,'人'],['小黑板',x.count,'张'],['已有讲评',x.review,'张'],['答疑与打卡',x.qa,'条']].map(([title,num,unit])=>`<div><span>${title}</span><strong>${num}</strong><small>${unit}</small></div>`).join('')}</div>`;
}
function recordList(s,rows){
 return `<div class="recent-line">${rows.slice(0,8).map(r=>`<button data-original="${E(r.id)}"><span class="tag quiet">${E(types[r.type]||'记录')}</span><b>${E(studentName(s,r.studentId))}</b><span>${E(r.title)}</span><small>${dateShort(r.date)}</small>${icon('chevron-right',14)}</button>`).join('')||empty('暂无教学记录','','files')}</div>`;
}
function byTeacher(state,students){
  const grouped=new Map();
  for(const p of students){
    const ids=studentAssistantIds(state,p);
    if(!ids.length)ids.push('');
    for(const id of ids){
      if(!grouped.has(id))grouped.set(id,[]);
      grouped.get(id).push(p);
    }
  }
  return grouped;
}
function peopleList(ctx,people,owner){
  return `<div class="student-buttons">${people.map(p=>{
    const partner=studentAssistantIds(ctx.state,p).find(id=>id!==owner);
    return `<button data-profile="${E(p.id)}">${E(p.name)}<small>${E(p.code)}</small>${partner?`<small class="co-teacher">与${E(ownerLabel(ctx.state,partner,'另一位老师'))}共带</small>`:''}</button>`;
  }).join('')}</div>`;
}
function workload(state,id,count,active){
  if(active)return '负责 '+count+' 位学生';
  if(!id)return count+' 人未分配';
  if(state.term?.archived)return '原负责 '+count+' 位学生';
  return state.users.some(u=>u.id===id&&u.active===false)?'账号已停用 · '+count+' 人待转交':count+' 人待核对';
}
function teacherGroup(state,id,pupils,duty){
  const who=ownerLabel(state,id,id?'原负责老师':'待分配');
  return `<h3 class="duty-line">${E(who)}${dutyTag(duty)}
    <small>${workload(state,id,pupils.length,duty)}</small></h3>`;
}
function classes(ctx,page,list,students,duties){
  const s=ctx.state;
  const rooms=teachingClasses(s),leads=sharedLeadLabels(s,rooms);
  const cards=rooms.filter(c=>!ctx.classId||c.id===ctx.classId).map(cls=>{
    const pupils=students.filter(p=>p.classId===cls.id);
    const stats=summary(list.filter(r=>pupils.some(p=>p.id===r.studentId)));
    return `<section class="card work-panel"><div class="between"><h2>${E(cls.name)} <small>${pupils.length} 人</small></h2>${btn('chart-no-axes-combined','班级学情',`data-insight="${E(cls.id)}"`,'text')}</div>
    ${leads.has(cls.id)?`<p class="lead-byline">${E(leads.get(cls.id))}</p>`:''}
    <p class="hint">小黑板 ${stats.count} 张　 ·　 已讲评 ${stats.review} 张　 ·　 答疑 ${stats.qa} 条</p>
    ${[...byTeacher(s,pupils)].map(([id,mine])=>{
      return `<div class="group-class">${teacherGroup(s,id,mine,duties.get(cls.id)?.get(id))}${peopleList(ctx,mine,id)}</div>`;
    }).join('')||empty('暂未分配学生')}</section>`;
  });
  page.innerHTML=`<div class="page-heading"><h1>我的班级</h1>${tag('学生档案只读')}</div><div class="column">${cards.join('')||empty('尚未安排班级','由主控台安排授课后自动显示。','school')}</div>`;
}
function overview(ctx,page,list,students,duties){
  const s=ctx.state,leaders=byTeacher(s,students);
  const shared=ctx.classId&&sharedLeadLabels(s).get(ctx.classId);
  const owners=new Set([...leaders].filter(([id,mine])=>mine.some(p=>duties.get(p.classId)?.has(id))).map(([id])=>id));
  const {people:assign}=teachingScope(ctx,'assistant');
  const weekly=list.filter(r=>r.date>=firstDay());
  const groups=groupsFor(ctx,list,students);
  const tasks=s.tasks.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const selectedId=ctx.params.who;
  const chosen=selectedId&&students.filter(p=>isStudentAssistant(s,p,selectedId));
  const filteredRecords=chosen?list.filter(r=>chosen.some(p=>p.id===r.studentId)):list;
  const filteredTasks=selectedId?tasks.filter(t=>t.toId===selectedId):tasks;
  page.innerHTML=`<div class="page-heading"><div><h1>联席看板</h1><p class="lead-byline">${students.length} 位学生，${owners.size} 位负责老师　·　学生档案只读</p></div>
    ${ctx.canSend&&assign.length?`<div class="inline">${btn('send','发消息','data-message-to=""')}${btn('plus','发任务','data-task-to=""','primary')}</div>`:''}</div>
    ${shared?`<p class="lead-byline">${E(shared)}</p>`:''}
    ${ctx.classId&&ctx.canSend?`<p class="hint">${assign.length?'可联系组长与「'+E(className(s,ctx.classId))+'」的联席。':'本班还没有可联系的联席，请联系管理员核对分工。'}</p>`:''}
    ${summaryStrip(summary(list),students.length)}
    <div class="columns lead-columns">
      <div class="column">
        <section class="card work-panel"><div class="between"><h2>负责老师</h2>${btn('chevron-right','按班级看','data-nav="classes"','text reverse')}</div>
        <div class="lead-people">${[...leaders].map(([id,mine])=>{
          const weeklyStats=summary(weekly.filter(r=>mine.some(p=>p.id===r.studentId)));
          const who=ownerLabel(s,id,id?'原负责老师':'未分配');
          const together=mine.filter(p=>studentAssistantIds(s,p).length===2).length;
          const permitted=ctx.canSend&&assign.some(p=>p.id===id);
          return `<div class="lead-teacher"><div class="between"><div class="inline">${avatar(who)}<div><strong>${E(who)}</strong> <small>${workload(s,id,mine.length,owners.has(id))}${together&&owners.has(id)?'，含 '+together+' 位共带':''}</small><p>本周 ${weeklyStats.count} 张小黑板，${weeklyStats.qa} 条答疑</p></div></div>
            ${permitted?`<div class="inline compact-actions">${ibtn('send','给'+who+'发消息',`data-message-to="${E(id)}"`)}${btn('plus','发任务',`data-task-to="${E(id)}"`,'soft')}</div>`:''}</div>
           ${unique(mine.map(p=>p.classId)).map(c=>`<button class="class-jump" data-people="${E(id||'')}" data-class="${E(c)}"><span>${icon('school',16)}${E(className(s,c))}</span>${dutyTag(duties.get(c)?.get(id))}<span>${mine.filter(p=>p.classId===c).length} 人 ${icon('chevron-right',15)}</span></button>`).join('')}
          </div>`;
        }).join('')||empty('尚未分配学生','主控台分配后，这里会显示联席、班级和学生。','users')}</div></section>
        <section class="card work-panel"><div class="between"><h2>最近归档</h2>${btn('chevron-right','全部记录','data-nav="records"','text reverse')}</div>${recordList(s,filteredRecords)}</section>
      </div>
      <div class="column">
        <section class="card work-panel"><div class="between"><h2>需要关注的题</h2>${btn('chevron-right','学情总览','data-nav="insights"','text reverse')}</div>
          ${groups.slice(0,4).map((g,i)=>`<button class="issue" data-row="${i}"><span class="row-grow"><strong>${E(g.r.title)}</strong><small>${E(className(s,g.p.classId))}　${E(lessonOf(g.r))}</small></span><span class="number">${g.items.length} 人</span>${icon('chevron-right',15)}</button>`).join('')||empty('暂无已记录的错题','','book-open-check')}
        </section>
        <section class="card work-panel"><div class="between"><h2>任务反馈${ctx.classId?' · 全部班级':''}</h2>${btn('chevron-right','全部任务','data-nav="tasks"','text reverse')}</div>
        ${filteredTasks.length?taskList(ctx,filteredTasks.slice(0,5)):empty('暂无任务','从错题发起任务，联席的回复会显示在这里。','list-checks')}</section>
      </div>
    </div>`;
}
export function renderLead(ctx,page){
 const list=inScope(ctx.state,ctx.classId).sort(newestFirst),students=relevant(ctx.state,ctx.classId);
 const duties=ctx.view==='insights'?null:classDutyIndex(ctx.state);
 if(ctx.view==='insights')insights(ctx,page,list,students);
 else if(ctx.view==='classes')classes(ctx,page,list,students,duties);
 else overview(ctx,page,list,students,duties);
 page.onclick=e=>{
   const t=e.target.closest('button');if(!t)return;
   const a=t.dataset;
   if(a.row!=null)return ctx.go('insights',{row:Number(a.row),lesson:ctx.params.lesson});
   if(a.taskTo!=null)return sendTask(ctx,null,null,a.taskTo);
   if(a.messageTo!=null)return sendMessage(ctx,a.messageTo);
   if(a.task)return openTask(ctx,ctx.state.tasks.find(t=>t.id===a.task));
   if(a.profile)return ctx.go('student',{id:a.profile});
   if(a.insight){ctx.classId=a.insight;return ctx.go('insights');}
   if(a.people!=null){
     const ppl=byTeacher(ctx.state,students.filter(p=>p.classId===a.class)).get(a.people)||[];
     const d=modal(className(ctx.state,a.class),teacherGroup(ctx.state,a.people,ppl,duties.get(a.class)?.get(a.people))+peopleList(ctx,ppl,a.people));
     d.addEventListener('click',e=>{const id=e.target.closest('[data-profile]')?.dataset.profile;if(id)ctx.go('student',{id});});return;
   }
   const r=list.find(x=>x.id===(a.original||a.follow));if(!r)return;
   if(a.follow)return sendTask(ctx,students.find(p=>p.id===r.studentId),r);
   ctx.go('student',{id:r.studentId,recordId:r.id});
 };
}
