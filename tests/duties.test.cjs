'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { start } = require('../server/index.cjs');
const { open, listBackups, restore, snapshot } = require('../server/db.cjs');
const { seed } = require('../server/demo.cjs');
const { classDuties } = require('../server/admin.cjs');

const termId = 'autumn';
const duty = (classId,assistantId,kind) => ({classId,assistantId,kind});
const follow = duty('class-a','lu','follow');
const qa = duty('class-b','lu','qa');
const review = duty('class-a','gu','review');

// All requests use a disposable demonstration database on loopback.
async function fixture(t) {
  const dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-duties-'));
  let service;
  t.after(async () => {
    await service?.close();
    dir.remove();
  });
  service = await start({host:'127.0.0.1',port:0,dataDir:dir.path,demo:true,publicURL:''});
  const api = service.url+'/api/';
  const {accounts} = await (await fetch(api+'config')).json();
  async function login(username,invitation) {
    const account = invitation ? {username,role:invitation.user.role,code:invitation.code,
      password:require('node:crypto').randomUUID()} : accounts.find(a => a.username === username);
    const headers = {'Content-Type':'application/json','X-Role':account.role};
    async function call(method,route,data,status=200,extra) {
      const response = await fetch(api+route,{method,headers:{...headers,...extra},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
      const result = response.headers.get('content-type').startsWith('image/') ?
        Buffer.from(await response.arrayBuffer()) : await response.json();
      assert.equal(response.status,status,username+' '+method+' '+route+' '+(result.error || ''));
      if (response.headers.has('set-cookie')) headers.cookie = response.headers.get('set-cookie').split(';')[0];
      return result;
    }
    const {me} = await call('POST',invitation ? 'activate' : 'login',account);
    return {
      me,
      get:(route,status) => call('GET',route,undefined,status),
      state:() => call('GET','state?termId='+termId),
      post:(route,data,status,extra) => call('POST',route,data,status,extra),
      patch:(route,data,status) => call('PATCH',route,data,status),
      save:(duties,status,term=termId) => call('POST','class-duties',{termId:term,duties},status)
    };
  }
  const admin = await login('admin');
  const newLead = async username => login(username,await admin.post('users',{username,role:'lead',name:'虚构共同主讲'}));
  return {admin,login,newLead};
}

test('分工按班区分，同一老师跨班可不同，主讲和组长按权限读取，答疑权限与学生任务不变',async t => {
  const {admin,login} = await fixture(t);
  const lead = await login('zhou'), leader = await login('lin'), assistant = await login('lu');
  const before = await admin.state(), prior = await assistant.state(), team = await leader.state();
  assert.deepEqual(before.classDuties,[]);
  assert.equal('classDuties' in prior,false);
  for (const teacher of [lead,leader,assistant]) await teacher.save([follow],403);
  assert.deepEqual(await admin.save([follow,qa,review]),{classDuties:[follow,qa,review]});
  const after = await admin.state(), expected = [review,follow,qa];
  assert.deepEqual(after.classDuties,expected);
  assert.deepEqual((await admin.get('state?compact=1')).classDuties,expected);
  for (const key of ['students','records','tasks','messages','users']) assert.deepEqual(after[key],before[key]);
  assert.deepEqual(await assistant.state(),prior);
  assert.deepEqual((await lead.state()).classDuties,expected);
  const changed = await leader.get('state?termId=autumn&knownUser=lin&knownVersion='+team.version);
  assert.deepEqual(changed.classDuties,expected);
  assert.deepEqual(changed.assignment,team.assignment);
  assert.deepEqual(changed.students,team.students);
  const pupil = prior.students.find(s => s.classId === qa.classId);
  const {task} = await lead.post('tasks',{termId,title:'答疑跟进',toId:'lu',studentId:pupil.id});
  assert.ok((await assistant.state()).tasks.some(r => r.id === task.id));
  await admin.patch('classes/class-b',{termId,leadId:null});
  const reduced = await lead.state();
  assert.deepEqual(reduced.classDuties,[review,follow]);
  await admin.save([{...qa,kind:'follow',previous:'qa'}]);
  assert.deepEqual(await lead.state(),reduced);
  await admin.patch('terms/autumn',{archived:true});
  assert.deepEqual((await leader.state()).classDuties,[]);
  assert.deepEqual((await lead.state()).classDuties,[review,follow]);
  assert.equal((await admin.state()).classDuties.length,3);
  await admin.save([{...follow,kind:'qa',previous:'follow'}],409);
});

test('缺省前值只允许首次保存，过期写入、重复项、越期和无效分工整批回滚',async t => {
  const {admin,login} = await fixture(t);
  const second = await login('admin');
  await admin.save([{...follow,previous:null}]);
  const before = await admin.state();
  await second.save([{...follow,kind:'qa'}],409);
  await second.save([qa,{...follow,kind:'review',previous:'qa'}],409);
  await second.save([qa,{...qa,kind:'follow'}],400);
  await second.save([qa,duty('class-old','lu','qa')],409);
  await second.save([qa,duty('class-a','lin','follow')],409);
  await second.save([qa,duty('class-a','zhou','qa')],409);
  await second.save([qa,duty('class-a','gu','unknown')],400);
  await second.save([qa,{...review,previous:'unknown'}],400);
  await second.save([qa,null],400);
  await second.save([],400);
  await second.save(Array(1501).fill(qa),400);
  await second.save([duty('class-old','lu','qa')],409,'spring');
  await second.save([{...follow,previous:'follow'}]);
  assert.deepEqual(await admin.state(),before);
  await second.save([qa]);
  await admin.save([{...follow,kind:'review',previous:'follow'}]);
  await second.save([{...follow,kind:'qa',previous:'follow'}],409);
  await admin.save([{...follow,previous:'review'}]);
  assert.deepEqual((await admin.state()).classDuties,[follow,qa]);
  await admin.patch('users/lu',{active:false});
  assert.deepEqual((await admin.state()).classDuties,[]);
  await admin.save([{...follow,previous:'follow'}],409);
});

test('部分转交保留原分工，转走最后一人、换班或退出后不沿用旧标记，组长也能被标记',async t => {
  const {admin,login} = await fixture(t);
  const leader = await login('lin');
  const transfer = async (ids,assistantId) => {
    const {students} = (await leader.state()).assignment;
    return leader.post('students/transfer',{termId,assistantId,
      students:ids.map(id => ({id,epoch:students.find(s => s.id===id).epoch}))});
  };
  await admin.save([follow,qa]);
  const ids = (await admin.state()).students.filter(s => s.classId==='class-a' && s.assistantId==='lu').map(s => s.id);
  const [first,...rest] = ids;
  await transfer(rest,'gu');
  assert.deepEqual((await admin.state()).classDuties,[follow,qa]);
  await transfer([first],'lin');
  assert.deepEqual((await admin.state()).classDuties,[qa]);
  await admin.save([{...follow,kind:'review',previous:'follow'}],409);
  const assigned = duty('class-a','lin','qa');
  await admin.save([assigned]);
  assert.deepEqual((await leader.state()).classDuties,[assigned,qa]);
  const update = async patch => {
    const old = (await admin.state()).students.find(s => s.id===first);
    await admin.patch('students/'+first,{termId,epoch:old.epoch,...patch});
  };
  await update({classId:'class-b'});
  await update({classId:'class-a'});
  assert.deepEqual((await admin.state()).classDuties,[qa]);
  await admin.save([assigned]);
  await update({active:false});
  await update({active:true});
  assert.deepEqual((await admin.state()).classDuties,[qa]);
  await transfer([first],'lu');
  assert.deepEqual((await admin.state()).classDuties,[qa]);
  await admin.save([follow]);
  await transfer([first],null);
  assert.deepEqual((await admin.state()).classDuties,[qa]);
});

test('旧库升级保留原名单且不猜分工，重启与快照恢复保留已确认的分工',async t => {
  const dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-duty-upgrade-'));
  let db;
  t.after(() => {
    if (db?.raw.isOpen) db.raw.close();
    dir.remove();
  });
  db = open(dir.path,true);
  await seed(db);
  const roster = db.all('SELECT * FROM students ORDER BY id');
  db.raw.exec("DROP TABLE class_duties; DROP TABLE class_secondary_leads; DROP TABLE student_secondary_assistants; UPDATE meta SET value='2.1.0' WHERE key='release'");
  db.raw.close();
  db = open(dir.path,true);
  assert.equal(listBackups(db).filter(b => b.name.startsWith('upgrade-')).length,1);
  assert.deepEqual(db.all('SELECT * FROM students ORDER BY id'),roster);
  assert.deepEqual(db.all('SELECT * FROM class_duties'),[]);
  db.transaction(() => classDuties(db,{role:'admin',id:'admin'},termId,{duties:[qa]}));
  db.raw.close();
  db = open(dir.path,true);
  const expected = [{termId,...qa}];
  const rows = () => db.all('SELECT * FROM class_duties').map(row => ({...row}));
  assert.deepEqual(rows(),expected);
  const copy = await snapshot(db), folder = path.join(dir.path,'restored');
  restore(path.join(db.backups,copy.name),folder,true);
  db.raw.close();
  db = open(folder,true);
  assert.deepEqual(rows(),expected);
  assert.deepEqual(db.all('SELECT * FROM students ORDER BY id'),roster);
});

const allowedContacts = home => home.users.filter(u => u.canContact).map(u => u.id).sort();

test('双主讲由主控明确开通，六班共 218 位示例学生仍是唯一的 218 份档案',async t => {
  const {admin,login,newLead} = await fixture(t);
  const primary = await login('zhou'), co = await newLead('co.six');
  const assistant = await login('lu'), second = await login('gu'), leader = await login('lin');
  const {term} = await admin.post('terms',{year:2027,season:'春',phase:'双主讲测试'});
  const state = user => user.get('state?termId='+term.id);
  const rooms = [];
  for (let i=0;i<6;i++) {
    const room = (await admin.post('classes',{termId:term.id,name:'示例班 '+(i+1),leadId:'zhou',secondaryLeadId:co.me.id})).class;
    assert.equal(room.secondaryLeadId,co.me.id);
    rooms.push(room.id);
  }
  const students = Array.from({length:218},(_,i) => ({
    code:'TEST-'+(i+1),name:'示例学生 '+(i+1),classId:rooms[i%6],assistantId:'lu',
    ...(i<9 ? {secondaryAssistantId:'gu'} : {})
  }));
  const saved = await admin.post('students/batch',{termId:term.id,students});
  const ids = saved.students.map(s => s.id).sort();
  assert.equal(new Set(ids).size,218);
  for (const user of [admin,primary,co,assistant]) {
    const home = await state(user);
    assert.equal(home.features.multiLead,true);
    assert.equal(home.features.multiAssistant,true);
    assert.equal(home.students.filter(s => s.secondaryAssistantId==='gu').length,9);
    assert.deepEqual(home.students.map(s => s.id).sort(),ids);
    assert.equal(home.classes.length,6);
    assert.ok(home.classes.every(c => c.leadId==='zhou' && c.secondaryLeadId===co.me.id));
    assert.ok(['zhou',co.me.id].every(id => home.users.some(u => u.id===id)));
  }
  assert.deepEqual(allowedContacts(await state(assistant)),['zhou',co.me.id].sort());
  assert.deepEqual((await state(second)).students.map(s => s.id).sort(),saved.students.slice(0,9).map(s => s.id).sort());
  assert.deepEqual(allowedContacts(await state(second)),['zhou',co.me.id].sort());
  for (const user of [primary,co]) assert.deepEqual(allowedContacts(await state(user)),['gu','lin','lu']);
  const team = await state(leader);
  assert.equal(team.assignment.students.length,218);
  assert.equal(team.assignment.students.filter(s => s.secondaryAssistantId==='gu').length,9);
  assert.equal(team.assignment.classes.length,6);
  assert.ok(team.assignment.classes.every(c => c.secondaryLeadId===co.me.id));
  assert.ok(team.assignment.users.some(u => u.id===co.me.id));
  assert.ok(allowedContacts(team).includes(co.me.id));
  assert.deepEqual(team.students,[]);
  assert.deepEqual((await co.state()).classes,[]);
});

test('共同主讲只读指定班，撤销后原图、历史、学生任务及旧请求立即失效',async t => {
  const {admin,login,newLead} = await fixture(t);
  const primary = await login('zhou'), co = await newLead('co.one');
  const owner = await login('lu'), leader = await login('lin');
  const before = await admin.state();
  const getFile = id => 'files/'+before.records.find(r => r.id===id).fileId;
  const file = getFile('board-A101'), history = 'records/board-A101/history';
  const classroom = 'classes/class-a';
  const grant = {termId,secondaryLeadId:co.me.id,previousSecondaryLeadId:null};
  assert.deepEqual((await co.state()).classes,[]);
  await co.get(file,404);
  await co.get(history,404);
  for (const user of [co,primary,owner,leader]) await user.patch(classroom,grant,403);
  await admin.patch(classroom,grant);
  const home = await co.state();
  assert.deepEqual(home.classes.map(c => c.id),['class-a']);
  assert.equal(home.students.length,8);
  assert.ok(home.students.every(s => s.classId==='class-a' && s.epoch===2));
  assert.deepEqual(home.records,before.records.filter(r => r.studentId.startsWith('A')));
  assert.deepEqual(home.tasks,[]);
  assert.deepEqual(home.messages,[]);
  assert.deepEqual((await co.get('state?termId=spring')).records,[]);
  assert.deepEqual(await co.get(file),await primary.get(file));
  assert.deepEqual(await co.get(history),await primary.get(history));
  await co.get(getFile('board-B201'),404);
  await co.get('records/board-B201/history',404);
  await co.post('records',{termId,studentId:'A101',epoch:2},403);
  await co.patch('records/board-A101',{termId,epoch:2,version:1,title:'越权'},403);
  await co.post('analyze',{termId,id:'board-A101'},403);
  await co.post('messages',{termId,toIds:['zhou'],title:'越权',body:'示例消息'},403);
  await co.post('tasks',{termId,toId:'lu',studentId:'B201',title:'越权'},404);
  await owner.post('messages',{termId,toIds:['zhou',co.me.id],title:'示例消息',body:'共同主讲'});
  const known = state => 'state?termId=autumn&knownUser='+co.me.id+'&knownVersion='+state.version;
  const prior = await co.state();
  await admin.save([follow,qa]);
  const marked = await co.get(known(prior));
  assert.deepEqual(marked.classDuties,[follow]);
  const created = await owner.post('records',{termId,studentId:'A101',epoch:2,type:'qa',date:'2026-11-11',body:'新答疑'});
  const fresh = await co.get(known(marked));
  assert.ok(fresh.records.some(r => r.id===created.record.id));
  await owner.patch('records/'+created.record.id,{termId,epoch:2,version:1,body:'补充答疑'});
  const edited = await co.get(known(fresh));
  assert.equal(edited.records.find(r => r.id===created.record.id).body,'补充答疑');
  const taskBody = {termId,toId:'lu',recordId:'board-A101',title:'请跟进示例作答'};
  const key = {'Idempotency-Key':'co-teaching-task-1'};
  const {task} = await co.post('tasks',taskBody,200,key);
  await leader.post('students/transfer',{termId,assistantId:'gu',students:[{id:'A101',epoch:2}]});
  const moved = (await admin.state()).tasks.filter(t => t.studentId==='A101');
  assert.ok(moved.some(t => t.id===task.id));
  assert.ok(moved.some(t => t.fromId==='zhou'));
  assert.ok(moved.every(t => t.toId==='gu'));
  await admin.patch(classroom,{termId,secondaryLeadId:null,previousSecondaryLeadId:co.me.id});
  const removed = await co.state();
  for (const key of ['classes','students','records','tasks','classDuties']) assert.deepEqual(removed[key],[]);
  assert.deepEqual(allowedContacts(removed),['lin']);
  assert.ok(!allowedContacts(await owner.state()).includes(co.me.id));
  assert.ok(!(await leader.state()).assignment.users.some(u => u.id===co.me.id));
  await co.get(file,404);
  await co.get(history,404);
  await co.post('tasks',taskBody,404,key);
  await co.post('tasks',{...taskBody,toId:'gu'},403);
  await primary.get(file);
  await primary.get(history);
  const current = (await owner.state()).students.find(s => s.id==='A102');
  await owner.post('records',{termId,studentId:'A102',epoch:current.epoch,type:'note',date:'2026-11-11'});
  assert.deepEqual(await co.get(known(removed)),{unchanged:true});
});

test('双主讲旧端改名不清除授权，更换第一主讲需显式核对，禁止重复、错身份、停用和封存写入',async t => {
  const {admin,newLead} = await fixture(t);
  const co = await newLead('co.guard'), other = await newLead('other.guard');
  const route = 'classes/class-a', secondaryLeadId = co.me.id;
  for (const id of ['zhou','lu','lin','admin','missing','',false]) {
    await admin.patch(route,{termId,secondaryLeadId:id},400);
  }
  await admin.post('classes',{termId,name:'缺少第一位主讲',secondaryLeadId},400);
  await admin.patch(route,{termId,secondaryLeadId,previousSecondaryLeadId:null});
  await admin.patch(route,{termId,secondaryLeadId:null,previousSecondaryLeadId:null},409);
  const renamed = await admin.patch(route,{termId,name:'改名保留共同主讲'});
  assert.equal(renamed.class.secondaryLeadId,secondaryLeadId);
  const swap = {termId,leadId:other.me.id};
  assert.match((await admin.patch(route,swap,409)).error,/升级主控台/);
  await admin.patch(route,{...swap,secondaryLeadId},409);
  await admin.patch(route,{...swap,previousSecondaryLeadId:secondaryLeadId},409);
  const next = await admin.patch(route,{...swap,secondaryLeadId,previousSecondaryLeadId:secondaryLeadId});
  assert.equal(next.class.leadId,other.me.id);
  assert.equal(next.class.secondaryLeadId,secondaryLeadId);
  assert.ok((await co.state()).students.every(s => s.epoch===3));
  await admin.patch(route,{termId,leadId:secondaryLeadId,secondaryLeadId:'zhou',previousSecondaryLeadId:secondaryLeadId});
  assert.deepEqual((await other.state()).students,[]);
  await admin.patch('users/'+other.me.id,{active:false});
  await admin.patch(route,{termId,secondaryLeadId:other.me.id,previousSecondaryLeadId:'zhou'},400);
  await admin.patch('terms/autumn',{archived:true});
  await admin.patch(route,{termId,secondaryLeadId:null,previousSecondaryLeadId:'zhou'},409);
  assert.equal((await co.state()).classes[0].secondaryLeadId,'zhou');
});

test('共带只授权单个学生，两位老师可协同写入、查原图，附带学生任务单发给任意一人',async t => {
  const {admin,login} = await fixture(t);
  const first = await login('lu'), second = await login('lin'), lead = await login('zhou');
  const route = 'students/A101';
  const board = (await first.state()).records.find(r => r.id==='board-A101');
  const file = 'files/'+board.fileId;
  await second.get(file,404);
  const {student} = await admin.patch(route,{termId,epoch:1,secondaryAssistantId:'lin'});
  assert.equal(student.secondaryAssistantId,'lin');
  assert.equal(student.epoch,2);
  const secondHome = await second.state();
  assert.deepEqual(secondHome.students.map(s => s.id),['A101']);
  assert.ok(secondHome.records.length && secondHome.records.every(r => r.studentId==='A101'));
  assert.deepEqual(await second.get(file),await first.get(file));
  await second.get('records/board-A102/history',404);
  const save = {termId,studentId:'A101',epoch:2,type:'qa',date:'2026-12-12',body:'共带答疑'};
  await second.post('records',{...save,studentId:'A102',epoch:1},409);
  const before = await first.state();
  const {record} = await second.post('records',save);
  const after = await first.get('state?termId=autumn&knownUser=lu&knownVersion='+before.version);
  assert.equal(after.records.find(r => r.id===record.id).authorId,'lin');
  await first.patch('records/'+record.id,{termId,epoch:2,version:1,body:'共同核对'});
  await second.patch('records/'+record.id,{termId,epoch:2,version:1,body:'过期草稿'},409);
  const revised = (await second.get('records/'+record.id+'/history')).record;
  assert.equal(revised.authorId,'lin');
  assert.equal(revised.editorId,'lu');
  const item = duty('class-a','lin','qa');
  await admin.save([item]);
  assert.deepEqual((await lead.state()).classDuties,[item]);
  const task = {termId,recordId:board.id,title:'请跟进'};
  await lead.post('tasks',{...task,toId:'gu'},409);
  await lead.post('tasks',{...task,toIds:['lu','lin']},400);
  const {task:linked} = await lead.post('tasks',{...task,toId:'lin'});
  assert.ok((await second.state()).tasks.some(t => t.id===linked.id));
  await admin.patch(route,{termId,epoch:2,secondaryAssistantId:null});
  await second.get(file,404);
  await second.get('records/'+record.id+'/history',404);
  await second.post('records',save,409);
  await first.post('records',save,409);
  assert.deepEqual((await second.state()).students,[]);
  assert.deepEqual((await lead.state()).classDuties,[]);
  assert.ok((await first.state()).tasks.some(t => t.id===linked.id));
});

test('共带变更需明确核对，批量转交原子回滚，交换顺序不改任务，停用、退出立即收权',async t => {
  const {admin,login} = await fixture(t);
  const lin = await login('lin'), lead = await login('zhou'), lu = await login('lu');
  const route = 'students/A101';
  const {student} = await admin.patch(route,{termId,epoch:1,secondaryAssistantId:'lin'});
  const shared = (await lin.state()).assignment.students.find(s => s.id===student.id);
  assert.deepEqual(Object.keys(shared).sort(),['assistantId','classId','code','epoch','id','name','secondaryAssistantId']);
  const old = {id:student.id,epoch:2}, transfer = 'students/transfer';
  await admin.patch(route,{termId,epoch:2,assistantId:'gu'},409);
  const snapshot = await admin.state();
  await lin.post(transfer,{termId,assistantId:'gu',students:[{id:'A102',epoch:1},old]},409);
  await lin.post(transfer,{termId,assistantId:null,students:[old]},409);
  await lin.post(transfer,{termId,assistantId:'lin',students:[{...old,secondaryAssistantId:'lin'}]},400);
  assert.deepEqual(await admin.state(),snapshot);
  const {task} = await lead.post('tasks',{termId,toId:'lin',studentId:'A101',title:'共带老师的任务'});
  const oldTasks = (await admin.state()).tasks;
  const {students} = await lin.post(transfer,{termId,assistantId:'lin',students:[{...old,secondaryAssistantId:'lu'}]});
  assert.equal(students[0].secondaryAssistantId,'lu');
  assert.equal(students[0].epoch,3);
  assert.deepEqual((await admin.state()).tasks,oldTasks);
  await admin.patch(route,{termId,epoch:3,secondaryAssistantId:'gu'});
  const moved = (await admin.state()).tasks;
  assert.equal(moved.find(t => t.id===task.id).toId,'lin');
  assert.equal(moved.find(t => t.id!==task.id).toId,'gu');
  await lu.get('records/board-A101/history',404);
  const gu = await login('gu');
  await gu.get('records/board-A101/history');
  await admin.patch('users/gu',{active:false});
  await gu.get('records/board-A101/history',401);
  await admin.patch(route,{termId,epoch:4,secondaryAssistantId:null},409);
  const current = (await admin.state()).students.find(s => s.id==='A101');
  assert.equal(current.epoch,5);
  await admin.patch(route,{termId,epoch:5,active:false});
  await lin.get('records/board-A101/history',404);
  assert.ok(!(await lin.state()).assignment.students.some(s => s.id==='A101'));
});

test('主控创建或批量导入只允许两位不同且在岗的负责老师，改名不能清掉共带字段',async t => {
  const {admin,login} = await fixture(t);
  const lu = await login('lu');
  const item = {code:'PAIR-01',name:'虚构测试',classId:'class-a',assistantId:'lu',secondaryAssistantId:'gu'};
  for (const id of ['lu','zhou','admin','missing',false,'']) {
    await admin.post('students',{termId,...item,secondaryAssistantId:id},400);
  }
  await admin.post('students',{termId,...item,assistantId:null},400);
  await lu.post('students',{termId,...item},403);
  const original = await admin.state();
  await admin.post('students/batch',{termId,students:[item,{...item,code:'PAIR-02',secondaryAssistantId:'zhou'}]},400);
  assert.deepEqual(await admin.state(),original);
  const {student} = await admin.post('students',{termId,...item});
  assert.equal(student.secondaryAssistantId,'gu');
  const renamed = await admin.patch('students/'+student.id,{termId,epoch:student.epoch,name:'示例改名'});
  assert.equal(renamed.student.secondaryAssistantId,'gu');
  await admin.patch('terms/autumn',{archived:true});
  await admin.patch('students/'+student.id,{termId,epoch:renamed.student.epoch,secondaryAssistantId:null},409);
});

const handoffPath = 'records/handoff';
const demoPixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=';
const idem = key => ({'Idempotency-Key':'synthetic-handoff-'+key});

function handoffRow(state,legacySourceId,studentId='A101',targetId='lu',authorId='lin') {
  const student = state.students.find(s => s.id===studentId);
  const room = state.classes.find(c => c.id===student.classId);
  const target = state.users.find(u => u.id===targetId);
  const author = state.users.find(u => u.id===authorId);
  const {year,season,phase,subject} = state.term;
  return {termId,term:{year,season,phase,subject},studentId,studentCode:student.code,studentName:student.name,
    epoch:student.epoch,classId:room.id,className:room.name,targetId,targetUsername:target.username,
    authorId,ownerUsername:author.username,authorName:author.name,type:'qa',date:'2026-09-07',
    title:'示例历史答疑',body:'示例原稿',lesson:'1',stage:'课后',question:'1',extra:{legacySourceId}};
}

test('历史交接逐项核对学期、在读学生、原组长与在岗接手人，不开放普通代写',async t => {
  const {admin,login} = await fixture(t);
  const before = await admin.state(), row = handoffRow(before,'example:1');
  assert.equal(before.features.institutionalHandoff,true);
  assert.equal((await admin.get('state?compact=1')).features.institutionalHandoff,true);
  for (const name of ['zhou','lin','lu']) {
    const teacher = await login(name);
    assert.equal('institutionalHandoff' in (await teacher.state()).features,false);
    await teacher.post(handoffPath,row,403);
  }
  await admin.post('records',row,403);
  await admin.patch(handoffPath,row,403);
  for (const key of ['year','season','phase','subject']) {
    await admin.post(handoffPath,{...row,term:{...row.term,[key]:'同步实验'}},409);
    await admin.post(handoffPath,{...row,term:{...row.term,[key]:undefined}},409);
  }
  for (const key of ['studentId','studentCode','studentName','classId','className','targetId','targetUsername',
    'authorId','ownerUsername','authorName']) {
    await admin.post(handoffPath,{...row,[key]:row[key]+'x'},409);
    await admin.post(handoffPath,{...row,[key]:undefined},400);
  }
  await admin.post(handoffPath,{...row,epoch:row.epoch+1},409);
  await admin.post(handoffPath,handoffRow(before,'example:1','A101','gu'),409);
  await admin.post(handoffPath,handoffRow(before,'example:1','A101','lu','lu'),409);
  for (const legacySourceId of ['',undefined,'a/b','a'.repeat(257),123]) {
    await admin.post(handoffPath,{...row,extra:{legacySourceId}},400);
  }
  for (const key of ['id','version','fileId','editorId','createdAt','updatedAt']) {
    await admin.post(handoffPath,{...row,[key]:'x'},400);
  }
  assert.deepEqual(await admin.state(),before);
  await admin.patch('users/lin',{active:false});
  await admin.post(handoffPath,row,409);
  await admin.patch('users/lin',{active:true});
  await admin.patch('students/A101',{termId,epoch:row.epoch,active:false});
  await admin.post(handoffPath,{...row,epoch:row.epoch+1},409);
  await admin.patch('terms/autumn',{archived:true});
  await admin.post(handoffPath,row,409);
});

test('交接给共带老师保留原作者、操作人和不可改写的来源，重试不覆盖后来讲评，转交后不能重放',async t => {
  const {admin,login} = await fixture(t);
  const first = await login('lu'), second = await login('gu'), leader = await login('lin');
  await admin.patch('students/A101',{termId,epoch:1,secondaryAssistantId:'gu'});
  const before = await admin.state(), row = handoffRow(before,'example:pair_1-A.1','A101','gu');
  const {record,duplicate} = await admin.post(handoffPath,row,200,idem('pair'));
  assert.equal(duplicate,false);
  assert.equal(record.authorId,'lin');
  assert.equal(record.termId,termId);
  assert.equal(record.studentId,row.studentId);
  assert.deepEqual(record.extra,row.extra);
  const after = await admin.state();
  assert.equal(after.records.length,before.records.length+1);
  const audit = after.audit.find(a => a.targetId===record.id && a.action==='record.handoff');
  assert.equal(audit.actorId,'admin');
  assert.equal(audit.detail.authorId,'lin');
  assert.equal(audit.detail.targetId,'gu');
  assert.equal(audit.detail.legacySourceId,row.extra.legacySourceId);
  const route = 'records/'+record.id;
  await leader.get(route+'/history',404);
  await admin.patch(route,{termId,epoch:2,version:1,body:'不应生效'},403);
  await first.patch(route,{termId,epoch:2,version:1,extra:{legacySourceId:'rewrite'}},400);
  await first.patch(route,{termId,epoch:2,version:1,body:'接手人讲评',extra:{notes:'补充'}});
  const changed = (await second.patch(route,{termId,epoch:2,version:2,body:'共同讲评'})).record;
  assert.equal(changed.authorId,'lin');
  assert.equal(changed.editorId,'gu');
  assert.equal(changed.extra.legacySourceId,row.extra.legacySourceId);
  const retry = await admin.post(handoffPath,row,200,idem('pair'));
  assert.equal(retry.replayed,true);
  assert.equal(retry.duplicate,true);
  assert.deepEqual(retry.record,changed);
  assert.deepEqual(await admin.post(handoffPath,{...row,body:'替换稿'}),{record:changed,duplicate:true});
  await admin.post(handoffPath,{...row,body:'替换稿'},409,idem('pair'));
  const other = await admin.post(handoffPath,handoffRow(before,row.extra.legacySourceId,'A102'),409);
  assert.equal(other.code,'handoff_conflict');
  assert.equal((await first.get(route+'/history')).versions.length,2);
  await admin.patch('students/A101',{termId,epoch:2,secondaryAssistantId:null});
  const stale = await admin.post(handoffPath,row,409,idem('pair'));
  assert.equal(stale.code,'conflict');
  await second.get(route+'/history',404);
  assert.deepEqual((await first.get(route+'/history')).record,changed);
});

test('交接按原图与来源去重，不覆盖不同原作者或已有周测评，失败批次不留下半份资料',async t => {
  const {admin,login} = await fixture(t);
  const lu = await login('lu'), before = await admin.state();
  const row = handoffRow(before,'image:1'), {term} = row;
  const one = {...row,image:demoPixel};
  const alternate = {...one,extra:{legacySourceId:'image:2'}};
  const batch = records => ({termId,term,records});
  const issue = await admin.post(handoffPath,batch([one,{...alternate,epoch:999}]),409);
  assert.match(issue.error,/^第 2 条，/);
  assert.equal(issue.code,'conflict');
  await admin.post(handoffPath,batch([one,{...alternate,termId:'elsewhere'}]),409);
  await admin.post(handoffPath,batch([one,{...alternate,term:{...term,phase:'同步实验'}}]),409);
  await admin.post(handoffPath,batch([]),400);
  await admin.post(handoffPath,batch(Array(41).fill(one)),400);
  await admin.post(handoffPath,{...batch([one]),padding:'x'.repeat(5*1024*1024)},413);
  assert.deepEqual(await admin.state(),before);
  const {results:[first,match]} = await admin.post(handoffPath,batch([one,alternate]));
  assert.equal(first.duplicate,false);
  assert.equal(match.duplicate,true);
  assert.deepEqual(first.record,match.record);
  assert.deepEqual(await lu.get('files/'+first.record.fileId),Buffer.from(demoPixel.split(',')[1],'base64'));
  assert.deepEqual(await admin.post(handoffPath,alternate),match);
  const cross = await admin.post(handoffPath,handoffRow(before,'image:2','A102'),409);
  assert.equal(cross.code,'handoff_conflict');
  const other = {...one,question:'2',extra:{legacySourceId:'image:3'}};
  const existing = (await lu.post('records',{...other,extra:{}})).record;
  assert.equal(existing.authorId,'lu');
  const week = before.records.find(r => r.studentId==='A101' && r.type==='assessment' && r.stage==='三关');
  const assessment = {...row,type:week.type,date:week.date,stage:week.stage,extra:{legacySourceId:'week:4'}};
  const preConflict = await admin.state();
  const relabeled = {...other,lesson:'99',question:'另一题',stage:'不同环节',type:'note',extra:{legacySourceId:'image:5'}};
  for (const conflict of [other,relabeled,assessment]) {
    const blocked = await admin.post(handoffPath,batch([{...row,extra:{legacySourceId:'rolled-back'}},conflict]),409);
    assert.match(blocked.error,/^第 2 条，/);
    assert.equal(blocked.code,'handoff_conflict');
  }
  assert.deepEqual(await admin.state(),preConflict);
});

test('1040 条历史交接按 40 条分批，断线、换键与并发重试都不会重复追加',async t => {
  const {admin,login} = await fixture(t);
  const before = await admin.state(), row = handoffRow(before,'series:0');
  const other = await login('admin');
  const ids = new Set();
  for (let i=0;i<26;i++) {
    const records = Array.from({length:40},(_,j) => ({...row,extra:{legacySourceId:'series:'+(i*40+j)}}));
    const payload = {termId,term:row.term,records};
    const first = await admin.post(handoffPath,payload,200,idem('series-'+i));
    assert.equal(first.results.length,40);
    for (const [j,result] of first.results.entries()) {
      assert.equal(result.duplicate,false);
      assert.equal(result.record.extra.legacySourceId,records[j].extra.legacySourceId);
      ids.add(result.record.id);
    }
    if (i%5===0) {
      const attempts = await Promise.all([admin.post(handoffPath,payload,200,idem('series-'+i)),
        other.post(handoffPath,payload,200,idem('recovery-'+i))]);
      for (const retry of attempts) assert.ok(retry.results.every((r,k) => r.duplicate && r.record.id===first.results[k].record.id));
    }
  }
  assert.equal(ids.size,1040);
  const compact = await admin.get('state?termId=autumn&compact=1');
  assert.equal(compact.recordCount,before.records.length+1040);
  assert.equal(compact.records.length,4);
  const after = await admin.state();
  assert.equal(after.records.length,before.records.length+1040);
  assert.equal(after.records.filter(r => ids.has(r.id) && r.authorId==='lin').length,1040);
  assert.deepEqual(after.students,before.students);
  assert.deepEqual(after.classes,before.classes);
});
