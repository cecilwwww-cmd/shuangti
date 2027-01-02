import {assessmentPane} from './assessment.js';
import {studentAssistantIds,isStudentAssistant} from '../class-leads.js';
import {overview} from './overview.js';
import {thisEdition,topicLinks} from './syllabus.js';
import {asList, describes, errorGroups, infoOf, isWrong, lessonOf, qas, searchRecord, shortDate, titleOf, topicsOf, types, unique} from './model.js';
import {actionForRecord, answerList, avatar, button, chip, dialog, e, empty, header, iconButton, recordCard,
  recordRows, richText, search, select, tabs} from './ui.js';

const profileTabs=[['overview','概览'],['boards','小黑板'],['errors','错题归档'],['qa','答疑与打卡'],
  ['topics','知识卡点'],['assessment','期末测评'],['family','家校沟通'],['records','全部记录']];

function assistants(ui,student){
  const ids=studentAssistantIds(ui.state,student);
  if(ids.length<2&&ui.me.role!=='lead')return '';
  const names=ids.map(id=>{
    const mine=id===ui.me.id;
    const name=ui.users.get(id)?.name||(mine&&ui.me.name)||'待核对';
    return name+(mine?'（我）':'');
  });
  return names.length===2?'共带 '+names.join('、'):names[0]||'未分配';
}
export function studentList(ui) {
  const source=ui.students;
  const classes=Array.from(ui.classes.values()).filter(c=>source.some(s=>s.classId===c.id));
  let group=classes.some(c=>c.id===ui.params.group)?ui.params.group:ui.params.classId||'', limit=ui.params.limit||80;
  const subset=()=>source.filter(s=>(!group||s.classId===group)&&
    (!ui.params.assistantId || isStudentAssistant(ui.state,s,ui.params.assistantId)));
  const person=ui.users.get(ui.params.assistantId);
  const byId=s=>ui.byStudent.get(s.id)||[];
  ui.page.innerHTML=`${header('学生档案',(person?button(ui,'clear-assistant',person.name+' · 清除筛选','x'):'')+(ui.writable?button(ui,'legacy','导入旧档案','folder-input'):''))}
    <div data-switch></div>
    <section class="card ly-panel ly-stack">
      <div class="ly-row ly-spread">
        ${search(ui,'搜索姓名、编号或别名',ui.params.search)}
        <div class="ly-row">${select('recordStatus',[['','全部状态'],'有记录','暂无记录','有错题'],ui.params.recordStatus,'记录筛选')}<small data-ly-count></small></div>
      </div>
      <div class="ly-scroll" data-students></div>
    </section>`;
  const find=selector=>ui.page.querySelector(selector);
  function draw() {
    const roster=source.filter(s=>!ui.params.assistantId||isStudentAssistant(ui.state,s,ui.params.assistantId));
    const all=subset(), filter=find('[name="recordStatus"]').value;
    const query=find('input[name="search"]').value;
    Object.assign(ui.params,{search:query,group,limit,recordStatus:filter});
    const matches=all.filter(s=>describes(s,query)&&(!filter||(filter==='有错题' ? byId(s).some(isWrong) :
      filter==='有记录'?byId(s).length>0:!byId(s).length)));
    find('[data-switch]').innerHTML=tabs(ui,'class',[['','全部',roster.length],...classes.map(c=>
      [c.id,c.name,roster.filter(s=>s.classId===c.id).length]).filter(x=>x[2])],group);
    find('[data-ly-count]').textContent=`${matches.length} / ${all.length} 人`;
    find('[data-students]').innerHTML=matches.length?`<table class="ly-table ly-roster">
      <thead><tr><th>姓名</th><th>班级</th>${ui.me.role==='lead'?'<th>联席</th>':''}<th>小黑板</th><th>近期记录</th><th>操作</th></tr></thead>
      <tbody>${matches.slice(0,limit).map(s=>{
        const entries=byId(s),r=entries[0];
        const boards=entries.filter(r=>r.type==='board').length;
        const names=asList(s.aliases).join('、');
        const team=assistants(ui,s);
        return `<tr data-student="${e(s.id)}">
          <td>${button(ui,'profile',s.name,'','ly-name',{id:s.id})}${s.active===false?chip('已移出'):''}<small>${e([s.code,names].filter(Boolean).join(' · '))}</small></td>
          <td>${e(ui.classes.get(s.classId)?.name)}${ui.sharedLeads?.has(s.classId)?`<small>${e(ui.sharedLeads.get(s.classId))}</small>`:''}
            ${team&&ui.me.role!=='lead'?`<small>${e(team)}</small>`:''}</td>
          ${ui.me.role==='lead'?`<td>${e(team)}</td>`:''}
          <td>${button(ui,'profile',boards+' 张','','ly-link',{id:s.id,tab:'boards'})}</td>
          <td>${r?`<button type="button" data-la="open" data-id="${e(r.id)}" class="ly-last">
            <small>${shortDate(r.date)}</small><span>${richText(titleOf(r))}</span></button>`:'<small>暂无记录</small>'}</td>
          <td><div class="ly-row">
            ${iconButton(ui,'profile','查看档案','eye',{id:s.id})}
            ${ui.writable?iconButton(ui,'ask','记一次答疑','message-square-plus',{id:s.id}):''}
            ${ui.canFollow(s)?iconButton(ui,'task','叮嘱跟进','send',{sid:s.id}):''}
          </div></td></tr>`;
      }).join('')}</tbody></table>
      ${limit<matches.length?button(ui,'show-more','加载更多','chevron-down','ly-link'):''}`:
      !source.length?empty(ui,'暂时没有学生','主控台分配后，名单会自动更新。','users'):
        empty(ui,'没有找到符合条件的学生','可以换个关键词，或切换班级再找。','search');
  }
  ui.page.onclick=evt=>{
    const btn=evt.target.closest('button');
    if (btn?.dataset.la==='class') {group=btn.dataset.value;limit=80;draw();}
    else if (btn?.dataset.la==='clear-assistant') ui.go('students');
    else if (btn?.dataset.la==='show-more') {limit+=80;draw();}
    else if (!btn && !String(window.getSelection()||'')) {
      const row=evt.target.closest('tr[data-student]');
      if (row) ui.go('student',{id:row.dataset.student});
    }
  };
  ui.page.oninput=()=>{limit=80;draw();};
  draw();
}

function mistakes(ui,groups,mount) {
  const lessons=unique(groups.map(list=>lessonOf(list[0])));
  const allTopics=unique(groups.flat(1).flatMap(topicsOf));
  mount.innerHTML=`<section class="card ly-panel ly-stack">
    <div class="ly-row ly-spread"><h2>错题归档　${groups.length} 题</h2></div>
    <div class="ly-row ly-spread">
      ${search(ui,'搜索讲次、知识点、作答或错因')}
      <div class="ly-row">${select('lesson',[['','全部讲次'],...lessons],'','讲次筛选')}
        ${select('topic',[['','全部知识点'],...allTopics],'','知识点筛选')}</div>
    </div>
    <div data-errors></div></section>`;
  function render() {
    const word=mount.querySelector('[name="search"]').value, lesson=mount.querySelector('[name="lesson"]').value,
      topic=mount.querySelector('[name="topic"]').value;
    const show=groups.filter(items=>items.some(r=>(!lesson || lessonOf(r)===lesson) && (!topic || topicsOf(r).includes(topic)) && searchRecord(r,word)));
    mount.querySelector('[data-errors]').innerHTML=show.length?show.map(items=>{
      const r=items[0];
      return `<article class="ly-error">
        <div class="ly-row ly-spread"><h3>${richText(titleOf(r))}</h3>
          <div class="ly-row">
            ${r.fileId?button(ui,'photo','看原图','image','ly-link',{id:r.id}):''}
            ${button(ui,'open','看讲评','arrow-up-right','ly-link',{id:r.id})}
          </div>
        </div>
        <small>${e(infoOf(r))}</small>
        ${items.map(x=> `${items.length>1 ? button(ui,'open',titleOf(x),'arrow-up-right','ly-link',{id:x.id}):''}${answerList(x,true)}`).join('')}
      </article>`;
    }).join(''):empty(ui,'暂时没有符合条件的错题','明确未作答的题目也会收在这里。','book-open-check');
  }
  mount.oninput=render;render();
}

function boardList(ui,s,boards,mount) {
  const lessons=unique(boards.map(lessonOf)),stages=unique(boards.map(r=>r.stage));
  let lesson=ui.params.lesson||'', stage=ui.params.stage||'', limit=ui.params.limit||20;
  function render() {
    Object.assign(ui.params,{lesson,stage,limit});
    const visible=boards.filter(r=>(!lesson||lessonOf(r)===lesson)&&(!stage||r.stage===stage));
    mount.innerHTML=`<section class="card ly-panel ly-stack">
      <div class="ly-row ly-spread"><h2>小黑板　${visible.length} 张</h2>
        <div class="ly-row">
          ${button(ui,'profile','错题归档','book-open','ly-link',{id:s.id,tab:'errors'})}
          ${ui.writable?button(ui,'collect','收集小黑板','inbox','ly-link',{id:s.id}):''}
        </div></div>
      ${lessons.length?tabs(ui,'by-lesson',[['','全部',boards.length],...lessons.map(key=>[key,key,boards.filter(r=>lessonOf(r)===key).length])],lesson):''}
      ${stages.length?tabs(ui,'by-stage',[['','全部环节'],...stages.map(k=>[k,k])],stage,true):''}
      ${visible.length ? `<div class="ly-gallery">${visible.slice(0,limit).map(r=>recordCard(ui,r)).join('')}</div>` :
        empty(ui,'暂时没有小黑板','','image')}
      ${limit<visible.length ? button(ui,'show-more','加载更多','chevron-down','ly-link'):''}
    </section>`;
  }
  mount.onclick=evt=>{
    const btn=evt.target.closest('button');
    if(btn?.dataset.la==='by-lesson') {lesson=btn.dataset.value;stage='';limit=20;render();}
    if(btn?.dataset.la==='by-stage') {stage=btn.dataset.value;limit=20;render();}
    if(btn?.dataset.la==='show-more') {limit+=20;render();}
  };
  render();
}

function activityPane(ui,s,records,mount,tab) {
  const recordsOnly=tab==='records';
  const family=tab==='family';
  let type=ui.params.type||'',limit=ui.params.limit||20;
  const list=records.filter(r=>family ? r.type==='family': recordsOnly || qas.has(r.type));
  function render() {
    Object.assign(ui.params,{type,limit});
    const shown=type ? list.filter(r=>r.type===type) : list;
    mount.innerHTML=`<section class="card ly-panel ly-stack"><div class="ly-row ly-spread">
      <h2>${profileTabs.find(([k])=>k===tab)[1]}　${shown.length} 条</h2>
      ${ui.writable&&!recordsOnly ? button(ui,'ask',family?'记录沟通':'记一次打卡','plus','btn',{id:s.id,type:family?'family':'checkin'}):''}
    </div>
    ${family?'':tabs(ui,'filter-type',[['','全部'],...unique(list.map(r=>r.type)).map(k=>[k,types[k]||k])],type,true)}
    ${recordsOnly?recordRows(ui,shown.slice(0,limit),false):shown.length?`<div class="ly-history">
      ${shown.slice(0,limit).map(r=>recordCard(ui,r)).join('')}</div>` : empty(ui,'暂无记录','','messages-square')}
    ${limit<shown.length ? button(ui,'show-more','加载更多','chevron-down','ly-link'):''}</section>`;
  }
  mount.onclick=evt=>{
    const btn=evt.target.closest('button');
    if(btn?.dataset.la==='filter-type') {type=btn.dataset.value;limit=20;render();}
    else if(btn?.dataset.la==='show-more') {limit+=20;render();}
  };
  render();
}

function concepts(ui,records,mount) {
  const all=unique(records.flatMap(topicsOf));
  mount.innerHTML=`<section class="card ly-panel ly-stack"><h2>知识卡点</h2>
    ${all.length?all.map((name,i)=>{
      const list=records.filter(r=>topicsOf(r).includes(name));
      const refs=topicLinks({extra:{topics:[name]}});
      return `<article class="ly-concept">
        <div class="ly-row ly-spread"><h3>${e(name)}</h3>
          <div class="ly-row">${chip(list.length+' 条记录','blue')}${chip(list.filter(isWrong).length+' 条错答',list.some(isWrong)?'bad':'')}</div></div>
        ${thisEdition(ui.state.term)?refs.map(x=>`<small>${x.grade}第 ${x.number} 讲 · ${e(x.title)} · 讲义 P${e(x.page)}</small>`).join(''):''}
        <details class="ly-detail"><summary>查看原记录</summary>${recordRows(ui,list,false)}</details>
      </article>`;
    }).join(''):empty(ui,'还没有关联知识点',ui.writable?'讲评或答疑时填写知识点，即可在这里回看。':'','tags')}
  </section>`;
}
export function studentProfile(ui) {
  const s=ui.roster.get(ui.params.id);
  if (!s) {
    ui.page.innerHTML=empty(ui,'当前范围内找不到这位学生','请核对学期、班级和最新分工。','user-round-search',
      button(ui,'students','返回学生档案','arrow-left'));
    return;
  }
  const records=ui.byStudent.get(s.id)||[],boards=records.filter(r=>r.type==='board');
  const groups=errorGroups(records);
  const tab=profileTabs.some(([key])=>key===ui.params.tab)?ui.params.tab:'overview';
  const assistant=assistants(ui,s);
  ui.page.innerHTML=`${button(ui,'students','学生档案','arrow-left','ly-link')}
    <div class="ly-row ly-spread ly-profile-head">
      <div class="ly-row">${avatar(s)}<div><h1>${e(s.name)}<span> · ${e(s.code)}</span></h1>
        <small>${e([ui.classes.get(s.classId)?.name,ui.sharedLeads?.get(s.classId),assistant&&
          (studentAssistantIds(ui.state,s).length===2?assistant:'联席 '+assistant)].filter(Boolean).join(' · '))}</small></div></div>
      <div class="ly-row ly-profile-acts">
        <div class="ly-counts">
          ${[[boards.length,'小黑板','boards'],[records.length-boards.length,'教学记录','records'],[groups.length,'错题','errors']].map(([n,label,key])=>
            `<button type="button" data-la="profile" data-tab="${key}" data-id="${e(s.id)}"><b>${n}</b><small>${label}</small></button>`).join('')}
        </div>
        ${ui.writable ? button(ui,'ask','记一次答疑','plus','btn primary',{id:s.id}):
          ui.canFollow(s) ? button(ui,'task','叮嘱跟进','send','btn primary',{sid:s.id}):''}
      </div>
    </div>
    ${tabs(ui,'profile-tab',profileTabs,tab,true)}<div data-tab-body></div>`;
  ui.page.querySelectorAll('[data-la="profile-tab"]').forEach(b=>b.onclick=()=>ui.go('student',{id:s.id,tab:b.dataset.value}));
  const target=ui.page.querySelector('[data-tab-body]');
  if(tab==='overview') overview(ui,s,records,target);
  else if(tab==='boards') boardList(ui,s,boards,target);
  else if(tab==='errors') mistakes(ui,groups,target);
  else if(tab==='topics') concepts(ui,records,target);
  else if(tab==='assessment') target.innerHTML=assessmentPane(ui,s);
  else activityPane(ui,s,records,target,tab);
}
