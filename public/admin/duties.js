import {E,modal,option,toast,btn} from '../base.js';
import {invitationTarget,sameTarget} from '../invitation.js';
import {classDutiesView,dutyTag} from '../duty-view.js';

const empty='本班还没有在岗的负责老师。请先在学生分配里指定老师。';
function snapshot(state,classId){
  return JSON.stringify([state.me?.id,state.me?.role,state.term?.id,!!state.term?.archived,
    Array.isArray(state.classDuties),state.classes.find(c=>c.id===classId)?.name,
    state.students.filter(st=>st.classId===classId&&st.active).map(st=>[st.id,st.assistantId,st.secondaryAssistantId,st.epoch]).sort(),
    classDutiesView(state,classId).map(r=>[r.assistantId,r.kind,r.explicit,r.count]).sort()]);
}
export function showDuties(ctx,classId){
  const s=ctx.state,c=s.classes.find(c=>c.id===classId),termId=s.term?.id;
  if(!c||s.me?.role!=='admin'||!termId)return;
  const target=invitationTarget(ctx.config),revision=snapshot(s,classId);
  const supported=Array.isArray(s.classDuties);
  const rows=classDutiesView(s,classId).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'zh-CN'));
  const editable=supported&&ctx.canSend&&rows.length;
  const input=(r,i)=>{
    const choices=[['follow','跟课'],['qa','仅答疑'],['review','待核对']];
    if(!r.explicit)choices.unshift(['','沿用建议']);
    return `<label class="field"><select aria-label="${E(r.name)}的分工" name="duty${i}">
      ${choices.map(([v,t])=>option(v,t,r.explicit?r.kind:'')).join('')}</select></label>`;
  };
  const count=s.students.filter(st=>st.active&&st.classId===classId).length;
  const body=`<strong>${E(c.name)}</strong><p class="ad-sub">${count} 位学生 · ${rows.length} 位负责老师</p>
    <p class="ad-hint">按本班负责人数给出建议。共带的学生计入双方的负责人数，班级总人数只算一次。更改跟课分工不会转交学生或增加档案权限。</p>
    ${supported?'':'<p class="ad-hint">当前机构服务只显示建议。更新机构服务后可以保存分工。</p>'}
    ${rows.length?rows.map((r,i)=>`<div class="ad-row">
      <div class="ad-name"><strong>${E(r.name)}</strong>
        <small>${E(s.users.find(u=>u.id===r.assistantId)?.username||'')} · ${r.count} 人</small></div>
      ${dutyTag(r)}${editable?input(r,i):''}</div>`).join(''):`<p class="ad-hint">${empty}</p>`}`;
  return modal('跟课分工',body,editable?{submit:'保存分工',onSubmit:async values=>{
    const duties=[];
    rows.forEach((r,i)=>{
      const previous=r.explicit?r.kind:null,kind=values['duty'+i];
      if(kind&&kind!==previous)duties.push({classId,assistantId:r.assistantId,kind,previous});
    });
    if(!duties.length){toast('分工没有变动');return;}
    const current=await ctx.api('/api/state?compact=1&termId='+encodeURIComponent(termId));
    if(!ctx.canSend||snapshot(ctx.state,classId)!==revision||snapshot(current,classId)!==revision||
      !sameTarget(target,invitationTarget(await ctx.api('/api/config'))))
      throw new Error('分工或学期已变化，请刷新后再核对。');
    const saved=await ctx.api('/api/class-duties',{termId,duties});
    if(saved?.classDuties?.length!==duties.length)throw new Error('未收到完整回执，请刷新后核对分工。');
    await ctx.refresh();toast('已保存 '+duties.length+' 项分工');
  }}:{foot:btn('','关闭','data-dismiss')});
}
