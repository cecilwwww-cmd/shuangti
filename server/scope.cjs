'use strict';

const { compact, text, permit, exists, unchanged, isAssignee } = require('./fields.cjs');
const { viewUser } = require('./auth.cjs');

function shape(table, row) {
  const value = { ...row };
  for (const key of ['active','done','read','archived']) if (key in value) value[key] = !!value[key];
  for (const key of ['aliases','extra','toIds','detail']) if (key in value) value[key] = JSON.parse(value[key]);
  if (table === 'records') delete value.dedup;
  if (table === 'teaching_classes' && value.secondaryLeadId == null) delete value.secondaryLeadId;
  if (table === 'teaching_students' && value.secondaryAssistantId == null) delete value.secondaryAssistantId;
  return value;
}

function collection(db, table, condition, ...params) {
  // table and condition are constants provided only by the callers in this module.
  return db.all('SELECT * FROM ' + table + ' WHERE ' + condition, ...params).map(row => shape(table, row));
}

function currentTerm(db, termId, write = false) {
  const term = exists(db.get('SELECT * FROM terms WHERE id=?', text(termId, 60)));
  if (write) unchanged(!term.archived, '该学期已封存，请到设置中切换至开放的学期');
  return term;
}

function assignedTo(student, userId) {
  return !!userId && (student.assistantId === userId || student.secondaryAssistantId === userId);
}

function findStudent(db, user, studentId, termId, write = false) {
  if (write) permit(isAssignee(user.role));
  const student = exists(db.get(`SELECT s.*, c.leadId,c.secondaryLeadId FROM teaching_students s
    JOIN teaching_classes c ON c.id=s.classId AND c.termId=s.termId WHERE s.id=? AND s.termId=?`, text(studentId, 60), termId));
  if (user.role !== 'admin') {
    const visible = student.active &&
      (user.role === 'lead' ? student.leadId === user.id || student.secondaryLeadId === user.id :
        isAssignee(user.role) && assignedTo(student,user.id));
    if (!visible && write) unchanged(false, '学生归属已经变更，请保留草稿并刷新名单');
    exists(visible);
  }
  return student;
}

function edits(student, epoch) {
  unchanged(student.epoch === epoch, '分工或学生资料已经变更，请保留草稿并刷新名单');
}

function termStaff(db, termId) {
  return db.all(`SELECT id,name,role,active FROM account_users WHERE active=1 AND
    (role IN ('assistant','leader') OR
      (role='lead' AND id IN (SELECT leadId FROM class_leads WHERE termId=?))) ORDER BY name,id`,
    termId).map(u => viewUser(u,false));
}

function people(db, user, termId) {
  const allowed = new Set();
  if (user.role === 'admin') {
    for (const row of db.all("SELECT id FROM users WHERE role!='admin' AND active=1")) allowed.add(row.id);
  } else if (user.role === 'leader') {
    for (const row of termStaff(db,termId)) if (row.id !== user.id) allowed.add(row.id);
  } else if (user.role === 'lead' || user.role === 'assistant') {
    const lead = user.role === 'lead';
    if (lead) {
      for (const row of db.all("SELECT id FROM account_users WHERE role='leader' AND active=1")) allowed.add(row.id);
    }
    const [to, from] = lead ? ['s.assistantId','c.leadId'] : ['c.leadId','s.assistantId'];
    for (const recipient of db.all(`SELECT DISTINCT u.id FROM student_assignees s JOIN class_leads c ON s.classId=c.classId AND s.termId=c.termId
      JOIN users u ON u.id=` + to + ' WHERE s.termId=? AND s.active=1 AND u.active=1 AND ' + from + '=?',
    termId, user.id)) allowed.add(recipient.id);
  }
  return allowed;
}

// Keep the cross-class assignment list separate from the user's teaching
// roster. Never add aliases, notes, attachments or activity to this projection.
function assignmentStudent({id,code,name,classId,assistantId,secondaryAssistantId,epoch}) {
  return {id,code,name,classId,assistantId,...(secondaryAssistantId ? {secondaryAssistantId} : {}),epoch};
}

function assignment(db, term) {
  if (!term || term.archived) return { students:[], classes:[], users:[] };
  return {
    students:db.all(`SELECT id,code,name,classId,assistantId,secondaryAssistantId,epoch FROM teaching_students
      WHERE termId=? AND active=1 ORDER BY code,name`,term.id).map(assignmentStudent),
    classes:db.all('SELECT id,name,leadId,secondaryLeadId FROM teaching_classes WHERE termId=? ORDER BY name',
      term.id).map(row => shape('teaching_classes',row)),
    users:termStaff(db,term.id)
  };
}

// Class duties annotate existing assignments. They never affect the teaching
// roster, contacts, or authorization to read and write student records.
function visibleDuties(db, user, term) {
  if (!term || (user.role === 'leader' && term.archived)) return [];
  const lead = user.role === 'lead' ? user.id : null;
  return db.all(`SELECT d.classId,d.assistantId,d.kind FROM class_duties d
    JOIN teaching_classes c ON c.id=d.classId AND c.termId=d.termId
    JOIN account_users u ON u.id=d.assistantId
    WHERE d.termId=? AND (? IS NULL OR c.leadId=? OR c.secondaryLeadId=?) AND u.active=1
      AND u.role IN ('assistant','leader') AND EXISTS (
        SELECT 1 FROM student_assignees s WHERE s.termId=d.termId AND s.classId=d.classId
          AND s.assistantId=d.assistantId AND s.active=1)
    ORDER BY d.classId,d.assistantId`,term.id,lead,lead,lead);
}

function taskVisible(user, task, roster) {
  if (user.role === 'admin') return true;
  if (user.id !== task.fromId && user.id !== task.toId) return false;
  return !task.studentId || roster.has(task.studentId);
}

function rosterFor(db, user, termId) {
  const classes = collection(db, 'teaching_classes', 'termId=? ORDER BY name', termId);
  const ownClasses = new Set(classes.filter(c => user.role === 'admin' ||
    (user.role === 'lead' && (c.leadId === user.id || c.secondaryLeadId === user.id))).map(c => c.id));
  const students = [];
  const frequency = new Map();
  for (const s of collection(db, 'teaching_students', 'termId=? ORDER BY code,name', termId)) {
    if (s.active) {
      for (const token of new Set([s.name, ...s.aliases].map(compact))) {
        frequency.set(token, (frequency.get(token) || 0) + 1);
      }
    }
    if (user.role === 'admin' || (s.active && (isAssignee(user.role) ?
      assignedTo(s,user.id) : user.role === 'lead' && ownClasses.has(s.classId)))) {
      students.push(s);
      ownClasses.add(s.classId);
    }
  }
  for (const s of students) {
    s.ambiguousNames = [...new Set([s.name, ...s.aliases].filter(n => frequency.get(compact(n)) > 1))];
    s.nameAmbiguous = s.ambiguousNames.includes(s.name);
  }
  return { students, classes: classes.filter(c => ownClasses.has(c.id)) };
}

function state(db, user, requested, options = {}) {
  const version = db.revision(user.id);
  // The caller authenticates on every request. Never reuse a default term or
  // treat a matching revision from another account as the caller's snapshot.
  if (requested && options.knownUser === user.id && options.knownVersion === String(version)) {
    exists(db.get('SELECT 1 FROM terms WHERE id=?', requested));
    return { unchanged:true };
  }
  const terms = collection(db, 'terms', `1 ORDER BY archived ASC, year DESC, CASE season
    WHEN '秋' THEN 4 WHEN '暑' THEN 3 WHEN '春' THEN 2 ELSE 1 END DESC, phase DESC, createdAt DESC`);
  const term = requested ? exists(terms.find(t => t.id === requested)) : terms[0] || null;
  const me = viewUser(user);
  const admin = user.role === 'admin';
  const response = { me, terms, term, users: [me], classes: [], students: [], records: [],
    todos: [], tasks: [], messages: [], links: [], version, features:{multiLead:true,multiAssistant:true} };

  if (user.role === 'leader') response.assignment = assignment(db,term);
  if (admin || user.role === 'lead' || user.role === 'leader') response.classDuties = visibleDuties(db,user,term);
  if (admin) {
    response.features.institutionalHandoff = true;
    response.compact = options.compact === true;
    response.recordCount = 0;
    response.users = db.all('SELECT * FROM account_users ORDER BY createdAt,username').map(u => viewUser(u));
    response.audit = collection(db, 'audit',
      "action NOT LIKE 'private.%' ORDER BY version DESC LIMIT 120");
  }
  if (!term) return response;

  const { students, classes } = rosterFor(db, user, term.id);
  response.students = students;
  response.classes = classes;
  const studentIds = new Set(students.map(s => s.id));
  let recordScope = 'termId=?';
  const params = [term.id];
  if (!admin) {
    const permitted = isAssignee(user.role) ? 's.assistantId=?' :
      's.classId IN (SELECT classId FROM class_leads WHERE leadId=?)';
    const roster = isAssignee(user.role) ? 'student_assignees' : 'students';
    recordScope += ' AND studentId IN (SELECT s.id FROM ' + roster + ' s WHERE s.termId=? AND s.active=1 AND ' + permitted + ')';
    params.push(term.id, user.id);
  }
  // The latest-first index lets SQLite stop after four admin rows. Teachers
  // must seek by student, otherwise it walks the entire term to avoid a sort.
  const source = admin ? 'records' : 'records INDEXED BY record_student';
  const order = ' ORDER BY date DESC,createdAt DESC,studentId,rowid';
  const sql = 'SELECT * FROM ' + source + ' WHERE ' + recordScope + order + (response.compact ? ' LIMIT 4' : '');
  response.records = db.all(sql,...params).map(row => shape('records',row));
  if (admin) response.recordCount = response.compact
    ? db.get('SELECT count(*) AS n FROM records WHERE termId=?', term.id).n
    : response.records.length;
  response.todos = collection(db, 'todos', 'termId=? AND ownerId=? ORDER BY createdAt DESC', term.id, user.id);
  response.tasks = admin ? collection(db, 'tasks', 'termId=? ORDER BY createdAt DESC',term.id) :
    collection(db, 'tasks', 'termId=? AND (toId=? OR fromId=?) ORDER BY createdAt DESC',term.id,user.id,user.id)
      .filter(task => taskVisible(user, task, studentIds));
  response.messages = collection(db, 'messages',
    'termId=? AND (toId=? OR fromId=?) ORDER BY createdAt DESC', term.id, user.id, user.id);
  response.links = collection(db, 'links', 'termId=? ORDER BY createdAt DESC', term.id).filter(link => {
    if (link.fromId === user.id) return true;
    const allowed = link.active && (!link.toIds.length || link.toIds.includes(user.id));
    delete link.toIds;
    return allowed;
  });

  if (!admin) {
    const recipients = people(db, user, term.id);
    const related = new Set(recipients);
    related.add(user.id);
    for (const { assistantId,secondaryAssistantId } of students) {
      if (assistantId) related.add(assistantId);
      if (secondaryAssistantId) related.add(secondaryAssistantId);
    }
    for (const { leadId,secondaryLeadId } of classes) {
      if (leadId) related.add(leadId);
      if (secondaryLeadId) related.add(secondaryLeadId);
    }
    for (const r of response.records) {
      related.add(r.authorId);
      if (r.editorId) related.add(r.editorId);
    }
    for (const item of [...response.tasks, ...response.messages, ...response.links]) {
      related.add(item.fromId);
      if (item.toId) related.add(item.toId);
    }
    response.users = db.all('SELECT * FROM account_users ORDER BY name').filter(u => related.has(u.id)).map(u => ({
      ...viewUser(u, u.id === user.id), canContact: recipients.has(u.id)
    }));
  }
  return response;
}

function readFile(db, user, fileId) {
  const record = exists(db.get('SELECT studentId,termId FROM records WHERE fileId=?', fileId));
  findStudent(db, user, record.studentId, record.termId);
  return exists(db.get('SELECT mime,data FROM files WHERE id=?', fileId));
}

module.exports = { shape, currentTerm, findStudent, edits, people, state, readFile, assignmentStudent, assignedTo };
