import {$,E,icon,btn,ibtn,empty,tag,modal,option,avatar,firstDay,toast,relevant,inScope,studentName,className,personName,dateShort} from './base.js';
import {sendTask,sendMessage,taskList,openTask,teachingScope} from './sharing.js';
import {isWrong,partsOf,verdictOf,topicsOf,lessonOf,questionOf,newestFirst,qas,types} from './learning/model.js';

const unique=xs=>[...new Set(xs)];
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
          return `<div class="wrong-row"><div class="between"><b>${E(person.name)} <small>${E(personName(s,person.assistantId))}</small></b>${tag(verdictOf(r),'amber')}</div>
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
function peopleList(ctx,people){
  return `<div class="student-buttons">${people.map(p=>`<button data-profile="${E(p.id)}">${E(p.name)}<small>${E(p.code)}</small></button>`).join('')}</div>`;
}
function classes(ctx,page,list,students){
  const s=ctx.state;
  const cards=s.classes.filter(c=>!ctx.classId||c.id===ctx.classId).map(cls=>{
    const pupils=students.filter(p=>p.classId===cls.id);
    const stats=summary(list.filter(r=>pupils.some(p=>p.id===r.studentId)));
    return `<section class="card work-panel"><div class="between"><h2>${E(cls.name)} <small>${pupils.length} 人</small></h2>${btn('chart-no-axes-combined','班级学情',`data-insight="${E(cls.id)}"`,'text')}</div>
    <p class="hint">小黑板 ${stats.count} 张　 ·　 已讲评 ${stats.review} 张　 ·　 答疑 ${stats.qa} 条</p>
    ${unique(pupils.map(p=>p.assistantId)).map(id=>`<div class="group-class"><h3>${E(personName(s,id,'待分配联席'))}</h3>${peopleList(ctx,pupils.filter(p=>p.assistantId===id))}</div>`).join('')||empty('暂未分配学生')}</section>`;
  });
  page.innerHTML=`<div class="page-heading"><h1>我的班级</h1>${tag('学生档案只读')}</div><div class="column">${cards.join('')||empty('尚未安排班级','由主控台安排授课后自动显示。','school')}</div>`;
}
function overview(ctx,page,list,students){
  const s=ctx.state,leaders=unique(students.map(p=>p.assistantId));
  const {people:assign}=teachingScope(ctx,'assistant');
  const weekly=list.filter(r=>r.date>=firstDay());
  const groups=groupsFor(ctx,list,students);
  const tasks=s.tasks.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const selectedId=ctx.params.who;
  const chosen=selectedId&&students.filter(p=>p.assistantId===selectedId);
  const filteredRecords=chosen?list.filter(r=>chosen.some(p=>p.id===r.studentId)):list;
  const filteredTasks=selectedId?tasks.filter(t=>t.toId===selectedId):tasks;
  page.innerHTML=`<div class="page-heading"><div><h1>联席看板</h1><p class="lead-byline">${students.length} 位学生，${leaders.filter(Boolean).length} 位联席　·　学生档案只读</p></div>
    ${ctx.canSend&&assign.length?`<div class="inline">${btn('send','发消息','data-message-to=""')}${btn('plus','发任务','data-task-to=""','primary')}</div>`:''}</div>
    ${ctx.classId&&ctx.canSend?`<p class="hint">${assign.length?'发消息和任务仅限「'+E(className(s,ctx.classId))+'」的联席。':'本班还没有可联系的联席，请联系管理员核对分工。'}</p>`:''}
    ${summaryStrip(summary(list),students.length)}
    <div class="columns lead-columns">
      <div class="column">
        <section class="card work-panel"><div class="between"><h2>我的联席</h2>${btn('chevron-right','按班级看','data-nav="classes"','text reverse')}</div>
        <div class="lead-people">${leaders.map(id=>{
          const mine=students.filter(x=>x.assistantId===id), weeklyStats=summary(weekly.filter(r=>mine.some(p=>p.id===r.studentId)));
          const who=personName(s,id,'未分配');
          const permitted=ctx.canSend&&assign.some(p=>p.id===id);
          return `<div class="lead-teacher"><div class="between"><div class="inline">${avatar(who)}<div><strong>${E(who)}</strong> <small>${mine.length} 人</small><p>本周 ${weeklyStats.count} 张小黑板，${weeklyStats.qa} 条答疑</p></div></div>
            ${permitted?`<div class="inline compact-actions">${ibtn('send','给'+who+'发消息',`data-message-to="${E(id)}"`)}${btn('plus','发任务',`data-task-to="${E(id)}"`,'soft')}</div>`:''}</div>
           ${unique(mine.map(p=>p.classId)).map(c=>`<button class="class-jump" data-people="${E(id||'')}" data-class="${E(c)}"><span>${icon('school',16)}${E(className(s,c))}</span><span>${mine.filter(p=>p.classId===c).length} 人 ${icon('chevron-right',15)}</span></button>`).join('')}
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
 if(ctx.view==='insights')insights(ctx,page,list,students);
 else if(ctx.view==='classes')classes(ctx,page,list,students);
 else overview(ctx,page,list,students);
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
     const ppl=students.filter(p=>p.classId===a.class&&(p.assistantId||'')===a.people);
     const d=modal(className(ctx.state,a.class),`<h3>${E(personName(ctx.state,a.people,'待分配联席'))} · ${ppl.length} 人</h3>${peopleList(ctx,ppl)}`);
     d.addEventListener('click',e=>{const id=e.target.closest('[data-profile]')?.dataset.profile;if(id)ctx.go('student',{id});});return;
   }
   const r=list.find(x=>x.id===(a.original||a.follow));if(!r)return;
   if(a.follow)return sendTask(ctx,students.find(p=>p.id===r.studentId),r);
   ctx.go('student',{id:r.studentId,recordId:r.id});
 };
}
