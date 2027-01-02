import {$,$$,E,avatar,btn,contacts,empty,ibtn,icon,modal,option,tag,termFull,toast} from './base.js';
import {sendTask} from './sharing.js';

const pageSize=80;
const maxBatch=1500;
const unassigned=':none';
const normalize=value=>String(value??'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
const eligible=user=>user.active!==false && ['assistant','leader'].includes(user.role);
const ownerKey=student=>student.assistantId||unassigned;
const changedMessage='部分学生的资料或分工已更新。本次没有转交，请核对名单后重新勾选。';

// This view only reads the term's assignment projection, never the teaching roster.
function roster(state){
  const {students,users}=state.assignment;
  const order=new Intl.Collator('zh-CN-u-co-stroke',{numeric:true});
  const classes=[...state.assignment.classes].sort((a,b)=>order.compare(a.name,b.name));
  const teachers=users.filter(eligible);
  const recipients=new Map(teachers.map(u=>[u.id,u]));
  const taskContacts=new Set(contacts(state).map(u=>u.id));
  const names=new Map([...(state.users||[]),...users].map(u=>[u.id,u.name]));
  const groups=new Map(classes.map((c,index)=>[c.id,{...c,index}]));
  const byId=new Map(students.map(s=>[s.id,s]));
  const owners=new Map(teachers.map(t=>[t.id,[]]));
  const duplicates=new Set();
  const seen=new Set();
  for(const teacher of teachers){
    if(seen.has(teacher.name))duplicates.add(teacher.name);
    seen.add(teacher.name);
  }
  for(const student of students){
    const key=ownerKey(student);
    if(!owners.has(key))owners.set(key,[]);
    owners.get(key).push(student);
  }
  const ownerName=id=>!id||id===unassigned?'未分配':names.get(id)||'原联席';
  const roleName=id=>!recipients.has(id)?'账号已停用':
    id===state.me.id?'组长 · 我':recipients.get(id).role==='leader'?'组长':'联席老师';
  const displayName=id=>ownerName(id)+(duplicates.has(ownerName(id))||!names.has(id)?`（${id.slice(-6)}）`:'');
  const label=id=>!id||id===unassigned?'未分配':displayName(id)+
    (recipients.get(id)?.role==='assistant'?'':`（${roleName(id)}）`);
  const className=id=>groups.get(id)?.name||'班级待核对';
  return {teachers,students,classes,owners,recipients,taskContacts,byId,groups,ownerName,displayName,roleName,label,className};
}

function members(students){
  return students.map(p=>`<li><span>${E(p.name)}</span><small>${E(p.code)}</small></li>`).join('');
}

function teacherCard(model,settings,id,students,total){
  const byClass=new Map();
  for(const s of students){
    if(!byClass.has(s.classId))byClass.set(s.classId,[]);
    byClass.get(s.classId).push(s);
  }
  const groups=[...byClass].map(([key,children])=>{
    const index=model.groups.get(key)?.index??0;
    return {key,children,index,name:model.className(key),tone:`as-tone-${index%8}`};
  }).sort((a,b)=>a.index-b.index);
  const active=model.recipients.has(id);
  const fullName=model.displayName(id);
  const canReceive=students.length<total;
  return `<article class="card as-card" data-as-card="${E(id)}">
    <header class="inline">${avatar(fullName)}
      <div><h2>${E(fullName)}</h2><small>${E(model.roleName(id))}</small></div>
      ${tag(groups.length+' 个班',active?'':'amber')}
    </header>
    <div class="as-number"><strong>${students.length}</strong> 位学生
      ${active&&model.taskContacts.has(id)?btn('clipboard-list','发任务',`data-as-task="${E(id)}" aria-label="给${E(fullName)}发任务"`,'text'):''}
    </div>
    <div class="as-bar" aria-hidden="true">${groups.map(g=>
      `<span class="${g.tone}" style="flex:${g.children.length}" title="${E(g.name)} · ${g.children.length} 人"></span>`).join('')}</div>
    <div class="as-classes">${groups.map(g=>{
      const key=JSON.stringify([id,g.key]);
      return `<details data-as-group="${E(g.key)}" data-as-key="${E(key)}" ${settings.expanded.has(key)?'open':''}>
        <summary><i class="as-swatch ${g.tone}"></i><span>${E(g.name)}</span><b>${g.children.length} 人</b>${icon('chevron-down',15)}</summary>
        <div class="as-members"><ul>${settings.expanded.has(key)?members(g.children):''}</ul>
          ${btn('','按班转交',`data-as-browse="${E(id)}" data-as-class="${E(g.key)}"`,'text')}</div>
      </details>`;
    }).join('')||`<p class="as-zero">${settings.classId?'本班暂未分配学生':'暂未分配学生'}</p>`}</div>
    <footer>${btn('','查看名单',`data-as-browse="${E(id)}" ${students.length?'':'disabled'}`,'text')}
      ${active?btn('plus','分配学生',`data-as-assign="${E(id)}" ${canReceive?'':'disabled'}`,'as-add'):''}</footer>
  </article>`;
}

function cards(model,settings){
  const inClass=s=>!settings.classId||s.classId===settings.classId;
  const total=settings.classId?model.students.filter(inClass).length:model.students.length;
  const groups=[...model.owners].filter(([id])=>id!==unassigned)
    .map(([id,students])=>[id,settings.classId?students.filter(inClass):students])
    .sort((a,b)=>Number(!a[1].length)-Number(!b[1].length));
  return `<div class="as-grid">${groups.map(([id,list])=>teacherCard(model,settings,id,list,total)).join('')}</div>`+
    (!groups.length?empty('暂无在岗联席','请联系管理员开通老师账号。','users-round'):
     !model.students.length?empty('本期还没有在读学生','请联系管理员在主控台添加学生。','users'):'');
}

function tableRows(model,rows,settings){
  return `<div class="as-table">
    <div class="as-row as-columns">
      <input type="checkbox" data-as-all aria-label="全选本页学生">
      <span>学生姓名</span><span>学号</span><span>班级</span><span>当前联席</span>
    </div>
    ${rows.map(s=>`<label class="as-row">
      <input type="checkbox" data-as-student="${E(s.id)}" ${settings.selected.has(s.id)?'checked':''}>
      <b>${E(s.name)}</b><span class="as-code">${E(s.code)}</span>
      <span class="as-room">${E(model.className(s.classId))}</span>
      <span class="as-who">${s.assistantId?E(model.label(s.assistantId)):tag('未分配','amber')}</span>
    </label>`).join('')}
  </div>`;
}

function confirmChanges(ctx,model,settings,remove,redraw){
  const chosen=[...settings.selected.keys()].map(id=>model.byId.get(id));
  if(settings.busy||!chosen.length||chosen.length>maxBatch)return;
  const {termId}=settings;
  // Keep the originally checked epochs even if an SSE refresh arrived during editing.
  const epochs=new Map(settings.selected);
  const changed=target=>chosen.filter(s=>s.assistantId!==target);
  const options=model.teachers.filter(u=>chosen.some(s=>s.assistantId!==u.id));
  const dialog=modal(remove?'取消分配':'转交联席',
    `<p class="hint">${E(termFull(ctx.state.term))} · 已选 ${chosen.length} 人</p>
    ${remove?'':`<label class="field">接收老师<select name="assistantId" required>
      ${option('','请选择联席或组长',settings.target)}
      ${options.map(u=>option(u.id,model.label(u.id),settings.target)).join('')}</select></label>`}
    <div class="as-checklist">${chosen.map(s=>`<div>
      <span><b>${E(s.name)}</b>　${E(s.code)}<small>${E(model.className(s.classId))}</small></span>
      <span>${E(model.label(s.assistantId))}<small hidden>分工不变</small></span>
    </div>`).join('')}</div>
    <p data-as-review role="status"></p>
    <p class="hint">${remove?'取消后学生回到「未分配」。':''}${chosen.some(s=>s.assistantId)?'分工变更后，原联席将无法查看相应档案。':''}学生档案和班级保持不变。</p>`,
    {submit:remove?'确认取消分配':'确认转交',close:'返回',onSubmit:async ({assistantId},form,d)=>{
      const target=remove?null:assistantId;
      const rows=changed(target);
      if(!rows.length||settings.busy||(!remove&&!options.some(t=>t.id===target)))return false;
      const current=()=>ctx.settings.assignment===settings&&ctx.role==='leader'&&ctx.state.term?.id===termId;
      if(!current()||!ctx.canSend)return;
      const latest=ctx.state.assignment;
      const fresh=new Map(latest.students.map(s=>[s.id,s.epoch]));
      const stale=chosen.some(p=>epochs.get(p.id)!==fresh.get(p.id))||
        (target&&!latest.users.some(u=>u.id===target&&eligible(u)&&u.name===model.ownerName(target)));
      settings.busy=true;
      if(select)select.disabled=true;
      const submit=$('button[type=submit]',form);
      const label=submit.textContent;
      submit.textContent='提交中…';
      let saved=false;
      try{
        if(stale)throw Object.assign(new Error(changedMessage),{status:409});
        await ctx.api('/api/students/transfer',{termId,assistantId:target,students:rows.map(p=>({id:p.id,epoch:epochs.get(p.id)}))});
        saved=true;
      }catch(e){
        if(!current())return;
        if(e.status&&![400,403,404,409].includes(e.status))throw e;
        settings.notice=e.status===409?changedMessage:e.message;
      }finally{
        settings.busy=false;
        if(select)select.disabled=false;
        submit.textContent=label;
      }
      if(!current())return;
      settings.selected.clear();
      settings.target='';
      d.close();
      redraw();
      try{await ctx.refresh();}
      catch{
        if(current()){
          settings.notice=(saved?'分工已保存，名单刷新失败。':'暂时无法核对名单。')+'请恢复网络后刷新。';
          redraw();
        }
        return;
      }
      if(saved&&current())toast(remove?`已取消 ${rows.length} 位学生的分配`:`已将 ${rows.length} 位学生分配给${model.displayName(target)}`);
    }});
  const select=$('select',dialog);
  function preview(){
    const target=remove?null:select.value;
    const count=changed(target).length;
    const skip=chosen.length-count;
    const next=remove?`将取消 ${count} 位学生的分配。`:
      target?`将 ${count} 位学生转交给${model.label(target)}。`:'请选择接收老师。';
    $$('.as-checklist>div>span:last-child>small',dialog).forEach((hint,i)=>{
      hint.hidden=chosen[i].assistantId!==target;
    });
    $('[data-as-review]',dialog).textContent=next+(skip?`另有 ${skip} 人分工不变。`:'');
    $('button[type=submit]',dialog).disabled=!count||(!remove&&!target);
  }
  if(select)select.onchange=preview;
  preview();
  return dialog;
}

export function renderAssignment(ctx,page){
  const {term,assignment,me}=ctx.state;
  if(ctx.role!=='leader'||!term||!ctx.canSend||!assignment){
    delete ctx.settings.assignment;
    page.innerHTML=`<h1>联席分配</h1>`+(!term?empty('尚未开设课程','请联系管理员开设学期。','calendar-days'):
      term.archived?empty('本学期已封存','切换至开放的学期后可调整分工。','archive'):
      empty('分配名单暂不可用','请联系管理员核对组长权限与服务版本。','users'));
    return;
  }
  const model=roster(ctx.state);
  if(ctx.settings.assignment?.termId!==term.id||ctx.settings.assignment?.userId!==me.id){
    ctx.settings.assignment={termId:term.id,userId:me.id,view:'cards',query:'',owner:'',classId:'',target:'',
      selected:new Map(),expanded:new Set(),offset:0,notice:''};
  }
  const settings=ctx.settings.assignment;
  const {selected}=settings;
  if(!model.groups.has(settings.classId))settings.classId='';
  if(settings.owner!==unassigned&&!model.owners.has(settings.owner))settings.owner='';
  if((settings.target&&!model.recipients.has(settings.target))||
    [...selected].some(([id,epoch])=>model.byId.get(id)?.epoch!==epoch)){
    selected.clear();
    settings.target='';
    if(!settings.busy)settings.notice=changedMessage;
  }
  const waiting=model.owners.get(unassigned)?.length||0;
  page.innerHTML=`<div class="page-heading">
    <div><h1>联席分配</h1>
    <p class="lead-byline">${E(term.subject)}　·　${model.classes.length} 个班　·　${model.students.length} 位学生</p></div>
    <div class="switches as-views" role="group" aria-label="切换视图">
      <button data-as-view="cards">${icon('layout-grid',16)}联席卡片</button>
      <button data-as-view="list">${icon('list',17)}精简名单</button>
    </div>
  </div>
  <div class="as-tools">
    <label class="as-search">${icon('search',17)}<input type="search" id="as-search" value="${E(settings.query)}" placeholder="搜索学生姓名或学号" aria-label="搜索学生姓名或学号" autocomplete="off"></label>
    <select aria-label="按班级筛选" id="as-class">${option('','全部班级',settings.classId)}
      ${model.classes.map(c=>option(c.id,c.name,settings.classId)).join('')}</select>
    <select aria-label="按当前联席筛选" id="as-owner">${option('','全部联席',settings.owner)}
      ${option(unassigned,'未分配',settings.owner)}
      ${[...model.owners.keys()].filter(id=>id!==unassigned).map(id=>option(id,model.label(id),settings.owner)).join('')}</select>
    ${waiting?`<button class="as-waiting" data-as-waiting>${icon('circle-alert',16)}未分配 ${waiting} 人${icon('chevron-right',15)}</button>`:''}
  </div>
  <div data-as-alert role="alert"></div>
  <div data-as-results></div>`;
  const results=$('[data-as-results]',page);
  const search=$('#as-search',page),owner=$('#as-owner',page),classFilter=$('#as-class',page);
  let rows=[],dialog;
  function notice(){
    const alert=$('[data-as-alert]',page);
    alert.hidden=!settings.notice;
    alert.innerHTML=settings.notice?`<span>${E(settings.notice)}</span>${ibtn('x','关闭提示','data-as-dismiss')}`:'';
  }
  function updateSelection(){
    const checked=rows.filter(s=>selected.has(s.id)).length;
    const all=$('[data-as-all]',results);
    if(all){
      all.checked=checked===rows.length;
      all.indeterminate=checked>0&&checked<rows.length;
    }
    const summary=$('[data-as-total]',results);
    const size=selected.size;
    const outside=size-checked;
    summary.textContent=size?`已选 ${size} 人`+(outside?`（含本页外 ${outside} 人）`:''):`共 ${summary.dataset.asTotal} 人`;
    $('[data-as-clear]',results).hidden=!size;
    const over=size>maxBatch;
    const picked=[...selected.keys()].map(id=>model.byId.get(id));
    $('[data-as-transfer]',results).disabled=!size||over||!model.teachers.some(t=>picked.some(s=>s.assistantId!==t.id));
    const unassign=$('[data-as-unassign]',results);
    if(unassign)unassign.disabled=over||!picked.some(s=>s.assistantId);
    $('[data-as-limit]',results).hidden=!over;
  }
  function draw(){
    notice();
    const isList=settings.view==='list';
    for(const b of $$('[data-as-view]',page))b.setAttribute('aria-pressed',String(b.dataset.asView===settings.view));
    owner.hidden=!isList;
    for(const choice of owner.options)choice.disabled=!!settings.target&&choice.value===settings.target;
    owner.value=settings.owner;
    classFilter.value=settings.classId;
    if(search.value!==settings.query)search.value=settings.query;
    if(!isList){
      results.innerHTML=cards(model,settings);
      return;
    }
    const query=normalize(settings.query);
    const matches=model.students.filter(s=>
      (!query||normalize(s.name).includes(query)||normalize(s.code).includes(query))&&
      (!settings.classId||s.classId===settings.classId)&&(!settings.owner||ownerKey(s)===settings.owner)&&
      (!settings.target||s.assistantId!==settings.target));
    const lastPage=Math.max(0,Math.ceil(matches.length/pageSize)-1);
    settings.offset=Math.min(lastPage*pageSize,settings.offset);
    rows=matches.slice(settings.offset,settings.offset+pageSize);
    const target=settings.target;
    results.innerHTML=`${target?`<div class="as-target">
      <span>请勾选要分配给 <b>${E(model.label(target))}</b> 的学生</span>${btn('','退出分配','data-as-exit','text')}</div>`:''}
    <section class="card as-sheet">
      <div class="as-selection">
        <div><strong data-as-total="${matches.length}" role="status"></strong>${btn('','清空','data-as-clear','text')}</div>
        <div>${target?'':btn('','取消分配','data-as-unassign','text')}
        ${btn('arrow-right-left',target?'分配学生':'转交联席','data-as-transfer','primary')}</div>
      </div>
      <p data-as-limit role="alert" hidden>每次最多转交 ${maxBatch} 人，请分批勾选。</p>
      ${rows.length?tableRows(model,rows,settings):`<div class="as-empty">
        ${empty(!model.students.length?'本期还没有在读学生':settings.owner===unassigned&&!waiting?'本期学生均已分配':'没有符合条件的学生','','search')}
        ${model.students.length?btn('','查看全部名单','data-as-reset'):''}</div>`}
      ${lastPage?`<div class="as-pages">
        ${btn('chevron-left','上一页',`data-as-page="-1" ${settings.offset?'':'disabled'}`)}
        <span>${settings.offset/pageSize+1} / ${lastPage+1}</span>
        ${btn('chevron-right','下一页',`data-as-page="1" ${settings.offset===lastPage*pageSize?'disabled':''}`,'reverse')}</div>`:''}
    </section>`;
    updateSelection();
  }
  function navigate(values){
    selected.clear();
    Object.assign(settings,{view:'list',owner:'',query:'',target:'',offset:0},values);
    draw();
    page.closest('#scroll')?.scrollTo(0,0);
  }
  search.oninput=()=>{
    Object.assign(settings,{view:'list',query:search.value,offset:0});
    draw();
  };
  for(const input of [classFilter,owner])input.onchange=()=>{
    Object.assign(settings,{owner:owner.value,classId:classFilter.value,offset:0});
    draw();
  };
  page.onchange=e=>{
    const box=e.target;
    if(!box.matches('[data-as-all],[data-as-student]'))return;
    const all=box.hasAttribute('data-as-all');
    for(const item of all?$$('[data-as-student]',results):[box]){
      const id=item.dataset.asStudent;
      item.checked=box.checked;
      if(box.checked)selected.set(id,model.byId.get(id).epoch);
      else selected.delete(id);
    }
    if(settings.notice){settings.notice='';notice();}
    updateSelection();
  };
  const toggle=e=>{
    const details=e.target;
    const {asKey:key,asGroup:group}=details.dataset;
    if(!key)return;
    if(!details.open){settings.expanded.delete(key);return;}
    settings.expanded.add(key);
    const list=$('ul',details);
    if(!list.childElementCount){
      const id=details.closest('[data-as-card]').dataset.asCard;
      list.innerHTML=members(model.owners.get(id).filter(s=>s.classId===group));
    }
  };
  page.addEventListener('toggle',toggle,true);
  page.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const a=button.dataset;
    if('asView' in a){
      if(settings.view!==a.asView)navigate({view:a.asView});
    }else if('asDismiss' in a){settings.notice='';notice();}
    else if('asBrowse' in a)navigate({owner:a.asBrowse,classId:a.asClass||settings.classId});
    else if('asTask' in a){
      const id=a.asTask;
      if(ctx.role==='leader'&&ctx.canSend&&ctx.state.term?.id===term.id&&ctx.state.me.id===me.id&&
        model.recipients.has(id)&&contacts(ctx.state).some(u=>u.id===id))return sendTask(ctx,null,null,id);
    }
    else if('asAssign' in a)navigate({target:a.asAssign});
    else if('asExit' in a)navigate({view:'cards'});
    else if('asWaiting' in a||'asReset' in a){
      Object.assign(settings,{view:'list',owner:'asWaiting' in a?unassigned:'',classId:'',query:'',offset:0});
      draw();
    }
    else if('asPage' in a){
      settings.offset+=Number(a.asPage)*pageSize;
      draw();
      results.scrollIntoView({block:'start'});
    }else if('asClear' in a){
      selected.clear();
      for(const box of $$('[data-as-student]',results))box.checked=false;
      updateSelection();
    }else if('asTransfer' in a||'asUnassign' in a){
      dialog=confirmChanges(ctx,model,settings,'asUnassign' in a,draw);
    }
  };
  draw();
  return ()=>{
    page.removeEventListener('toggle',toggle,true);
    if(dialog?.open&&!settings.busy)dialog.close();
  };
}
