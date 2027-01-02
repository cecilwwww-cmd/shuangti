'use strict';

const { id, now, text, date, flag, array, linkUrl, ensure, unchanged, permit, exists, isAssignee } = require('./fields.cjs');
const { findStudent, shape, people, assignedTo } = require('./scope.cjs');

function todo(db, me, termId, key, body, remove = false) {
  if (key) {
    const row = exists(db.get('SELECT * FROM todos WHERE id=? AND termId=? AND ownerId=?',key,termId,me.id));
    if (remove) {
      db.run('DELETE FROM todos WHERE id=?',key);
      db.audit(me.id,'private.todo.remove',key,termId);
      return { ok:true };
    }
    db.run('UPDATE todos SET text=?,due=?,done=? WHERE id=?',
      text(body.text ?? row.text,1000),date(body.due ?? row.due,false),
      'done' in body ? flag(body.done) : row.done,key);
  } else {
    key = id();
    db.run('INSERT INTO todos(id,termId,ownerId,text,due,done,createdAt) VALUES(?,?,?,?,?,?,?)',
      key,termId,me.id,text(body.text,1000),date(body.due,false),flag(body.done ?? false),now());
  }
  db.audit(me.id,'private.todo.save',key,termId);
  return { todo:shape('todos',db.get('SELECT * FROM todos WHERE id=?',key)) };
}

// Resolve the entire audience before writing anything. A broadcast from a
// leader is a snapshot of current teachers, never a wildcard for future users.
function audience(db, me, termId, body) {
  const available = people(db,me,termId);
  if ('all' in body) flag(body.all);
  if (body.all) {
    permit(me.role === 'leader');
    ensure(!('toIds' in body) || !array(body.toIds).length,'全选时请勿同时指定接收人');
    ensure(available.size,'本期没有可接收的老师');
    return [...available];
  }
  const toIds = array(body.toIds);
  ensure(toIds.length,'请选择接收人');
  permit(toIds.every(target => available.has(target)));
  return toIds;
}

function task(db, me, termId, key, body) {
  if (key) {
    permit(isAssignee(me.role) || me.role === 'lead');
    const row = exists(db.get('SELECT * FROM tasks WHERE id=? AND termId=? AND toId=?',key,termId,me.id));
    if (row.studentId) findStudent(db,me,row.studentId,termId);
    ensure('done' in body || 'feedback' in body,'请填写任务进度');
    const done = 'done' in body ? flag(body.done) : row.done;
    const feedback = 'feedback' in body ? text(body.feedback,4000,false) : row.feedback;
    if (row.done !== done || row.feedback !== feedback) {
      db.run('UPDATE tasks SET done=?,feedback=?,completedAt=? WHERE id=?',
        done,feedback,done ? row.completedAt || now() : null,key);
      db.audit(me.id,'task.feedback',key,termId,{done:!!done},[row.fromId]);
    }
    return { task:shape('tasks',db.get('SELECT * FROM tasks WHERE id=?',key)) };
  }
  permit(['lead','admin','leader'].includes(me.role));
  const multiple = 'toIds' in body || body.all === true;
  ensure(!multiple || !('toId' in body),'请选择一种指定接收人的方式');
  const toIds = audience(db,me,termId,multiple ? body : {toIds:[body.toId],all:body.all ?? false});
  let studentId = text(body.studentId,60,false) || null;
  const recordId = text(body.recordId,60,false) || null;
  if (studentId || recordId) {
    permit(me.role !== 'leader');
    ensure(!multiple,'关联学生或记录时请单独指定负责老师');
    const record = recordId ? exists(db.get('SELECT studentId FROM records WHERE id=? AND termId=?',recordId,termId)) : null;
    const student = findStudent(db,me,record?.studentId || studentId,termId);
    if (studentId) ensure(studentId === student.id,'学生与关联记录不匹配');
    studentId = student.id;
    unchanged(student.active && assignedTo(student,toIds[0]),'学生归属已调整，请重新选择负责老师');
  }
  if (me.role === 'admin') {
    for (const target of toIds) {
      ensure(isAssignee(db.get('SELECT role FROM account_users WHERE id=? AND active=1',target)?.role),
        '请指定在岗联席或组长');
    }
  }
  const title = text(body.title,200), copy = text(body.body,5000,false);
  const due = date(body.due,false), createdAt = now();
  const tasks = toIds.map(toId => {
    const taskId = id();
    db.run(`INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,recordId,createdAt)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,taskId,termId,title,copy,due,me.id,toId,studentId,recordId,createdAt);
    db.audit(me.id,'task.create',taskId,termId,{toId,studentId},[toId]);
    return shape('tasks',db.get('SELECT * FROM tasks WHERE id=?',taskId));
  });
  return multiple ? { tasks } : { task:tasks[0] };
}

function message(db, me, termId, key, body) {
  if (key) {
    const row = exists(db.get('SELECT * FROM messages WHERE id=? AND termId=? AND toId=?',key,termId,me.id));
    ensure(body.read === true, '只可将消息标记为已读');
    if (!row.read) {
      db.run('UPDATE messages SET read=1 WHERE id=?',key);
      db.audit(me.id,'private.message.read',key,termId,{},[row.fromId]);
    }
    return { message:shape('messages',db.get('SELECT * FROM messages WHERE id=?',key)) };
  }
  const title = text(body.title,200), copy = text(body.body,5000,false);
  const toIds = audience(db,me,termId,body);
  const createdAt = now();
  const messages = toIds.map(toId => {
    const key = id();
    db.run('INSERT INTO messages(id,termId,title,body,fromId,toId,createdAt) VALUES(?,?,?,?,?,?,?)',
      key,termId,title,copy,me.id,toId,createdAt);
    return { id:key,termId,title,body:copy,fromId:me.id,toId,read:false,createdAt };
  });
  db.audit(me.id,'message.send',messages[0].id,termId,{count:messages.length},toIds);
  return { messages };
}

function link(db, me, termId, key, body) {
  const row = key ? exists(db.get('SELECT * FROM links WHERE id=? AND termId=? AND fromId=?',
    key,termId,me.id)) : null;
  const title = text(body.title ?? row?.title,120);
  const url = linkUrl(body.url ?? row?.url);
  const kind = body.kind ?? row?.kind;
  ensure(['feishu','web'].includes(kind),'请选择飞书或网址');
  let toIds = row ? JSON.parse(row.toIds) : [];
  if ('all' in body) flag(body.all);
  if (body.all) permit(me.role === 'leader');
  if (me.role === 'admin') {
    if ('toIds' in body) {
      toIds = array(body.toIds);
      const available = people(db,me,termId);
      permit(toIds.every(target => available.has(target)));
    } else {
      ensure(row,'请明确指定接收人，空数组表示全体老师');
    }
  } else if (me.role === 'leader') {
    if ('toIds' in body || body.all) {
      const targets = 'toIds' in body ? array(body.toIds) : [];
      toIds = !body.all && targets.length === 1 && targets[0] === me.id ? [me.id] :
        audience(db,me,termId,{toIds:targets,all:body.all || !targets.length});
    } else if (!row) {
      toIds = [me.id];
    }
    if (toIds.some(target => target !== me.id)) {
      permit(kind === 'feishu');
      // Always allow the publisher to retract a link, including after a
      // recipient has changed term or been disabled.
      if (body.active !== false && row && !('toIds' in body) && !body.all) {
        const available = people(db,me,termId);
        permit(toIds.every(target => available.has(target)));
      }
    }
  } else {
    permit(!body.toIds || array(body.toIds).every(k => k === me.id));
    toIds = [me.id];
  }
  if (row) {
    db.run('UPDATE links SET title=?,url=?,kind=?,toIds=?,active=? WHERE id=?',
      title,url,kind,JSON.stringify(toIds),'active' in body ? flag(body.active) : row.active,key);
  } else {
    key = id();
    db.run('INSERT INTO links(id,termId,title,url,kind,fromId,toIds,createdAt) VALUES(?,?,?,?,?,?,?,?)',
      key,termId,title,url,kind,me.id,JSON.stringify(toIds),now());
  }
  const previous = row ? JSON.parse(row.toIds) : toIds;
  const broadcast = !previous.length || !toIds.length;
  db.audit(me.id,me.role === 'admin' ? 'link.publish' : 'private.link.save',key,termId,{},
    broadcast ? null : [...previous,...toIds]);
  return { link:shape('links',db.get('SELECT * FROM links WHERE id=?',key)) };
}

module.exports = { todo,task,message,link };
