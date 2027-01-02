import {asList, infoOf, partsOf, pendingBoard, qas, qaLabels, statusOf, statuses, titleOf, topicsOf, types, searchRecord, describes, unique} from './model.js';
import {area, bodyOf, button, chip, copyImage, dialog, e, empty, field, formError, header, iconButton,
  input, metaOf, options, picture, recordRows, richText, saveBar, search, select, warning} from './ui.js';
import {draftOf, updateRecord} from './io.js';
import {dimensions} from './syllabus.js';

export function showPhoto(ui,r) {
  if (!r?.fileId) return;
  const url=ui.blobUrl(r.fileId);
  const panel = dialog(ui,'查看原图',`<div class="ly-photo-screen">
    <img src="${e(url)}" alt="${e(titleOf(r))}原图"></div>
    <div class="ly-modal-foot">${warning}
    ${button(ui,'fit-image','放大原图','zoom-in')}
    ${button(ui,'copy-image','复制图片','copy','btn primary')}</div>`,{wide:true});
  const img=panel.querySelector('img');
  img.onerror=()=>formError(panel,'暂时无法载入原图，请检查网络和当前权限。');
  const resize = panel.querySelector('[data-la="fit-image"]');
  resize.onclick=()=> {
    const full=img.classList.toggle('actual');
    resize.innerHTML=ui.icon(full?'zoom-out':'zoom-in',17)+(full?'适合窗口':'放大原图');
  };
  img.onclick=()=>resize.click();
  panel.querySelector('[data-la="copy-image"]').onclick=async()=>{
    try { await copyImage(url); ui.toast('图片已复制'); }
    catch { formError(panel,'请在图片上点右键，选择“复制图片”。'); }
  };
}

function relatedTo(ui,r) {
  // 优先通过明确的原记录关联。没有题号时不根据相似标题把别人的作答合并进来。
  return ui.records.filter(t => t.studentId === r.studentId && t.id!==r.id && (
    t.extra?.relatedId===r.id || r.extra?.relatedId===t.id ||
    (r.question && r.lesson && r.question===t.question && r.lesson===t.lesson &&
      (r.stage===t.stage || (r.date===t.date && (qas.has(t.type)||qas.has(r.type)))))));
}
function detailFields(ui,r,related){
  return `
    <div class="ly-row ly-spread">
      <h2>${richText(titleOf(r))}</h2>${r.extra?.grade ? chip('评级 '+r.extra.grade,'ok') : ''}</div>
    <div class="ly-meta">${e(metaOf(ui,r))}</div>
    ${picture(ui,r,'detail')}${bodyOf(r)}
    ${related.length?`<details class="ly-detail"><summary>同题记录 · ${related.length}</summary>${recordRows(ui,related,false)}</details>`:''}
    ${r.version>1?`<details class="ly-detail" data-history>
      <summary>历史版本 · 当前第 ${Number(r.version)} 版</summary><div class="ly-stack"></div>
    </details>`:'<small class="ly-meta">已归档</small>'}
  `;
}
function recordSignature(r,related){
  return JSON.stringify([r.version,...related.map(row=>[row.id,row.version])]);
}
export function showRecord(ui,r) {
  if (!r) return;
  const student=ui.roster.get(r.studentId);
  const related=relatedTo(ui,r);
  if (!student) return;
  const canEditGates=ui.writable && r.type==='assessment' && r.stage==='三关';
  const panel=dialog(ui,types[r.type] || '教学记录',`<section class="ly-modal-body">${detailFields(ui,r,related)}</section><div class="ly-modal-foot">
    ${button(ui,'profile','查看档案','user-round','btn',{id:student.id})}
    ${ui.writable ? button(ui,'ask','继续答疑','message-square-plus','btn',{id:student.id,ref:r.id}) : ''}
    ${ui.writable ? (canEditGates ? button(ui,'gates','修改测评','pencil','btn primary',{id:student.id,week:r.date}) :
      button(ui,'edit',r.type==='board'?'编辑讲评':'编辑记录','pencil','btn primary',{id:r.id})) :
      ui.canFollow(student) ? button(ui,'task','叮嘱跟进','send','btn primary',{sid:r.studentId,id:r.id}) : ''}
  </div>`);
  const attachHistory=()=>{
    const history=panel.querySelector('[data-history]');
    if(history)history.ontoggle=async()=>{
      if(!history.open || history.dataset.loaded)return;
      const box=history.querySelector('div');
      box.textContent='正在读取历史版本…';
      try {
        const {versions}=await ui.api('/api/records/'+encodeURIComponent(r.id)+'/history');
        box.innerHTML=versions.map(v=>`<section class="ly-answer">
          <small>第 ${Number(v.version)} 版 · ${e(ui.users.get(v.editorId)?.name || '原任老师')} · ${e(v.updatedAt?.slice(0,10))}</small>
          <strong>${richText(v.title)}</strong>${v.extra?.grade?chip('评级 '+v.extra.grade,'ok'):''}${bodyOf({...r,...v})}
        </section>`).join('');
        history.dataset.loaded='true';
      }catch(err){box.textContent=err.message;}
    };
  };
  attachHistory();
  if(!ui.writable){
    let shown=recordSignature(r,related);
    panel.dataset.watch='record';
    panel.addEventListener('st-live',()=>{
      ui.reindex();
      const next=ui.byId.get(r.id);
      if(!next){panel.close();return;}
      const others=relatedTo(ui,next),signature=recordSignature(next,others);
      if(shown===signature)return;
      shown=signature;r=next;
      const body=panel.querySelector('.ly-modal-body');
      const offset=body.scrollTop,history=body.querySelector('[data-history]')?.open;
      const expanded=body.querySelector('details:not([data-history])')?.open;
      body.innerHTML=detailFields(ui,r,others);
      attachHistory();
      if(history)body.querySelector('[data-history]')?.setAttribute('open','');
      if(expanded)body.querySelector('details:not([data-history])')?.setAttribute('open','');
      body.scrollTop=offset;
    });
  }
  panel.dataset.recordId=r.id;
}

function subForm(ui,part={},i=0) {
  return `<fieldset class="ly-part">
    <div class="ly-row ly-spread">
      ${input('no',part.no||'','小问编号',80,'text','aria-label="小问编号"')}
      ${select('status',statuses,statusOf(part),'作答情况')}
      ${iconButton(ui,'remove-part','移除此小问','x')}
    </div>
    ${field('正解',area('answer',part.answer,'填写正解，公式可用 $…$',2))}
    ${field('作答',area('response',statusOf(part)==='未作答'?'无':part.response,'学生的原始作答',2))}
    ${field('错因或说明',area('reason',part.reason,'例如，把下滑趋势当作了摩擦力方向',2))}
  </fieldset>`;
}
export function qaFields(x={},type='qa') {
  const [first,second,last]=qaLabels[type]||qaLabels.qa;
  return `${field(first,area('questionText',x.questionText,'可粘贴企业微信对话文字',3))}
    ${field(second,area('hint',x.hint,second))}
    ${field(last,area('correction',x.correction,last))}`;
}
export function qaValues(fd) {
  return Object.fromEntries(['questionText','hint','correction'].map(name=>[name,String(fd.get(name)||'').trim()]));
}
function editFields(ui,r) {
  const extra=r.extra || {};
  const hasQA=qas.has(r.type) || r.type==='family' || extra.questionText || extra.hint || extra.correction;
  const answerable = r.type==='board' || r.type==='assessment' || r.type==='correction' || partsOf(r).length;
  const parts=partsOf(r);
  if (!parts.length && (r.type==='board'||r.type==='assessment')) parts.push({});
  return `${field('标题',input('title',r.title,'题目或场景',200,'text','required'))}
    ${hasQA ? qaFields(extra,r.type) : ''}
    ${answerable ? `<div class="ly-parts">${parts.map((part,i)=>subForm(ui,part,i)).join('')}</div>
      ${button(ui,'add-part','添加小问','plus','ly-link')}`:''}
    ${field(answerable?'讲评与建议':'补充记录',area('body',r.body,'随时补充或修正',3,12000))}
    <div class="ly-row ly-fields">
      ${field('知识点',input('topics',topicsOf(r).join('、'),'多个知识点用顿号隔开',500))}
      ${answerable?field('评级',input('grade',extra.grade,'如 A',16),'ly-short'):''}
    </div>
    ${r.type!=='family'?`<details class="ly-detail"><summary>解题观察</summary><div class="ly-dims">
      ${dimensions.map((name,i)=>field(name,select('dim'+i,[['','未观察'],'正确','错误','部分正确',['未判','待验证']],extra.dimensions?.[name]||'',name))).join('')}
    </div></details>`:''}`;
}

function readValues(form,record,usedAI) {
  const fd=new FormData(form);
  const extra={...record.extra, topics:unique(asList(fd.get('topics')))};
  if (fd.has('questionText')) Object.assign(extra,qaValues(fd));
  if (fd.has('grade')) extra.grade=fd.get('grade').trim();
  if (fd.has('dim0')) extra.dimensions=Object.fromEntries(dimensions.map((name,i)=>[name,fd.get('dim'+i)]).filter(([,v])=>v));
  if (usedAI || extra.aiDraft) {extra.aiDraft=false;extra.aiEdited=true;}
  if (form.querySelector('.ly-parts')) {
    const values = [...form.querySelectorAll('.ly-part')].map((el,i)=>{
      const str = name => el.querySelector(`[name="${name}"]`).value.trim();
      const [no,status,answer,response,reason]=['no','status','answer','response','reason'].map(str);
      if (status==='未作答' && statusOf({status,response})!=='未作答') {
        throw new Error('这道题还有作答文字。确认空白后请清除文字，或更改作答情况。');
      }
      return {no,status,answer,response:status==='未作答'?'无':response,reason};
    }).filter(p=>p.status!=='未判'||p.answer||p.response||p.reason);
    for (const key of ['parts','answer','response','reason','status']) delete extra[key];
    if (values.length===1 && !values[0].no) {
      const {no,...part}=values[0];
      Object.assign(extra,part);
    } else if (values.length) extra.parts=values;
  }
  if (!fd.get('title').trim()) throw new Error('请先填写标题。');
  return {title:fd.get('title').trim(),body:fd.get('body').trim(),extra};
}

export function editRecord(ui,r) {
  if (!r || !ui.writable) return;
  const s=ui.roster.get(r.studentId);
  if (!s) return;
  const ai=ui.aiEnabled && r.type!=='family';
  const panel=dialog(ui,r.type==='board'?'编辑讲评':'编辑记录',`<form class="ly-editor">
    <div class="ly-modal-body">
      <div class="ly-meta">${e(metaOf(ui,r))}</div>
      <div class="ly-edit-layout ${r.fileId?'split':''}">
        ${picture(ui,r,'detail')}
        <div class="ly-stack">
          ${ai ? `<div class="ly-ai">
            ${button(ui,'analyze','生成 AI 初稿','sparkles','ly-link')}
            <small>作答图和已有讲评将发给机构配置的 AI，保存前可修改。</small>
            <div class="ly-suggestion" hidden></div>
          </div>`:''}
          <div class="ly-stack ly-edit-fields">${editFields(ui,r)}</div>
        </div>
      </div>
    </div>${saveBar(ui,'保存修改')}
  </form>`,{wide:!!r.fileId,editing:true});
  panel.dataset.studentId=s.id;
  const form=panel.querySelector('form'),fields=form.querySelector('.ly-edit-fields');
  let usedAI=false;
  form.onclick=async evt=>{
    const el=evt.target.closest('[data-la]');
    if (!el) return;
    switch (el.dataset.la) {
      case 'remove-part': el.closest('.ly-part').remove(); break;
      case 'add-part': {
        const list=form.querySelector('.ly-parts');
        const n=list.children.length+1;
        if(n>30){formError(form,'单题最多可记录 30 小问。');return;}
        list.insertAdjacentHTML('beforeend',subForm(ui,{no:`第${n}问`},n-1));
        list.lastElementChild.querySelector('[name="no"]').focus();
        break;
      }
      case 'analyze': {
        formError(form,'');
        const initial=el.innerHTML;
        el.disabled=true;
        el.textContent='分析中…';
        try {
          const generated=draftOf(r,await ui.analyze(r));
          if(!panel.isConnected) return;
          const dest=panel.querySelector('.ly-suggestion');
          dest.hidden=false;
          dest.innerHTML=`<strong>${richText(generated.title)}</strong>${bodyOf({...r,...generated})}
            <small>采用后将替换表单中的未保存文字。</small>
            <div class="ly-row">${button(ui,'accept-ai','采用初稿','check','btn primary')}${button(ui,'discard-ai','保留原稿')}</div>`;
          dest.querySelector('[data-la="accept-ai"]').onclick=()=>{
            fields.innerHTML=editFields(ui,{...r,...generated});usedAI=true;dest.hidden=true;
          };
          dest.querySelector('[data-la="discard-ai"]').onclick=()=>{dest.hidden=true;};
        } catch(err) {formError(form,err.message);}
        finally {el.disabled=false;el.innerHTML=initial;}
        break;
      }
    }
  };
  form.onsubmit=async evt=>{
    evt.preventDefault();
    const save=form.querySelector('[type="submit"]');
    if(save.disabled) return;
    save.disabled=true;
    try {
      const values=readValues(form,r,usedAI);
      await updateRecord(ui,s,r,values);
      if (ui.signal.aborted) return;
      panel.close();ui.toast('已保存并同步');
      await ui.refresh();
    } catch (err) {
      formError(form,err.message + ([403,404,409].includes(err.status) ? ' 请先复制当前修改，再刷新核对。':''));
    } finally {save.disabled=false;}
  };
}

export function recordPage(ui) {
  const available = ui.records;
  const selected = ui.params.type || '';
  ui.page.innerHTML = `${header('全部记录',ui.writable ? button(ui,'ask','记一次答疑','plus','btn primary') : '')}
    <section class="card ly-panel ly-stack">
      <div class="ly-row ly-spread">
        ${search(ui,'搜索学生、讲次、题目或讲评',ui.params.search)}
        <div class="ly-row">
          ${select('type',[['','全部类型'],...Object.entries(types)],selected,'记录类型')}
          ${select('student',[['','全部学生'],...ui.students.map(s=>[s.id,s.name+' · '+s.code])],ui.params.studentId,'学生')}
          <small data-ly-count></small>
        </div>
      </div>
      ${ui.params.review?`<div class="ly-row" data-review>
        <strong>小黑板尚未讲评</strong><small>${e(ui.params.review.from)} 至 ${e(ui.params.review.to)}</small>
        ${button(ui,'clear-review','取消筛选','x','ly-link')}</div>`:''}
      <div data-list></div>
    </section>`;
  const scope=ui.page, get=name=>scope.querySelector(`[name="${name}"]`);
  let limit=ui.params.limit||60;
  function render() {
    const searchText=get('search').value.trim();
    const type=get('type').value, student=get('student').value;
    Object.assign(ui.params,{type,studentId:student,search:searchText,limit});
    const records=available.filter(r=>(!ui.params.review || pendingBoard(r,ui.params.review)) &&
      (!type || r.type===type) && (!student || r.studentId===student) &&
      (!searchText || describes(ui.roster.get(r.studentId),searchText) || searchRecord(r,searchText)));
    scope.querySelector('[data-ly-count]').textContent=`${records.length} 条`;
    scope.querySelector('[data-list]').innerHTML=recordRows(ui,records.slice(0,limit),true)+
      (limit<records.length ? button(ui,'show-more','加载更多','chevron-down','ly-link') : '');
    const next=scope.querySelector('[data-la="show-more"]');
    if(next) next.onclick=()=>{limit+=60;render();};
  }
  function clearReview() {
    delete ui.params.review;
    scope.querySelector('[data-review]')?.remove();
  }
  const reset=scope.querySelector('[data-la="clear-review"]');
  if(reset)reset.onclick=()=>{clearReview();get('type').value='';limit=60;render();};
  scope.oninput=evt=>{
    if(evt.target.name==='type')clearReview();
    limit=60;render();
  };
  render();
}
