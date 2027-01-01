'use strict';

// Opt-in: node tests/pilot.cjs. No listener, network, application data or external dependencies.
// Times cover only synchronous state assembly and JSON serialization, not login, transfer or UI.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { open } = require('../server/db.cjs');
const { state } = require('../server/scope.cjs');
const { save } = require('../server/records.cjs');
const { id } = require('../server/fields.cjs');

const termId = id();
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const samples = [
  { type:'board', stage:'课中', question:'4', title:'静摩擦力方向', image:pixel,
    body:'去掉摩擦力再判断滑动趋势。', extra:{ topics:['静摩擦力'], parts:[
      {response:'沿斜面向下',answer:'沿斜面向上',status:'错误',reason:'混淆了相对滑动趋势和摩擦力方向。'}] } },
  { type:'board', stage:'出门测', question:'2', title:'速度图像', image:pixel,
    body:'能根据斜率判断加速度。', extra:{topics:['速度图像'],dimensions:{概念理解:'正确'}} },
  { type:'qa', stage:'课后', title:'运动分解', body:'水平和竖直方向分开分析。',
    extra:{topics:['平抛运动'],questionText:'水平速度会变吗？',hint:'看看水平方向是否受力。'} },
  { type:'assessment', stage:'三关', title:'本周三关', extra:{gates:['合格','合格','不合格','','','','']} }
];

function seed(db) {
  assert.ok(db.demo);
  const stamp = '2026-09-01T00:00:00.000Z';
  function teachers(n,role) {
    return Array.from({length:n},(_,i) => {
      const name = role+i;
      const user = {id:id(),role,username:name,name:'虚拟'+name,active:1};
      db.run('INSERT INTO users(id,username,name,role,createdAt) VALUES(?,?,?,?,?)',
        user.id,user.username,user.name,role,stamp);
      return user;
    });
  }
  const [admin] = teachers(1,'admin'), assistants = teachers(25,'assistant'), leads = teachers(10,'lead');
  db.run("INSERT INTO terms VALUES(?,2026,'秋','','高中物理',0,?)",termId,stamp);
  const classes = Array.from({length:30},(_,i) => {
    const key = id();
    db.run('INSERT INTO classes VALUES(?,?,?,?)',key,termId,'虚拟班'+i,leads[Math.floor(i/3)].id);
    return key;
  });
  let student;
  for (let i=0;i<1200;i++) {
    const studentId = id(), teacher = assistants[Math.floor(i/48)];
    student ??= studentId;
    db.run('INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt) VALUES(?,?,?,?,?,?,?)',
      studentId,termId,'S'+(1000+i),'虚拟学生'+i,classes[Math.floor(i/40)],teacher.id,stamp);
    for (let j=0;j<(i%3===2?16:17);j++) {
      const date = new Date(Date.UTC(2026,8,7+7*j)).toISOString().slice(0,10);
      save(db,teacher,termId,null,{studentId,epoch:1,date,lesson:String(j+1),...samples[(i+j)%4]});
    }
  }
  return {student,assistants,leads,admin};
}

function measure(db,user,round,mode,options,rows) {
  const start = performance.now();
  const response = state(db,user,termId,options);
  const ready = performance.now();
  const json = JSON.stringify(response);
  const end = performance.now();
  const ms = n => Number(n.toFixed(2));
  rows.push({round,role:user.role,mode,students:response.students?.length ?? 0,
    records:response.records?.length ?? 0,bytes:Buffer.byteLength(json),
    readMs:ms(ready-start),jsonMs:ms(end-ready),totalMs:ms(end-start)});
  return response;
}

function compare(db,roles,round,versions,rows) {
  for (const [user,count] of roles) {
    const known = {knownUser:user.id,knownVersion:String(versions.get(user))};
    const full = measure(db,user,round,'full',round ? known : {},rows);
    assert.equal(full.records.length,count+round);
    assert.equal(full.students.length,{assistant:48,lead:120,admin:1200}[user.role]);
    if (user.role === 'admin') {
      const overview = measure(db,user,round,'compact',{...(round ? known : {}),compact:true},rows);
      assert.equal(overview.recordCount,count+round);
      assert.deepEqual(overview.records,full.records.slice(0,4));
      assert.ok(rows.at(-1).bytes < rows.at(-2).bytes / 10);
    }
    const current = {knownUser:user.id,knownVersion:String(full.version),compact:user.role === 'admin'};
    assert.deepEqual(measure(db,user,round,'unchanged',current,rows),{unchanged:true});
  }
}

const root = fs.realpathSync(__dirname);
const temp = fs.mkdtempDisposableSync(path.join(root,'pilot.local.'));
let db;
try {
  db = open(temp.path,true);
  const {student,assistants,leads,admin} = db.transaction(()=>seed(db));
  const roles = [[assistants[0],800],[leads[0],2000],[admin,20000]];
  const all = [...assistants,...leads,admin];
  const versions = new Map(all.map(user=>[user,db.revision(user.id)]));
  const rows = [];
  compare(db,roles,0,versions,rows);
  db.transaction(()=>save(db,assistants[0],termId,null,{
    studentId:student,epoch:1,date:'2026-12-31',lesson:'18',...samples[2]
  }));
  const changed = all.filter(u=>db.revision(u.id)!==versions.get(u));
  assert.deepEqual(changed,roles.map(([user])=>user));
  compare(db,roles,1,versions,rows);
  console.table(rows);
  console.log('Versions changed:',changed.length,'of',all.length,'accounts.');
} finally {
  db?.raw.close();
  const target = fs.realpathSync(temp.path);
  assert.equal(path.dirname(target),root);
  assert.match(path.basename(target),/^pilot\.local\.[\w-]+$/);
  temp.remove();
}
