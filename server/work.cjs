'use strict';

const { id, now, text, date, flag, array, linkUrl, ensure, unchanged, permit, exists } = require('./fields.cjs');
const { findStudent, shape, people } = require('./scope.cjs');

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

function task(db, me, termId, key, body) {
  if (key) {
    permit(me.role === 'assistant');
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
  } else {
    permit(['lead','admin'].includes(me.role));
    const toId = text(body.toId,60);
    permit(people(db,me,termId).has(toId));
    ensure(db.get("SELECT 1 FROM users WHERE id=? AND role='assistant' AND active=1",toId),
      '请指定当前联席');
    let studentId = text(body.studentId,60,false) || null;
    const recordId = text(body.recordId,60,false) || null;
    if (recordId) {
      const record = exists(db.get('SELECT studentId FROM records WHERE id=? AND termId=?',recordId,termId));
      if (studentId) ensure(studentId === record.studentId,'学生与关联记录不匹配');
      studentId = record.studentId;
    }
    if (studentId) {
      const student = findStudent(db,me,studentId,termId);
      unchanged(student.active && student.assistantId === toId,'学生归属已调整，请重新选择联席');
    }
    key = id();
    db.run(`INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,recordId,createdAt)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,key,termId,text(body.title,200),text(body.body,5000,false),
      date(body.due,false),me.id,toId,studentId,recordId,now());
    db.audit(me.id,'task.create',key,termId,{toId,studentId},[toId]);
  }
  return { task:shape('tasks',db.get('SELECT * FROM tasks WHERE id=?',key)) };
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
  const available = people(db,me,termId);
  const toIds = array(body.toIds);
  ensure(toIds.length,'请选择接收人');
  permit(toIds.every(target => available.has(target)));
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
  if (me.role === 'admin') {
    if ('toIds' in body) {
      toIds = array(body.toIds);
      const available = people(db,me,termId);
      permit(toIds.every(target => available.has(target)));
    } else {
      ensure(row,'请明确指定接收人，空数组表示全体老师');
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
