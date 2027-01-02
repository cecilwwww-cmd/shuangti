import {describes, monday, rounds, shortDate} from './model.js';
import {button, chip, e, empty, header, iconButton, search, select} from './ui.js';

const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
const text = value => typeof value === 'string' ? value.trim() : '';
const fieldAt = (values,i) => Array.isArray(values) ? text(values[i]) : '';
const mark = (value,choices) => !value ? '未标记' : choices.includes(value) ? value : '待核';

function sessionsOf({extra:x}) {
  return rounds.map((name,i)=>{
    const date=fieldAt(x.gateDates,i);
    // 到场与合格由两项原始标记独立决定。缺席、待核与空白都不能推断成绩。
    const attendance=mark(fieldAt(x.attendance,i),['到场','未参加','待核','未标记']);
    const review=mark(fieldAt(x.gateReview,i)||fieldAt(x.gates,i),['合格','不合格','待核','未标记']);
    return {name,attendance,review,date:validDay(date)?date:'',time:fieldAt(x.gateTimes,i),raw:fieldAt(x.originalMarks,i)};
  });
}

// 只用当前学习页已按学期、分工和班级筛选的名单。周次名称可重复，关联依据是周一日期和学生编号。
export function attendanceWeeks(students,records) {
  const scope=new Set(students.map(s=>s.id)), weeks=new Map();
  for(const r of records) {
    if(!scope.has(r.studentId)) continue;
    const x=r.extra||{};
    const score=r.type==='assessment' && r.stage==='三关' &&
      (Array.isArray(x.attendance)||Array.isArray(x.gateReview));
    const follow=r.type==='family' && r.stage==='沟通与后续' && x.weekStart;
    if(!score&&!follow) continue;
    const start=score?r.date:x.weekStart;
    if(!validDay(start)||monday(start)!==start) continue;
    if(!weeks.has(start)) weeks.set(start,{start,names:new Set(),people:new Map()});
    const week=weeks.get(start);
    if(text(x.week)) week.names.add(text(x.week));
    if(!week.people.has(r.studentId)) week.people.set(r.studentId,{followups:[]});
    const entry=week.people.get(r.studentId);
    if(follow) entry.followups.push(r);
    else if(!entry.record) {
      entry.record=r;
      entry.sessions=sessionsOf(r);
    }
  }
  return [...weeks.values()].sort((a,b)=>b.start.localeCompare(a.start)).map(({start,names,people})=>({
    start, people, label:names.size===1?[...names][0]:''
  }));
}

export function matchesAttendance(row,round,status) {
  if(!status) return true;
  if(status==='有跟进') return !!row.followups?.length;
  if(status==='无出勤记录') return !row.sessions;
  return !!row.sessions?.some((cell,i)=>(round<0||i===round) &&
    (cell.attendance===status||cell.review===status));
}

function schedule(cell) {
  return [cell.date,cell.time].filter(Boolean).join(' ');
}
function dateLabel(cell) {
  const date=cell.date ? `<time datetime="${cell.date}">${shortDate(cell.date)}</time>` : '';
  return date||cell.time ? `<small title="原表排期 ${e(schedule(cell))}">${date}${cell.time?`<span>${e(cell.time)}</span>`:''}</small>` : '';
}
function sessionCell(cell,dateInRow,active) {
  const {attendance,review,raw}=cell;
  const tone=review==='合格'?'ok':review==='不合格'?'bad':review==='待核'?'amber':'';
  const title=[cell.name,schedule(cell),attendance,review,raw&&'原标记 '+raw].filter(Boolean).join(' · ');
  return `<td${active?' class="ly-att-current"':''} title="${e(title)}">${dateInRow?dateLabel(cell):''}
    <span class="ly-att-presence${attendance==='未参加'?' ly-negative':''}">${attendance}</span>${chip(review,tone)}</td>`;
}
function followups(items) {
  if(!items?.length) return '<small>—</small>';
  return items.map(r=>{
    const note=text(r.body)||text(r.title)||'查看跟进';
    return `<button type="button" class="ly-att-follow" data-la="open" data-id="${e(r.id)}">
      <small>${e(r.date)} · 查看跟进</small><span>${e(note.slice(0,120))}</span></button>`;
  }).join('');
}

const guide='<small class="ly-meta">日期和时间取自原表排期。每格上行是出勤，下行是原表成绩。未标记不计作未参加。</small>';
function attendanceTable(ui,rows,{personal=false,round=-1}={}) {
  const schedules=rows.filter(row=>row.sessions);
  const dates=rounds.map((_,i)=>{
    const first=schedules[0]?.sessions[i];
    return first && schedules.every(row=>schedule(row.sessions[i])===schedule(first)) ? first : null;
  });
  return `<table class="ly-table ly-gradebook ly-attendance" aria-label="每周出勤、测评结果与跟进">
    <thead><tr><th scope="col">${personal?'周次':'学生 / 班级'}</th>
    ${rounds.map((name,i)=>`<th scope="col"${round===i?' class="ly-att-current"':''}>${name}${dates[i]?dateLabel(dates[i]):''}</th>`).join('')}
    <th scope="col">沟通与后续</th></tr></thead>
    <tbody>${rows.map(({s,record,sessions,followups:items,week})=>`<tr>
      <td>${personal?`<strong>${e(week.label||week.start)}</strong>${week.label?`<small>${e(week.start)}</small>`:''}`:
        `${button(ui,'profile',s.name,'','ly-name',{id:s.id,tab:'assessment'})}
        <small>${e(s.code)}</small><small>${e(ui.classes.get(s.classId)?.name)}</small>`}
        ${record?button(ui,'open','原记录','','ly-link',{id:record.id}):''}</td>
      ${sessions?sessions.map((cell,i)=>sessionCell(cell,!dates[i],round===i)).join(''):
        '<td colspan="7" class="ly-att-missing"><small>无出勤记录</small></td>'}
      <td>${followups(items)}</td></tr>`).join('')}</tbody></table>`;
}

export function studentAttendance(ui,s) {
  const weeks=attendanceWeeks([s],ui.byStudent.get(s.id)||[]);
  if(!weeks.length) return '';
  const rows=weeks.map(week=>({week,s,...week.people.get(s.id)}));
  return `<details class="ly-detail ly-att-person"><summary>出勤与跟进 · ${weeks.length} 周</summary>
    <div class="ly-scroll">${attendanceTable(ui,rows,{personal:true})}</div>${guide}</details>`;
}

function totals(rows,round) {
  const cells=rows.flatMap(row=>row.sessions ? (round<0?row.sessions:[row.sessions[round]]) : []);
  const present=cells.filter(c=>c.attendance==='到场').length;
  const absent=cells.filter(c=>c.attendance==='未参加').length;
  const pending=cells.filter(c=>c.review==='待核'||c.attendance==='待核').length;
  const followed=rows.filter(r=>r.followups?.length).length;
  return chip(`到场 ${present} 人次`,'ok')+chip(`未参加 ${absent} 人次`,absent?'bad':'')+
    chip(`待核 ${pending} 人次`,pending?'amber':'')+chip(`有跟进 ${followed} 人`,'blue');
}

export function attendancePage(ui,weeks,switcher) {
  const {page,params,students}=ui;
  const options=weeks.map(w=>[w.start,[w.label,w.start].filter(Boolean).join(' · ')]);
  const classes=[...new Set(students.map(s=>s.classId))].map(id=>[id,ui.classes.get(id)?.name]);
  const states=['到场','未参加','合格','不合格','待核','未标记','有跟进','无出勤记录'];
  const pageSize=80;
  let limit=pageSize;
  page.innerHTML=`${header('期末测评',`<div class="ly-row ly-att-weeks">
    ${iconButton(ui,'att-prev','上一周','chevron-left')}
    ${select('attendanceWeek',options,params.week,'原表周次')}
    ${iconButton(ui,'att-next','下一周','chevron-right')}</div>`)}
    <div class="ly-row ly-spread">${switcher}${select('group',[['','全部班级'],...classes],params.group,'班级筛选')}</div>
    <section class="card ly-panel ly-stack">
      <div class="ly-row ly-spread">
        ${search(ui,'搜索姓名、编号或别名',params.search)}
        <div class="ly-row">
          ${select('attendanceRound',[['-1','全部场次'],...rounds.map((name,i)=>[i,name])],params.attendanceRound,'场次筛选')}
          ${select('attendanceState',[['','全部状态'],...states],params.attendanceState,'出勤和成绩筛选')}
        </div>
      </div>
      <div class="ly-row ly-spread"><div class="ly-row" data-att-stats></div><small data-att-count aria-live="polite"></small></div>
      <small class="ly-att-hint">左右滑动可查看七场测评和跟进记录。</small>
      <div class="ly-scroll ly-att-scroll" data-att-table tabindex="0" role="region" aria-label="出勤与跟进总表"></div>
      ${guide}
    </section>`;
  const find=selector=>page.querySelector(selector);
  const weekSelect=find('[name="attendanceWeek"]');
  function render(align=false) {
    const week=weeks[weekSelect.selectedIndex];
    find('[data-la="att-prev"]').disabled=weekSelect.selectedIndex===weeks.length-1;
    find('[data-la="att-next"]').disabled=weekSelect.selectedIndex===0;
    const group=find('[name="group"]').value, word=find('[name="search"]').value;
    const status=find('[name="attendanceState"]').value, round=Number(find('[name="attendanceRound"]').value);
    Object.assign(params,{group,search:word,week:week.start,assessmentView:'attendance',attendanceState:status,attendanceRound:round});
    const scope=students.filter(s=>!group||s.classId===group);
    const rows=scope.filter(s=>describes(s,word)).map(s=>({s,...week.people.get(s.id)}))
      .filter(row=>matchesAttendance(row,round,status));
    find('[data-att-stats]').innerHTML=totals(rows,round);
    find('[data-att-count]').textContent=`${rows.length} / ${scope.length} 人`;
    const table=find('[data-att-table]');
    table.innerHTML=rows.length ? attendanceTable(ui,rows.slice(0,limit),{round})+
      (rows.length>limit?button(ui,'att-more','加载更多','chevron-down','ly-link'):''):
      empty(ui,'没有符合条件的学生','可以切换周次或调整筛选。','clipboard-check');
    if(limit===pageSize) table.scrollTop=0;
    if(align) {
      const selected=table.querySelector(status==='有跟进'?'thead th:last-child':'thead .ly-att-current');
      const first=table.querySelector('thead th');
      if(selected) table.scrollLeft+=selected.getBoundingClientRect().left-first.getBoundingClientRect().right;
      else table.scrollLeft=0;
    }
  }
  page.onclick=evt=>{
    const action=evt.target.closest('button')?.dataset.la;
    if(action==='att-more') limit+=pageSize;
    else if(action==='att-prev'||action==='att-next') {
      weekSelect.selectedIndex+=action==='att-prev'?1:-1;
      limit=pageSize;
    } else return;
    render();
  };
  page.oninput=evt=>{
    limit=pageSize;
    render(evt.target.name==='attendanceRound'||evt.target.name==='attendanceState');
  };
  render(true);
}
