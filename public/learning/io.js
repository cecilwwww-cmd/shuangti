import {asDataURL} from './files.js';
import {isStudentAssistant} from '../class-leads.js';
import {asList, statusOf} from './model.js';

export function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,'0')).join('');
}
function requireEditable(ui, student) {
  if (ui.signal.aborted) throw new Error('已停止本次操作');
  // A photo may finish loading after a live handover. Check the latest
  // assignment and the original epoch before sending the student's data.
  const current=ui.state?.students?ui.state.students.find(s=>s.id===student?.id):student;
  if (!ui.writable || !student?.active || !current?.active || current.epoch!==student.epoch ||
      !isStudentAssistant(ui.state,student,ui.me.id) || !isStudentAssistant(ui.state,current,ui.me.id)) {
    throw new Error('学生不在当前可编辑的名单中，请刷新档案。');
  }
}
function draftPart(v) {
  const part = {};
  for (const key of ['no','answer','reason','response']) {
    if (typeof v[key] === 'string') part[key] = v[key].slice(0,key==='no'?80:3000);
  }
  part.status=statusOf(v);
  if(part.status==='未作答') part.response='无';
  return part;
}

// 只提取授课字段。AI 不能改学生、原图、日期、测评三关或老师身份。
export function draftOf(record, generated = {}) {
  if (!generated || typeof generated !== 'object') throw new Error('没有收到讲评内容，可以手动填写。');
  const x=generated.extra && typeof generated.extra==='object' ? generated.extra : {};
  const extra = {...record.extra};
  for (const key of ['answer','response','reason','hint','questionText','correction','grade']) {
    if (typeof x[key]==='string' && x[key]) extra[key]=x[key].slice(0,key==='grade'?16:3000);
  }
  if (x.status) extra.status=statusOf(x);
  if (x.topics) extra.topics=asList(x.topics).slice(0,15).map(t=>t.slice(0,60));
  if (Array.isArray(x.parts) && x.parts.length) {
    extra.parts=x.parts.filter(p=>p&&typeof p==='object').slice(0,30).map(draftPart);
  }
  const title = typeof generated.title==='string' && generated.title.trim() ? generated.title.trim().slice(0,200) : record.title;
  const body = typeof generated.body==='string' && generated.body.trim() ? generated.body.trim().slice(0,12000) : record.body;
  if (body===record.body && title===record.title && JSON.stringify(extra)===JSON.stringify(record.extra || {})) {
    throw new Error('未识别到新的讲评内容，可手动补充。');
  }
  return {title,body,extra:{...extra,aiDraft:true}};
}

export async function updateRecord(ui, student, record, values) {
  requireEditable(ui,student);
  const {title,body,extra} = values;
  const result = await ui.api('/api/records/'+encodeURIComponent(record.id),{
    termId:ui.termId,epoch:student.epoch,version:record.version,title,body,extra
  },'PATCH');
  return result.record;
}

export async function createRecord(ui, student, values, {file,analyze=false,key=newKey()}={}) {
  requireEditable(ui,student);
  const payload = {...values,termId:ui.termId,studentId:student.id,epoch:student.epoch};
  if (file) payload.image=await asDataURL(file);
  requireEditable(ui,student);
  const result = await ui.api('/api/records',payload,'POST',{'Idempotency-Key':key});
  if (!analyze || !ui.aiEnabled || result.duplicate || ui.signal.aborted) return result;
  // 必须先落库再分析。配置故障、断网和版本冲突均不能丢掉已归档的原图。
  try {
    const generated = await ui.analyze(result.record);
    const draft = draftOf(result.record,generated);
    result.record = await updateRecord(ui,student,result.record,draft);
  } catch (error) {
    result.aiError = error.message || '分析未完成，请在档案内补充讲评。';
  }
  return result;
}
