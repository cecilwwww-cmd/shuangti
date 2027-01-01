import {IMAGE_ACCEPT, imageMime} from './files.js';
import {createRecord, newKey} from './io.js';
import {dateKey, detectLesson, lessonOf, matchStudent, qaLabels, titleOf, types, asList, unique} from './model.js';
import {qaFields, qaValues} from './records.js';
import {aiToggle, area, button, chooseStudent, e, empty, field, formError, header, iconButton, input,
  recordRows, select, tabs, warning} from './ui.js';

const modes=['qa','checkin','correction','family'];
export function qaPage(ui) {
  const page=ui.page;
  const existing=ui.records.filter(r=>modes.includes(r.type));
  const related=ui.byId.get(ui.params.ref);
  const student=ui.roster.get(related?.studentId || ui.params.studentId);
  let chosen=modes.includes(ui.params.type)?ui.params.type:'qa';
  const canWrite=ui.writable && ui.students.length;
  page.innerHTML=`${header('答疑与分析') }
    ${canWrite?`<section class="card ly-panel">
      <form class="ly-stack">
        ${tabs(ui,'mode',modes.map(k=>[k,types[k]]),chosen)}
        <div class="ly-row ly-spread">
          ${chooseStudent(ui,student?.id,'选择学生')}
          <label class="ly-row ly-meta">${ui.icon('calendar-days',16)}${input('date',dateKey(),'',10,'date','required aria-label="日期" min="1900-01-01" max="2199-12-31"')}</label>
        </div>
        <div data-clip class="ly-drop">
          <span class="ly-mark">${ui.icon('clipboard-paste',29)}</span>
          <h2>把企业微信截图拖到这里</h2>
          <p>也可按 Ctrl / ⌘ + V 粘贴截图或转写文字。</p>
          <div class="ly-row ly-center">
            ${button(ui,'file','选择文件','paperclip','btn primary')}
            ${button(ui,'write','写一句','pencil')}
          </div>
        </div>
        <input data-file type="file" accept="${IMAGE_ACCEPT}" hidden>
        <div class="ly-qa-preview" hidden>
          <img alt="企微截图预览">
          ${iconButton(ui,'remove','移除截图','x')}
        </div>
        <div class="ly-stack" data-content hidden>
          ${field('标题',input('title',related?.title||'','可选，留空取首行内容'))}
          ${qaFields()}
          <details class="ly-detail" ${related?'open':''}>
            <summary>讲次、题号与补充说明</summary>
            <div class="ly-stack">
              <div class="ly-row ly-fields">
                ${field('讲次',input('lesson',related?.lesson||'','如 16',60))}
                ${field('题号',input('question',related?.question||'','如 4',120))}
                ${field('知识点',input('topics',(related?.extra?.topics||[]).toString(),'用顿号隔开',500))}
              </div>
              ${field('关联记录',select('relatedId',[['','不关联']],'','关联记录'))}
              ${field('补充说明',area('body','','可填写作答细节、课堂表现等',3,12000))}
            </div>
          </details>
        </div>
        <div class="ly-row ly-spread">
          <div class="ly-row" data-ai>${aiToggle(ui)}</div>
          <button type="submit" class="btn primary" hidden>${ui.icon('archive',16)}保存到档案</button>
        </div>
        ${warning}
      </form>
    </section>`:ui.writable?`<section class="card ly-panel">${empty(ui,'暂时没有负责的学生','主控台分配后就能保存答疑。','users')}</section>`:''}
    <section class="card ly-panel ly-stack">
      <div class="ly-row ly-spread">
        <h2>近期记录</h2>
        ${select('recentType',[['','全部类型'],...modes.map(k=>[k,types[k]])],'','近期记录筛选')}
      </div>
      <div data-recent>${recordRows(ui,existing.slice(0,12))}</div>
    </section>`;
  const recent=page.querySelector('[name="recentType"]');
  recent.onchange=()=>{
    page.querySelector('[data-recent]').innerHTML=recordRows(ui,existing.filter(r=>!recent.value||r.type===recent.value).slice(0,12));
  };
  if(!canWrite) return;

  const form=page.querySelector('form'), controls=form.elements, get=sel=>form.querySelector(sel);
  const drop=get('[data-clip]'), inputEl=get('[data-file]'), preview=get('.ly-qa-preview'), content=get('[data-content]');
  const submit=get('[type="submit"]');
  let clip=null, url='', key=newKey(), saving=false;
  // Memory only. Never persist a child's screenshot in browser storage.
  const drafts=ui.settings.qaDrafts??=new Map();
  const draftKey=JSON.stringify([ui.termId,ui.classId||'',ui.params.studentId||'',ui.params.ref||'',ui.params.type||'']);
  let saved=false;
  ui.signal.addEventListener('abort',()=>{
    if(saved||!form.dataset.editing||saving)return;
    const values=Object.fromEntries(new FormData(form));
    if(!clip&& !['title','hint','questionText','correction','body','topics'].some(k=>values[k]?.trim())){
      drafts.delete(draftKey);return;
    }
    if(!drafts.has(draftKey)&&drafts.size>=5)drafts.delete(drafts.keys().next().value);
    drafts.set(draftKey,{chosen,key,values,clip});
  },{once:true});
  const revoke=()=>{if (url) URL.revokeObjectURL(url);url='';};
  ui.signal.addEventListener('abort',revoke,{once:true});
  function expand() {
    form.dataset.editing='true';
    content.hidden=false;submit.hidden=false;
    drop.classList.add('compact');
  }
  function updateRelated(value='') {
    const records=ui.records.filter(r=>r.studentId===controls.studentId.value);
    const items=[new Option('不关联',''),...records.map(r=>new Option([r.date,lessonOf(r),titleOf(r)].filter(Boolean).join(' · '),r.id))];
    controls.relatedId.replaceChildren(...items);
    controls.relatedId.value=records.some(r=>r.id===value)?value:'';
  }
  function setMode(value) {
    chosen=value;
    form.querySelectorAll('[data-la="mode"]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.value===value)));
    get('[data-ai]').hidden=value==='family';
    const labels=qaLabels;
    ['questionText','hint','correction'].forEach((name,i)=>{
      controls[name].closest('label').querySelector('span').textContent=labels[value][i];
    });
    controls.questionText.placeholder=value==='checkin'?'在这里粘贴语音转写文字':'可粘贴企业微信对话文字';
    controls.hint.placeholder=value==='family'?'本次沟通的回复':'给了什么提示或建议？';
    controls.correction.placeholder=value==='family'?'需要继续跟进的事项':'可填写学生后续表现';
  }
  setMode(chosen);
  updateRelated(related?.id);
  if (student || related) expand();
  form.oninput=()=>{key=newKey();};
  controls.studentId.onchange=()=>{expand();updateRelated();};
  controls.relatedId.onchange=()=>{
    const r=ui.byId.get(controls.relatedId.value);
    if (!r) return;
    controls.lesson.value=r.lesson || '';controls.question.value=r.question || '';
    if (!controls.title.value.trim()) controls.title.value=r.title || '';
  };
  form.querySelectorAll('[data-la="mode"]').forEach(el=>el.onclick=()=>{setMode(el.dataset.value);key=newKey();});
  get('[data-la="write"]').onclick=()=>{expand();controls.questionText.focus();};
  get('[data-la="file"]').onclick=()=>inputEl.click();
  get('[data-la="remove"]').onclick=()=>{
    revoke();clip=null;preview.hidden=true;
    preview.querySelector('img').removeAttribute('src');
    drop.hidden=false;key=newKey();
  };
  async function accept(files) {
    if (saving) return;
    if (!files?.length) return;
    if (files.length!==1) {formError(form,'一次保存一张企微截图，避免不同学生写入同一条记录。');return;}
    try {
      const file=files[0],mime=await imageMime(file);
      if(ui.signal.aborted) return;
      clip=file.type===mime?file:file.slice(0,file.size,mime);
      revoke();key=newKey();url=URL.createObjectURL(clip);
      preview.querySelector('img').src=url;
      preview.hidden=false;drop.hidden=true;formError(form,'');
      const {student}=matchStudent(file.name,ui.allStudents,ui.classId);
      if (!controls.studentId.value && student) {
        controls.studentId.value=student.id;
        updateRelated();
      }
      const detected=detectLesson(file.name);
      if(!controls.lesson.value) controls.lesson.value=detected.lesson;
      if(!controls.question.value) controls.question.value=detected.question;
      expand();
    } catch(err) {formError(form,err.message);}
  }
  inputEl.onchange=()=>{const files=Array.from(inputEl.files);inputEl.value='';accept(files);};
  drop.ondragover=evt=>{evt.preventDefault();drop.classList.add('over');};
  drop.ondragleave=evt=>{if (!drop.contains(evt.relatedTarget)) drop.classList.remove('over');};
  drop.ondrop=evt=>{evt.preventDefault();drop.classList.remove('over');accept(Array.from(evt.dataTransfer.files));};
  document.addEventListener('paste',evt=>{
    if(evt.defaultPrevented || saving || document.querySelector('dialog[open]') || !form.isConnected) return;
    const target=evt.target instanceof Element?evt.target:null;
    const editable=target?.closest('input,textarea,[contenteditable="true"]');
    if (editable && !form.contains(editable)) return;
    const images=Array.from(evt.clipboardData?.files || []).filter(f=>f.type.startsWith('image/'));
    if (images.length) {evt.preventDefault();accept(images);return;}
    const text=evt.clipboardData?.getData('text/plain')||'';
    if(!editable && text) {
      evt.preventDefault();expand();
      const target=controls.questionText;
      if (target.value.length+text.length>target.maxLength) {formError(form,'文字过长，请分段粘贴。');return;}
      target.value+=text;target.focus();key=newKey();
    }
  },{signal:ui.signal});
  const draft=drafts.get(draftKey);
  if(draft&&(!draft.values.studentId||ui.roster.has(draft.values.studentId))){
    setMode(draft.chosen);
    for(const [k,v] of Object.entries(draft.values)){
      if(k!=='autoAi'&&k!=='relatedId'&&controls[k]&&typeof v==='string')controls[k].value=v;
    }
    updateRelated(draft.values.relatedId);
    if(draft.clip){
      clip=draft.clip;url=URL.createObjectURL(clip);
      preview.querySelector('img').src=url;preview.hidden=false;drop.hidden=true;
    }
    key=draft.key;expand();
  }
  form.onsubmit=async evt=>{
    evt.preventDefault();
    if(saving || submit.hidden) return;
    const fd=new FormData(form), s=ui.roster.get(fd.get('studentId'));
    if (!s) {formError(form,'请选择对应学生。');return;}
    const extra=qaValues(fd);
    const body=fd.get('body').trim();
    if (!clip && !body && !Object.values(extra).some(Boolean)) {
      formError(form,'请粘贴截图或填写至少一项内容。');return;
    }
    extra.topics=unique(asList(fd.get('topics')));
    if(fd.get('relatedId')) extra.relatedId=fd.get('relatedId');
    const title=(fd.get('title').trim()||extra.questionText.split('\n')[0].slice(0,45)||types[chosen]);
    const analyze=chosen!=='family' && controls.autoAi?.checked;
    formError(form,'');
    saving=true;
    const controlsEnabled=Array.from(form.elements).filter(x=>!x.disabled);
    controlsEnabled.forEach(x=>x.disabled=true);
    const original=submit.innerHTML;
    submit.textContent=analyze?'正在归档并分析…':'正在保存…';
    try {
      const result=await createRecord(ui,s,{
        type:chosen,title,date:fd.get('date'),body,extra,
        lesson:fd.get('lesson').trim(),question:fd.get('question').trim(),stage:types[chosen]
      },{file:clip,analyze,key});
      saved=true;drafts.delete(draftKey);
      if(ui.signal.aborted)return;
      if(result.duplicate) {
        formError(form,'此图已归档，本次文字未覆盖原记录。请在原记录里编辑。');
        return;
      }
      ui.toast(result.aiError ? `已保存。${result.aiError}` : '已保存到学生档案');
      await ui.refresh(false);
      if(!ui.signal.aborted) ui.go('student',{id:s.id,tab:chosen==='family'?'family':'qa'});
    } catch(err) {formError(form,saved?'记录已入档，暂时无法刷新，请联网后查看。':err.message);}
    finally {saving=false;submit.innerHTML=original;controlsEnabled.forEach(x=>x.disabled=false);}
  };
}
