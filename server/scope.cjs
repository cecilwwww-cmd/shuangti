'use strict';

const { compact, text, permit, exists, unchanged, isAssignee } = require('./fields.cjs');
const { viewUser } = require('./auth.cjs');

function shape(table, row) {
  const value = { ...row };
  for (const key of ['active','done','read','archived']) if (key in value) value[key] = !!value[key];
  for (const key of ['aliases','extra','toIds','detail']) if (key in value) value[key] = JSON.parse(value[key]);
  if (table === 'records') delete value.dedup;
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

function findStudent(db, user, studentId, termId, write = false) {
  if (write) permit(isAssignee(user.role));
  const student = exists(db.get(`SELECT s.*, c.leadId FROM students s
    JOIN classes c ON c.id=s.classId WHERE s.id=? AND s.termId=?`, text(studentId, 60), termId));
  if (user.role !== 'admin') {
    const visible = student.active &&
      (user.role === 'lead' ? student.leadId === user.id :
        isAssignee(user.role) && student.assistantId === user.id);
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
      (role='lead' AND id IN (SELECT leadId FROM classes WHERE termId=?))) ORDER BY name,id`,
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
    for (const recipient of db.all(`SELECT DISTINCT u.id FROM students s JOIN classes c ON s.classId=c.id
      JOIN users u ON u.id=` + to + ' WHERE s.termId=? AND s.active=1 AND u.active=1 AND ' + from + '=?',
    termId, user.id)) allowed.add(recipient.id);
  }
  return allowed;
}

// Keep the cross-class assignment list separate from the user's teaching
// roster. Never add aliases, notes, attachments or activity to this projection.
function assignmentStudent({id,code,name,classId,assistantId,epoch}) {
  return {id,code,name,classId,assistantId,epoch};
}

function assignment(db, term) {
  if (!term || term.archived) return { students:[], classes:[], users:[] };
  return {
    students:db.all(`SELECT id,code,name,classId,assistantId,epoch FROM students
      WHERE termId=? AND active=1 ORDER BY code,name`,term.id).map(assignmentStudent),
    classes:db.all('SELECT id,name,leadId FROM classes WHERE termId=? ORDER BY name',term.id),
    users:termStaff(db,term.id)
  };
}

function taskVisible(user, task, roster) {
  if (user.role === 'admin') return true;
  if (user.id !== task.fromId && user.id !== task.toId) return false;
  return !task.studentId || roster.has(task.studentId);
}

function rosterFor(db, user, termId) {
  const classes = collection(db, 'classes', 'termId=? ORDER BY name', termId);
  const ownClasses = new Set(classes.filter(c => user.role === 'admin' ||
    (user.role === 'lead' && c.leadId === user.id)).map(c => c.id));
  const students = [];
  const frequency = new Map();
  for (const s of collection(db, 'students', 'termId=? ORDER BY code,name', termId)) {
    if (s.active) {
      for (const token of new Set([s.name, ...s.aliases].map(compact))) {
        frequency.set(token, (frequency.get(token) || 0) + 1);
      }
    }
    if (user.role === 'admin' || (s.active && (isAssignee(user.role) ?
      user.id === s.assistantId : user.role === 'lead' && ownClasses.has(s.classId)))) {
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
    todos: [], tasks: [], messages: [], links: [], version };

  if (user.role === 'leader') response.assignment = assignment(db,term);
  if (admin) {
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
    recordScope += ' AND studentId IN (SELECT s.id FROM students s JOIN classes c ON c.id=s.classId' +
      ' WHERE s.termId=? AND s.active=1 AND ' + (isAssignee(user.role) ? 's.assistantId' : 'c.leadId') + '=?)';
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
    for (const { assistantId } of students) if (assistantId) related.add(assistantId);
    for (const { leadId } of classes) if (leadId) related.add(leadId);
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

module.exports = { shape, currentTerm, findStudent, edits, people, state, readFile, assignmentStudent };
