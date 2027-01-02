import {$,$$,E,avatar,btn,contacts,empty,ibtn,icon,modal,option,tag,termFull,toast} from './base.js';
import {sendTask} from './sharing.js';
import {classDutyIndex,dutyTag} from './duty-view.js';
import {sharedLeadLabels,studentAssistantIds} from './class-leads.js';

const pageSize=80;
const maxBatch=1500;
const unassigned=':none';
const shared=':shared',keep=':keep',single=':single';
const normalize=value=>String(value??'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
const eligible=user=>user.active!==false && ['assistant','leader'].includes(user.role);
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
  const multi=state.features?.multiAssistant===true;
  const ids=new Map(students.map(s=>[s.id,studentAssistantIds(state,s)]));
  const assistants=s=>ids.get(s.id)||[];
  const together=students.filter(s=>assistants(s).length===2).length;
  const duplicates=new Set();
  const seen=new Set();
  for(const teacher of teachers){
    if(seen.has(teacher.name))duplicates.add(teacher.name);
    seen.add(teacher.name);
  }
  for(const student of students){
    const keys=assistants(student);
    for(const key of keys.length?keys:[unassigned]){
      if(!owners.has(key))owners.set(key,[]);
      owners.get(key).push(student);
    }
  }
  const ownerName=id=>!id||id===unassigned?'未分配':names.get(id)||'原联席';
  const roleName=id=>!recipients.has(id)?'账号已停用':
    id===state.me.id?'组长 · 我':recipients.get(id).role==='leader'?'组长':'联席老师';
  const displayName=id=>ownerName(id)+(duplicates.has(ownerName(id))||!names.has(id)?`（${id.slice(-6)}）`:'');
  const label=id=>!id||id===unassigned?'未分配':displayName(id)+
    (recipients.get(id)?.role==='assistant'?'':`（${roleName(id)}）`);
  const className=id=>groups.get(id)?.name||'班级待核对';
  const leads=sharedLeadLabels(state,classes,[...(state.users||[]),...users]);
  const roomLabel=id=>className(id)+(leads.has(id)?' · '+leads.get(id):'');
  const duties=classDutyIndex(state);
  return {teachers,students,classes,owners,recipients,taskContacts,byId,groups,ownerName,displayName,roleName,label,className,duties,leads,roomLabel,multi,assistants,together};
}

function members(model,students,owner){
  return students.map(p=>{
    const partner=model.assistants(p).find(id=>id!==owner);
    return `<li><span>${E(p.name)}${partner?`<small class="co-teacher">与${E(model.displayName(partner))}共带</small>`:''}</span><small>${E(p.code)}</small></li>`;
  }).join('');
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
  const together=students.filter(s=>model.assistants(s).length===2).length;
  const fullName=model.displayName(id);
  const canReceive=students.length<total;
  return `<article class="card as-card" data-as-card="${E(id)}">
    <header class="inline">${avatar(fullName)}
      <div><h2>${E(fullName)}</h2><small>${E(model.roleName(id))}${active&&together?' · '+together+' 人共带':''}</small></div>
      ${tag(groups.length+' 个班',active?'':'amber')}
    </header>
    <div class="as-number">${active?'负责':'原负责'} <strong>${students.length}</strong> 位学生
      ${active&&model.taskContacts.has(id)?btn('clipboard-list','发任务',`data-as-task="${E(id)}" aria-label="给${E(fullName)}发任务"`,'text'):''}
    </div>
    <div class="as-bar" aria-hidden="true">${groups.map(g=>
      `<span class="${g.tone}" style="flex:${g.children.length}" title="${E(g.name)} · ${g.children.length} 人"></span>`).join('')}</div>
    <div class="as-classes">${groups.map(g=>{
      const key=JSON.stringify([id,g.key]);
      return `<details data-as-group="${E(g.key)}" data-as-key="${E(key)}" ${settings.expanded.has(key)?'open':''}>
        <summary><i class="as-swatch ${g.tone}"></i><span class="duty-line"><span>${E(g.name)}</span>${dutyTag(model.duties.get(g.key)?.get(id))}</span><b>${g.children.length} 人</b>${icon('chevron-down',15)}</summary>
        <div class="as-members">${model.leads.has(g.key)?`<p class="hint">${E(model.leads.get(g.key))}</p>`:''}<ul>${settings.expanded.has(key)?members(model,g.children,id):''}</ul>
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
      <span>学生姓名</span><span>学号</span><span>班级</span><span>负责老师</span>
    </div>
    ${rows.map(s=>`<label class="as-row">
      <input type="checkbox" data-as-student="${E(s.id)}" ${settings.selected.has(s.id)?'checked':''}>
      <b>${E(s.name)}</b><span class="as-code">${E(s.code)}</span>
      <span class="as-room">${E(model.roomLabel(s.classId))}</span>
      <span class="as-who duty-owners">${model.assistants(s).map((id,i)=>`<span class="duty-line">${i?'<small class="co-teacher">共带</small>':''}${E(model.label(id))}${dutyTag(model.duties.get(s.classId)?.get(id))}</span>`).join('')||tag('未分配','amber')}</span>
    </label>`).join('')}
  </div>`;
}

// The server accepts one first teacher per atomic batch. Every row states
// what should happen to the second teacher, including explicit removal.
export function planTransfers(chosen,target,choice,multi){
  return chosen.map(student=>{
    const first=student.assistantId||null;
    const second=multi&&student.secondaryAssistantId!==first?student.secondaryAssistantId||null:null;
    const partner=!target||!multi||choice===single?null:
      choice===keep?(second===target?first:second):choice;
    return {student,partner,changed:first!==target||second!==partner};
  });
}

function confirmChanges(ctx,model,settings,remove,redraw,coOnly=false){
  const chosen=[...settings.selected.keys()].map(id=>model.byId.get(id));
  if(settings.busy||!chosen.length||chosen.length>maxBatch)return;
  const {termId}=settings;
  const first=chosen[0].assistantId;
  const together=chosen.filter(s=>model.assistants(s).length===2).length;
  if(coOnly){
    if(!model.multi)return;
    if(chosen.some(s=>!model.recipients.has(s.assistantId)||s.assistantId!==first)){
      settings.notice='请勾选第一位负责老师相同的学生，分批设置共带。未分配或原老师已停用时，请先转交。';
      redraw();return;
    }
  }
  // Keep the originally checked epochs even if an SSE refresh arrived during editing.
  const epochs=new Map(settings.selected);
  const options=model.teachers.filter(u=>chosen.some(s=>s.assistantId!==u.id));
  const names=ids=>ids.map(id=>model.label(id)).join('、')||'未分配';
  const coField=model.multi&&!remove?`<label class="field">${coOnly?'共带老师':'共带安排'}
    <select name="secondaryAssistantId" required>
      ${coOnly?option('','请选择共带老师',''):option(keep,'保留每名学生原有的共带安排',keep)}
      ${!coOnly||together?option(single,coOnly?'取消共带，保留第一位老师':'仅由接收老师负责'):''}
      ${model.teachers.filter(t=>!coOnly||t.id!==first).map(t=>option(t.id,'与'+model.label(t.id)+'共带')).join('')}
    </select></label>`:'';
  const title=coOnly?'设置共带':remove?'取消分配':'转交联席';
  const confirm=coOnly?'保存共带':remove?(together?'确认取消全部分配':'确认取消分配'):'确认转交';
  const dialog=modal(title,
    `<p class="hint">${E(termFull(ctx.state.term))} · 已选 ${chosen.length} 人</p>
    ${coOnly?`<p>第一位负责老师仍为 <b>${E(model.label(first))}</b>。</p>`:remove?'':`<label class="field">${model.multi?'接收老师（第一位）':'接收老师'}<select name="assistantId" required>
      ${option('','请选择联席或组长',settings.target)}
      ${options.map(u=>option(u.id,model.label(u.id),settings.target)).join('')}</select></label>`}
    ${coField}
    ${remove&&together?`<p class="notice-band">选中学生中有 ${together} 人共带。两位老师的分配都会取消。只移除第二位请返回「设置共带」。</p>`:''}
    <div class="as-checklist">${chosen.map(s=>`<div>
      <span><b>${E(s.name)}</b>　${E(s.code)}<small>${E(model.roomLabel(s.classId))}</small></span>
      <span data-as-after>${E(names(model.assistants(s)))}<small data-as-next></small></span>
    </div>`).join('')}</div>
    <p data-as-review role="status"></p>
    <p class="hint">${remove?'取消后学生回到「未分配」。':''}不再负责的联席或组长将无法查看该生档案。学生档案和班级保持不变。</p>`,
    {submit:confirm,close:'返回',onSubmit:async (_,form,d)=>{
      const {target,rows,issue}=plan();
      if(issue||!rows.length||settings.busy)return false;
      const current=()=>ctx.settings.assignment===settings&&ctx.role==='leader'&&ctx.state.term?.id===termId;
      if(!current()||!ctx.canSend)return;
      const latest=ctx.state.assignment;
      const fresh=new Map((latest?.students||[]).map(s=>[s.id,s]));
      const teachers=new Map((latest?.users||[]).filter(eligible).map(u=>[u.id,u.name]));
      const needed=new Set([target,...rows.map(row=>row.partner)].filter(Boolean));
      const stale=model.multi!==(ctx.state.features?.multiAssistant===true)||chosen.some(p=>{
        const next=fresh.get(p.id);
        return !next||epochs.get(p.id)!==next.epoch||next.assistantId!==p.assistantId||
          (model.multi&&next.secondaryAssistantId!==p.secondaryAssistantId);
      })||[...needed].some(id=>!teachers.has(id)||teachers.get(id)!==model.ownerName(id));
      settings.busy=true;
      for(const field of [select,second])if(field)field.disabled=true;
      const submit=$('button[type=submit]',form);
      const label=submit.textContent;
      submit.textContent='提交中…';
      let saved=false;
      try{
        if(stale)throw Object.assign(new Error(changedMessage),{status:409});
        const students=rows.map(({student,partner})=>({id:student.id,epoch:epochs.get(student.id),
          ...(model.multi?{secondaryAssistantId:partner}:{})}));
        const result=await ctx.api('/api/students/transfer',{termId,assistantId:target,students});
        if(!current())return;
        if(model.multi){
          const receipt=new Map((Array.isArray(result?.students)?result.students:[]).map(s=>[s.id,s]));
          saved=students.every(s=>receipt.get(s.id)?.assistantId===target&&
            (receipt.get(s.id)?.secondaryAssistantId||null)===s.secondaryAssistantId);
          if(!saved)settings.notice='服务返回的分工和预览不一致。请先核对最新名单，避免重复提交。';
        }else saved=true;
      }catch(e){
        if(!current())return;
        if(e.status&&![400,403,404,409].includes(e.status))throw e;
        settings.notice=e.status===409?changedMessage:e.message;
      }finally{
        settings.busy=false;
        for(const field of [select,second])if(field)field.disabled=false;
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
      if(saved&&current())toast(coOnly?`已更新 ${rows.length} 位学生的共带安排`:remove?`已取消 ${rows.length} 位学生的分配`:`已将 ${rows.length} 位学生分配给${model.displayName(target)}`);
    }});
  const select=$('[name=assistantId]',dialog),second=$('[name=secondaryAssistantId]',dialog);
  function plan(){
    const target=remove?null:coOnly?first:select.value;
    const choice=second?second.value:keep;
    if(!remove&&!target)return {issue:'请选择接收老师。'};
    if(!choice)return {issue:'请选择共带老师或取消共带。'};
    const all=planTransfers(chosen,target,choice,model.multi);
    const rows=all.filter(r=>r.changed);
    let issue='';
    if(!remove&&!model.recipients.has(target))issue='请选择在岗的接收老师。';
    else if(target&&rows.some(r=>r.partner===target))issue='两位负责老师不能相同，请重新选择。';
    else if(rows.some(r=>r.partner&&!model.recipients.has(r.partner)))issue='有老师已停用，请另选共带老师或改为一人负责。';
    return {target,all,rows,issue};
  }
  function preview(){
    const {target,all=[],rows=[],issue}=plan();
    const count=rows.length,skip=chosen.length-count;
    const next=coOnly?`将更新 ${count} 位学生的共带安排。`:remove?`将取消 ${count} 位学生的分配。`:
      `将 ${count} 位学生转交给${model.label(target)}。`;
    $$('[data-as-next]',dialog).forEach((hint,i)=>{
      const row=all[i];
      hint.textContent=!row||issue?'':row.changed?'→ '+names([target,row.partner].filter(Boolean)):'分工不变';
    });
    const swap=second?.value===keep&&rows.some(r=>r.student.secondaryAssistantId===target);
    $('[data-as-review]',dialog).textContent=issue||next+(skip?`另有 ${skip} 人分工不变。`:'')+
      (swap?'接收老师已参与共带的学生，将保留原老师并交换两人的顺序。':'');
    $('button[type=submit]',dialog).disabled=!!issue||!count;
  }
  if(select)select.onchange=preview;
  if(second)second.onchange=preview;
  preview();
  return dialog;
}

export function renderAssignment(ctx,page){
  const {term,assignment,me}=ctx.state;
  const available=['classes','users','students'].every(key=>Array.isArray(assignment?.[key]));
  if(ctx.role!=='leader'||!term||!ctx.canSend||!available){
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
  if(settings.owner!==unassigned&&!(settings.owner===shared&&model.together)&&!model.owners.has(settings.owner))settings.owner='';
  if((settings.target&&!model.recipients.has(settings.target))||
    [...selected].some(([id,epoch])=>model.byId.get(id)?.epoch!==epoch)){
    selected.clear();
    settings.target='';
    if(!settings.busy)settings.notice=changedMessage;
  }
  const waiting=model.owners.get(unassigned)?.length||0;
  page.innerHTML=`<div class="page-heading">
    <div><h1>联席分配</h1>
    <p class="lead-byline">${E(term.subject)}　·　${model.classes.length} 个班　·　${model.students.length} 位学生${model.together?'，其中 '+model.together+' 位共带':''}</p></div>
    <div class="switches as-views" role="group" aria-label="切换视图">
      <button data-as-view="cards">${icon('layout-grid',16)}联席卡片</button>
      <button data-as-view="list">${icon('list',17)}精简名单</button>
    </div>
  </div>
  <div class="as-tools">
    <label class="as-search">${icon('search',17)}<input type="search" id="as-search" value="${E(settings.query)}" placeholder="搜索学生姓名或学号" aria-label="搜索学生姓名或学号" autocomplete="off"></label>
    <select aria-label="按班级筛选" id="as-class">${option('','全部班级',settings.classId)}
      ${model.classes.map(c=>option(c.id,model.roomLabel(c.id),settings.classId)).join('')}</select>
    <select aria-label="按负责老师筛选" id="as-owner">${option('','全部负责老师',settings.owner)}
      ${option(unassigned,'未分配',settings.owner)}
      ${model.together?option(shared,'两位老师共带',settings.owner):''}
      ${[...model.owners.keys()].filter(id=>id!==unassigned).map(id=>option(id,model.label(id),settings.owner)).join('')}</select>
    ${model.together?btn('users','共带 '+model.together+' 人','data-as-shared','soft'):''}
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
    const share=$('[data-as-share]',results);
    if(share)share.disabled=!size||over;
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
      (!settings.classId||s.classId===settings.classId)&&
      (!settings.owner||(settings.owner===unassigned?!model.assistants(s).length:
        settings.owner===shared?model.assistants(s).length===2:model.assistants(s).includes(settings.owner)))&&
      (!settings.target||!model.assistants(s).includes(settings.target)));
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
        ${model.multi&&!target?btn('','设置共带','data-as-share','text'):''}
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
      list.innerHTML=members(model,model.owners.get(id).filter(s=>s.classId===group),id);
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
    else if('asWaiting' in a||'asShared' in a||'asReset' in a){
      Object.assign(settings,{view:'list',owner:'asWaiting' in a?unassigned:'asShared' in a?shared:'',classId:'',query:'',offset:0});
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
    }else if('asTransfer' in a||'asUnassign' in a||'asShare' in a){
      dialog=confirmChanges(ctx,model,settings,'asUnassign' in a,draw,'asShare' in a);
    }
  };
  draw();
  return ()=>{
    page.removeEventListener('toggle',toggle,true);
    if(dialog?.open&&!settings.busy)dialog.close();
  };
}
