import {openLegacyImport} from './legacy.js';
import {teachingClasses,sharedLeadLabels,studentAssistantIds,isStudentAssistant} from '../class-leads.js';
import {newestFirst} from './model.js';
import {studentList, studentProfile} from './student.js';
import {boardPage} from './collect.js';
import {qaPage} from './qa.js';
import {assessmentPage, editGates} from './assessment.js';
import {editRecord, recordPage, showPhoto, showRecord} from './records.js';

const views={students:studentList,student:studentProfile,boards:boardPage,qa:qaPage,assessment:assessmentPage,records:recordPage};
const indexOf=list=>new Map(list.map(row=>[row.id,row]));

function reindex(ui) {
  const {state}=ui;
  const rooms=teachingClasses(state);
  ui.classes=indexOf(rooms);
  ui.sharedLeads=sharedLeadLabels(state,rooms);
  ui.users=indexOf(state.users);
  ui.canFollow=student=>ui.allowTasks&&studentAssistantIds(state,student).some(id=>{
    const u=ui.users.get(id);
    return u&&['assistant','leader'].includes(u.role)&&u.active!==false&&u.canContact!==false;
  });
  ui.allStudents=state.students.filter(s=>(ui.me.role==='admin' || s.active!==false) && ui.classes.has(s.classId) &&
    (!['assistant','leader'].includes(ui.me.role) || isStudentAssistant(state,s,ui.me.id)));
  ui.students=ui.allStudents.filter(s=>!ui.classId || s.classId===ui.classId);
  ui.roster=indexOf(ui.students);
  ui.records=state.records.filter(r=>ui.roster.has(r.studentId)).sort(newestFirst);
  ui.byId=indexOf(ui.records);
  ui.byStudent=new Map(ui.students.map(student=>[student.id,[]]));
  for (const r of ui.records) ui.byStudent.get(r.studentId).push(r);
}

function dispatch(ui,event) {
  const el=event.target.closest('[data-la]');
  if (!el || !ui.root.contains(el)) return;
  const {la,id,tab,sid,ref,type,week}=el.dataset;
  const r=ui.byId.get(id),s=ui.roster.get(sid||id);
  const dismiss=()=>el.closest('dialog')?.close();
  switch(la) {
    case 'close':dismiss();break;
    case 'students':ui.go('students');break;
    case 'profile':if(s) ui.go('student',{id,tab:tab||'overview'});break;
    case 'ask':if(ui.writable) ui.go('qa',{studentId:id,ref,type});break;
    case 'legacy':if(ui.writable)openLegacyImport(ui);break;
    case 'collect':if(ui.writable)ui.go('boards',{studentId:id});break;
    case 'photo':if (r)showPhoto(ui,r);break;
    case 'open':
      if (r) {dismiss();showRecord(ui,r);}
      else ui.toast('这条记录已不在当前范围内，请刷新重试。');
      break;
    case 'gates':if (ui.writable && s) {dismiss();editGates(ui,s,week);}break;
    case 'edit':if(ui.writable && r) {dismiss();editRecord(ui,r);}break;
    case 'task':if(s && ui.canFollow(s) && (!r||r.studentId===s.id)) {dismiss();ui.notifyTask(s,r);}break;
  }
}

export function renderLearning(ctx,mount) {
  const root=document.createElement('div'),page=document.createElement('div');
  root.className='ly';page.className='ly-page';
  root.append(page);mount.replaceChildren(root);
  const controller=new AbortController();
  const {state}=ctx;
  const ui={
    ...ctx,root,page,me:state.me,termId:state.term?.id,signal:controller.signal,
    reindex:()=>reindex(ui),
    writable:!ctx.readonly && ['assistant','leader'].includes(state.me.role) && !!state.term && !state.term.archived,
    allowTasks:state.me.role==='lead' && !!state.term && !state.term.archived && !!ctx.notifyTask
  };
  ui.reindex();
  root.addEventListener('click',event=>dispatch(ui,event),{signal:ui.signal});
  views[ctx.view](ui);
  const record=ui.byId.get(ctx.params.recordId);
  if(record && (ctx.view!=='student' || record.studentId===ctx.params.id)) {
    showRecord(ui,record);
    // 通过消息跳入的详情只弹一次，后续实时更新不要抢焦点。
    delete ctx.params.recordId;
  }
  return ()=>{
    controller.abort();
    for(const el of root.querySelectorAll('dialog[open]')) el.close();
    root.remove();
  };
}
