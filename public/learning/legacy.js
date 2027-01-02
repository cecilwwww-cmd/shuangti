import {imageMime, imageName} from './files.js';
import {createRecord} from './io.js';
import {isStudentAssistant} from '../class-leads.js';
import {fold, gradeOf, namesOf, types} from './model.js';
import {bodyOf, button, chip, dialog, e, formError, select, warning} from './ui.js';

const labels={...types,homework:'课后作业',note:'教学记录'};
const encoder=new TextEncoder();
const object=value=>!!value && typeof value==='object' && !Array.isArray(value);
const course=t=>[t.year+t.season,t.phase,t.subject].filter(Boolean).join(' · ');
const assert=(ok,message)=>{if(!ok)throw new Error(message);};
const count=(items,test)=>items.reduce((n,item)=>n+Number(!!test(item)),0);
const same=(a,b)=>fold(a)===fold(b);
const sourceName=s=>[s.name,s.code,s.grade,s.className].filter(Boolean).join(' · ');

function field(value,max,label,required=false) {
  const text=typeof value==='string'?value.trim():'';
  assert((value==null || typeof value==='string') && (!required || text) &&
    !text.includes('\0') && text.length<=max,label+'无效，请核对迁移包。');
  return text;
}
function relative(path) {
  assert(typeof path==='string' && path.length<=1500 && !/[\\:\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    !path.split('/').some(x=>!x || x==='.' || x==='..'),'附件路径无效，请使用迁移包内的相对路径。');
  return path.normalize('NFC');
}
async function digest(bytes) {
  assert(globalThis.crypto?.subtle,'请通过本机工作台或机构 HTTPS 地址打开，才能校验迁移包。');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    n=>n.toString(16).padStart(2,'0')).join('');
}
function inspect(value,depth=0) {
  assert(depth<16,'记录详情层级超过限制。');
  for(const [key,v] of Object.entries(value)) {
    assert(!['__proto__','prototype','constructor','toString','valueOf'].includes(key),'记录详情包含不支持的字段。');
    if(v && typeof v==='object')inspect(v,depth+1);
  }
}
function recordValues(raw) {
  assert(object(raw) && typeof raw.sourceId==='string' && /^[\w.:-]{1,256}$/.test(raw.sourceId),'缺少有效的来源编号。');
  assert(typeof raw.type==='string' && Object.hasOwn(labels,raw.type),'记录类型无法识别。');
  const date=field(raw.date,10,'日期',true),day=new Date(date);
  assert(/^(19|20|21)\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(+day) && day.toISOString().slice(0,10)===date,'日期无效。');
  assert(raw.extra==null || object(raw.extra),'记录详情格式不正确。');
  const extra={...raw.extra,legacySourceId:raw.sourceId};
  inspect(extra);
  assert(encoder.encode(JSON.stringify(extra)).length<=65536,'记录详情超过 64 KB。');
  const stage=field(raw.stage,60,'环节');
  if(stage==='三关') {
    assert(raw.type==='assessment' && day.getUTCDay()===1,'三关测评须使用当周周一的日期。');
    assert(Array.isArray(extra.gates) && extra.gates.length===7 && extra.gates.every(g=>['','合格','不合格'].includes(g)),'三关测评的七项成绩不完整或格式有误。');
  }
  // 只允许清单描述记录内容。学期、学生、作者、版本和原图均由当前工作台提供。
  return {type:raw.type,date,title:field(raw.title,200,'标题',true),body:field(raw.body,12000,'正文'),
    lesson:field(raw.lesson,60,'讲次'),stage,question:field(raw.question,120,'题号'),extra};
}
async function attachment(raw,files) {
  const path=relative(raw.image),file=files.get(path);
  assert(file && imageName(path),'缺少图片或文件格式不支持。请重新选择完整的迁移包。');
  assert(file.size>=20,'图片不完整。');
  const mime=await imageMime(file);
  if(raw.imageSha256!=null) {
    assert(typeof raw.imageSha256==='string' && /^[0-9a-f]{64}$/i.test(raw.imageSha256) &&
      await digest(await file.arrayBuffer())===raw.imageSha256.toLowerCase(),'图片校验失败，请重新生成迁移包。');
  }
  return file.type===mime?file:file.slice(0,file.size,mime);
}

// FileList 仅来自老师主动选中的目录。不递归寻找其他清单，不拼本机路径，也不请求网络图片。
export async function readLegacyFolder(files,{signal,progress,rosterOnly=false,handoff=false}={}) {
  const entries=new Map();
  let folder;
  for(const file of files) {
    const path=relative(file.webkitRelativePath || file.name);
    const pieces=path.split('/');
    const root=pieces.length>1?pieces[0]:'';
    folder??=root;
    assert(root===folder,'请只选一个迁移包文件夹。');
    const key=root?pieces.slice(1).join('/'):path;
    assert(!entries.has(key),'迁移包中有重名文件，请只选一个迁移包。');
    entries.set(key,file);
  }
  const manifest=entries.get('manifest.json');
  assert(manifest,'找不到 manifest.json。请选择直接包含它和图片的迁移包文件夹。');
  assert(manifest.size<=64*1024*1024,'清单超过 64 MB，请分批生成迁移包。');
  let data;
  try { data=JSON.parse((await manifest.text()).replace(/^\uFEFF/,'')); }
  catch { throw new Error('清单无法读取，请重新生成 UTF-8 格式的 manifest.json。'); }
  assert(data?.format==='shuangti-legacy-v1' && Array.isArray(data.students) && data.students.length,'清单版本不支持或没有学生。');
  const ownerUsername=field(data.ownerUsername,48,'教师账号');
  const ownerName=field(data.ownerName,60,'教师姓名');
  assert(data.privateOnly==null || typeof data.privateOnly==='boolean','私有档案标记无效。');
  const privateOnly=data.privateOnly===true;
  assert(data.institutionalHandoff==null || typeof data.institutionalHandoff==='boolean','交接标记无效。');
  const institutionalHandoff=data.institutionalHandoff===true;
  if(handoff)assert(institutionalHandoff && !privateOnly,'请选择机构交接包。个人迁移包不能用于历史交接。');
  else assert(!institutionalHandoff,'这是机构交接包，请由管理员使用「交接历史记录」。');
  let term;
  if(data.term!=null) {
    const t=data.term;
    assert(object(t) && Number.isInteger(t.year) && t.year>=1900 && t.year<=2199 && ['春','暑','秋','寒'].includes(t.season),'清单学期信息不完整。');
    term={year:t.year,season:t.season,phase:field(t.phase,40,'期次'),subject:field(t.subject,60,'学科')};
  }
  const students=data.students.map((s,i)=>{
    assert(object(s) && Array.isArray(s.records),'第 '+(i+1)+' 位学生缺少记录列表。');
    return {name:field(s.name,60,'第 '+(i+1)+' 位学生的姓名',true),code:field(s.code,60,'学号'),
      className:field(s.className,100,'班级'),grade:field(s.grade,60,'年级'),
      legacyStudentId:field(s.legacyStudentId,128,'旧档案编号'),
      ...(handoff?{targetUsername:field(s.targetUsername,48,'现任老师账号',true)}:{}),records:[]};
  });
  const bundle={ownerUsername,ownerName,privateOnly,institutionalHandoff,term,students};
  // 主控台只取建档字段。授课内容、附件和记录 ID 都留在老师选中的文件夹中。
  if(rosterOnly)return bundle;
  const ids=new Set(),total=data.students.reduce((n,s)=>n+s.records.length,0);
  let done=0;
  for(const [i,s] of data.students.entries()) {
    for(const raw of s.records) {
      signal?.throwIfAborted();
      const item={};
      try {
        item.values=recordValues(raw);
        if(raw.image!=null && raw.image!=='')item.file=await attachment(raw,entries);
        else assert(raw.imageSha256==null,'清单缺少图片路径。');
      } catch(error) {item.error=error.message || '记录或附件无法读取。';}
      if(item.values) {
        const id=item.values.extra.legacySourceId;
        assert(!ids.has(id),'清单含重复的来源编号，请重新生成迁移包。');
        ids.add(id);
      }
      students[i].records.push(item);
      progress?.(++done,total);
    }
  }
  return bundle;
}

function verifyTarget(bundle,state,expected) {
  assert(!bundle.institutionalHandoff,'机构交接包仅限主控台使用。');
  const {me,term}=state;
  assert(me?.active && ['assistant','leader'].includes(me.role) && me.id && me.username,'仅在岗联席老师和组长可导入自己负责的学生。');
  assert(term?.id && !term.archived,'请先切换到开放的学期。');
  assert(!state.compact && Array.isArray(state.students) && Array.isArray(state.records),'学生档案尚未加载完整，请刷新后再试。');
  if(expected) {
    assert(expected.me.id===me.id && expected.me.role===me.role && expected.me.username===me.username &&
      expected.term.id===term.id && course(expected.term)===course(term),'登录账号或课程已变更，请关闭后重新核对。');
  }
  if(bundle.ownerUsername)assert(same(bundle.ownerUsername,me.username),'迁移包指定的教师账号与当前账号不一致，请切换账号。');
  if(bundle.ownerName)assert(bundle.ownerName===me.name,'迁移包指定的教师姓名与当前账号不一致，请核对账号。');
  const t=bundle.term;
  if(bundle.privateOnly) {
    assert(me.role==='leader','这份个人迁移包仅限指定组长使用。');
    assert(t?.subject && term.phase==='正式','个人迁移包只能导入指定课程的正式期次。');
  }
  if(t)assert(t.year===term.year && t.season===term.season && (!t.phase || t.phase===term.phase) &&
    (!t.subject || t.subject===term.subject),'迁移包的课程是「'+course(t)+'」，请切换到对应课程。');
}

function match(source,roster,classes,classId,choice,ambiguous) {
  const none=(reason,missing=false)=>({candidates:[],reason,missing});
  let candidates=roster.filter(s=>namesOf(s).some(n=>same(n,source.name)));
  // 尾号只产生待核候选。老师须核对班级和学号后手动选择。
  const name=fold(source.name);
  const suffix=roster.filter(s=>fold(s.name).startsWith(name) && /^\d{4}$/.test(fold(s.name).slice(name.length)));
  if(!source.code)candidates=[...new Set([...candidates,...suffix])];
  const coded=source.code && roster.find(s=>s.code===source.code.normalize('NFKC'));
  if(!candidates.length && !coded)return none('本人名单中未找到',true);
  if(source.code) {
    if(!coded || !candidates.includes(coded))return none('学号与姓名不一致');
    candidates=[coded];
  }
  const conflict=ambiguous || !!suffix.length || candidates.length>1 || candidates.some(s=>
    (s.nameAmbiguous && same(s.name,source.name)) || s.ambiguousNames?.some(n=>same(n,source.name)));
  if(source.className) {
    candidates=candidates.filter(s=>same(classes.get(s.classId),source.className));
    if(!candidates.length)return none('班级不一致');
  }
  if(gradeOf(source.grade)!=='其他') {
    candidates=candidates.filter(s=>{
      const grade=gradeOf(classes.get(s.classId));
      return grade==='其他' || grade===gradeOf(source.grade);
    });
    if(!candidates.length)return none('年级不一致');
  }
  if(classId)candidates=candidates.filter(s=>s.classId===classId);
  if(!candidates.length)return none('不在当前筛选的班级');
  const manual=candidates.find(s=>s.id===choice);
  if(manual)return {candidates,student:manual,reason:'手动核对'};
  if(choice!==undefined)return {candidates,reason:choice?'名单已变更，请重新核对':'本次跳过'};
  if(conflict && !source.code)return {candidates,reason:suffix.length?'含四位尾号，请核对后选择':'同名，请核对学号后选择'};
  return {candidates,student:candidates[0],reason:source.code?'学号和姓名一致':
    same(candidates[0].name,source.name)?'姓名一致':'别名一致'};
}
const weekKey=(s,v)=>v?.type==='assessment' && v.stage==='三关'?s.id+'|'+v.date:'';
function frequency(values) {
  const map=new Map();
  for(const x of values)if(x)map.set(x,(map.get(x)||0)+1);
  return x=>map.get(x)||0;
}

// 组长的 assignment 名单不能用于迁移。即使旧包里写有 studentId，也只在本人的本期名单中查找。
export function planLegacy(bundle,state,{classId='',choices=new Map()}={}) {
  verifyTarget(bundle,state);
  const {me,term}=state;
  const classes=new Map(state.classes.filter(c=>c.termId===term.id).map(c=>[c.id,c.name]));
  const roster=state.students.filter(s=>s.active && isStudentAssistant(state,s,me.id) && s.termId===term.id && classes.has(s.classId));
  const nameCount=frequency(bundle.students.map(s=>fold(s.name)));
  const groups=bundle.students.map((source,i)=>{
    const result={source,i,items:[]};
    if(bundle.privateOnly) {
      const named=state.classes.filter(c=>c.termId===term.id && same(c.name,source.className));
      const taught=named.some(room=>room.leadId || room.secondaryLeadId);
      if(!source.className || named.length!==1 || taught) {
        return {...result,candidates:[],reason:taught?'班级已安排主讲，禁止导入个人资料':'请先由主控台核对私有班级并建档'};
      }
    }
    const choice=match(source,roster,classes,classId,choices.get(i),nameCount(fold(source.name))>1);
    if(bundle.privateOnly && choice.candidates.some(s=>s.secondaryAssistantId || s.assistantId!==me.id)) {
      return {...result,candidates:[],reason:'学生有共带老师，禁止导入个人资料'};
    }
    return {...result,...choice};
  });
  const uses=frequency(groups.map(g=>g.student?.id));
  for(const g of groups) {
    if(g.student && uses(g.student.id)>1) {
      g.student=undefined;
      g.reason='多份旧档指向同一学生，请只保留一份';
    }
  }
  const known=new Map(),weeks=new Set(),pending=[];
  for(const r of state.records) {
    if(r.termId!==term.id)continue;
    if(r.extra?.legacySourceId)known.set(r.extra.legacySourceId,r.studentId);
    if(r.stage==='三关')weeks.add(weekKey({id:r.studentId},r));
  }
  for(const g of groups)if(g.student)for(const {values,error} of g.source.records) {
    if(!error && !known.has(values.extra.legacySourceId))pending.push(weekKey(g.student,values));
  }
  const weeksInPackage=frequency(pending);
  const items=[];
  for(const group of groups) {
    const {student,source,i}=group;
    for(const record of source.records) {
      const {values,error}=record;
      const item={...record,student,group:i,status:'ready',reason:''};
      const skip=(status,reason)=>Object.assign(item,{status,reason});
      if(error)skip('blocked',error);
      else if(!student)skip('skipped',group.reason);
      else {
        const previous=known.get(values.extra.legacySourceId),week=weekKey(student,values);
        if(previous && previous!==student.id)skip('blocked','同一来源已归入其他档案，请人工核对。');
        else if(previous)skip('duplicate','此来源已导入，保留现有记录。');
        else if(week && (weeks.has(week) || weeksInPackage(week)>1))skip('blocked','本周已有三关测评或清单有冲突，请手动核对。');
      }
      group.items.push(item);
      items.push(item);
    }
  }
  return {groups,items,classes,me:{...me},term:{...term},bundle,classId,choices:new Map(choices)};
}

export function missingRosterCSV(plan) {
  const cell=v=>{
    let s=String(v || '').replace(/[\r\n\t]/g,' ');
    if(/^[\s\uFEFF]*[=+\-@＝＋－＠]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  const rows=[['学生姓名','学号','年级','班级','联席老师','主讲老师']];
  for(const {source:s,missing} of plan.groups) {
    if(missing)rows.push([s.name,s.code,s.grade,s.className,plan.me.username,'']);
  }
  return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}


const statePath=term=>'/api/state?termId='+encodeURIComponent(term.id);
function activeSession(ui,plan) {
  ui.signal.throwIfAborted();
  assert(ui.writable && !ui.readonly && ui.me.id===plan.me.id && ui.me.role===plan.me.role &&
    ui.termId===plan.term.id,'账号、学期或写入权限已更改，请重新进入档案。');
  verifyTarget(plan.bundle,ui.state,plan);
}

// 重新取完整档案再核对。只写老师刚确认过的目标，不因中途新增学生而扩大导入范围。
export async function submitLegacy(ui,plan,{confirmed=false,progress,paused=()=>false}={}) {
  assert(confirmed===true,'请先预览并确认导入范围。');
  activeSession(ui,plan);
  const state=await ui.api(statePath(plan.term));
  activeSession(ui,plan);
  verifyTarget(plan.bundle,state,plan);
  const fresh=planLegacy(plan.bundle,state,plan);
  const queue=[];
  for(const [i,item] of plan.items.entries()) {
    if(item.status!=='ready')continue;
    const next=fresh.items[i];
    assert(item.student.id===next.student?.id && item.student.epoch===next.student.epoch,
      '名单、同名情况或分工有变，请重新核对后再导入。');
    if(next.status==='ready')queue.push(item);
    else Object.assign(item,{status:next.status,reason:next.reason});
  }
  let done=0,notice='';
  progress?.(done,queue.length);
  for(const item of queue) {
    if(paused()){notice='已暂停。重新核对后可继续导入剩余记录。';break;}
    activeSession(ui,plan);
    const {values,student,file}=item;
    const current=ui.state.students.find(s=>s.id===student.id);
    assert(current?.active && isStudentAssistant(ui.state,current,plan.me.id) && current.epoch===student.epoch,
      '学生分工有变，已停止后续导入，请刷新后重新核对。');
    if(plan.bundle.privateOnly) {
      const room=ui.state.classes.find(c=>c.id===student.classId && c.termId===plan.term.id);
      assert(current.assistantId===plan.me.id && !current.secondaryAssistantId,'学生出现共带分工，已停止导入个人资料。');
      assert(room && !room.leadId && !room.secondaryLeadId,'班级已安排主讲或已变化，已停止导入个人资料。');
    }
    try {
      // 请求键只含摘要。一天内断线重试由服务端兜底，之后通过 extra 中的稳定来源编号查重。
      const identity=[plan.term.id,student.id,student.epoch,values.extra.legacySourceId];
      const key='legacy.'+await digest(encoder.encode(JSON.stringify(identity)));
      activeSession(ui,plan);
      const {record,duplicate}=await createRecord(ui,student,values,{key,file});
      assert(record?.studentId===student.id && record.termId===plan.term.id,'保存结果暂时无法确认。');
      item.status=duplicate?'duplicate':'saved';
      item.reason=duplicate?'同一张图片已归档，保留现有讲评。':'';
    } catch(error) {
      ui.signal.throwIfAborted();
      item.status='failed';
      item.reason=error.message || '暂时无法确认保存结果。';
      if(![400,413,422].includes(error.status)) {
        notice=item.reason+' 已停在这一条。重新核对会先查重，再继续。';
      }
    }
    progress?.(++done,queue.length);
    if(notice)break;
  }
  return notice;
}

const stats=items=>{
  const result={ready:0,saved:0,duplicate:0,blocked:0,failed:0,skipped:0};
  for(const item of items)result[item.status]++;
  return result;
};
const resultLabels={ready:'待导入',saved:'已写入',duplicate:'已存在',blocked:'需核对',failed:'未确认',skipped:'已跳过'};
function badges(items) {
  const counts=stats(items);
  return Object.entries(counts).filter(([,n])=>n).map(([key,n])=>
    chip(resultLabels[key]+' '+n,({ready:'blue',saved:'ok',blocked:'amber',failed:'bad'})[key])).join('');
}
function downloadRoster(plan) {
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([missingRosterCSV(plan)],{type:'text/csv;charset=utf-8'}));
  link.href=url;
  link.download='未匹配学生建档表.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function studentRows(plan,done) {
  return plan.groups.map(({source:s,i,items,student,candidates,reason})=>{
    const label=c=>[c.name,c.code,plan.classes.get(c.classId)].filter(Boolean).join(' · ');
    const picker=!done && candidates.length?
      select('legacy-'+i,[['',student?'本次跳过':'暂不导入'],...candidates.map(c=>[c.id,label(c)])],
        student?.id || '',s.name+' 对应的本期档案',`data-match="${i}"`):
      e(student?label(student):'未选择档案');
    return `<div class="legacy-row">
      <div><strong>${e(sourceName(s))}</strong><div class="ly-row">${badges(items)}</div></div>
      <div>${picker}<small>${e(reason)}</small></div>
      <button class="ly-link" type="button" data-preview="${i}" aria-label="查看${e(s.name)}的 ${items.length} 条记录">查看 ${items.length} 条</button>
    </div>`;
  }).join('');
}
function destination(ui,target,classId) {
  const {me,term}=target;
  const name=classId?ui.state.classes.find(c=>c.id===classId)?.name:'我负责的全部班级';
  return `<div class="legacy-dest"><small>导入到${ui.config?.demo?'演示环境':''}</small>
    <strong>${e(me.name)}（${e(me.username)}） · ${me.role==='leader'?'组长':'联席老师'}</strong>
    <span>${e(course(term))} · ${e(name)}</span></div>`;
}
function listSummary(items) {
  const amounts=new Map(),students=new Set();
  let photos=0,bytes=0;
  for(const {status,student,values,file} of items)if(status==='ready') {
    students.add(student.id);
    const label=values.type==='note' && values.stage?values.stage:labels[values.type];
    amounts.set(label,(amounts.get(label)||0)+1);
    if(file){photos++;bytes+=file.size;}
  }
  const kinds=Array.from(amounts,([label,n])=>e(label)+' '+n+' 条').join('、');
  return `<div class="legacy-summary">
    <strong>${students.size} 位学生 · ${stats(items).ready} 条记录</strong>
    ${photos?`<span>含 ${photos} 张图，约 ${(bytes/1048576).toFixed(1)} MB</span>`:''}
    <p>${kinds}</p></div>`;
}


export function openLegacyImport(ui) {
  const classId=ui.classId || ui.params?.group || '';
  const target={me:{...ui.me},term:{...ui.state.term},bundle:{}};
  try {activeSession(ui,target);}
  catch(error){ui.toast(error.message);return;}
  const panel=dialog(ui,'导入旧档案',`<div class="ly-editor">
    <div class="ly-modal-body">${destination(ui,target,classId)}
      <input type="file" hidden webkitdirectory multiple data-legacy-folder aria-label="旧档案迁移包文件夹">
      <div data-step class="ly-stack"></div>
      ${warning}
    </div><div class="ly-modal-foot"></div></div>`,{wide:true,editing:true});
  panel.classList.add('ly-legacy');
  const find=selector=>panel.querySelector(selector);
  const folder=find('[data-legacy-folder]'),body=find('[data-step]'),footer=find('.ly-modal-foot');
  const close=find('[data-la="close"]');
  const controller=new AbortController(),signal=AbortSignal.any([ui.signal,controller.signal]);
  const choices=new Map(),urls=[];
  const action=(name,title,primary=false)=>button(ui,'legacy-'+name,title,'',primary?'btn primary':'btn');
  const release=()=>{for(const url of urls)URL.revokeObjectURL(url);urls.length=0;};
  let bundle,state,plan,writing=false,pause=false,attempted=false,done=false,notice='',offset=0;
  const open=()=>panel.open && !signal.aborted;
  panel.addEventListener('close',()=>{
    controller.abort();
    release();
    if(attempted && !ui.signal.aborted)ui.refresh().catch(()=>ui.toast('导入结果已保留，请刷新查看档案。'));
  },{once:true});
  panel.addEventListener('cancel',event=>{if(writing)event.preventDefault();});

  function step(html,actions='',scroll=0) {
    formError(panel,'');
    body.innerHTML=html;
    footer.innerHTML=actions;
    footer.hidden=!actions;
    panel.scrollTop=scroll;
  }
  function pick() {
    step(`<section class="legacy-pick">
        <h3>选择本机的迁移包文件夹</h3>
        <p>请选择直接包含 manifest.json 和图片的文件夹。先在本机核对，确认后才会写入学生档案。</p>
        ${button(ui,'legacy-pick','选择迁移包文件夹','folder-open','btn primary')}
      </section>
      <small>请保留原始笔记与图片，迁移包仅供本人使用。不要把整个 Obsidian 笔记库或迁移包发给别人。</small>`);
  }
  function meter(label,actions='') {
    step(`<div class="legacy-meter">
      <h3>${e(label)}</h3><progress aria-label="${e(label)}"></progress>
      <small role="status"></small></div>`,actions);
    const bar=find('progress'),text=find('[role="status"]');
    return (n,total)=>{
      if(!open() || (!actions && n%20 && n!==total))return;
      bar.max=total || 1;
      bar.value=n;
      text.textContent=n+' / '+total+' 条';
    };
  }
  function summary(scroll=0) {
    release();
    const counts=stats(plan.items),missing=count(plan.groups,g=>g.missing);
    const matched=count(plan.groups,g=>!!g.student);
    const title=done?(counts.ready || counts.failed?'还有记录未完成':'本次导入结果'):'核对学生和记录';
    step(`<div class="ly-row ly-spread"><h3>${title}</h3>
        <small>已匹配 ${matched} / ${plan.groups.length} 位学生</small></div>
      <div class="ly-row" data-legacy-counts>${badges(plan.items)}</div>
      ${notice?`<div role="status" class="ly-warning">${e(notice)}</div>`:''}
      ${missing?`<aside class="legacy-help">
        <strong>本人名单里找不到 ${missing} 位学生</strong>
        <p>请先核对学期与分工。可导出仅含名单的建档表，交给管理员在主控台核对班级、批量建档并分给你，再重新核对。</p>
        ${action('csv','导出未匹配学生建档表')}</aside>`:''}
      ${done?'<p>已写入的记录会保留。重新核对或再次选择同一份迁移包，都会先跳过已导入的记录。</p>':
        '<p>同名请核对学号后手动选择。可以跳过整位学生，或点“查看”核对内容。只有标为“待导入”的记录会写入。</p>'}
      <section class="legacy-rows">${studentRows(plan,done)}</section>`,
      action('pick','换文件夹')+action('refresh',done && (counts.failed || counts.ready)?'重新核对并重试':'重新核对名单')+
      (done?button(ui,'close','完成','','btn primary'):counts.ready?action('review','下一步 · 确认 '+counts.ready+' 条',true):''),scroll);
  }
  function preview(group,page=0) {
    release();
    const size=15,items=group.items.slice(page*size,(page+1)*size);
    const rows=items.map(item=>{
      const {values:v,file}=item;
      let image='';
      if(file) {
        const url=URL.createObjectURL(file);
        urls.push(url);
        image=`<img loading="lazy" alt="旧档案原图" src="${e(url)}">`;
      }
      const fields=[v?.date,labels[v?.type],v?.stage,v?.title].filter(Boolean);
      return `<article>${badges([item])} ${e([...new Set(fields)].join(' · '))}
        ${item.reason?`<small>${e(item.reason)}</small>`:''}
        ${image}${v?bodyOf(v):''}</article>`;
    }).join('');
    step(`<h3>${e(sourceName(group.source))} · ${group.items.length} 条</h3>
      <div class="legacy-records">${rows || '这位学生没有记录。'}</div>`,
      (page?button(ui,'legacy-page','上一页','','btn',{group:group.i,page:page-1}):'')+
      ((page+1)*size<group.items.length?button(ui,'legacy-page','下一页','','btn',{group:group.i,page:page+1}):'')+
      action('back','返回名单',true));
  }
  function review() {
    const manual=[];
    if(!bundle.ownerUsername && !bundle.ownerName)manual.push('教师账号');
    if(!bundle.term)manual.push('课程');
    else if(!bundle.term.phase && target.term.phase)manual.push('期次');
    step(`<h3>确认导入范围</h3>${listSummary(plan.items)}
      ${manual.length?`<p class="legacy-help">迁移包未指定${manual.join('、')}，请仔细核对上方的导入目标。</p>`:''}
      <p>${bundle.privateOnly?'本次只导入无主讲的私有班级。管理员可查看，今后如分配主讲或转交学生，新老师也可能看到这些资料。':'导入后，本班主讲、管理员和接手学生的老师可按权限查看。'}已有记录会保留。</p>
      <label class="legacy-confirm"><input type="checkbox" data-consent>
        <span>我已核对账号、课程、学生和资料，确认可以写入这些记录。</span></label>`,
      action('back','返回核对')+action('write','确认导入',true));
    find('[data-la="legacy-write"]').disabled=true;
  }
  async function load(files) {
    const progress=meter(files?'正在本机校验清单和图片…':'正在核对名单和已导入记录…');
    try {
      const latest=await ui.api(statePath(target.term));
      if(!open())return;
      verifyTarget({},latest,target);
      const pack=files?await readLegacyFolder(files,{signal,progress}):bundle;
      if(!open())return;
      if(files)choices.clear();
      const next=planLegacy(pack,latest,{classId,choices});
      state=latest;bundle=pack;plan=next;
      done=false;notice='';
      summary();
    } catch(error) {
      if(!open())return;
      if(!files && plan)summary();
      else pick();
      formError(panel,error.message);
    }
  }
  async function submit() {
    if(writing || !find('[data-consent]')?.checked)return;
    pause=false;writing=true;attempted=true;close.disabled=true;
    const progress=meter('正在写入学生档案，请保持页面打开',action('pause','暂停'));
    try {
      notice=await submitLegacy({...ui,signal},plan,{confirmed:true,progress,paused:()=>pause});
    } catch(error) {notice=error.message;}
    finally {writing=false;close.disabled=false;}
    if(!open())return;
    done=true;
    summary();
  }
  panel.onchange=event=>{
    const el=event.target;
    if(el===folder) {
      const files=Array.from(folder.files);
      folder.value='';
      if(files.length)load(files);
    } else if(el.hasAttribute('data-match')) {
      choices.set(Number(el.dataset.match),el.value);
      plan=planLegacy(bundle,state,{classId,choices});
      summary(panel.scrollTop);
      find('[data-match="'+el.dataset.match+'"]').focus({preventScroll:true});
    } else if(el.hasAttribute('data-consent'))find('[data-la="legacy-write"]').disabled=!el.checked;
  };
  panel.onclick=event=>{
    const el=event.target.closest('button');
    if(!el)return;
    const {la,preview:index,group,page}=el.dataset;
    if(index!=null){offset=panel.scrollTop;preview(plan.groups[Number(index)]);return;}
    switch(la) {
      case 'legacy-pick':folder.click();break;
      case 'legacy-csv':downloadRoster(plan);break;
      case 'legacy-refresh':load();break;
      case 'legacy-back':summary(offset);break;
      case 'legacy-page':preview(plan.groups[Number(group)],Number(page));break;
      case 'legacy-review':offset=panel.scrollTop;review();break;
      case 'legacy-write':submit();break;
      case 'legacy-pause':pause=true;el.disabled=true;el.textContent='正在暂停…';break;
    }
  };
  pick();
  return panel;
}
