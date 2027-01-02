import {inferFollow} from '../follow.js';

// Keep identifiers separate from nicknames, row numbers and class-level duties.
const columns = [
  ['name','学生姓名','学生 学员 学生名字 学生名 学员姓名 姓名 学员名 学生名称 孩子姓名 同学姓名 姓名学生 学生真实姓名 student studentname name'],
  ['code','学号','学生学号 学员学号 学生编号 学员编号 学籍号 学员号 学生号 学生编码 学员编码 学生id 学员id 编号 studentid code'],
  ['aliases','别名','学生别名 学生昵称 昵称 课堂昵称 上课昵称 classin昵称 classin姓名 classin名称 classin名 aliases'],
  ['className','班级','班级名称 班名 所在班级 班级名 当前班级 上课班级 课程名称 班级全称 层级班型+年级+时间 班级层级班型+年级+时间 class classname'],
  ['grade','年级','所在年级 就读年级 学生年级 学员年级 上课年级 课程年级 年级名称 grade'],
  ['level','班型','层级班型 班型层级 班型名称 班级类型 班型类别 课程班型 课程类型 班别 班类 level'],
  ['tier','层级','班级层级 班级层次 层次 班级难度 难度层级 课程层级'],
  ['time','上课时间','时间 时段 上课时段 开课时间 上课日期 班级时间 班级时段 排课时间 课次 课次时间 time'],
  ['lead','主讲老师','主讲 主讲教师 主讲人 主讲姓名 主讲老师姓名 主讲教师姓名 授课老师 授课教师 主讲全部 主讲老师全部 lead'],
  ['leadUsername','主讲账号','主讲老师账号 主讲教师账号 主讲登录账号 主讲老师登录账号 主讲帐号'],
  ['assistant','联席老师','联席 联席全部 联席老师全部 联席姓名 联席老师姓名 联席教师 联席教师姓名 原联席 原联席老师 负责联席 负责联席老师 学生联席 所属联席 负责老师 负责教师 助教 助教老师 答疑老师 答疑联席 assistant'],
  ['assistantUsername','联席账号','联席老师账号 联席教师账号 联席登录账号 联席老师登录账号 联席帐号 负责老师账号 助教账号 答疑老师账号'],
  ['follow','跟课','跟课联席 跟课老师 跟课教师 跟课人员 跟课人 跟课联席老师 跟课名单 正式跟课 是否跟课 是否正式跟课 跟课状态 跟课情况 跟课类型 跟课或答疑 跟课答疑 分工类型 服务类型'],
  ['primary','是否主联席','是否为主联席 是否排课主联席'],
  ['schedule','主联席（排课）','排课主联席 主联席排课'],
];
export const ROSTER_FIELDS = columns.map(([key,label])=>[key,label]);

const clean = value => String(value ?? '').trim();
const norm = value => clean(value).normalize('NFKC').toLowerCase();
const compact = value => norm(value).replace(/[\s\u200b\ufeff]+/g,'');
const heading = value => compact(value)
  .replace(/\((?:必填|选填|可选|非必填|如有|允许为空|可空|必选|是\/否|是或否|可多选|多个用[、,]分隔)\)/g,'')
  .replace(/[*★#.:()【】\[\]_/\\\-、，,]+/g,'');
const headerNames = new Map();
for(const [key,label,other] of columns) {
  for(const title of [label,...other.split(' ')])headerNames.set(heading(title),key);
}

const classPart = value => compact(value).replace(/[·•]/g,'');
const classFields = ['grade','tier','level','className','time'];
const knownClass = m => m.className >= 0 || [m.tier,m.level,m.grade,m.time].filter(x=>x>=0).length>=2;
const hasAssistant = m => m.assistant >= 0 || m.assistantUsername >= 0;
const mappingScore = m => (m.name>=0 ? 12 : 0) + (knownClass(m) ? 6 : 0) +
  (hasAssistant(m) ? 5 : 0) + (m.lead>=0 || m.leadUsername>=0 ? 2 : 0) +
  Object.values(m).filter(x=>x>=0).length;

function headerMapping(rows,i) {
  const mapping = Object.fromEntries(ROSTER_FIELDS.map(([key])=>[key,-1]));
  const seen = new Map(), row=rows[i] || [], prev=rows[i-1] || [];
  const nested = row.some(v=>/^(?:姓名|学号|账号|登录账号)$/.test(heading(v))) &&
    prev.filter(v=>/^(?:学生|学员|联席|主讲|联席老师|主讲老师)$/.test(heading(v))).length>=2;
  row.forEach((title,j)=>{
    const label=heading(title);
    let key=headerNames.get(label);
    if(nested && /^(?:姓名|学号|账号|登录账号)$/.test(label))
      key=headerNames.get(heading(prev[j])+label) || key;
    if(!key)return;
    const priority = /^(?:姓名|编号|课程名称|答疑老师|助教|助教老师|时间|课次)$/.test(label) ? 0 :
      /^原联席/.test(label) ? 2 : 1;
    const prior=seen.get(key) ?? -1;
    if(priority<prior)return;
    // When two equally plausible columns exist, require a manual selection.
    mapping[key]=priority===prior ? -1 : j;
    seen.set(key,priority);
  });
  return mapping;
}

export function inspectSheet(rows,header) {
  if(header!=null && header!=='' && Number.isInteger(Number(header))){
    const index=Number(header);
    return {header:index,mapping:headerMapping(rows,index)};
  }
  let best=0,score=-1;
  for(let i=0;i<Math.min(rows.length,80);i++){
    const weight=mappingScore(headerMapping(rows,i));
    if(weight>score){best=i;score=weight;}
  }
  return {header:best,mapping:headerMapping(rows,best)};
}

export function detectSheets(sheets) {
  let score=-Infinity, chosen=-1;
  const configs=sheets.map(({name,rows},index)=>{
    const {header,mapping}=inspectSheet(rows);
    const title=compact(name);
    // Workbooks often contain several views of the very same pupils.
    const weight=mappingScore(mapping) + (/学生明细|学员明细|学生总表|学生名单|总名单/.test(title)?12:0)
      - (/未计入|不计入|示例|样例|模板|统计|退班|人次|汇总|说明/.test(title)?30:0)
      - (mapping.primary>=0?2:0);
    if(rows.length>header+1 && weight>score){score=weight;chosen=index;}
    return {name,header,mapping,enabled:false};
  });
  // The 26Q workbook includes other, seemingly valid rosters with one row
  // per teacher or uncounted student. Never substitute them for its detail tab.
  const detail=sheets.findIndex(s=>compact(s.name)==='学生明细');
  if(detail>=0)chosen=detail;
  if(chosen<0 && configs.length)chosen=0;
  if(chosen>=0)configs[chosen].enabled=true;
  return configs;
}

function includesPart(label,part) {
  // The "1" in a course number such as 20271 is not a grade or a tier.
  return /^[a-z0-9]+$/.test(part) ? label.split(/[^a-z0-9]+/).includes(part) : label.includes(part);
}
function classLabel(values) {
  // A coded course already identifies the grade, subject, level and slot.
  // Keep its original spelling; the timetable is used for matching only.
  if(/^20\d{2}[a-z]-wl-(?:【[^】]+】|\[[^\]]+\]|\([^)]+\))*(?:新?[初高][一二三123]|[七八九]年级).+/.test(compact(values.className)))
    return values.className;
  const parts=[];
  for(const key of classFields) {
    const value=values[key], k=classPart(value);
    if(!k || parts.some(p=>includesPart(classPart(p),k)))continue;
    // Prefer a complete source label over its repeated prefixes.
    if(key!=='time')for(let i=parts.length-1;i>=0;i--)
      if(includesPart(k,classPart(parts[i])))parts.splice(i,1);
    parts.push(value);
  }
  return parts.join(' ');
}
function sheetClass(sheet,header) {
  for(const row of sheet.rows.slice(0,Math.max(0,header))) {
    const found=row.map(clean).find(v=>/^班级(?:名称)?\s*[:：]\s*\S+/.test(v));
    if(found)return found.replace(/^班级(?:名称)?\s*[:：]\s*/,'');
  }
  const label=clean(sheet.name);
  return /^(?:新?[初高][一二三123]|[七八九]年级).{1,60}班$/.test(label)?label:'';
}
const listValues = value => clean(value).split(/[,，、;；|/\r\n]+/).map(clean).filter(Boolean);
const splitList = value => [...new Set(listValues(value))];
const valid = (s,n=60) => !!s && s.length<=n && !/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(s);
const loginOk = v => /^[a-z0-9_.@-]{2,48}$/.test(v);
const formulaError = v => /^(?:#(?:REF!|N\/A|VALUE!|NAME\?|DIV\/0!|NULL!|NUM!|SPILL!)|=)/i.test(v);
const placeholder = v => /^(?:[-—–_/]+|暂无|无|无学号|待填|待补|待定|未填|未填写|待分配|暂未分配|未分配|待安排|暂缺|空白|n\/a)$/i.test(compact(v));
const scheduleKey = v => JSON.stringify(classFields.map(k=>classPart(k==='time'?v.period:v[k])));
const asKey = (tag,...strings) => tag + strings.map(s=>'-'+Array.from(s,x=>x.codePointAt(0).toString(36)).join('.')).join('');
// An import identifier, never an authentication secret. Check every collision
// against names, classes and owners, including inactive and same-batch records.
function stamp(input) {
  let h=2166136261,g=5381;
  for(let i=0;i<input.length;i++){
    h=Math.imul(h^input.charCodeAt(i),16777619);
    g=Math.imul(g,33)^input.charCodeAt(i);
  }
  return [h,g].map(n=>(n>>>0).toString(36).padStart(7,'0')).join('');
}
function groupBy(list,fn) {
  const index=new Map();
  for(const item of list) {
    const k=fn(item);
    if(!index.has(k))index.set(k,[]);
    index.get(k).push(item);
  }
  return index;
}
function readCells(row,mapping,headers) {
  const values=Object.fromEntries(ROSTER_FIELDS.map(([key])=>[key,clean(row?.[mapping[key]])]));
  for(const key of [...classFields,'code','aliases','assistant','assistantUsername','lead','leadUsername'])
    if(placeholder(values[key]))values[key]='';
  values.period=values.time;
  if(heading(headers[mapping.time])==='课次' &&
    !/(?:(?:周|星期|礼拜)[一二三四五六七日天末1-7]|[0-2]?\d:\d\d|上午|下午|晚上|早上|点钟)/.test(compact(values.time)))
    values.time='';
  return values;
}
function parseKind(value) {
  const key=compact(value).replace(/[()【】,、]/g,'');
  if(/^(?:是|有|跟课|正式|正式跟课|正常跟课|跟班|是跟课|是正式跟课|√|✓|✔|1|y|yes|true)$/.test(key))return 'follow';
  if(/^(?:否|无|否仅答疑|不跟课仅答疑|仅答疑不跟课|只答疑|仅答疑|单答疑|答疑|答疑老师|×|✗|✘|0|n|no|false)$/.test(key))return 'qa';
  if(/^(?:不跟课|未跟课|不跟|待核|待确认|待定|待核对|不确定|\?)$/.test(key))return 'review';
  return '';
}


// The class schedule is the only secondary source. Never infer ownership
// from other teacher-specific views, totals or excluded records.
function schedulingHints(sheets,configs) {
  const byClass=new Map();
  sheets.forEach((sheet,index)=>{
    if(compact(sheet.name)!=='班级汇总')return;
    const {header,mapping:m}=configs[index] || {};
    if(!m || !(m.className>=0 && (m.schedule>=0 || m.lead>=0)))return;
    for(let i=header+1;i<sheet.rows.length;i++){
      const v=readCells(sheet.rows[i],m,sheet.rows[header]||[]);
      if(!v.className)continue;
      const key=scheduleKey(v);
      if(!byClass.has(key))byClass.set(key,[]);
      byClass.get(key).push({lead:v.lead,leadUsername:v.leadUsername,schedule:v.schedule});
    }
  });
  return byClass;
}

function staffDirectory(state,options) {
  const users=state.users || [], teachers=[], known=new Map(), resolved=new Map();
  const byName=groupBy(users,u=>compact(u.name));
  const byAccount=new Map(users.map(u=>[norm(u.username),u]));
  const used=new Map(), byId=new Map(users.map(u=>[u.id,u]));
  const accepts=(role,user)=>user?.role===role || (role==='assistant' && user?.role==='leader');
  const get=(role,label,login='')=>{
    const name=clean(label || login), username=norm(login);
    const key=asKey(role,norm(name),username);
    if(known.has(key))return known.get(key);
    const selection=options.teacherIds?.[key], entered=options.usernames?.[key];
    const teacher={key,id:'',name,username:'',role,create:false,error:''};
    const fail=message=>{teacher.error=message;};
    // One person may teach in one account and assist in another. Same-role
    // namesakes still require an explicit account; a login never changes role.
    const names=byName.get(compact(name)) || [];
    const matches=[...new Set([...names.filter(u=>accepts(role,u) || u.role==='admin'),
      byAccount.get(norm(name))].filter(Boolean))];
    let chosen;
    if(selection){
      chosen=byId.get(selection);
      if(!chosen)fail('所选账号已失效，请重新选择');
    }else if(username){
      chosen=byAccount.get(username);
      if(chosen && label && ![chosen.name,chosen.username].some(x=>compact(x)===compact(label)))
        fail('姓名与登录账号不一致，请指定正确账号');
      else if(!chosen && matches.length)fail('已有同名老师，登录账号不一致，请核对');
    }else if(matches.length>1)fail('有重名或同名账号，请指定已有账号');
    else if(matches.length)chosen=matches[0];
    if(!valid(name) || formulaError(name) || placeholder(name))fail('姓名有误或超过 60 个字符');
    if(chosen && !teacher.error){
      if(!accepts(role,chosen))fail('账号身份不符，请核对主讲或联席');
      else if(!chosen.active)fail('账号已停用，请先确认分工');
      else if(resolved.has(chosen.id)){
        const prior=resolved.get(chosen.id);
        known.set(key,prior);
        return prior;
      }else {
        Object.assign(teacher,{id:chosen.id,username:chosen.username,role:chosen.role});
        resolved.set(chosen.id,teacher);
      }
    }else if(!teacher.error){
      teacher.create=true;
      teacher.namedAccount=!!username || !!norm(entered);
      teacher.username=norm(entered ?? (username || (role==='lead'?'lead.':'ta.')+stamp(compact(name))));
      if(!loginOk(teacher.username))fail('账号限 2–48 位字母、数字或 . _ @ -');
      else if(byAccount.has(teacher.username))fail('登录账号已被占用');
      else if(names.length && !teacher.namedAccount)fail('已有其他身份，请为本身份单独指定登录账号');
      else if(used.has(teacher.username)){
        const previous=used.get(teacher.username);
        fail('名单里有多位老师使用同一账号');
        previous.error=teacher.error;
      }else used.set(teacher.username,teacher);
    }
    teachers.push(teacher);
    known.set(key,teacher);
    return teacher;
  };
  function choices(role,field,account,errors) {
    // Keep positional pairs: two teachers can have the same display name.
    const names=listValues(field), accounts=listValues(account);
    if(names.length && accounts.length && names.length!==accounts.length){
      errors.add((role==='lead'?'主讲':'联席')+'姓名与账号数量不一致');
      return [];
    }
    const list=(names.length?names:accounts).map((name,i)=>get(role,names.length?name:'',accounts[i]));
    const distinct=[...new Set(list)];
    if(distinct.length!==list.length)
      errors.add((role==='lead'?'主讲':'联席')+'名单中多项指向同一账号，请核对是否重复');
    return distinct;
  }
  function existing(id) {
    if(resolved.has(id))return resolved.get(id);
    const u=byId.get(id);
    if(!u || u.role==='admin')return null;
    const teacher={key:asKey('existing',id),id,name:u.name,username:u.username,role:u.role,create:false,error:'',existingOnly:true};
    teachers.push(teacher);
    resolved.set(id,teacher);
    return teacher;
  }
  return {teachers,choices,existing};
}

function extract(sheets,configs,options,errors,warnings) {
  const entries=[], classOptions=new Map(), selected=options.classKeys && new Set(options.classKeys);
  if(!configs.some(c=>c.enabled))errors.push('请至少选择一张名单表。');
  for(const [index,sheet] of sheets.entries()){
    const config=configs[index];
    if(!config?.enabled)continue;
    const {header,mapping:m}=config;
    const issue=message=>errors.push(sheet.name+'，'+message+'。');
    if(!Number.isInteger(header) || header < -1 || header>=sheet.rows.length){
      issue('请选择表头所在行');continue;
    }
    const headers=sheet.rows[header] || [], fallback=sheetClass(sheet,header);
    const indexes=ROSTER_FIELDS.map(([key])=>m[key]).filter(x=>x!=null && x!=='' && x>=0).map(Number);
    if(indexes.length!==new Set(indexes).size){
      issue('同一列被用于多个字段，请检查列对应关系');continue;
    }
    const missing=[];
    if(!(m.name>=0))missing.push('学生姓名');
    if(!hasAssistant(m))missing.push('联席老师或联席账号');
    if(!knownClass(m) && !fallback)missing.push('班级或年级、班型、时段组合');
    if(missing.length){
      issue('请指定'+missing.join('、')+'列');continue;
    }
    const titles=headers.map(v=>headerNames.get(heading(v)));
    const repeated=ROSTER_FIELDS.filter(([key])=>m[key]<0 && titles.filter(t=>t===key).length>1);
    if(repeated.length)warnings.push(sheet.name+' 有多列「'+repeated.map(([,label])=>label).join('、')+
      '」，暂未使用，请核对列对应关系。');
    if(!knownClass(m) && fallback)warnings.push(sheet.name+'，使用表名或标题中的班级「'+fallback+'」。');
    for(let i=header+1;i<sheet.rows.length;i++){
      const row=sheet.rows[i] || [], v=readCells(row,m,headers);
      const first=clean(row.find(value=>clean(value)));
      if(!first || !Object.values(v).some(Boolean))continue;
      if(/^(?:总计|合计|小计|汇总|说明|备注|制表人|人数统计|共\d+人)(?:$|[：:\s（(，,]|共?\d+人$)/.test(first) ||
         /^(?:小计|合计|总计)(?:$|[:：]\d+人?$)/.test(v.name))continue;
      if(heading(v.name)===heading(headers[m.name]) && (m.assistant>=0 && heading(v.assistant)===heading(headers[m.assistant]) ||
         m.className>=0 && heading(v.className)===heading(headers[m.className])))continue;
      const problems=new Set();
      if(!v.className && !knownClass(m))v.className=fallback;
      const label=classLabel(v);
      if(!v.className && [v.grade,v.tier,v.level,v.time].filter(Boolean).length<2)
        problems.add('缺少班级，请补齐班名或年级、班型、时间');
      if(!valid(label,100) || classFields.some(k=>formulaError(v[k])))problems.add('班级名称有误或超过 100 个字符');
      const classKey=asKey('class',classPart(label));
      if(!classOptions.has(classKey))classOptions.set(classKey,{key:classKey,name:label || '未填班级'});
      if(selected && !selected.has(classKey))continue;
      if(!valid(v.name) || formulaError(v.name) || placeholder(v.name))problems.add('请核对学生姓名，最多 60 个字符');
      const code=v.code.normalize('NFKC') || 'ST-'+stamp(JSON.stringify([classPart(label),compact(v.name)])).toUpperCase();
      if(!valid(code) || formulaError(code))problems.add('学号无效或超过 60 个字符');
      const aliases=splitList(v.aliases);
      if(aliases.length>30 || aliases.some(a=>!valid(a) || formulaError(a)))problems.add('别名最多 30 个，每个不超过 60 个字符');
      entries.push({
        key:'s'+index+'r'+(i+1),sheet:sheet.name,line:i+1,name:v.name,code,generated:!v.code,aliases,
        classKey,className:label,assistant:v.assistant || v.assistantUsername,lead:v.lead || v.leadUsername,
        status:'new',message:'',problems,v
      });
    }
  }
  if(!entries.length && !errors.length)errors.push('没有可预览的学生，请检查所选班级、表头和名单。');
  return {entries,classOptions:[...classOptions.values()]};
}


const choice=({key,name,username})=>({key,name,username});
const notes=(row,reason)=>{row.status='skip';row.message=reason;};
const teacherProblem=(t,label)=>label+'「'+t.name+'」'+t.error;
const selectTeacher=(list,key)=>list.length===1 ? list[0] : list.find(t=>t.key===key);

function prepareAssistants(row,assistants,current,priorByCode,options,handovers,multiAssistant,warnings) {
  if(!assistants.length)row.problems.add('缺少负责联席');
  row.assistantChoices=assistants.map(choice);
  row.sharedExisting=false;
  row.secondaryAssistantKey='';
  const found=priorByCode.get(norm(row.code)) || [];
  const old=found.length===1 && found[0];
  if(assistants.length>1){
    const id=row.classKey+'_'+assistants.map(t=>t.key).sort().join('_');
    row.handoverKey=id;
    if(!handovers.has(id))handovers.set(id,{key:id,classKey:row.classKey,className:current?.name || row.className,
      count:0,existingCount:0,choices:row.assistantChoices});
    const item=handovers.get(id);
    item.count++;
    if(assistants.length===2 && old?.active && old.classId===current?.id && compact(old.name)===compact(row.name) &&
       old.assistantId && old.secondaryAssistantId && old.assistantId!==old.secondaryAssistantId &&
       [old.assistantId,old.secondaryAssistantId].every(id=>assistants.some(t=>t.id===id))){
      row.sharedExisting=true;
      item.existingCount++;
    }
  }
  // A personal decision overrides a group. Never use "share all" to undo
  // a handover, including when the two names were listed in reverse order.
  const single=options.assistantKeys?.[row.key], batch=options.handoverKeys?.[row.handoverKey];
  const individual=options.sharedRows?.[row.key];
  const shared=options.sharedAssistants===true ? assistants.length===2 :
    options.sharedAssistants?.[row.handoverKey]===true;
  const wantsBoth=!single && (individual===true || (!batch && (row.sharedExisting || shared && individual!==false)));
  if(wantsBoth && !multiAssistant)row.problems.add('两位联席共带需要升级机构服务后再导入');
  else if(wantsBoth && assistants.length!==2)row.problems.add('共带需要确认两位不同的联席，请重新核对');
  else if(wantsBoth){
    [row.owner,row.coOwner]=row.sharedExisting ?
      [old.assistantId,old.secondaryAssistantId].map(id=>assistants.find(t=>t.id===id)) : assistants;
  }else{
    row.owner=selectTeacher(assistants,single || batch);
    if(!row.owner && assistants.length)row.problems.add(assistants.length===2 ?
      (multiAssistant?'有多位联席，请选择接手老师或确认两人共带':'有多位联席，请选择接手老师，共带需升级机构服务') :
      '有多位联席，请选择负责这名学生的老师');
  }
  if(row.owner)row.assistantKey=row.owner.key;
  if(row.coOwner)row.secondaryAssistantKey=row.coOwner.key;
  if(row.owner && assistants.length>1 && single)
    warnings.push(row.sheet+' 第 '+row.line+' 行，已选「'+row.owner.name+'」负责「'+row.name+'」。');
}

function prepareClass(rows,prior,staff,options,warnings,handovers,features,priorByCode,schedule) {
  const multiLead=features?.multiLead===true;
  const {classKey:key,className:label}=rows[0], problems=new Set();
  const current=prior[0], leads=new Set();
  if(prior.length>1)problems.add('本学期有多个相似班名，请核对班级');
  for(const field of ['grade','tier','level','time']){
    if(new Set(rows.map(r=>classPart(r.v[field])).filter(Boolean)).size>1)
      problems.add('同班年级、班型或时间不一致，请核对班级名称');
  }
  const name=current?.name || label;
  // "学生明细" may list an occasional guest teacher on a handful of rows.
  // A sole exact timetable match determines who may see the entire class.
  const detail=rows.every(r=>compact(r.sheet)==='学生明细' && r.v.grade && r.v.className && r.v.period);
  const source=detail && schedule.length===1 ? schedule[0] : null;
  const scheduledLead=source?.lead || '';
  const leadSet=value=>JSON.stringify(splitList(value).map(compact).sort());
  const differences=[];
  if(detail && schedule.length>1 && schedule.some(s=>s.lead))
    warnings.push(name+' 有多条班级汇总记录，请按学生明细核对主讲。');
  if(scheduledLead){
    for(const teacher of staff.choices('lead',scheduledLead,source.leadUsername,problems))leads.add(teacher);
    if(!leads.size)problems.add('请核对班级汇总中的主讲姓名和账号');
  }
  for(const row of rows){
    const v=row.v;
    const assistants=staff.choices('assistant',v.assistant,v.assistantUsername,row.problems);
    prepareAssistants(row,assistants,current,priorByCode,options,handovers,features?.multiAssistant===true,warnings);
    if(scheduledLead){
      if(leadSet(v.lead)!==leadSet(scheduledLead)){
        differences.push(row.line);
        row.scheduleNote='明细主讲「'+(v.lead || '未填写')+'」与班级汇总不同，按排课「'+scheduledLead+'」核对。';
      }
      continue;
    }
    const leadList=staff.choices('lead',v.lead,v.leadUsername,row.problems);
    if(!leadList.length && (v.lead || v.leadUsername))row.problems.add('请核对主讲姓名和账号');
    for(const teacher of leadList)leads.add(teacher);
  }
  if(differences.length)warnings.push(name+' 有 '+differences.length+' 行主讲与排课不同（学生明细第 '+
    differences.slice(0,4).join('、')+' 行'+(differences.length>4?'等':'')+'），以班级汇总的主讲「'+scheduledLead+'」为准。');
  const choices=[...leads], single=options.leadKeys?.[key];
  const previous=[current?.leadId,current?.secondaryLeadId].filter(Boolean);
  const jointExisting=previous.length===2 && (!choices.length ||
    choices.length===2 && previous.every(id=>choices.some(t=>t.id===id)));
  const confirm=options.jointLeads===true ? choices.length===2 && !single : options.jointLeads?.[key]===true;
  let lead=selectTeacher(choices,single),secondary=null;
  if((confirm || previous.length===2) && !multiLead)
    problems.add('共同授课需要升级机构服务后再导入');
  if(confirm && (choices.length!==2 || single))
    problems.add('共同授课需要确认两位不同的主讲，请重新核对');
  if(multiLead && choices.length===2 && !single && (confirm || jointExisting)){
    // Treat a reversed list as the same pair. Preserve the stored order and
    // never add a reader to an existing class through this import.
    [lead,secondary]=jointExisting ? previous.map(id=>choices.find(t=>t.id===id)) : choices;
    if(!jointExisting)warnings.push(name+' 由「'+lead.name+'」和「'+secondary.name+'」共同授课，两人均可查看全班档案。');
  }
  if(!lead && choices.length)problems.add(choices.length===2 ?
    (multiLead?'同班有多位主讲，请确认共同授课或指定一位主讲':'同班有多位主讲，请指定一位主讲，共同授课需升级机构服务') :
    '同班有多位主讲，请指定一位主讲或核对名单');
  if(lead && !secondary && choices.length>1)
    warnings.push(name+' 有多位主讲，所选「'+lead.name+'」可查看本班全部学生。'+(!multiLead?'共同授课请先升级机构服务。':''));
  const selected=[lead,secondary].filter(Boolean);
  if(current && selected.length && (selected.length!==previous.length || selected.some(t=>!previous.includes(t.id))))
    problems.add('原班主讲与名单不一致，请先核对原班分工');
  if(!previous.length && !choices.length)warnings.push(name+' 暂未指定主讲。');
  const {grade,className,time}=rows[0].v;
  return {key,name,id:current?.id || '',create:!current,leadChoices:choices.map(choice),jointExisting,
    meta:{grade,className,time,scheduled:'',scheduledLead,leadDifferences:differences.length},
    staff:[],followKeys:[],rows,problems,lead,secondary,previous,schedule};
}

function checkStudents(entries,roster,warnings,byCode) {
  const byName=groupBy(roster,r=>compact(r.name));
  // Bare names and exact aliases are review signals, never student IDs.
  // Compare against this term's existing records, including withdrawn ones.
  const aliases=new Set(),numbered=new Set();
  const bare=name=>name.replace(/[0-9]+$/,'');
  for(const student of roster){
    const name=compact(student.name),stem=bare(name);
    if(stem && stem!==name)numbered.add(stem);
    for(const alias of student.aliases || [])if(compact(alias))aliases.add(compact(alias));
  }
  const sameOwners=(a,b)=>a.assistantKey===b.assistantKey && a.secondaryAssistantKey===b.secondaryAssistantKey ||
    !!a.secondaryAssistantKey && a.assistantKey===b.secondaryAssistantKey && a.secondaryAssistantKey===b.assistantKey;
  const sameNames=groupBy(entries,r=>compact(r.name));
  let namesWithCodes=0;
  const ambiguous=new Set();
  for(const [name,group] of sameNames){
    if(group.length>1 && group.some(r=>r.generated))ambiguous.add(name);
    else if(!group.some(r=>r.generated) && new Set([...group,...(byName.get(name)||[])].map(r=>norm(r.code))).size>1)
      namesWithCodes++;
  }
  if(namesWithCodes)warnings.push('发现 '+namesWithCodes+' 组同名、不同学号的学生，将按学号分开建档，请核对。');
  for(const group of groupBy(entries,r=>norm(r.code)).values()){
    const first=group[0];
    if(group.length<2)continue;
    const matches=group.every(r=>!r.generated && compact(r.name)===compact(first.name) &&
      r.classKey===first.classKey && sameOwners(r,first) &&
      JSON.stringify(r.aliases)===JSON.stringify(first.aliases));
    if(matches){
      for(const row of group.slice(1))notes(row,'与'+first.sheet+' 第 '+first.line+' 行重复，保留一条');
    }else for(const row of group)
      row.problems.add(row.generated?'无学号且姓名重复，请补齐学号':'同一学号对应多位学生、不同班级或分工，请核对');
  }
  for(const row of entries){
    const name=compact(row.name), code=norm(row.code);
    const found=byCode.get(code) || [], names=byName.get(name) || [];
    if(ambiguous.has(name))
      row.problems.add('名单有同名学生，请补齐不同学号或删除重复行');
    if(found.length>1)row.problems.add('本期有多个相似学号，请先核对原档案');
    else if(found.length){
      const s=found[0];
      if(compact(s.name)!==name)row.problems.add('学号与原档案姓名不符，请核对');
      else if(!s.active)row.problems.add('该生已退出本期，请先核对是否恢复原档案');
      else if(s.classId!==row.group.id || !row.owner?.id || s.assistantId!==row.owner.id ||
        !!s.secondaryAssistantId!==!!row.coOwner || row.coOwner && s.secondaryAssistantId!==row.coOwner.id)
        row.problems.add('该生原班级或负责联席不同，请在原档案核对转班或转交');
      else notes(row,'本期已有相同学生与分工，保留原档案');
    }else if(names.length && (row.generated || names.some(s=>/^ST-[a-z\d]{14}$/i.test(s.code))))
      row.problems.add('本期已有同名学生且缺少可核对的学号，请先检查原档案');
    else if(aliases.has(name) || row.aliases.some(a=>aliases.has(compact(a)) || byName.has(compact(a))))
      row.problems.add('姓名或别名与本期已有档案重合，请先核对原档案');
    else {
      // One side must be an entire bare name. Never match two numbered
      // names just because the names or the final digits partly coincide.
      const stem=bare(name);
      if(stem && (stem===name ? numbered.has(name) : byName.has(stem)))
        row.problems.add('姓名与本期已有学生只差末尾数字，请先核对原档案');
    }
  }
}

function dutiesFor(group,priorStudents,priorDuties,staff,options,warnings) {
  const people=new Map(), counts=new Map(), signals=new Map(), named=new Set(), schedules=new Set();
  const include=teacher=>{
    if(teacher)people.set(teacher.key,teacher);
  };
  const count=teacher=>{
    if(!teacher)return;
    include(teacher);
    counts.set(teacher.key,(counts.get(teacher.key)||0)+1);
  };
  const signal=(key,value)=>{
    if(!signals.has(key))signals.set(key,new Set());
    signals.get(key).add(value);
  };
  for(const old of priorStudents){
    count(staff.existing(old.assistantId));
    if(old.secondaryAssistantId && old.secondaryAssistantId!==old.assistantId)count(staff.existing(old.secondaryAssistantId));
  }
  for(const row of group.rows)if(!row.problems.size){
    include(row.owner);include(row.coOwner);
  }
  const labels=new Map();
  for(const t of people.values())for(const label of [t.name,t.username]){
    const value=compact(label);
    if(!value)continue;
    if(!labels.has(value))labels.set(value,new Set());
    labels.get(value).add(t.key);
  }
  const assignName=(name,set)=>{
    const matches=labels.get(compact(name));
    if(matches?.size!==1)return false;
    set.add([...matches][0]);return true;
  };
  let noClassFollow=false;
  const schedulesSeen=new Set(group.schedule.map(item=>item.schedule).filter(Boolean));
  for(const row of group.rows){
    const {v,owner}=row;
    if(!owner || row.problems.size)continue;
    const kind=parseKind(v.follow);
    if(kind && row.coOwner)
      warnings.push(group.name+'，共带学生的跟课标记未指明哪位联席，请按老师核对分工。');
    else if(kind)signal(owner.key,kind);
    else if(v.follow){
      const titles=splitList(v.follow), matched=new Set();
      if(!titles.length || !titles.every(title=>assignName(title,matched))){
        row.problems.add('跟课列无法匹配到本班唯一联席，请填写是、否或联席姓名');
        continue;
      }
      for(const key of matched)named.add(key);
    }
    if(v.schedule)schedulesSeen.add(v.schedule);
    if(row.assistantChoices.length===1 && parseKind(v.primary)==='follow')schedules.add(owner.key);
  }
  group.meta.scheduled=[...schedulesSeen].join('、');
  if(schedulesSeen.size>1){
    noClassFollow=true;
    warnings.push(group.name+'，同班排课主联席不一致，分工暂待核对。');
  }
  for(const value of schedulesSeen) {
    if(parseKind(value)==='review' || parseKind(value)==='qa')noClassFollow=true;
    else for(const name of splitList(value))if(!assignName(name,schedules))
      warnings.push(group.name+'，排课主联席未匹配到本班唯一负责老师，请核对。');
  }
  for(const key of named)signal(key,'follow');
  const existing=new Map(priorDuties.map(d=>[d.assistantId,d.kind]));
  const manual=options.followKinds?.[group.key];
  for(const [key,t] of people) {
    const marks=signals.get(key);
    const chosen=manual?.[key];
    if(chosen && !['qa','follow','review'].includes(chosen))group.problems.add('请重新选择跟课或答疑分工');
    if(!chosen && (marks?.size>1 || (marks?.size && existing.has(t.id) && !marks.has(existing.get(t.id)))))
      group.problems.add('「'+t.name+'」的跟课分工存在冲突，请核对');
    if(chosen && marks?.size && (marks.size>1 || !marks.has(chosen)))
      warnings.push(group.name+'，已手动指定「'+t.name+'」的跟课分工。');
  }
  for(const row of group.rows)if(row.status==='new' && !row.problems.size){
    count(row.owner);count(row.coOwner);
  }
  const top=Math.max(0,...counts.values());
  const total=priorStudents.length+group.rows.filter(r=>r.status==='new' && !r.problems.size).length;
  group.studentCount=total;
  for(const [key,n] of counts){
    const t=people.get(key), marks=signals.get(key);
    let kind=manual?.[key] || (marks?.size>1 ? 'review' : marks?.values().next().value) || existing.get(t.id);
    if(!kind && noClassFollow)kind='review';
    if(!kind && schedules.has(key))kind='follow';
    const explicit=!!kind;
    if(!kind){
      kind=inferFollow(n,total,top,counts.size);
      if(kind==='follow' && named.size)kind='review';
    }
    group.staff.push({key,count:n,kind,explicit});
    if(kind==='follow')group.followKeys.push(key);
  }
}

export function planRoster(sheets,state={},configs=detectSheets(sheets),options={}) {
  const errors=[],warnings=[];
  if('term' in state && !state.term?.id)errors.push('请先新建或选择学期。');
  if(state.term?.archived)errors.push('当前学期已封存，请选择开放的学期。');
  const current=r=>!r.termId || !state.term?.id || r.termId===state.term.id;
  const prior=(state.students || []).filter(current);
  const priorByCode=groupBy(prior,r=>norm(r.code));
  const priorClasses=groupBy((state.classes || []).filter(current),c=>classPart(c.name));
  const byClass=groupBy(prior.filter(s=>s.active),r=>r.classId);
  const duties=groupBy((state.classDuties || []).filter(current),d=>d.classId);
  const directory=staffDirectory(state,options), hints=schedulingHints(sheets,configs);
  const {entries,classOptions}=extract(sheets,configs,options,errors,warnings);
  const groups=[],handovers=new Map();
  for(const rows of groupBy(entries,r=>r.classKey).values()){
    const old=priorClasses.get(classPart(rows[0].className)) || [];
    const slots=new Set(rows.map(r=>scheduleKey(r.v)));
    const schedule=slots.size===1 ? hints.get([...slots][0]) || [] : [];
    const group=prepareClass(rows,old,directory,options,warnings,handovers,state.features,priorByCode,schedule);
    groups.push(group);
    for(const row of rows)row.group=group;
  }
  const leadGroups=[];
  for(const group of groups){
    if(!group.leadChoices.length && group.previous.length){
      [group.lead,group.secondary]=group.previous.map(directory.existing);
      if(!group.lead || group.previous.length===2 && !group.secondary)
        group.problems.add('原班主讲账号信息不完整，请刷新后核对');
    }
    group.leadKey=group.lead?.key || '';
    group.secondaryLeadKey=group.secondary?.key || '';
    if(group.leadChoices.length>1)leadGroups.push({key:group.key,name:group.name,choices:group.leadChoices,
      leadChoices:group.leadChoices,jointExisting:group.jointExisting});
  }
  for(const item of handovers.values()){
    const selected=item.choices.find(t=>t.key===options.handoverKeys?.[item.key]);
    if(selected)warnings.push(item.className+'，已选「'+selected.name+'」接手，单独指定过的学生保留个人选择。');
  }
  // A bare name and an account-labelled namesake must not generate two
  // unrelated logins. A supplied username in each row can disambiguate them.
  const assigned=new Set([...entries.flatMap(r=>[r.owner,r.coOwner]),...groups.flatMap(g=>[g.lead,g.secondary])].filter(Boolean));
  for(const people of groupBy(assigned,t=>compact(t.name)).values()){
    if(people.length<2 || !people.some(t=>t.create && !t.namedAccount))continue;
    for(const t of people)if(t.create && !t.namedAccount)t.error='同名老师的身份或账号不一致，请为每位老师补齐登录账号';
  }
  checkStudents(entries,prior,warnings,priorByCode);
  const classes=[], used=new Set();
  for(const group of groups){
    if(group.lead?.error)group.problems.add(teacherProblem(group.lead,'主讲'));
    if(group.secondary?.error)group.problems.add(teacherProblem(group.secondary,'主讲'));
    for(const row of group.rows)for(const teacher of [row.owner,row.coOwner])
      if(teacher?.error)row.problems.add(teacherProblem(teacher,'联席'));
    dutiesFor(group,byClass.get(group.id)||[],duties.get(group.id)||[],directory,options,warnings);
    for(const row of group.rows){
      for(const reason of group.problems)row.problems.add(reason);
      if(row.problems.size){
        row.status='error';
        row.message=[...row.problems].join('，');
        if(!options.readyOnly)errors.push(row.sheet+' 第 '+row.line+' 行，'+row.message+'。');
      }
    }
    if(options.readyOnly && !group.rows.some(r=>r.status==='new'))continue;
    used.add(group.leadKey);
    used.add(group.secondaryLeadKey);
    for(const person of group.staff)used.add(person.key);
    if(!options.readyOnly)for(const row of group.rows){
      used.add(row.assistantKey);used.add(row.secondaryAssistantKey);
    }
    const {lead,secondary,previous,schedule,problems,rows,...item}=group;
    classes.push(item);
  }
  const teachers=directory.teachers.filter(t=>used.has(t.key)).map(({namedAccount,...teacher})=>teacher);
  const students=entries.filter(r=>r.status==='new').map(({name,code,generated,classKey,assistantKey,secondaryAssistantKey,aliases})=>
    ({name,code,generated,classKey,assistantKey,secondaryAssistantKey,aliases}));
  const rows=entries.map(({v,owner,coOwner,group,problems,scheduleNote,...row})=>{
    if(scheduleNote)row.message=[row.message,scheduleNote].filter(Boolean).join('。');
    return row;
  });
  const summary={rows:rows.length,teachers:teachers.filter(t=>t.create).length,
    classes:classes.filter(c=>c.create).length,students:students.length,generated:students.filter(r=>r.generated).length,
    shared:students.filter(r=>r.secondaryAssistantKey).length,
    skipped:rows.filter(r=>r.status==='skip').length,excluded:rows.filter(r=>r.status==='error').length};
  if(summary.shared)warnings.push(summary.shared+' 名学生由两位联席共带，两位老师均计入负责人数，每名学生只建一份档案。');
  if(summary.generated)warnings.push(summary.generated+' 名学生没有学号，已按班级和姓名生成代号。请核对同名和转班情况。');
  if(summary.skipped)warnings.push('已跳过 '+summary.skipped+' 行重复或已建档的学生，不修改原档案。');
  if(summary.excluded && options.readyOnly)warnings.push('本次排除 '+summary.excluded+' 行待核对的学生。');
  return {rows,teachers,classes,students,errors,warnings:[...new Set(warnings)],summary,classOptions,
    handovers:[...handovers.values()],leadGroups};
}
