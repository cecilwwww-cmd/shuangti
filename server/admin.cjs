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
  if (enabled !== row.active && isAssignee(row.role)) {
    // A draft created before a teacher was disabled must be rechecked even if
    // that same account is subsequently enabled again.
    db.run('UPDATE students SET epoch=epoch+1 WHERE active=1 AND id IN ' +
      '(SELECT id FROM student_assignees WHERE assistantId=?) AND termId IN (SELECT id FROM terms WHERE archived=0)',key);
  }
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
  const old = key ? exists(db.get('SELECT * FROM teaching_classes WHERE id=? AND termId=?',key,termId)) : null;
  const name = text(body.name ?? old?.name,100);
  const leadId = teacher(db, 'leadId' in body ? body.leadId : old?.leadId,'lead',old?.leadId);
  const explicit = Object.hasOwn(body,'secondaryLeadId');
  const checked = Object.hasOwn(body,'previousSecondaryLeadId');
  const previous = old?.secondaryLeadId ?? null;
  // An older client cannot see a co-teacher. Never silently retain or remove
  // that person's access while changing the primary teacher from such a client.
  if (previous && leadId !== old.leadId) {
    unchanged(explicit && checked,'这个班已有共同主讲，请升级主控台，核对两位主讲后再更换');
  }
  if (checked) unchanged(body.previousSecondaryLeadId === previous,'共同主讲已变化，请刷新后重新核对');
  if (explicit) ensure(body.secondaryLeadId === null ||
    (typeof body.secondaryLeadId === 'string' && body.secondaryLeadId.trim()),'请选择共同主讲，撤销时请明确传入 null');
  const secondaryLeadId = explicit ? teacher(db,body.secondaryLeadId,'lead',previous) : previous;
  ensure(!secondaryLeadId || (leadId && leadId !== secondaryLeadId),'请先指定第一位主讲，再选择另一位共同主讲');
  unchanged(!db.get('SELECT 1 FROM classes WHERE termId=? AND name=? AND id!=?',termId,name,key || ''),
    '本学期已有同名班级');
  if (key) {
    db.run('UPDATE classes SET name=?,leadId=? WHERE id=?',name,leadId,key);
    if (leadId !== old.leadId || previous !== secondaryLeadId) {
      db.run('UPDATE students SET epoch=epoch+1 WHERE classId=?',key);
    }
  } else {
    key = id();
    db.run('INSERT INTO classes(id,termId,name,leadId) VALUES(?,?,?,?)',key,termId,name,leadId);
  }
  if (secondaryLeadId !== previous) {
    if (secondaryLeadId) {
      db.run('INSERT INTO class_secondary_leads(classId,termId,secondaryLeadId) VALUES(?,?,?) ' +
        'ON CONFLICT(classId) DO UPDATE SET secondaryLeadId=excluded.secondaryLeadId',key,termId,secondaryLeadId);
    } else {
      db.run('DELETE FROM class_secondary_leads WHERE classId=? AND termId=?',key,termId);
    }
  }
  db.audit(me.id,old ? 'class.update' : 'class.create',key,termId,
    {previous:old?.leadId,leadId,previousSecondaryLeadId:previous,secondaryLeadId});
  return { class: shape('teaching_classes',db.get('SELECT * FROM teaching_classes WHERE id=?',key)) };
}

const dutyKinds = new Set(['follow','qa','review']);

function classDuties(db, me, termId, body) {
  permit(me.role === 'admin');
  ensure(Array.isArray(body.duties) && body.duties.length && body.duties.length <= 1500,
    '每次请提交 1–1500 项班级分工');
  const seen = new Set();
  const leaders = db.all("SELECT id FROM account_users WHERE role='leader' AND active=1").map(row => row.id);
  // The API encloses the whole batch in BEGIN IMMEDIATE. Check the previous
  // value per pair so edits to different teachers do not block each other.
  const classDuties = body.duties.map(entry => {
    ensure(entry && typeof entry === 'object' && !Array.isArray(entry),'请检查班级分工');
    const classId = text(entry.classId,60), assistantId = text(entry.assistantId,60);
    const kind = entry.kind, previous = entry.previous ?? null;
    ensure(dutyKinds.has(kind) && (previous === null || dutyKinds.has(previous)),'请选择有效的班级分工');
    const key = JSON.stringify([classId,assistantId]);
    ensure(!seen.has(key),'同一班级的同一位老师只能提交一次');
    seen.add(key);
    const row = db.get(`SELECT c.leadId,c.secondaryLeadId,d.kind FROM teaching_classes c
      JOIN account_users u ON u.id=? AND u.active=1 AND u.role IN ('assistant','leader')
      LEFT JOIN class_duties d ON d.termId=c.termId AND d.classId=c.id AND d.assistantId=u.id
      WHERE c.id=? AND c.termId=? AND EXISTS (
        SELECT 1 FROM student_assignees s WHERE s.termId=c.termId AND s.classId=c.id
          AND s.assistantId=u.id AND s.active=1)`,assistantId,classId,termId);
    unchanged(row,'老师或本班在读名单已变化，请刷新后重新核对');
    unchanged(row.kind === previous,'班级分工已经更新，请刷新后重新核对');
    if (previous !== kind) {
      db.run(`INSERT INTO class_duties(termId,classId,assistantId,kind) VALUES(?,?,?,?)
        ON CONFLICT(termId,classId,assistantId) DO UPDATE SET kind=excluded.kind`,termId,classId,assistantId,kind);
      db.audit(me.id,'class.duty',classId,termId,{assistantId,previous,kind},[row.leadId,row.secondaryLeadId,...leaders]);
    }
    return {classId,assistantId,kind};
  });
  return { classDuties };
}

function secondaryAssignee(db, data, prior, assistantId) {
  const previous = prior?.secondaryAssistantId ?? null;
  if (!Object.hasOwn(data,'secondaryAssistantId')) {
    unchanged(!previous || prior.assistantId === assistantId,
      '这名学生由两位老师共带，请升级工作台，核对两位负责老师后再转交');
    return previous;
  }
  const value = data.secondaryAssistantId;
  ensure(value === null || (typeof value === 'string' && value.trim()),'请选择另一位负责老师，取消共带请明确传入 null');
  const second = teacher(db,value,'assistant',previous);
  ensure(!second || (assistantId && assistantId !== second),'请指定两位不同的在岗联席或组长');
  if (second && (second !== previous || prior?.assistantId !== assistantId)) {
    teacher(db,assistantId,'assistant');
    teacher(db,second,'assistant');
  }
  return second;
}

function setSecondary(db, key, termId, secondaryAssistantId) {
  if (secondaryAssistantId) {
    db.run('INSERT INTO student_secondary_assistants(studentId,termId,secondaryAssistantId) VALUES(?,?,?) ' +
      'ON CONFLICT(studentId) DO UPDATE SET secondaryAssistantId=excluded.secondaryAssistantId',key,termId,secondaryAssistantId);
  } else {
    db.run('DELETE FROM student_secondary_assistants WHERE studentId=? AND termId=?',key,termId);
  }
}

// Run after BOTH owner fields have been stored. Swapping their order should
// neither clear a class duty nor re-address a task that still has its owner.
function reconcileOwners(db, prior, classId, assistantId, secondaryAssistantId, active) {
  if (prior.active) {
    for (const owner of [prior.assistantId,prior.secondaryAssistantId]) {
      if (!owner || (active && classId === prior.classId && (owner === assistantId || owner === secondaryAssistantId))) continue;
      db.run('DELETE FROM class_duties WHERE termId=? AND classId=? AND assistantId=? ' +
        'AND NOT EXISTS (SELECT 1 FROM student_assignees s WHERE s.termId=class_duties.termId ' +
        'AND s.classId=class_duties.classId AND s.assistantId=class_duties.assistantId AND s.active=1)',
        prior.termId,prior.classId,owner);
    }
  }
  if (!active || !assistantId || (prior.active && assistantId === prior.assistantId &&
      secondaryAssistantId === prior.secondaryAssistantId)) return;
  // Pending work follows its own replacement. A remaining co-teacher keeps
  // their tasks, and completed receipts always keep the original recipient.
  db.run('UPDATE tasks SET toId=CASE WHEN toId=? THEN ? ELSE ? END WHERE studentId=? AND done=0 ' +
    'AND toId NOT IN (?,?) AND (fromId IN (SELECT leadId FROM class_leads WHERE classId=?) ' +
    "OR fromId IN (SELECT id FROM users WHERE role='admin'))",
    prior.secondaryAssistantId,secondaryAssistantId || assistantId,assistantId,prior.id,
    assistantId,secondaryAssistantId || assistantId,classId);
}

function student(db, me, termId, key, body) {
  permit(me.role === 'admin');
  const prior = key ? exists(db.get('SELECT * FROM teaching_students WHERE id=? AND termId=?',key,termId)) : null;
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
  const secondaryAssistantId = secondaryAssignee(db,body,prior,assistantId);
  const active = 'active' in body ? flag(body.active) : prior?.active ?? 1;
  if (prior) {
    db.run(`UPDATE students SET code=?,name=?,aliases=?,classId=?,assistantId=?,active=?,epoch=epoch+1
      WHERE id=?`,code,name,aliases,classId,assistantId,active,key);
  } else {
    key = id();
    db.run(`INSERT INTO students(id,termId,code,name,aliases,classId,assistantId,active,createdAt)
      VALUES (?,?,?,?,?,?,?,?,?)`,key,termId,code,name,aliases,classId,assistantId,active,now());
  }
  if ((prior?.secondaryAssistantId ?? null) !== secondaryAssistantId) setSecondary(db,key,termId,secondaryAssistantId);
  if (prior) reconcileOwners(db,prior,classId,assistantId,secondaryAssistantId,active);
  const action = !prior ? 'student.create' : !active ? 'student.exit' : !prior.active ? 'student.restore' :
    prior.assistantId !== assistantId || prior.secondaryAssistantId !== secondaryAssistantId ||
    prior.classId !== classId ? 'student.transfer' : 'student.update';
  db.audit(me.id,action,key,termId,{
    previousClass: prior?.classId, previousAssistant: prior?.assistantId, previousSecondaryAssistant: prior?.secondaryAssistantId,
    classId, assistantId, secondaryAssistantId, active: !!active
  });
  return { student: shape('teaching_students',db.get('SELECT * FROM teaching_students WHERE id=?',key)) };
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
    const prev = db.get(`SELECT * FROM teaching_students WHERE id=? AND termId=?`,key,termId);
    unchanged(prev?.active && entry.epoch === prev.epoch,'部分学生的分工已经变化，请刷新后整批重试');
    // Keep this narrow update separate from the admin-only student editor.
    const result = { ...prev };
    const secondaryAssistantId = secondaryAssignee(db,entry,prev,assistantId);
    if (prev.assistantId !== assistantId || prev.secondaryAssistantId !== secondaryAssistantId) {
      db.run('UPDATE students SET assistantId=?,epoch=epoch+1 WHERE id=?',assistantId,key);
      if (prev.secondaryAssistantId !== secondaryAssistantId) setSecondary(db,key,termId,secondaryAssistantId);
      reconcileOwners(db,prev,prev.classId,assistantId,secondaryAssistantId,true);
      db.audit(me.id,'student.transfer',key,termId,{
        previousClass:prev.classId,previousAssistant:prev.assistantId,previousSecondaryAssistant:prev.secondaryAssistantId,
        classId:prev.classId,assistantId,secondaryAssistantId,active:true
      });
      result.assistantId = assistantId;
      result.secondaryAssistantId = secondaryAssistantId;
      result.epoch++;
    }
    return me.role === 'leader' ? assignmentStudent(result) : shape('teaching_students',result);
  });
  return { students };
}

module.exports = { account, period, classroom, classDuties, student, batch, transfer };
