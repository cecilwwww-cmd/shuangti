import {addDays, assessmentOf, assessmentProgress, assessmentRows, describes, gatesOf, monday, passSummary, rounds, shortDate} from './model.js';
import {button, chip, dialog, e, empty, field, formError, header, iconButton, input, recordRows, saveBar, search, select, statusChip, studentLabel, tabs} from './ui.js';
import {createRecord, newKey, updateRecord} from './io.js';
import {attendancePage, attendanceWeeks, studentAttendance} from './attendance.js';

export function weekOf(ui,s) {
  const records=s?(ui.byStudent.get(s.id)||[]):ui.records;
  return /^\d{4}-\d{2}-\d{2}$/.test(ui.params.week||'') ? monday(ui.params.week) :
    (ui.state.term?.archived ? records.find(r=>r.type==='assessment'&&r.stage==='三关')?.date : '') || monday();
}
export const studentWeek = (ui, s, week) => assessmentOf(ui.byStudent.get(s.id)||[],week);
export function fourWeeks(ui,s,base) {
  const weeks=[-21,-14,-7,0].map(diff=>addDays(base,diff));
  const scores=weeks.map(w=>passSummary(gatesOf(studentWeek(ui,s,w))));
  return `<div class="ly-stats-grid">
    <small>周次</small>${weeks.map(w=>`<span title="${w}">${shortDate(w)}</span>`).join('')}
    ${['第一关','第二关','第三关'].map((k,i)=>`<span>${k}</span>`+scores.map(({rounds},j)=>{
      const result=rounds[i];
      const label=`${weeks[j]} ${k} ${result||'未登记'}`;
      const r=studentWeek(ui,s,weeks[j]);
      const action=r?`data-la="open" data-id="${e(r.id)}"` : ui.writable ? `data-la="gates" data-week="${weeks[j]}" data-id="${e(s.id)}"` : 'disabled';
      return `<button type="button" ${action} class="${result==='合格'?'ok':result?'bad':''}" title="${label}" aria-label="${label}">${ui.icon(result==='合格'?'check':result?'x':'minus',15)}</button>`;
    }).join('')).join('')}
  </div><div class="ly-row ly-legend">${chip('✓ 已过','ok')}${chip('× 未过','bad')}${chip('－ 未记')}</div>`;
}
export function assessmentPane(ui,s) {
  const list=ui.byStudent.get(s.id)||[];
  const scores=list.filter(r=>r.type==='assessment' && r.stage==='三关');
  const images=list.filter(r=>r.type==='assessment' && r.stage!=='三关');
  const week=weekOf(ui,s);
  return `<section class="card ly-panel ly-stack">
    <div class="ly-row ly-spread"><h2>期末测评</h2>${ui.writable ? button(ui,'gates','登记本周测评','pencil','btn',{id:s.id,week}) : ''}</div>
    ${scores.length?`<div class="ly-scroll"><table class="ly-table ly-gradebook">
      <thead><tr><th>当周周一</th>${rounds.map(s=>`<th>${s}</th>`).join('')}<th>进度</th><th></th></tr></thead>
      <tbody>${scores.map(r=>`<tr>
        <td>${e(r.date)}</td>${gatesOf(r).map(g=>`<td>${g?statusChip(g):'—'}</td>`).join('')}
        <td>${e(assessmentProgress(r))}</td><td>${button(ui,'open','查看','','ly-link',{id:r.id})}
          ${ui.writable?button(ui,'gates','修改','pencil','ly-link',{id:s.id,week:r.date}):''}</td></tr>`).join('')}</tbody>
    </table></div>` : empty(ui,'暂无测评成绩','','clipboard-check')}
    ${studentAttendance(ui,s)}
    ${images.length ? `<h3>测评原图</h3>${recordRows(ui,images,false)}`:''}
  </section>`;
}
export function editGates(ui,s,week,at=-1,after) {
  if (!ui.writable || !s) return;
  const r=studentWeek(ui,s,week);
  const gates=gatesOf(r);
  const one=Number.isInteger(at)&&at>=0&&at<rounds.length;
  const panel=dialog(ui,one?'登记'+rounds[at]:'登记期末测评',`<form>
    <div class="ly-modal-body">
      <h3>${e(studentLabel(ui,s))}</h3>
      <small>${e(week)} 至 ${e(addDays(week,6))}</small>
      ${one?`<div class="ly-row ly-gate-choice">
        ${['合格','不合格',''].map(value=>`<button type="submit" class="btn ${gates[at]===value?'primary':''}" value="${value}">${value||'未登记'}</button>`).join('')}
      </div><div class="ly-warning" role="alert" hidden></div>` :
        `<div class="ly-gate-grid">${rounds.map((name,i)=>field(name,select('gate'+i,[['','未登记'],'合格','不合格'],gates[i],name))).join('')}</div>
          <small>每关周中、周末任一次合格即通过，加测单独记录。</small>`}
    </div>${one?'':saveBar(ui,'保存测评')}
    </form>`,{editing:true});
  panel.dataset.studentId=s.id;
  if(one) panel.classList.add('small');
  const form=panel.querySelector('form');
  let busy=false,key=newKey();
  form.oninput=()=>key=newKey();
  form.onsubmit=async evt=>{
    evt.preventDefault();
    if(busy)return;
    const values=one ? gates.map((value,i)=>i===at?evt.submitter.value:value) :
      gates.map((_,i)=>form.elements['gate'+i].value);
    if (values.every((v,i)=>gates[i]===v)) {panel.close();return;}
    const {passed,recorded}=passSummary(values);
    const title=recorded?`已过 ${passed} / 3 关`:values.some(Boolean)?'加测已登记，三关未登记':'测评未登记';
    const payload={title,extra:{...r?.extra,gates:values},body:r?.body || ''};
    busy=true;
    const buttons=Array.from(form.querySelectorAll('[type="submit"]'));
    buttons.forEach(b=>b.disabled=true);
    try {
      if (r) await updateRecord(ui,s,r,payload);
      else await createRecord(ui,s,{...payload,type:'assessment',date:week,lesson:'',stage:'三关',question:''},{key});
    } catch(err) {
      if (ui.signal.aborted) return;
      if (panel.open && panel.isConnected) formError(form,err.message);
      else ui.toast(err.status===409?'测评未保存。'+err.message:err.message);
      return;
    } finally {busy=false;buttons.forEach(b=>b.disabled=false);}
    if (ui.signal.aborted) return;
    panel.close();ui.toast(`${s.name} · ${title}`);
    try {
      if (after) {
        await ui.refresh(false);
        if (!ui.signal.aborted) {ui.reindex();after();}
      } else await ui.refresh();
    } catch {
      if (!ui.signal.aborted) ui.toast('测评已保存，请刷新查看。');
    }
  };
}
export function assessmentPage(ui) {
  const weeks=attendanceWeeks(ui.students,ui.records);
  const history=weeks.length && (ui.params.assessmentView==='attendance' ||
    (!ui.params.assessmentView && ui.state.term?.archived && !ui.params.week));
  const switcher=weeks.length?tabs(ui,'assessment-view',[['grades','三关成绩'],['attendance','出勤与跟进']],
    history?'attendance':'grades',true):'';
  if(history) attendancePage(ui,weeks,switcher);
  else gradesPage(ui,switcher);
  for(const tab of ui.page.querySelectorAll('[data-la="assessment-view"]')) tab.onclick=evt=>{
    evt.stopPropagation();
    if(tab.getAttribute('aria-pressed')==='true') return;
    ui.params.assessmentView=tab.dataset.value;
    assessmentPage(ui);
    ui.page.querySelector('[data-la="assessment-view"][aria-pressed="true"]')?.focus({preventScroll:true});
  };
}
function gradesPage(ui,switcher) {
  let week=weekOf(ui),group=ui.students.some(s=>s.classId===ui.params.group)?ui.params.group:'';
  const container=ui.page;
  const classes=()=>Array.from(ui.classes.values()).filter(c=>ui.students.some(s=>s.classId===c.id));
  container.innerHTML=`${header('期末测评',`<div class="ly-row">
    ${iconButton(ui,'prev','上一周','chevron-left')}
    <label class="ly-week"><strong data-week></strong>${input('anchor',week,'',10,'date','aria-label="选择周次" min="1900-01-01" max="2199-12-31"')}</label>
    ${iconButton(ui,'next','下一周','chevron-right')}
    ${button(ui,'now','本周')}
  </div>`)}
  ${switcher}
  <div class="ly-row ly-spread">
    <div data-classes></div>
    ${ui.writable?button(ui,'collect-assessment','收测评原图','image-plus'):''}
  </div>
  <section class="card ly-panel ly-stack">
    <div class="ly-row" data-stats></div>
    <div class="ly-row ly-spread">${search(ui,'搜索姓名、编号或别名',ui.params.search)}<div class="ly-row">
      ${select('outcome',[['','全部状态'],'已过三关','未过三关','未登记'],ui.params.outcome,'状态筛选')}<small data-total></small>
    </div></div>
    <div class="ly-scroll" data-grades></div>
    <small class="ly-meta">同一关周中或周末任一次合格即通过，加测另计。横线表示尚未登记。</small>
  </section>`;
  const find=selector=>container.querySelector(selector);
  function render() {
    find('[data-week]').textContent=`${week} 至 ${addDays(week,6)}`;
    find('[name="anchor"]').value=week;
    find('[data-classes]').innerHTML=tabs(ui,'class',[['','全部',ui.students.length],...classes().map(c=>
      [c.id,c.name,ui.students.filter(s=>s.classId===c.id).length])],group);
    const word=find('[name="search"]').value, outcome=find('[name="outcome"]').value;
    Object.assign(ui.params,{week,group,search:word,outcome});
    const rows=assessmentRows(ui.students.filter(s=>!group||s.classId===group),ui.records,week);
    const shown=rows.filter(row=>(!outcome||row.outcome===outcome)&&describes(row.s,word));
    find('[data-stats]').innerHTML=['已过三关','未过三关','未登记'].map((v,i)=>chip(`${v} ${rows.filter(row=>row.outcome===v).length} 人`,['ok','amber',''][i])).join('');
    find('[data-total]').textContent=`${shown.length} / ${rows.length} 人`;
    find('[data-grades]').innerHTML=shown.length?`<table class="ly-table ly-gradebook">
      <thead><tr><th>学生</th><th>班级</th>${rounds.map(n=>`<th>${n}</th>`).join('')}<th>进度</th><th>操作</th></tr></thead>
      <tbody>${shown.map(({s,gates,passed})=>`<tr>
        <td>${button(ui,'profile',s.name,'','ly-name',{id:s.id})}<small>${e(s.code)}</small></td>
        <td>${e(ui.classes.get(s.classId)?.name)}</td>
        ${gates.map((g,i)=>`<td>${ui.writable ? `<button class="ly-gate" data-gate="${i}" data-id="${e(s.id)}" aria-label="${e(s.name+rounds[i])} ${g||'未登记'}">${g?statusChip(g):'—'}</button>` : (g?statusChip(g):'—')}</td>`).join('')}
        <td>${chip(`${passed} / 3`,passed===3?'ok':passed?'amber':'')}</td>
        <td>${ui.writable?button(ui,'score','修改','pencil','ly-link',{id:s.id}):button(ui,'profile','查看','','ly-link',{id:s.id,tab:'assessment'})}</td></tr>`).join('')}</tbody>
    </table>`:empty(ui,'没有符合条件的学生','','clipboard-check');
  }
  container.onclick=evt=>{
    const el=evt.target.closest('button');
    if(!el)return;
    const {la,id,gate,value}=el.dataset;
    if (la==='class') group=value;
    else if (la==='prev'||la==='next') week=addDays(week,la==='prev'?-7:7);
    else if (la==='now') week=monday();
    else if (la==='score' || gate!=null) {editGates(ui,ui.roster.get(id),week,gate==null?-1:Number(gate),render);return;}
    else if (la==='collect-assessment') {ui.go('boards',{mode:'assessment',week,group:ui.classId||group});return;}
    else return;
    render();
  };
  container.oninput=evt=>{
    if(evt.target.name==='anchor') {
      if(!evt.target.value||!evt.target.validity.valid)return;
      week=monday(evt.target.value);
    }
    render();
  };
  render();
}
