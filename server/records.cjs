'use strict';

const { id, hash, now, date, text, detail, picture, ensure, exists, unchanged, permit, isAssignee } = require('./fields.cjs');
const { currentTerm, findStudent, edits, shape, assignedTo } = require('./scope.cjs');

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

function participants(student) {
  return [student.leadId,student.secondaryLeadId,student.assistantId,student.secondaryAssistantId];
}

// A later review can replace extra, but cannot relabel an import or remove
// its source ID. Old editors that do not send this field preserve it.
function editedExtra(row, value) {
  const previous = JSON.parse(row.extra);
  const next = JSON.parse(detail(value));
  ensure(!Object.hasOwn(next,'legacySourceId') || next.legacySourceId === previous.legacySourceId,
    '原记录的来源编号不能修改');
  if (Object.hasOwn(previous,'legacySourceId')) next.legacySourceId = previous.legacySourceId;
  return detail(next);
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
    const extra = 'extra' in body ? editedExtra(row,body.extra) : row.extra;
    if (title === row.title && copy === row.body && extra === row.extra) return result(row);
    db.run(`INSERT INTO revisions(recordId,version,editorId,title,body,extra,updatedAt)
      VALUES(?,?,?,?,?,?,?)`,row.id,row.version,row.editorId || row.authorId,row.title,row.body,
      row.extra,row.updatedAt || row.createdAt);
    db.run(`UPDATE records SET title=?,body=?,extra=?,editorId=?,updatedAt=?,version=version+1 WHERE id=?`,
      title,copy,extra,me.id,now(),key);
    db.audit(me.id,'record.update',key,termId,{studentId:student.id,version:row.version+1},participants(student));
    return result(readRecord(db,key,termId));
  }

  const student = findStudent(db,me,body.studentId,termId,true);
  edits(student,body.epoch);
  return append(db,me,termId,student,body,me.id);
}

// Only the validated handoff route can name a different author. The caller
// still owns the audit event, and no author is granted access by this import.
function append(db, me, termId, student, body, authorId) {
  const handoff = me.role === 'admin';
  const unique = (ok, message) => ensure(ok,message,handoff ? 'handoff_conflict' : 'conflict',409);
  const type = text(body.type,40);
  ensure(titles.has(type),'不支持这一记录类型');
  const title = text(body.title || titles.get(type),200);
  const copy = text(body.body,12000,false);
  const day = date(body.date);
  const lesson = text(body.lesson,60,false);
  const stage = text(body.stage,60,false);
  const question = text(body.question,120,false);
  const extra = detail(body.extra ?? {});
  const source = body.extra?.legacySourceId;
  if (handoff || source !== undefined) {
    ensure(typeof source === 'string' && /^[A-Za-z0-9.:_-]{1,256}$/.test(source),'请提供有效的来源编号');
    // BEGIN IMMEDIATE protects the lookup and insertion as one operation,
    // including retries that arrive with a different Idempotency-Key.
    const matches = db.all("SELECT id FROM records WHERE json_extract(extra,'$.legacySourceId')=? " +
      "UNION SELECT targetId AS id FROM audit WHERE action='record.handoff.match' " +
      "AND json_extract(detail,'$.legacySourceId')=? LIMIT 2",source,source);
    if (matches.length) {
      const existing = db.get('SELECT * FROM records WHERE id=?',matches[0].id);
      unique(matches.length === 1 && existing?.studentId === student.id && existing.termId === termId &&
        existing.authorId === authorId,'来源编号已关联其他档案或原作者，请核对后再试');
      return result(existing,true);
    }
  }
  const image = picture(body.image);
  let dedup = null, fileId = null;
  if (image) {
    if (handoff) {
      // Older records can lack a dedup key, or label the same work with a
      // different lesson/question. Never attribute their image to a new author.
      unique(!db.get('SELECT 1 FROM files f JOIN records r ON r.fileId=f.id ' +
        'WHERE f.digest=? AND r.termId=? AND r.studentId=? AND r.authorId!=? LIMIT 1',
        image.digest,termId,student.id,authorId),'这名学生的相同原图已有其他原作者，请保留原记录并核对');
    }
    dedup = hash(JSON.stringify([termId,student.id,type,lesson,stage,question,image.digest]));
    const existing = db.get('SELECT * FROM records WHERE dedup=?',dedup);
    if (existing) {
      if (handoff) {
        unique(existing.authorId === authorId,'同一份作答已有其他原作者，请核对后再交接');
        // Keep the existing record and its original metadata untouched. The
        // audit associates this alternate source with it for future retries.
        db.audit(me.id,'record.handoff.match',existing.id,termId,
          {studentId:student.id,authorId,legacySourceId:source,targetId:body.targetId},[]);
      }
      return result(existing,true);
    }
    fileId = id();
    db.run('INSERT INTO files(id,digest,mime,data) VALUES (?,?,?,?)',
      fileId,image.digest,image.mime,image.data);
  }
  if (type === 'assessment' && stage === '三关') {
    ensure(new Date(day).getUTCDay() === 1,'三关周汇总请使用当周的周一日期');
    unique(!db.get(`SELECT 1 FROM records WHERE studentId=? AND date=?
      AND type='assessment' AND stage='三关'`,student.id,day),'该学生本周测评已存在，请刷新后继续编辑');
  }
  const key = id();
  db.run(`INSERT INTO records
    (id,termId,studentId,type,title,body,date,lesson,stage,question,extra,fileId,dedup,authorId,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    key,termId,student.id,type,title,copy,day,lesson,stage,question,extra,fileId,dedup,authorId,now());
  const audit = {studentId:student.id,type};
  if (handoff) Object.assign(audit,{authorId,legacySourceId:source,targetId:body.targetId});
  db.audit(me.id,handoff ? 'record.handoff' : 'record.create',key,termId,audit,participants(student));
  return result(readRecord(db,key,termId));
}

function handoff(db, me, term, body) {
  permit(me.role === 'admin');
  const sameTerm = item => item && ['year','season','phase','subject'].every(k => item[k] === term[k]);
  unchanged(!term.archived && body.termId === term.id && sameTerm(body.term),
    '资料包的年份、季节、期次或学科与当前开放课程不一致');
  function one(entry) {
    ensure(entry && typeof entry === 'object' && !Array.isArray(entry),'请核对交接记录');
    unchanged(!('termId' in entry) || entry.termId === term.id,'记录的学期不一致');
    unchanged(!('term' in entry) || sameTerm(entry.term),'记录的课程信息不一致');
    ensure(!['id','version','fileId','editorId','createdAt','updatedAt','records'].some(k => k in entry),
      '历史交接只可追加新记录');
    for (const field of ['studentId','studentCode','studentName','classId','className','targetId','targetUsername',
      'authorId','ownerUsername','authorName']) {
      ensure(typeof entry[field] === 'string' && entry[field].trim() && entry[field].length <= 100,'交接身份信息不完整');
    }
    const student = db.get('SELECT s.*,c.name AS className,c.leadId,c.secondaryLeadId FROM teaching_students s ' +
      'JOIN teaching_classes c ON c.id=s.classId AND c.termId=s.termId WHERE s.id=? AND s.termId=?',
      entry.studentId,term.id);
    unchanged(student?.active && student.code === entry.studentCode && student.name === entry.studentName &&
      student.classId === entry.classId && student.className === entry.className,'在读学生、学号、姓名或班级不一致');
    edits(student,entry.epoch);
    unchanged(assignedTo(student,entry.targetId) && db.get("SELECT 1 FROM account_users WHERE active=1 " +
      "AND role IN ('assistant','leader') AND id=? AND username=?",entry.targetId,entry.targetUsername),
      '接手老师的身份或分工已变化');
    const author = db.get("SELECT id FROM account_users WHERE role='leader' AND active=1 AND id=? AND username=? AND name=?",
      entry.authorId,entry.ownerUsername,entry.authorName);
    unchanged(author,'原组长的姓名、账号或身份不一致');
    return append(db,me,term.id,student,entry,author.id);
  }
  if (!('records' in body)) return one(body);
  ensure(Array.isArray(body.records) && body.records.length && body.records.length <= 40,'每批请交接 1–40 条记录');
  const results = body.records.map((entry,i) => {
    try { return one(entry); }
    catch (error) {
      if (error.status) error.message = '第 ' + (i+1) + ' 条，' + error.message;
      throw error;
    }
  });
  return {results};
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

module.exports = { save, handoff, history, analyze };
