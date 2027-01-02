// A class has one roster even when two teachers share it. Older servers
// supply just leadId. Ignore a second id unless the server advertises it.
export function classLeadIds(state,room){
  const ids=[room?.leadId];
  if(state?.features?.multiLead===true)ids.push(room?.secondaryLeadId);
  return [...new Set(ids.filter(id=>typeof id==='string'&&id.length>0))];
}

// Co-assignment changes who may work with the student, never the number of
// student records. Do not infer access from matching names or class labels.
export function studentAssistantIds(state,student){
  const ids=[student?.assistantId];
  if(state?.features?.multiAssistant===true)ids.push(student?.secondaryAssistantId);
  return [...new Set(ids.filter(id=>typeof id==='string'&&id.length>0))];
}
export function isStudentAssistant(state,student,id){
  return typeof id==='string'&&!!id&&(student?.assistantId===id||
    state?.features?.multiAssistant===true&&student?.secondaryAssistantId===id);
}

// Never use the leader's separate assignment directory to expand the teaching
// roster. Old projections without either field are already scoped by the server.
export function teachingClasses(state){
  const rooms=state.classes||[];
  if(state.me?.role!=='lead')return rooms;
  return rooms.filter(room=>room.active!==false&&room.active!==0&&
    (!room.termId||room.termId===state.term?.id)&&
    (state.features?.multiLead!==true&&!('leadId' in room)&&!('secondaryLeadId' in room)||
      classLeadIds(state,room).includes(state.me.id)));
}

// Labels are plain text. The presence of a name grants no contact rights.
export function sharedLeadLabels(state,rooms=teachingClasses(state),users=state.users){
  const labels=new Map();
  if(state.features?.multiLead!==true)return labels;
  const names=new Map((users||[]).filter(u=>u.role==='lead').map(u=>[u.id,u.name]));
  if(state.me?.role==='lead'&&state.me.name)names.set(state.me.id,state.me.name);
  for(const room of rooms){
    const ids=classLeadIds(state,room);
    if(ids.length!==2)continue;
    const label=ids.map(id=>(names.get(id)||'待核对')+(id===state.me?.id?'（我）':'')).join('、');
    labels.set(room.id,'共同主讲 '+label);
  }
  return labels;
}
