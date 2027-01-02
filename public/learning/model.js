export const types = Object.freeze({
  board:'小黑板', qa:'答疑', checkin:'语音打卡', correction:'错题订正',
  family:'家校沟通', assessment:'期末测评', homework:'课后作业', note:'教学笔记'
});
export const phases = ['课前测','课中1','课中2','课中3','课中4','出门测','课后作业'];
export const rounds = ['周中一','周中二','周中三','周末一','周末二','周末三','加测'];
export const statuses = ['未判','正确','部分正确','错误','未作答'];
export const problem = new Set(['部分正确','错误','未作答']);
export const qas = new Set(['qa','checkin','correction']);
export const qaLabels = {
  qa:['学生提问','老师提示','订正情况'],
  checkin:['打卡转写','老师反馈','后续练习'],
  correction:['原始作答','老师提示','订正内容'],
  family:['沟通要点','老师回复','后续安排']
};
export const unique = items => [...new Set(items.filter(Boolean))];
export const fold = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
export const gradeOf = name => name?.match(/(?:高|初)[一二三]/)?.[0] || '其他';
export const keyOf = r => [r.date, r.createdAt, r.id].join('|');
export const newestFirst = (a,b) => keyOf(b).localeCompare(keyOf(a));
export const dateKey = (now = new Date()) => [now.getFullYear(), now.getMonth()+1, now.getDate()].map(n => String(n).padStart(2,'0')).join('-');
export function addDays(key, days) {
  const date = new Date(key + 'T12:00:00');
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function monday(key = dateKey()) {
  const wd = new Date(key + 'T12:00:00').getDay();
  return addDays(key, 1-(wd || 7));
}
export const shortDate = key => key?.slice(5,10).replace('-','/') || '';
export const asList = value => (Array.isArray(value) ? value : String(value || '').split(/[,，、\n]/)).map(s => String(s ?? '').trim()).filter(Boolean);
export const topicsOf = r => unique(asList(r.extra?.topics));
export const notesOf = r => unique([r.extra?.notes,r.extra?.note]
  .filter(v=>typeof v==='string' && v.trim() && v.trim()!==r.body?.trim()));
export const namesOf = s => unique([s.name, ...asList(s.aliases)]);
export const describes = (s, word) => [s.name, s.code, ...asList(s.aliases)].some(x => fold(x).includes(fold(word)));
export const titleOf = r => r.title || types[r.type] || '教学记录';
export const lessonOf = r => !r.lesson ? '' : /^\d+$/.test(r.lesson) ? `第${Number(r.lesson)}讲` : String(r.lesson);
export const questionOf = r => !r.question ? '' : /^\d+$/.test(r.question) ? `第${Number(r.question)}题` : String(r.question);
export const infoOf = r => unique([r.date, lessonOf(r), r.stage, questionOf(r)]).join(' · ');
const isAssessmentWeek = (r,week) => r.type === 'assessment' && r.stage === '三关' && r.date === week;
export const assessmentOf = (list, week) => list.find(r => isAssessmentWeek(r,week));
export const gatesOf = r => rounds.map((_,i) => ['合格','不合格'].includes(r?.extra?.gates?.[i]) ? r.extra.gates[i] : '');
export function passSummary(gates) {
  const rounds = [0,1,2].map(i => {
    const pair = [gates[i], gates[3+i]];
    return pair.includes('合格') ? '合格' : pair.includes('不合格') ? '不合格' : '';
  });
  return {rounds, passed:rounds.filter(x => x === '合格').length, recorded:rounds.some(Boolean)};
}
export function assessmentProgress(r) {
  const {passed,recorded} = passSummary(gatesOf(r));
  return recorded ? `已过 ${passed} / 3 关` : '未登记';
}
export function assessmentRows(students,records,week) {
  const scores=new Map();
  for (const r of records) if (isAssessmentWeek(r,week) && !scores.has(r.studentId)) scores.set(r.studentId,r);
  return students.map(s=>{
    const gates=gatesOf(scores.get(s.id)),{passed,recorded}=passSummary(gates);
    return {s,gates,passed,outcome:passed===3?'已过三关':recorded?'未过三关':'未登记'};
  });
}

export function statusOf(part = {}) {
  const raw = String(part.status || '');
  if (/^(?:漏答|未答|没做|未做|未作答|空白)$/.test(raw)) {
    const response = String(part.response ?? '').trim();
    // 不能把不清晰、缺图、裁切等情况当作学生没做。
    return /^(?:无|漏答|未答|没做|未做|未作答|空白|没有作答)?[。！.]?$/.test(response) ? '未作答' : '未判';
  }
  return statuses.includes(raw) ? raw : '未判';
}
export function partsOf(r) {
  const extra = r.extra || {};
  if (Array.isArray(extra.parts) && extra.parts.length) {
    return extra.parts.filter(p => p && typeof p === 'object').map(p => ({...p, status:statusOf(p)}));
  }
  if (extra.answer || extra.response || extra.reason || statusOf(extra) !== '未判') return [{...extra,status:statusOf(extra)}];
  return [];
}
export function verdictOf(r) {
  const items = partsOf(r);
  if (!items.length) return '未判';
  const states = unique(items.map(p => p.status));
  if (states.length === 1) return states[0];
  if (states.some(x => problem.has(x))) return states.includes('正确') ? '部分正确' : '错误';
  return '未判';
}
export const pendingBoard = (r,{from,to}) => r.type==='board' && r.date>=from && r.date<=to && verdictOf(r)==='未判';
export const isWrong = r => partsOf(r).some(p => problem.has(p.status));
export const searchRecord = (r, word) => [r.title, r.body, lessonOf(r), r.stage, questionOf(r), types[r.type],
  ...topicsOf(r), ...notesOf(r), r.extra?.grade, r.extra?.hint, r.extra?.questionText, r.extra?.correction,
  ...partsOf(r).flatMap(p => [p.answer,p.response,p.reason])].some(v => fold(v).includes(fold(word)));

// 合并同一张作答的各小问。没有题号、题目或原图时，不根据相同日期猜是否同一道题。
export function errorGroups(records) {
  const groups = new Map();
  for (const record of records) {
    if (!isWrong(record)) continue;
    const identity = record.question || record.fileId || record.id;
    const key = JSON.stringify([record.studentId,record.lesson,record.stage,record.date,identity]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(record);
  }
  return Array.from(groups.values());
}

function numberOf(value) {
  if (!value) return '';
  if (/^\d+$/.test(value)) return Number(value) ? String(Number(value)) : '';
  const digit = a => a ? '零一二三四五六七八九'.indexOf(a) : 0;
  const [a,b] = value.split('十');
  const n = value.includes('十') ? (digit(a) || 1) * 10 + digit(b) : digit(value);
  return n > 0 ? String(n) : '';
}
export function detectLesson(path, batch = {}) {
  // 文件名比外层压缩包名具体，先采用最贴近图片的讲次。
  const source = fold(path).replace(/\s/g,'').split(/[\\/]/).reverse().join('/');
  const scan = re => numberOf(source.match(re)?.[1]);
  const lesson = scan(/第?([0-9一二三四五六七八九十]{1,3})(?:讲|节课|次课)/) ||
    scan(/(?:^|\/)([0-9]{1,3})(?=[，,、·-]?(?:课前测|出门测|课中|课后))/);
  const stageNo = scan(/课中(?:第)?(\d{1,2}|[一二三四五六七八九十])/);
  const question = scan(/第(\d{1,3}|[一二三四五六七八九十]{1,3})题/) || scan(/(?:^|[^a-z0-9])q(\d{1,3})(?:[^a-z0-9]|$)/);
  const exam = source.match(/(周中|周末)[_\-·]?(?:第)?([123一二三])/) || [];
  let stage = exam[2] ? exam[1]+'一二三'[Number(numberOf(exam[2]))-1] :
    /加测/.test(source) ? '加测' : /期末测评|期末冲刺|期末闯关/.test(source) ? '期末测评' :
    /课前测|入门测|进门测/.test(source) ? '课前测' :
    /出门测|课后测|下课测|离堂测/.test(source) ? '出门测' :
    /课后作业/.test(source) ? '课后作业' :
    /课中/.test(source) ? '课中'+stageNo : '';
  if (batch.assessment && !rounds.includes(stage)) stage='期末测评';
  if (batch.stage) stage = batch.stage;
  const assessment = batch.assessment || rounds.includes(stage) || stage === '期末测评';
  return {
    type:assessment ? 'assessment' : 'board',
    lesson:String(batch.lesson || lesson), stage:stage || (assessment ? '期末测评':'小黑板'),
    question:String(batch.question || question)
  };
}

// 只认完整姓名、已登记别名或完整编号，不做模糊、拼音或包含关系匹配。
export function matchStudent(path, roster, classId = '', classes = []) {
  const active = roster.filter(s => s.active !== false);
  const parts = String(path).replaceAll('\\','/').split('/');
  const filename = fold(parts.pop()).replace(/\.[^.]+$/,'');
  const folders=parts.map(fold);
  const classesInPath = classes.filter(c => folders.includes(fold(c.name)));
  if (classesInPath.length > 1 || (classId && classesInPath.length && classesInPath[0].id !== classId)) return {reason:'班级不一致'};
  const selected = classId || classesInPath[0]?.id;
  const pool = active.filter(s => !selected || s.classId === selected);
  if (!pool.length) return {reason:'所选范围暂无学生'};
  const clean=filename.replace(/(^|[\s_-])(?:h|classin)(?=[\u3400-\u9fff])/g,'$1');
  const words=unique(clean.split(/[^\p{L}\p{N}]+/u));
  const tokens=new Set(unique([filename,clean,...words,
    clean.replace(/^\d+[\s._-]+/,'').replace(/\s*[（(](?:回放|直播|\d+)[)）]$/,''),
    ...clean.split(/[\s_]+/),
  ].map(fold)));
  const matches=value=>!!value && tokens.has(fold(value));
  for (const item of active) {
    if (!item.code) continue;
    for(const name of namesOf(item)) {
      if (matches(name+item.code)) {tokens.add(fold(name));tokens.add(fold(item.code));}
    }
  }
  const ids=active.filter(s=>matches(s.code));
  const named=active.filter(s=>namesOf(s).some(matches));
  if (ids.length > 1) return {reason:'识别到多个学生编号'};
  if (!ids.length && !named.length) return {reason:'姓名未匹配'};
  // “编号+姓名”可以排除同名，但不允许一个编号掩盖额外姓名或其他学生的编号。
  const who=ids[0] || named[0];
  const allowed=new Set([who.code,...namesOf(who),...classes.map(c=>c.name)].filter(Boolean).map(fold));
  // 完整匹配了 A-001 一类带分隔符的编号后，不再把其中的 001 当作额外编号。
  const pieces=new Set([...allowed].filter(a=>tokens.has(a)).flatMap(a=>a.split(/[^\p{L}\p{N}]+/u)));
  const own=value=>allowed.has(value) || pieces.has(value) ||
    namesOf(who).some(name=>who.code && fold(name+who.code)===value);
  const clock=clean.match(/(?:^|[\s_.-])(?:19|20)\d{2}[01]\d[0-3]\d[\s_.-]((?:[01]\d|2[0-3])[0-5]\d[0-5]\d)(?:$|[\s_.-])/)?.[1];
  const otherId=[...tokens].some(t=>{
    if (!/\d/.test(t) || own(t) || t===clock ||
      /^(?:q\d+|(?:19|20)\d{2}[01]\d[0-3]\d(?:\d{6})?)$/.test(t)) return false;
    if (!/^\d+$/.test(t)) return /^(?:[a-z0-9]+|[a-z]+[.-]\d+)$/.test(t);
    // ClassIn 的 1_姓名 可以是序号。补零、三位以上或本班同位数的纯数字编号先由老师核对。
    return /^0\d/.test(t) || t.length>=3 || pool.some(s=>{
      if (s.classId!==who.classId) return false;
      const code=fold(s.code);
      return code.length===t.length && /^\d+$/.test(code);
    });
  });
  if(otherId)return {reason:'编号未匹配'};
  if(ids.length && named.length && !named.includes(who)) return {reason:'姓名和编号不一致'};
  const metadata=/^(?:\d+|回放|直播|微信|截图|答疑|语音打卡|打卡|原图|期末测评|期末冲刺|期末闯关|小黑板|课堂练习|课后作业|订正|课前测|出门测|离堂测|课后测|下课测|进门测|入门测|课中[1234一二三四]?|周中[123一二三]?|周末[123一二三]?|加测|第?[0-9一二三四五六七八九十]+(?:讲|题|周|关|次课|节课))+$/;
  if(words.some(t=>/[\u3400-\u9fff]/.test(t)&&!own(t)&&!metadata.test(t))) {
    return {reason:'姓名信息有歧义，请指定学生'};
  }
  if(ids.length) {
    if(!pool.includes(who))return {reason:'编号不属于所选班级'};
    return {student:who, via:'编号'};
  }
  const visible = named.filter(s => pool.includes(s));
  if (!visible.length) return {reason:named.length ? '不属于所选班级':'姓名未匹配'};
  const student = visible[0];
  const collisions = asList(student.ambiguousNames);
  const nameConflict = collisions.some(matches) || (student.nameAmbiguous && matches(student.name));
  if (named.length !== 1 || nameConflict) return {reason:'存在同名，请指定学生'};
  return {student, via: matches(student.name) ? '姓名':'别名'};
}
