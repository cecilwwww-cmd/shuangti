import {inferFollow} from './follow.js';
import {classLeadIds,studentAssistantIds} from './class-leads.js';

const list=value=>Array.isArray(value)?value:[];
const valid=kind=>kind==='follow'||kind==='qa'||kind==='review';

// Build this once per render, before teacher, class, search or page filters.
// A leader's personal teaching list is incomplete. Only the assignment
// projection describes whole classes, and it never grants record access.
export function classDutyIndex(state){
  const index=new Map(),groups=new Map();
  const {term,me}=state||{};
  if(!term?.id||!me?.id||me.active===false||!['admin','lead','leader'].includes(me.role))return index;
  if(me.role==='leader'&&term.archived)return index;
  const roster=me.role==='leader'?state.assignment:state;
  const current=item=>item&&item.active!==false&&item.active!==0&&(!item.termId||item.termId===term.id);
  for(const c of list(roster?.classes)){
    if(!current(c)||!c.id)continue;
    if(me.role==='lead'&&'leadId' in c&&!classLeadIds(state,c).includes(me.id))continue;
    groups.set(c.id,{total:0,counts:new Map(),marks:new Map()});
  }
  const teachers=new Map();
  for(const user of list(roster?.users)){
    if(current(user)&&user.id&&['assistant','leader'].includes(user.role))teachers.set(user.id,user);
  }
  for(const student of list(roster?.students)){
    if(!current(student))continue;
    const group=groups.get(student.classId);
    if(!group)continue;
    // Unassigned pupils count towards class size, never as another teacher.
    group.total++;
    for(const id of studentAssistantIds(state,student)){
      if(teachers.has(id))group.counts.set(id,(group.counts.get(id)||0)+1);
    }
  }
  for(const mark of list(state.classDuties)){
    if(!current(mark))continue;
    const group=groups.get(mark.classId),id=mark.assistantId;
    if(!group?.counts.has(id))continue;
    const prior=group.marks.get(id);
    // Conflicting or malformed marks from a stale snapshot need a human check.
    group.marks.set(id,valid(mark.kind)&&(prior===undefined||prior===mark.kind)?mark.kind:null);
  }
  for(const [classId,{total,counts,marks}] of groups){
    const rows=new Map(),top=Math.max(0,...counts.values());
    for(const [assistantId,count] of counts){
      const mark=marks.get(assistantId);
      const kind=mark===undefined?inferFollow(count,total,top,counts.size):mark||'review';
      rows.set(assistantId,{assistantId,name:teachers.get(assistantId).name||'负责老师',count,kind,explicit:!!mark});
    }
    index.set(classId,rows);
  }
  return index;
}

export function classDutiesView(state,classId){
  return [...(classDutyIndex(state).get(classId)?.values()||[])];
}
export function dutyLabel(row){
  if(row?.kind==='follow')return row.explicit?'跟课':'跟课建议';
  if(row?.kind==='qa')return row.explicit?'仅答疑':'仅答疑建议';
  return '待核对';
}
export function dutyTag(row){
  if(!row)return '';
  const kind=valid(row.kind)?row.kind:'review';
  const hint=row.explicit?'主控台已标记':kind==='review'?'请向管理员核对本班分工':'根据本班负责学生人数推断，供核对';
  return `<small class="class-duty" data-duty="${kind}" data-duty-source="${row.explicit?'confirmed':'suggested'}" title="${hint}">${dutyLabel(row)}</small>`;
}
