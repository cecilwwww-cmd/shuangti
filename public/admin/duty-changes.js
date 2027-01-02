// Compare only explicit decisions. Auto-estimates are recalculated from the
// class roster and must never become saved overrides through a re-import.
export const changedDuties=(state,plan)=>{
  const saved=new Map();
  for(const d of state.classDuties||[]){
    if(d.termId&&state.term?.id&&d.termId!==state.term.id)continue;
    if(!saved.has(d.classId))saved.set(d.classId,new Map());
    saved.get(d.classId).set(d.assistantId,d.kind);
  }
  const teachers=new Map(plan.teachers.map(t=>[t.key,t]));
  const inactive=new Set((state.users||[]).filter(u=>u.active===false).map(u=>u.id));
  const changed=[];
  for(const c of plan.classes)for(const member of c.staff){
    if(!member.explicit)continue;
    const t=teachers.get(member.key);
    if(!t||t.error||inactive.has(t.id))continue;
    const previous=saved.get(c.id)?.get(t.id)??null;
    if(previous!==member.kind)changed.push({classKey:c.key,assistantKey:member.key,kind:member.kind,previous});
  }
  return changed;
};
