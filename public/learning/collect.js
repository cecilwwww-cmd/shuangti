import {collectImages, fromDrop, fromInput, IMAGE_ACCEPT} from './files.js';
import {createRecord, newKey} from './io.js';
import {addDays, dateKey, detectLesson, matchStudent, phases, rounds, lessonOf, questionOf, unique} from './model.js';
import {aiToggle, button, chip, e, empty, field, formError, header, iconButton, input, recordRows, select,
  studentLabel, tabs, warning} from './ui.js';

const batchOptions=[['按讲次','按讲次'],['期末测评','期末测评'],['自定义','自定义']];
function stageControls(ui,mode) {
  if (mode==='自定义') return field('环节',input('stage','','如 课后练习',60));
  const exam=mode==='期末测评';
  const all=exam?rounds:phases;
  return `<div class="ly-row ly-stage">${tabs(ui,'stage',[['','按文件识别'],
    ...(exam ? [] : ['课前测','出门测','课后作业'].map(x=>[x,x]))], '')}
    ${select('more',[['',exam?'选择关卡':'更多环节'],...all.filter(x=>exam||x.startsWith('课中'))],'','更多环节')}</div>`;
}

function resultRow(ui,row,index) {
  const {name,student,record,state,reason,url,ident}=row;
  const retry=state==='failed';
  const manual=state==='preview' || retry;
  let badge='',action='';
  if (state==='success'||state==='duplicate') {
    badge=chip(state==='duplicate'?'已归档过':'已归档',state==='duplicate'?'':'ok');
    action=button(ui,'open','查看原记录','arrow-up-right','ly-link',{id:record.id});
  } else if (manual) {
    badge=chip(retry?'未写入':'仅预览',retry?'bad':'');
    action=`${select('assign',[['','选择本人学生'],...row.candidates.map(s=>[s.id,studentLabel(ui,s)])],
      retry?student?.id:'','指定学生')}${button(ui,'assign',retry?'重试':'归档','archive','btn')}`;
  } else if (state==='rejected') badge=chip('已跳过','bad');
  else badge=chip(state==='uploading'?'处理中…':'排队中','blue');
  const meta=[student?.name,record?.date||row.date,lessonOf(ident),ident.stage,questionOf(ident)].filter(Boolean).join(' · ');
  return `<li class="ly-upload-row" data-item="${index}">
    ${url ? `<a class="ly-thumb" href="${e(url)}" target="_blank" rel="noopener noreferrer" aria-label="查看这张图片"><img src="${e(url)}" alt="" loading="lazy"></a>` : ui.icon('image-off',22)}
    <div class="ly-grow"><strong>${e(name)}</strong><small>${e(meta)}</small>${reason?`<small class="${retry?'ly-negative':''}">${e(reason)}</small>`:''}</div>
    ${badge}${action}
  </li>`;
}

export function boardPage(ui) {
  const page=ui.page;
  const isOriginal=r=>r.type==='board' || (r.type==='assessment' && r.fileId);
  if (!ui.writable) {
    page.innerHTML=`${header('小黑板') }<section class="card ly-panel">${recordRows(ui,ui.records.filter(isOriginal))}</section>`;
    return;
  }
  const predefined=ui.roster.get(ui.params.studentId);
  const currentClass=ui.classId || ui.params.group || predefined?.classId || '';
  const week=ui.params.mode==='assessment' && ui.params.week;
  const weekEnd=week && addDays(week,6);
  const choices=Array.from(ui.classes.values()).filter(c=>ui.allStudents.some(s=>s.classId===c.id) &&
    (!ui.classId || c.id===ui.classId)).map(c=>[c.id,c.name]);
  if(currentClass && !choices.some(([id])=>id===currentClass)) {
    page.innerHTML=header('小黑板收集池')+empty(ui,'所选班级已不在当前名单中','请重新选择班级后再归档。','users');
    return;
  }
  page.innerHTML=`${header('小黑板收集池')}
    <section class="card ly-panel ly-stack">
      ${!ui.students.length ? empty(ui,'还没有负责的学生','主控台分配后，名单会自动出现在这里。','users') :
      `<form class="ly-stack" data-form>
        <fieldset class="ly-stack">
          <div class="ly-drop" data-drop>
            <span class="ly-mark">${ui.icon('folder-input',29)}</span>
            <h2>把 ClassIn 小黑板拖到这里</h2>
            <p>选择文件夹、图片或 ZIP，自动归档名下学生的作答。</p>
            ${week?'<strong data-destination aria-live="polite"></strong>':''}
            <div class="ly-row ly-center">
              ${button(ui,'pick','图片或 ZIP','images','btn primary')}
              ${button(ui,'directory','选择文件夹','folder-open')}
            </div>
            <input type="file" accept="${IMAGE_ACCEPT},.zip" multiple hidden data-files>
            <input type="file" webkitdirectory multiple hidden data-directory>
          </div>
          <div class="ly-row ly-spread"><h2>给这批小黑板命名</h2>${tabs(ui,'batch',batchOptions,
            ui.params.mode==='assessment'?'期末测评':'按讲次',true)}</div>
          <div class="ly-row">
            <label class="ly-number">第${input('lesson',ui.params.lesson||'','—',3,'text','aria-label="讲次" inputmode="numeric" pattern="[0-9]{1,3}"')}讲</label>
            <div class="ly-grow" data-stages></div>
          </div>
          <div class="ly-row ly-meta">
            ${aiToggle(ui)}
            <details class="ly-detail ly-batch-meta" ${week?'open':''}>
              <summary>调整班级、日期或题号</summary>
              <div class="ly-row ly-fields">
              ${field('班级',select('classId',ui.classId ? choices : [['','全部班级'],...choices],currentClass,'班级'))}
              ${field('归档日期',input('date',week||dateKey(),'',10,'date','required min="1900-01-01" max="2199-12-31"'))}
              ${field('题号',input('question','','按文件识别',120))}
              </div>
            </details>
          </div>
          <small>文件名可用“学号_姓名”。重名和名单外的图片只在本机预览。</small>
        </fieldset>
        ${warning}
      </form>
      <section class="ly-stack" data-output hidden>
        <div class="ly-row ly-spread"><h2 aria-live="polite" data-summary></h2>
          ${button(ui,'clear','清空预览','x','ly-link')}</div>
        <ul class="ly-uploads"></ul>
      </section>`}
    </section>
    <section class="card ly-panel"><div class="ly-row ly-spread"><h2 data-recent-title>近期归档</h2>
      ${button(ui,'all-boards',week?'返回测评':'全部小黑板','arrow-right','ly-link')}</div>
      <div data-recent></div>
    </section>`;
  const find = s=>page.querySelector(s), form=find('[data-form]');
  find('[data-la="all-boards"]').onclick=()=>week?
    ui.go('assessment',{week,group:form?.elements.classId.value}):ui.go('records',{type:'board'});
  if (!form) {find('[data-recent]').innerHTML=recordRows(ui,[]);return;}
  form.onsubmit=evt=>evt.preventDefault();
  function showDestination() {
    if (!week) return;
    const {classId,date}=form.elements;
    find('[data-destination]').textContent=[classId.selectedOptions[0].textContent,
      date.validity.valid?'归档日期 '+date.value:'请核对归档日期'].join(' · ');
  }
  function showRecent() {
    const group=form.elements.classId.value,exam=week && mode==='期末测评';
    const stored=ui.records.filter(r=>(!group || ui.roster.get(r.studentId)?.classId===group) &&
      (exam ? r.type==='assessment' && r.fileId && r.date>=week && r.date<=weekEnd : isOriginal(r)));
    find('[data-recent-title]').textContent=exam?'该周测评原图':'近期归档';
    find('[data-recent]').innerHTML=recordRows(ui,stored.slice(0,8));
  }
  form.oninput=evt=>{
    form.dataset.editing='true';
    if (evt.target.name==='classId') showRecent();
    if (evt.target.name==='classId'||evt.target.name==='date') showDestination();
  };
  form.addEventListener('click',evt=>{
    if (evt.target.closest('[data-la="stage"],[data-la="batch"]')) form.dataset.editing='true';
  });
  const output=find('[data-output]'), list=find('.ly-uploads'), clear=find('[data-la="clear"]');
  const drop=find('[data-drop]'), fieldset=form.querySelector('fieldset');
  let mode=ui.params.mode==='assessment'?'期末测评':'按讲次', stage='', busy=false;
  const results=[];
  const release=()=> {
    for (const row of results) if (row.url) URL.revokeObjectURL(row.url);
    results.length=0;
  };
  ui.signal.addEventListener('abort',release,{once:true});
  function showControls() {
    stage='';
    showRecent();
    if (week) {
      const exam=mode==='期末测评';
      const {date}=form.elements;
      date.min=exam?week:'1900-01-01';
      date.max=exam?weekEnd:'2199-12-31';
      find('.ly-batch-meta summary').textContent=exam?`测评周 ${week} 至 ${weekEnd}`:'调整班级、日期或题号';
      find('[data-drop] h2').textContent=exam?'把测评原图拖到这里':'把 ClassIn 小黑板拖到这里';
      showDestination();
    }
    find('[data-stages]').innerHTML=stageControls(ui,mode);
    const more=form.elements.namedItem('more');
    if (more) more.onchange=()=>{
      stage=more.value;
      form.querySelectorAll('[data-la="stage"]').forEach(el=>el.setAttribute('aria-pressed',String(!stage && !el.dataset.value)));
    };
    form.querySelectorAll('[data-la="stage"]').forEach(el=>el.onclick=()=>{
      stage=el.dataset.value;more.value='';
      form.querySelectorAll('[data-la="stage"]').forEach(b=>b.setAttribute('aria-pressed',String(b===el)));
    });
  }
  showControls();
  form.querySelectorAll('[data-la="batch"]').forEach(el=>el.onclick=()=>{
    mode=el.dataset.value;showControls();
    form.querySelectorAll('[data-la="batch"]').forEach(b=>b.setAttribute('aria-pressed',String(b===el)));
  });
  function setBusy(flag) {
    busy=flag;
    fieldset.disabled=flag;
    clear.disabled=flag;
    list.querySelectorAll('select,button').forEach(el=>el.disabled=flag);
    // 归档产生的推送也会回到自己，等用户清空结果后再放开整页重绘。
    if(flag || results.length) output.dataset.editing='true';
    else delete output.dataset.editing;
  }
  function summarize() {
    const count=k=>results.filter(x=>x.state===k).length;
    const metrics=[`已归档 ${count('success')} 张`];
    for (const [k,n] of [['duplicate','已跳过重复'],['preview','仅预览'],['failed','未写入'],['rejected','格式异常']]) {
      if (count(k)) metrics.push(`${n} ${count(k)} 张`);
    }
    const inProgress=count('pending')+count('uploading');
    if (inProgress) metrics.push(`还剩 ${inProgress} 张`);
    find('[data-summary]').textContent=metrics.join(' · ');
  }
  function refreshRow(index) {
    if (ui.signal.aborted || !results[index]) return;
    list.querySelector(`[data-item="${index}"]`).outerHTML=resultRow(ui,results[index],index);
    if (busy) list.querySelector(`[data-item="${index}"]`).querySelectorAll('select,button').forEach(el=>el.disabled=true);
    summarize();
  }
  async function write(row,index) {
    if (ui.signal.aborted) return;
    row.state='uploading';row.reason='';refreshRow(index);
    const {student,ident,file,date,key}=row;
    const title=unique([lessonOf(ident),ident.stage,questionOf(ident)]).join(' · ');
    try {
      const {record,duplicate,aiError}=await createRecord(ui,student,{
        ...ident,title,date,body:'',extra:{}
      },{file,key,analyze:form.elements.autoAi?.checked});
      row.record=record;
      row.state=duplicate?'duplicate':'success';
      row.reason=aiError?`已保存原图。${aiError}` : '';
      ui.byId.set(record.id,record);
      if (!ui.records.some(r=>r.id===record.id)) ui.records.unshift(record);
    } catch(err) {
      row.state='failed';
      row.reason=err.message;
    }
    refreshRow(index);
  }
  const recent=async()=>{
    if (ui.signal.aborted) return;
    try {
      await ui.refresh(false);
      if (ui.signal.aborted) return;
      ui.reindex();
      showRecent();
    } catch {formError(form,'暂时无法刷新列表。归档以每张图片的结果为准。');}
  };
  async function accept(input) {
    if (busy || !form.reportValidity()) return;
    setBusy(true);
    formError(form,'');
    const original=drop.querySelector('h2').textContent;
    drop.querySelector('h2').textContent='正在读取图片…';
    try {
      const entries=await input;
      const files=await collectImages(entries);
      if (ui.signal.aborted) return;
      const {classId,date,question,lesson}=form.elements;
      const values={lesson:lesson.value.trim(),stage:mode==='自定义'?form.elements.stage.value.trim():stage,
        question:question.value.trim(),assessment:mode==='期末测评'};
      if (mode==='自定义' && !values.stage) throw new Error('请选择按文件识别，或填写自定义环节。');
      const start=results.length;
      const candidates=ui.students.filter(s=>!classId.value || classId.value===s.classId);
      if(start+files.length>1500) throw new Error('请先清空已完成的预览，再收下一批。');
      for (const f of files) {
        const {student,reason}=matchStudent(f.path,ui.allStudents,classId.value,Array.from(ui.classes.values()));
        const ident=detectLesson(f.path,values);
        results.push({...f,student,reason:f.error||reason,date:date.value,ident,candidates,
          key:newKey(),url:f.file?URL.createObjectURL(f.file):'',
          state:f.error?'rejected':student?'pending':'preview'});
      }
      output.hidden=false;
      list.insertAdjacentHTML('beforeend',results.slice(start).map((row,i)=>resultRow(ui,row,start+i)).join(''));
      setBusy(true);summarize();
      drop.querySelector('h2').textContent='正在按名单归档…';
      output.scrollIntoView({block:'nearest'});
      let taskIndex=start;
      async function process() {
        while (taskIndex<results.length && !ui.signal.aborted) {
          const index=taskIndex++,row=results[index];
          if (row.state==='pending') await write(row,index);
        }
      }
      await Promise.all([process(),process()]);
      await recent();
    } catch (err) { formError(form,err.message||'文件暂时无法读取，请重试。'); }
    finally {drop.querySelector('h2').textContent=original;setBusy(false);}
  }
  clear.onclick=()=>{
    if (busy) return;
    release();
    output.hidden=true;
    delete form.dataset.editing;
    list.replaceChildren();
    formError(form,'');
    setBusy(false);
  };
  list.onclick=async evt=>{
    const action=evt.target.closest('[data-la="assign"]');
    if (!action || busy) return;
    const el=action.closest('li'),index=Number(el.dataset.item),row=results[index];
    const student=row.candidates.find(s=>s.id===el.querySelector('select').value);
    if (!student) {ui.toast('请先选择对应学生。');return;}
    if (student.id!==row.student?.id) row.key=newKey();
    row.student=student;
    setBusy(true);
    try {await write(row,index);await recent();}
    finally {setBusy(false);}
  };
  for (const [action,selector] of [['pick','[data-files]'],['directory','[data-directory]']]) {
    const el=find(selector);
    find(`[data-la="${action}"]`).onclick=()=>el.click();
    el.onchange=()=>{
      const entries=fromInput(el.files);el.value='';
      if(entries.length) accept(entries);
    };
  }
  drop.ondragover=evt=>{evt.preventDefault();if(!busy) drop.classList.add('over');};
  drop.ondragleave=evt=>{if(!drop.contains(evt.relatedTarget)) drop.classList.remove('over');};
  drop.ondrop=evt=>{
    evt.preventDefault();drop.classList.remove('over');
    if (!busy && form.reportValidity()) accept(fromDrop(evt.dataTransfer));
  };
}
