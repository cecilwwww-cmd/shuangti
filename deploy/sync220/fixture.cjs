'use strict';
// Test-only synthetic fixture. Never included in the release.
const { join } = require('node:path');
const assert = require('node:assert/strict');
const [mode,root,folder] = process.argv.slice(2);
const { open, snapshot, dailyBackup, adminInvite } = require(join(root,'server','db.cjs'));
const { api } = require(join(root,'server','api.cjs'));
(async () => {
  const db = open(folder,false);
  let service;
  try {
    if (mode === 'seed') {
      db.raw.exec("INSERT INTO users VALUES('x','admin','虚构管理员','admin','synthetic-hash',1,'2026-10-01');" +
        "INSERT INTO users VALUES('a','assistant','虚构联席','assistant',NULL,1,'2026-10-01');" +
        "INSERT INTO users VALUES('g','group','虚构组长','assistant',NULL,1,'2026-10-01');" +
        "INSERT INTO leaders VALUES('g');" +
        "INSERT INTO users VALUES('b','lead','虚构主讲','lead',NULL,1,'2026-10-01');" +
        "INSERT INTO users VALUES('other','another','虚构共同主讲','lead',NULL,1,'2026-10-01');" +
        "INSERT INTO terms VALUES('t',2026,'秋','','高中物理',0,'2026-10-01');" +
        "INSERT INTO classes VALUES('c','t','示例班','b');" +
        "INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt) VALUES('s','t','S101','虚构学生','c','a','2026-10-11');" +
        "INSERT INTO files VALUES('original','example','image/png',x'89504E470D0A1A0A00FF');" +
        "INSERT INTO records(id,termId,studentId,type,title,body,date,lesson,stage,question,fileId,authorId,createdAt) " +
        "VALUES('board','t','s','board','小黑板','示例讲评','2026-10-12','1','课中','2','original','a','2026-10-12');" +
        "INSERT INTO revisions VALUES('board',1,'a','原始标题','原始讲评','{}','2026-10-12');" +
        "INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,recordId,createdAt) " +
        "VALUES('job','t','跟进','确认订正','2026-10-14','b','a','s','board','2026-10-12');" +
        "INSERT INTO todos VALUES('todo','t','a','整理反馈','2026-10-13',0,'2026-10-12');" +
        "INSERT INTO messages(id,termId,title,body,fromId,toId,createdAt) VALUES('m','t','通知','课前准备','b','a','2026-10-12');" +
        "INSERT INTO links VALUES('l','t','示例资料','https://example.org/','web','b','[]',1,'2026-10-12');" +
        "INSERT INTO sessions VALUES('example','a',1234);" +
        "INSERT INTO invites VALUES('b','example',1234);" +
        "INSERT INTO requests VALUES('a','unit-test-only','example','{}',1234);");
      db.audit('x','fixture','s','t');
      await snapshot(db);
      return;
    }
    if (mode === 'shared') {
      db.run("INSERT INTO student_secondary_assistants VALUES('s','t','g')");
      return;
    }
    if (mode === 'co') {
      db.run("INSERT INTO class_secondary_leads VALUES('c','t','other')");
      return;
    }
    if (mode === 'duty') {
      db.run("INSERT INTO class_duties VALUES('t','c','a','qa')");
      return;
    }
    if (mode === 'write') {
      db.run("UPDATE records SET body='已订正' WHERE id='board'");
      return;
    }
    assert.equal(adminInvite(db,false,false),null);
    await dailyBackup(db);
    for (const table of ['students','sessions','messages','links','records','tasks','todos','revisions','requests','invites','classes','files','terms'])
      assert.equal(db.get('SELECT COUNT(*) AS n FROM ' + table).n,1);
    assert.equal(db.get('SELECT hex(data) AS v FROM files').v, '89504E470D0A1A0A00FF');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM users').n, 5);
    assert.equal(db.get("SELECT role FROM account_users WHERE id='g'").role,'leader');
    if (db.meta('release') === '2.2.0') {
      const { state } = require(join(root,'server','scope.cjs'));
      const me = db.get("SELECT * FROM account_users WHERE id='x'");
      assert.ok(Array.isArray(state(db,me,'t').classDuties));
    }
    assert.equal(db.get("SELECT passwordHash AS p FROM users WHERE id='x'").p,'synthetic-hash');
    service = api({db,secure:false,accounts:[],ai:undefined});
    const result = {};
    for (const name of ['config','health']) {
      const res = {writeHead(code){assert.equal(code,200);},end(text){result[name] = JSON.parse(text);}};
      await service.handle({method:'GET',headers:{}},res,new URL('http://127.0.0.1/api/'+name));
    }
    process.stdout.write(JSON.stringify(result));
  } finally {
    service?.close();
    db.raw.close();
  }
})().catch(e => {console.error(e);process.exitCode=1;});
