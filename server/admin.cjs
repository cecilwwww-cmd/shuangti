'use strict';

const { id, now, text, flag, array, ensure, unchanged, permit, exists, isAssignee } = require('./fields.cjs');
const { username, addUser, viewUser, issueInvite } = require('./auth.cjs');
const { shape, assignmentStudent } = require('./scope.cjs');

function account(db, me, key, body, reset, demoNames) {
  permit(me.role === 'admin');
  if (!key) {
    ensure(body.role === 'lead' || isAssignee(body.role), '请先选择联席、主讲或组长');
    const login = username(body.username);
    unchanged(!db.get('SELECT 1 FROM users WHERE username=?', login), '账号已经存在，请使用其他账号');
    key = id();
    const user = addUser(db,{id:key,name:text(body.name,60),username:login,role:body.role});
    db.audit(me.id, 'user.create', key);
    return issueInvite(db,user);
  }
  const row = exists(db.get('SELECT * FROM account_users WHERE id=?', key));
  permit(row.role !== 'admin');
  if (reset) {
    unchanged(row.active, '请先启用该老师');
    unchanged(!demoNames.includes(row.username), '示例账号的登录口令固定，可新建其他账号体验重签');
    db.audit(me.id, 'user.invite', key);
    return issueInvite(db, row);
  }
  ensure('active' in body || 'name' in body, '请选择启用、停用或修改姓名');
  ensure(!('role' in body) || body.role === row.role, '账号身份不能直接变更');
  const enabled = 'active' in body ? flag(body.active) : row.active;
  db.run('UPDATE users SET name=?,active=? WHERE id=?',
    'name' in body ? text(body.name, 60) : row.name, enabled, key);
  if (!enabled) {
    db.run('DELETE FROM sessions WHERE userId=?', key);
    db.run('DELETE FROM invites WHERE userId=?', key);
  }
  db.audit(me.id, !enabled ? 'user.disable' : row.active ? 'user.update' : 'user.enable', key);
  return { user:viewUser(db.get('SELECT * FROM account_users WHERE id=?',key)) };
}

function period(db, me, key, body) {
  permit(me.role === 'admin');
  if (key) {
    const current = exists(db.get('SELECT * FROM terms WHERE id=?', key));
    ensure(['year','subject','season','phase'].every(k => !(k in body) || body[k] === current[k]),
      '请新建学期。封存只改变读写状态，不更改原期次');
    const archived = flag(body.archived);
    db.run('UPDATE terms SET archived=? WHERE id=?', archived, key);
    db.audit(me.id, archived ? 'term.archive' : 'term.open', key, key);
  } else {
    ensure(Number.isInteger(body.year) && body.year >= 1900 && body.year <= 2199, '请输入正确的年份');
    ensure(['春','暑','秋','寒'].includes(body.season), '请选择春、暑、秋或寒');
    const subject = text(body.subject || '高中物理', 60);
    const phase = text(body.phase, 40, false);
    unchanged(!db.get('SELECT 1 FROM terms WHERE year=? AND season=? AND phase=? AND subject=?',
      body.year, body.season, phase, subject), '同一学年、学科和期次已经存在');
    key = id();
    db.run('INSERT INTO terms(id,year,season,phase,subject,archived,createdAt) VALUES (?,?,?,?,?,?,?)',
      key, body.year, body.season, phase, subject, flag(body.archived ?? false), now());
    db.audit(me.id, 'term.create', key, key);
  }
  return { term:shape('terms',db.get('SELECT * FROM terms WHERE id=?',key)) };
}

function teacher(db, targetId, role, previous) {
  if (targetId == null || targetId === '') return null;
  const row = db.get('SELECT id,role,active FROM account_users WHERE id=?', text(targetId,60));
  const matches = role === 'assistant' ? isAssignee(row?.role) : row?.role === role;
  ensure(matches && (row.active || targetId === previous), '请选择相应身份并已启用的老师');
  return row.id;
}

function classroom(db, me, termId, key, body) {
  permit(me.role === 'admin');
  const old = key ? exists(db.get('SELECT * FROM classes WHERE id=? AND termId=?',key,termId)) : null;
  const name = text(body.name ?? old?.name,100);
  const leadId = teacher(db, 'leadId' in body ? body.leadId : old?.leadId,'lead',old?.leadId);
  unchanged(!db.get('SELECT 1 FROM classes WHERE termId=? AND name=? AND id!=?',termId,name,key || ''),
    '本学期已有同名班级');
  if (key) {
    db.run('UPDATE classes SET name=?,leadId=? WHERE id=?',name,leadId,key);
    if (leadId !== old.leadId) db.run('UPDATE students SET epoch=epoch+1 WHERE classId=?',key);
  } else {
    key = id();
    db.run('INSERT INTO classes(id,termId,name,leadId) VALUES(?,?,?,?)',key,termId,name,leadId);
  }
  db.audit(me.id,old ? 'class.update' : 'class.create',key,termId,{previous: old?.leadId,leadId});
  return { class: db.get('SELECT * FROM classes WHERE id=?',key) };
}

// Pending student work follows the current assignment, without changing
// completed feedback or handing over a previous classroom's directions.
function movePending(db, key, leadId, assistantId) {
  db.run(`UPDATE tasks SET toId=? WHERE studentId=? AND done=0
    AND (fromId=? OR fromId IN (SELECT id FROM users WHERE role='admin'))`,
    assistantId,key,leadId);
}

function student(db, me, termId, key, body) {
  permit(me.role === 'admin');
  const prior = key ? exists(db.get('SELECT * FROM students WHERE id=? AND termId=?',key,termId)) : null;
  if (prior) unchanged(body.epoch === prior.epoch, '学生资料或分工已经变更，请刷新后再试');
  const classId = text(body.classId ?? prior?.classId,60);
  const group = db.get('SELECT * FROM classes WHERE id=? AND termId=?',classId,termId);
  ensure(group, '请选择本学期的班级');
  const code = text(body.code ?? prior?.code,60).normalize('NFKC');
  unchanged(!db.get('SELECT 1 FROM students WHERE code=? AND termId=? AND id!=?',code,termId,key || ''),
    '该学号本学期已存在，请核对名单或恢复原档案');
  const name = text(body.name ?? prior?.name,60);
  const aliases = 'aliases' in body ? JSON.stringify(array(body.aliases,30)) : prior?.aliases || '[]';
  const assistantId = teacher(db,'assistantId' in body ? body.assistantId : prior?.assistantId,
    'assistant',prior?.assistantId);
  const active = 'active' in body ? flag(body.active) : prior?.active ?? 1;
  if (prior) {
    db.run(`UPDATE students SET code=?,name=?,aliases=?,classId=?,assistantId=?,active=?,epoch=epoch+1
      WHERE id=?`,code,name,aliases,classId,assistantId,active,key);
    if (assistantId && active && (prior.assistantId !== assistantId || !prior.active)) {
      movePending(db,key,group.leadId,assistantId);
    }
  } else {
    key = id();
    db.run(`INSERT INTO students(id,termId,code,name,aliases,classId,assistantId,active,createdAt)
      VALUES (?,?,?,?,?,?,?,?,?)`,key,termId,code,name,aliases,classId,assistantId,active,now());
  }
  const action = !prior ? 'student.create' : !active ? 'student.exit' : !prior.active ? 'student.restore' :
    prior.assistantId !== assistantId || prior.classId !== classId ? 'student.transfer' : 'student.update';
  db.audit(me.id,action,key,termId,{
    previousClass: prior?.classId, previousAssistant: prior?.assistantId, classId, assistantId, active: !!active
  });
  return { student: shape('students',db.get('SELECT * FROM students WHERE id=?',key)) };
}

function batch(db, me, termId, body) {
  permit(me.role === 'admin');
  ensure(Array.isArray(body.students) && body.students.length && body.students.length <= 1500,
    '每次请导入 1–1500 位学生');
  const students = body.students.map((row, i) => {
    try {
      ensure(row && typeof row === 'object' && !Array.isArray(row), '请检查学生字段');
      return student(db,me,termId,null,row).student;
    } catch (error) {
      if (error.status) error.message = '第 ' + (i+1) + ' 行，' + error.message;
      throw error;
    }
  });
  return { students };
}

function transfer(db, me, termId, body) {
  permit(me.role === 'admin' || me.role === 'leader');
  ensure(Array.isArray(body.students) && body.students.length && body.students.length <= 1500,
    '每次请选择 1–1500 位学生');
  ensure(body.assistantId === null || (typeof body.assistantId === 'string' && body.assistantId.trim()),
    '请指定接手的联席或组长，取消分配请明确传入 null');
  const assistantId = teacher(db,body.assistantId,'assistant');
  const seen = new Set();
  const students = body.students.map(entry => {
    const key = text(entry?.id,60);
    ensure(!seen.has(key),'不能重复选择同一名学生');
    seen.add(key);
    const prev = db.get(`SELECT s.*,c.leadId FROM students s JOIN classes c ON c.id=s.classId
      WHERE s.id=? AND s.termId=?`,key,termId);
    unchanged(prev?.active && entry.epoch === prev.epoch,'部分学生的分工已经变化，请刷新后整批重试');
    // Keep this narrow update separate from the admin-only student editor.
    const { leadId, ...result } = prev;
    if (prev.assistantId !== assistantId) {
      db.run('UPDATE students SET assistantId=?,epoch=epoch+1 WHERE id=?',assistantId,key);
      if (assistantId) movePending(db,key,leadId,assistantId);
      db.audit(me.id,'student.transfer',key,termId,{
        previousClass:prev.classId,previousAssistant:prev.assistantId,classId:prev.classId,assistantId,active:true
      });
      result.assistantId = assistantId;
      result.epoch++;
    }
    return me.role === 'leader' ? assignmentStudent(result) : shape('students',result);
  });
  return { students };
}

module.exports = { account, period, classroom, student, batch, transfer };
