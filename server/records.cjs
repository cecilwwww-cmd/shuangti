'use strict';

const { id, hash, now, date, text, detail, picture, ensure, exists, unchanged, permit, isAssignee } = require('./fields.cjs');
const { currentTerm, findStudent, edits, shape } = require('./scope.cjs');

const titles = new Map([
  ['board','小黑板'], ['qa','答疑'], ['assessment','期末测评'], ['correction','错题订正'],
  ['checkin','语音打卡'], ['family','家校沟通'], ['homework','课后作业'], ['note','教学记录']
]);

function readRecord(db, key, termId) {
  return exists(db.get('SELECT * FROM records WHERE id=? AND termId=?',text(key,60),termId));
}

function result(row, duplicate = false) {
  return { record:shape('records',row), duplicate };
}

function save(db, me, termId, key, body) {
  permit(isAssignee(me.role));
  if (key) {
    const row = readRecord(db,key,termId);
    const student = findStudent(db,me,row.studentId,termId,true);
    edits(student,body.epoch);
    unchanged(row.version === body.version,'讲评已被更新。请保留修改内容，刷新后再核对');
    ensure(['title','body','extra'].some(k => k in body), '未填写要修改的内容');
    ensure(!body.image && ['studentId','authorId','fileId','type','date','lesson','stage','question']
      .every(k => !(k in body) || body[k] === row[k]), '原图、原作者和来源信息不能改写');
    const title = 'title' in body ? text(body.title,200) : row.title;
    const copy = 'body' in body ? text(body.body,12000,false) : row.body;
    const extra = 'extra' in body ? detail(body.extra) : row.extra;
    if (title === row.title && copy === row.body && extra === row.extra) return result(row);
    db.run(`INSERT INTO revisions(recordId,version,editorId,title,body,extra,updatedAt)
      VALUES(?,?,?,?,?,?,?)`,row.id,row.version,row.editorId || row.authorId,row.title,row.body,
      row.extra,row.updatedAt || row.createdAt);
    db.run(`UPDATE records SET title=?,body=?,extra=?,editorId=?,updatedAt=?,version=version+1 WHERE id=?`,
      title,copy,extra,me.id,now(),key);
    db.audit(me.id,'record.update',key,termId,{studentId:student.id,version:row.version+1},[student.leadId]);
    return result(readRecord(db,key,termId));
  }

  const student = findStudent(db,me,body.studentId,termId,true);
  edits(student,body.epoch);
  const type = text(body.type,40);
  ensure(titles.has(type),'不支持这一记录类型');
  const title = text(body.title || titles.get(type),200);
  const copy = text(body.body,12000,false);
  const day = date(body.date);
  const lesson = text(body.lesson,60,false);
  const stage = text(body.stage,60,false);
  const question = text(body.question,120,false);
  const extra = detail(body.extra ?? {});
  const image = picture(body.image);
  let dedup = null, fileId = null;
  if (image) {
    dedup = hash(JSON.stringify([termId,student.id,type,lesson,stage,question,image.digest]));
    const existing = db.get('SELECT * FROM records WHERE dedup=?',dedup);
    if (existing) return result(existing,true);
    fileId = id();
    db.run('INSERT INTO files(id,digest,mime,data) VALUES (?,?,?,?)',
      fileId,image.digest,image.mime,image.data);
  }
  if (type === 'assessment' && stage === '三关') {
    ensure(new Date(day).getUTCDay() === 1,'三关周汇总请使用当周的周一日期');
    unchanged(!db.get(`SELECT 1 FROM records WHERE studentId=? AND date=?
      AND type='assessment' AND stage='三关'`,student.id,day),'该学生本周测评已存在，请刷新后继续编辑');
  }
  key = id();
  db.run(`INSERT INTO records
    (id,termId,studentId,type,title,body,date,lesson,stage,question,extra,fileId,dedup,authorId,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    key,termId,student.id,type,title,copy,day,lesson,stage,question,extra,fileId,dedup,me.id,now());
  db.audit(me.id,'record.create',key,termId,{studentId:student.id,type},[student.leadId]);
  return result(readRecord(db,key,termId));
}

function history(db, me, key) {
  const row = exists(db.get('SELECT * FROM records WHERE id=?',key));
  findStudent(db,me,row.studentId,row.termId);
  const versions = db.all('SELECT * FROM revisions WHERE recordId=? ORDER BY version DESC',key);
  return { record:shape('records',row), versions:versions.map(v => shape('revisions',v)) };
}

function target(db, me, body) {
  permit(isAssignee(me.role));
  const term = currentTerm(db,body.termId,true);
  const row = readRecord(db,body.id,term.id);
  const student = findStudent(db,me,row.studentId,term.id,true);
  if ('epoch' in body) edits(student,body.epoch);
  if ('version' in body) unchanged(row.version === body.version);
  return { row, student };
}

// The client must explicitly save a suggestion using the same optimistic version
// checks as a manual edit. Slow AI never holds a transaction or overwrites the record.
async function analyze(db, me, body, ai, stillLoggedIn) {
  const { row, student } = target(db,me,body);
  ensure(ai,'本服务未启用智能分析，原始记录已保留','ai_disabled',503);
  let image = '';
  if (row.fileId) {
    const file = exists(db.get('SELECT data,mime FROM files WHERE id=?',row.fileId));
    image = 'data:' + file.mime + ';base64,' + Buffer.from(file.data).toString('base64');
  }
  let draft;
  try {
    draft = await ai(shape('records',row),image);
  } catch (error) {
    const valid = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 &&
      /^[a-z0-9_-]{1,40}$/i.test(error.code || '') && typeof error.message === 'string' && error.message.length <= 200;
    if (valid) ensure(false,error.message,error.code,error.status);
    ensure(false,'分析服务暂时不可用，原始记录已保留','ai_failed',502);
  }
  ensure(stillLoggedIn(),'登录已过期，请重新登录','session_expired',401);
  target(db,me,{id:row.id,termId:row.termId,epoch:student.epoch,version:row.version});
  return { title:text(draft.title || row.title,200), body:text(draft.body,12000,false),
    extra:JSON.parse(detail(draft.extra || {})) };
}

module.exports = { save, history, analyze };
