import {accountName, invitationTarget, sameTarget, teacherRoles} from '../invitation.js';
import {changedDuties} from './duty-changes.js';

function requireOk(ok,message){
  if(!ok)throw new Error(message||'名单与预览不一致，请重新核对。');
}
const norm=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
const compare=items=>items.map(row=>JSON.stringify(row)).sort();
// Don't invalidate the preview for unrelated changes (a new task, a backup
// or a message), but never write a plan made before a roster transfer.
export function rosterRevision(s){
  return JSON.stringify([s.me.id,s.me.role,s.term?.id,s.term?.year,s.term?.subject,s.term?.season,
    s.term?.phase,!!s.term?.archived,!!s.features?.multiLead,!!s.features?.multiAssistant,
    compare(s.users.map(u=>[u.id,u.username,u.name,u.role,!!u.active])),
    compare(s.classes.map(c=>[c.id,c.name,c.leadId||null,c.secondaryLeadId||null])),
    compare(s.students.map(st=>[st.id,st.code,st.name,st.classId,st.assistantId||null,st.secondaryAssistantId||null,!!st.active,st.epoch])),
    Array.isArray(s.classDuties)?compare(s.classDuties.map(d=>[d.classId,d.assistantId,d.kind])):null]);
}
function validate(state,plan,config){
  requireOk(state?.me?.role==='admin'&&state.term?.id&&!state.term.archived,'请先在主控台进入需要导入的开放学期。');
  requireOk(plan&&!plan.errors?.length&&Array.isArray(plan.students)&&Array.isArray(plan.teachers)&&Array.isArray(plan.classes),
    '请先处理名单里需要核对的内容。');
  const duties=changedDuties(state,plan);
  requireOk(plan.students.length || (Array.isArray(state.classDuties)&&duties.length),'没有可新增的学生或可保存的分工。');
  const byKey=new Map(plan.teachers.map(t=>[t.key,t])),oldStaff=new Map(state.users.map(t=>[t.id,t]));
  const classes=new Map(plan.classes.map(c=>[c.key,c])), oldClasses=new Map(state.classes.map(c=>[c.id,c]));
  requireOk(byKey.size===plan.teachers.length&&classes.size===plan.classes.length);
  const used=new Set(),groups=new Set(),codes=new Set(state.students.map(s=>norm(s.code)));
  const lookup=(key,lead=false)=>{
    if(!key)return null;
    const person=byKey.get(key);
    requireOk(person&&!person.error&&(lead?person.role==='lead':['assistant','leader'].includes(person.role)),
      '请核对名单中的老师身份和账号。');
    if(!person.create){
      const u=oldStaff.get(person.id);
      requireOk(u?.active&&u.role===person.role&&u.username===person.username,'原老师账号已停用或变更，请刷新后重试。');
    }
    used.add(person);
    return person;
  };
  for(const row of plan.students){
    const group=classes.get(row.classKey);
    requireOk(group&&row.name?.trim()&&row.name.length<=60&&row.code?.trim()&&row.code.length<=60&&
      Array.isArray(row.aliases)&&row.aliases.length<=30&&row.aliases.every(a=>typeof a==='string'&&a.length<=60));
    requireOk(!codes.has(norm(row.code)),'本次名单有重复或已存在的学号，请刷新后核对。');
    codes.add(norm(row.code));groups.add(group);
    const primary=lookup(row.assistantKey),secondary=lookup(row.secondaryAssistantKey);
    if(secondary)requireOk(state.features?.multiAssistant===true&&primary&&primary!==secondary&&
      !(primary.id&&primary.id===secondary.id),'请核对共带老师，或先更新机构服务。');
  }
  for(const d of duties){
    requireOk(['qa','review','follow'].includes(d.kind));
    const group=classes.get(d.classKey);
    requireOk(group&&(!group.create||groups.has(group)));
    groups.add(group);lookup(d.assistantKey);
  }
  const classNames=new Set(state.classes.map(c=>norm(c.name)));
  for(const c of groups){
    const primary=lookup(c.leadKey,true),secondary=lookup(c.secondaryLeadKey,true);
    if(secondary)requireOk(primary&&primary!==secondary&&state.features?.multiLead===true,
      '共同授课需要支持双主讲的机构服务，请核对主讲和服务版本。');
    if(c.create){
      requireOk(!c.id&&c.name?.trim()&&c.name.length<=100&&!classNames.has(norm(c.name)),'已有同名班级，请先核对。');
      classNames.add(norm(c.name));
    }else{
      const prior=oldClasses.get(c.id);
      requireOk(prior&&prior.name===c.name&&!primary?.create&&!secondary?.create&&
        (prior.leadId||null)===(primary?.id||null)&&(prior.secondaryLeadId||null)===(secondary?.id||null),
        '已有班级的主讲已变化，请先核对班级与主讲。');
    }
  }
  const usernames=new Set(state.users.map(u=>norm(u.username)));
  for(const t of used)if(t.create){
    const login=accountName(t.username);
    requireOk(!t.id&&t.name?.trim()&&t.name.length<=60&&login===t.username&&!usernames.has(login)&&
      ['lead','assistant'].includes(t.role)&&teacherRoles(config).includes(t.role),'老师账号重复、无效或身份不受支持，请先核对。');
    usernames.add(login);
  }
  return {staff:[...used].filter(t=>t.create),groups:[...groups].filter(c=>c.create),duties};
}

function chunks(rows){
  // Bound both the server's per-batch row count and UTF-8 payload size.
  const out=[];let block=[],size=0;
  const encoder=new TextEncoder();
  for(const item of rows){
    const n=encoder.encode(JSON.stringify(item)).length+1;
    if(block.length&&(block.length>=1500||size+n>1300000)){out.push(block);block=[];size=0;}
    block.push(item);size+=n;
  }
  if(block.length)out.push(block);
  return out;
}

export async function commitRoster(ctx,plan,progress=()=>{},preview={...ctx.state},config=ctx.config){
  const target=invitationTarget(config),{staff,groups,duties}=validate(preview,plan,config);
  const termId=preview.term.id,initialRevision=rosterRevision(preview);
  const result={created:0,updated:0,skipped:plan.summary?.skipped||0,invites:[],errors:[],warnings:[],newTeachers:0,newClasses:0,savedDuties:0};
  const supports=Array.isArray(preview.classDuties),ids=new Map(),classIds=new Map();
  for(const t of plan.teachers)if(!t.create)ids.set(t.key,t.id);
  for(const c of plan.classes)if(!c.create)classIds.set(c.key,c.id);
  const total=staff.length+groups.length+plan.students.length+(supports?duties.length:0)+2;
  let done=0,stage='检查学期',started=false;
  const report=(label,n=0)=>{stage=label;done+=n;progress({label,done,total});};
  const assertContext=()=>{
    requireOk(ctx.state?.me?.role==='admin'&&ctx.state.me.id===preview.me.id&&
      ctx.state.term?.id===termId&&!ctx.state.term.archived&&sameTarget(target,invitationTarget(ctx.config)),
      '机构、账号或学期发生变化，请重新打开名单。');
  };
  const current=async()=>{
    assertContext();
    const data=await ctx.api('/api/state?compact=1&termId='+encodeURIComponent(termId));
    requireOk(data?.me?.role==='admin'&&data.me.id===preview.me.id&&data.term?.id===termId&&!data.term.archived,
      '学期或管理员已变更，请重新核对。');
    return data;
  };
  const confirmRevision=async()=>{
    const actual=await current();
    requireOk(initialRevision===rosterRevision(actual),'预览后人员、班级或分工已有变化，请重新预览。');
  };
  const write=(path,payload)=>{
    assertContext();
    return ctx.api(path,payload,'POST',{},120000);
  };
  report(stage);
  assertContext();
  requireOk(sameTarget(target,invitationTarget(await ctx.api('/api/config'))),'机构已变动，请重新登录。');
  await confirmRevision();
  report('备份原有数据');
  const snap=await write('/api/backups',{});
  requireOk(snap?.backup?.name,'没有收到备份回执，已停止导入。');
  await confirmRevision();
  report('已完成备份',1);
  try{
    for(const t of staff){
      report('开通老师账号');
      started=true;
      const receipt=await write('/api/users',{name:t.name,role:t.role,username:t.username});
      const u=receipt?.user;
      requireOk(u?.id&&u.username===t.username&&u.role===t.role&&receipt.code,'没有收到完整的账号回执，请在老师账号里核对。');
      ids.set(t.key,u.id);result.invites.push(receipt);result.newTeachers++;
      report('已开通老师账号',1);
    }
    for(const c of groups){
      report('建立班级');
      const leadId=c.leadKey?ids.get(c.leadKey):null;
      const secondaryLeadId=c.secondaryLeadKey?ids.get(c.secondaryLeadKey):null;
      requireOk((!c.leadKey||leadId)&&(!c.secondaryLeadKey||secondaryLeadId));
      started=true;
      const {class:created}=await write('/api/classes',{termId,name:c.name,leadId,...(secondaryLeadId?{secondaryLeadId}:{})});
      requireOk(created?.id&&created.name===c.name&&created.termId===termId&&(created.leadId||null)===leadId&&
        (created.secondaryLeadId||null)===secondaryLeadId,'班级或主讲回执不符，请核对班级。');
      classIds.set(c.key,created.id);result.newClasses++;
      report('已建立班级',1);
    }
    const rows=plan.students.map(s=>{
      const classId=classIds.get(s.classKey),assistantId=s.assistantKey?ids.get(s.assistantKey):null;
      requireOk(classId&&(!s.assistantKey||assistantId));
      const secondaryAssistantId=s.secondaryAssistantKey?ids.get(s.secondaryAssistantKey):null;
      requireOk(!s.secondaryAssistantKey||secondaryAssistantId);
      return {code:s.code,name:s.name,aliases:s.aliases,classId,assistantId,
        ...(secondaryAssistantId?{secondaryAssistantId}:{})};
    });
    if(rows.length&&(staff.length||groups.length)){
      report('复核班级与分工');
      const s=await current(),latest=new Map(s.classes.map(c=>[c.id,c]));
      for(const c of plan.classes){
        if(!classIds.has(c.key))continue;
        const saved=latest.get(classIds.get(c.key));
        requireOk(saved&&saved.name===c.name&&(saved.leadId||null)===(ids.get(c.leadKey)||null)&&
          (saved.secondaryLeadId||null)===(ids.get(c.secondaryLeadKey)||null),'班级或主讲发生变化，请重新预览学生分配。');
      }
      const before={...s,classes:s.classes.filter(c=>preview.classes.some(a=>a.id===c.id)),
        users:s.users.filter(u=>preview.users.some(t=>t.id===u.id))};
      requireOk(rosterRevision(before)===initialRevision,'导入期间有其他人调整了原名单，请重新预览后继续。');
    }
    for(const students of chunks(rows)){
      report('按班级加入学生');
      started=true;
      const receipt=await write('/api/students/batch',{termId,students});
      requireOk(receipt?.students?.length===students.length&&students.every((s,i)=>{
        const r=receipt.students[i];
        return r?.code===s.code&&r.name===s.name&&r.classId===s.classId&&(r.assistantId||null)===s.assistantId&&
          (r.secondaryAssistantId||null)===(s.secondaryAssistantId||null);
      }),'学生导入回执不完整，请刷新名单核对。');
      result.created+=students.length;
      report('已加入 '+result.created+' 位学生',students.length);
    }
    if(duties.length&&!supports)result.warnings.push('当前机构服务按人数显示建议，未保存排课和手动分工。每位学生的负责老师已按名单保留。');
    if(supports)for(const entries of chunks(duties)){
      report('保存跟课分工');
      const changes=entries.map(d=>{
        const classId=classIds.get(d.classKey),assistantId=ids.get(d.assistantKey);
        requireOk(classId&&assistantId);
        return {classId,assistantId,kind:d.kind,previous:d.previous};
      });
      started=true;
      const receipt=await write('/api/class-duties',{termId,duties:changes});
      requireOk(receipt?.classDuties?.length===changes.length,'没有收到完整的跟课分工回执。');
      result.savedDuties+=changes.length;report('已保存跟课分工',changes.length);
    }
    report('核对完成',1);
  }catch(e){
    result.errors.push(stage+'时停止。'+(e?.message||'没有收到确认。')+' 已收到回执的内容和原有档案都保留。请刷新后核对，不要重复开通账号。');
  }finally{
    if(started)try{await ctx.refresh();}catch{result.warnings.push('尚未刷新当前页面，请稍后刷新查看。');}
  }
  return result;
}
