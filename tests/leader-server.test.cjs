'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start } = require('../server/index.cjs');
const { open, restore, listBackups } = require('../server/db.cjs');
const { seed } = require('../server/demo.cjs');

const termId = 'autumn';
const password = 'Fictional test password 428';
const item = {termId,title:'本周作业',body:'下课前反馈'};
const link = {...item,kind:'feishu',url:'https://example.org/course'};
const ids = rows => rows.map(r=>r.id).sort();
const recipients = rows => rows.map(r=>r.toId).sort();
const assignmentKeys = ['assistantId','classId','code','epoch','id','name'];

async function fixture(t, options = {}, setup) {
  const parent = fs.realpathSync(os.tmpdir());
  const temp = fs.mkdtempDisposableSync(path.join(parent,'shuangti-leader-'));
  const dataDir = temp.path;
  const services = [];
  t.after(async () => {
    for (const service of services) await service.close();
    assert.equal(path.dirname(fs.realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-leader-[\w-]+$/);
    temp.remove();
  });
  if (setup) await setup(dataDir);
  async function launch(dir = dataDir) {
    const service = await start({host:'127.0.0.1',port:0,publicURL:'',demo:true,...options,dataDir:dir});
    services.push(service);
    const base = service.url+'/api/';
    const config = await (await fetch(base+'config')).json();
    function client(role) {
      const browser = {headers:{'X-Role':role,'Content-Type':'application/json'}};
      async function request(method,route,body,status = 200,extra = {}) {
        const response = await fetch(base+route,{
          method,headers:{...browser.headers,...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)
        });
        const result = response.headers.get('content-type').startsWith('image/') ?
          Buffer.from(await response.arrayBuffer()) : await response.json();
        assert.equal(response.status,status,role+' '+method+' '+route+' '+(result.error || ''));
        if (response.headers.has('set-cookie')) browser.headers.cookie = response.headers.get('set-cookie').split(';')[0];
        if (result.me) browser.me = result.me;
        return result;
      }
      browser.get = (r,s,h)=>request('GET',r,undefined,s,h);
      browser.state = (term=termId)=>browser.get('state?termId='+term);
      browser.post = (r,b,s,h)=>request('POST',r,b,s,h);
      browser.patch = (r,b,s)=>request('PATCH',r,b,s);
      browser.activate = (username,code,s)=>browser.post('activate',{role,username,code,password},s);
      browser.login = (username,s)=>browser.post('login',{role,username,password},s);
      return browser;
    }
    async function signed(username) {
      const account = config.accounts.find(a=>a.username === username);
      const browser = client(account.role);
      await browser.post('login',account);
      return browser;
    }
    return {...service,base,config,client,signed,dataDir:dir,launch};
  }
  return launch();
}

async function events(t, f, client) {
  const stop = new AbortController();
  t.after(()=>stop.abort());
  const response = await fetch(f.base+'events?role='+client.me.role,{
    headers:{cookie:client.headers.cookie},signal:AbortSignal.any([stop.signal,AbortSignal.timeout(12000)])
  });
  assert.equal(response.status,200);
  const reader = response.body.getReader();
  let pending = '';
  return async () => {
    for (;;) {
      const boundary = pending.indexOf('\n\n');
      if (boundary >= 0) {
        const packet = pending.slice(0,boundary);
        pending = pending.slice(boundary+2);
        const data = packet.split('\n').find(line=>line.startsWith('data: '));
        if (data) {
          const value = JSON.parse(data.slice(6));
          assert.deepEqual(Object.keys(value),['version']);
          return value.version;
        }
      } else {
        const {done,value} = await reader.read();
        if (done) return null;
        pending += Buffer.from(value).toString('utf8');
      }
    }
  };
}

test('组长 · 正式库邀约、独立会话、重签停用与备份恢复',async t=>{
  const f = await fixture(t,{demo:false});
  assert.deepEqual(f.config.roles,['assistant','lead','leader','admin']);
  assert.deepEqual(f.config.accounts,[]);
  const admin = f.client('admin'), leader = f.client('leader'), assistant = f.client('assistant');
  await admin.activate('admin',f.initialInvite.code);
  const newUser = {name:'示例组长',username:'group-one',role:'leader'};
  const {user,code} = await admin.post('users',newUser);
  assert.equal(user.role,'leader');
  assert(!user.activated);
  await assistant.activate(user.username,code,400);
  await leader.activate(user.username,code);
  assert.equal(leader.me.role,'leader');
  assert.match(leader.headers.cookie,/-leader=/);
  assert.deepEqual((await leader.get('state')).assignment,{students:[],classes:[],users:[]});
  await assistant.login(user.username,401);
  await assistant.get('state',401,{cookie:leader.headers.cookie.replace('-leader=','-assistant=')});
  await leader.post('users',{...newUser,username:'other'},403);
  await leader.post('users/'+user.id+'/invite',{},403);
  await leader.patch('users/'+user.id,{role:'admin',name:'越权'},403);
  await leader.post('terms',{year:2028,season:'秋'},403);
  await leader.post('backups',{},403);
  await leader.get('backups',403);
  await admin.patch('users/'+user.id,{name:'越权',role:'assistant'},400);
  const issued = await admin.post('users/'+user.id+'/invite',{});
  assert.equal(issued.user.role,'leader');
  await leader.get('state',401);
  await leader.activate(user.username,code,400);
  await leader.activate(user.username,issued.code);
  await admin.patch('users/'+user.id,{active:false});
  await leader.get('state',401);
  await leader.login(user.username,401);
  const enabled = await admin.patch('users/'+user.id,{active:true});
  assert.equal(enabled.user.role,'leader');
  await leader.login(user.username);
  const {backup} = await admin.post('backups',{});
  const dir = path.join(f.dataDir,'restore');
  restore(path.join(f.dataDir,'production','backups',backup.name),dir,false);
  const restored = (await f.launch(dir)).client('leader');
  await restored.get('state',401,{cookie:leader.headers.cookie});
  await restored.login(user.username);
  assert.equal(restored.me.id,user.id);
  assert.equal(restored.me.role,'leader');
});

test('组长 · 旧演示库只增加一位组长，保留原用户和重名账号，重复启动不再增补',async t=>{
  let previousTask;
  const f = await fixture(t,{},dir=>{
    const db = open(dir,true);
    try {
      // beta.2 had neither the leader extension nor the pending task index.
      db.raw.exec("DROP VIEW temp.account_users; DROP TABLE leaders; DROP INDEX task_pending_student");
      db.run("INSERT INTO meta VALUES('seeded','yes')");
      db.run("UPDATE meta SET value='2.1.0-beta.2' WHERE key='release'");
      db.run("INSERT INTO users VALUES ('admin','admin','林老师','admin',NULL,1,'2026-01-01')");
      db.run("INSERT INTO users VALUES ('lin','lin','同名联席','assistant',NULL,1,'2026-01-02')");
      db.run("INSERT INTO terms VALUES ('autumn',2026,'秋','','高中物理',0,'2026-01-01')");
      db.run("INSERT INTO classes VALUES ('class-a','autumn','示例班',NULL)");
      db.run("INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt) VALUES ('x','autumn','1','示例生','class-a','lin','2026-01-02')");
      db.run(`INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,done,feedback,createdAt,completedAt)
        VALUES ('old-job','autumn','往期任务','','','admin','lin','x',1,'升级前已回复','2026-01-02','2026-01-03')`);
      previousTask = db.get("SELECT * FROM tasks WHERE id='old-job'");
    } finally { db.raw.close(); }
  });
  const {username} = f.config.accounts.find(a=>a.role === 'leader');
  assert.notEqual(username,'lin');
  const leader = await f.signed(username);
  const home = await leader.state();
  assert.equal(home.assignment.students[0].assistantId,'lin');
  assert.deepEqual(home.tasks,[]);
  const {task} = await leader.post('tasks',{...item,toId:'lin'});
  assert.equal(task.fromId,leader.me.id);
  assert.equal(task.toId,'lin');
  await f.close();
  const next = await f.launch();
  assert.equal(next.config.accounts.find(a=>a.role === 'leader').username,username);
  const restarted = await next.signed(username);
  assert.deepEqual((await restarted.state()).tasks,[task]);
  await next.close();
  const db = open(f.dataDir,true);
  try {
    assert.equal(db.get('SELECT count(*) AS n FROM users').n,3);
    assert.equal(db.get('SELECT count(*) AS n FROM leaders').n,1);
    assert.equal(db.get("SELECT role FROM account_users WHERE username='lin'").role,'assistant');
    assert.equal(db.get("SELECT passwordHash FROM users WHERE username='lin'").passwordHash,null);
    assert.equal(db.get("SELECT name FROM users WHERE username='lin'").name,'同名联席');
    assert.equal(db.get('SELECT epoch FROM students').epoch,1);
    assert.deepEqual(db.get("SELECT * FROM tasks WHERE id='old-job'"),previousTask);
    assert.equal(listBackups(db).filter(row=>row.name.startsWith('upgrade-')).length,1);
    assert.deepEqual(db.all('PRAGMA foreign_key_check'),[]);
  } finally { db.raw.close(); }
});

test('组长 · 分配与档案分开，跨班批量原子转交、取消、原图回收、历史和封存',async t=>{
  const f = await fixture(t,{analyze:async record=>({title:'已分析',body:record.body})});
  const [lin,lu,gu,zhou,admin] = await Promise.all(['lin','lu','gu','zhou','admin'].map(f.signed));
  await admin.patch('students/A102',{termId,epoch:1,aliases:['不公开的别名']});
  await admin.patch('students/B208',{termId,epoch:1,active:false});
  const home = await lin.state();
  assert.equal(home.me.role,'leader');
  assert.equal(home.assignment.students.length,15);
  assert.deepEqual(ids(home.assignment.classes),['class-a','class-b']);
  assert.deepEqual(ids(home.assignment.users),['gu','lin','lu','zhou']);
  for (const row of home.assignment.students) assert.deepEqual(Object.keys(row).sort(),assignmentKeys);
  for (const u of home.assignment.users) assert.deepEqual(Object.keys(u).sort(),['active','id','name','role']);
  for (const key of ['records','students','classes','tasks']) assert.deepEqual(home[key],[]);
  assert(!JSON.stringify(home).includes('不公开的别名'));
  for (const other of [admin,lu,gu,zhou]) assert(!('assignment' in await other.state()));
  const initial = await lu.state();
  const board = initial.records.find(r=>r.id==='board-A101');
  const file = 'files/'+board.fileId, history = 'records/'+board.id+'/history';
  const data = {termId,studentId:'A101',epoch:1,type:'qa',date:'2026-12-22',body:'思路'};
  await lin.get(file,404);
  await lin.get(history,404);
  await lin.post('records',data,409);
  await lin.post('analyze',{termId,id:board.id},409);
  await lin.post('classes',{termId,name:'越权'},403);
  await lin.patch('students/A101',{termId,epoch:1,name:'越权'},403);
  await lin.post('students',{termId,...data},403);
  await lin.post('students/batch',{termId,students:[data]},403);
  await admin.post('classes',{termId,name:'无效身份',leadId:'lin'},400);
  const transfer = 'students/transfer';
  const batch = {termId,assistantId:'lin',students:[{id:'A101',epoch:1},{id:'B203',epoch:1}]};
  for (const other of [lu,zhou]) await other.post(transfer,batch,403);
  for (const assistantId of [undefined,'','admin','zhou','missing']) await lin.post(transfer,{...batch,assistantId},400);
  for (const last of [{id:'B203',epoch:2},{id:'B208',epoch:2},{id:'old-A101',epoch:1}]) {
    await lin.post(transfer,{...batch,students:[batch.students[0],last]},409);
  }
  await lin.post(transfer,{...batch,students:[batch.students[0],batch.students[0]]},400);
  assert.deepEqual((await lin.state()).assignment,home.assignment);
  const next = await events(t,f,lu);
  const revision = await next();
  const moved = await lin.post(transfer,batch);
  assert((await next())>revision);
  for (const row of moved.students) {
    assert.deepEqual(Object.keys(row).sort(),assignmentKeys);
    assert.equal(row.epoch,2);
    assert.equal(row.assistantId,'lin');
  }
  const own = await lin.state();
  assert.deepEqual(ids(own.students),['A101','B203']);
  assert(own.records.length>1 && own.records.every(r=>['A101','B203'].includes(r.studentId)));
  assert(own.records.some(r=>r.id===board.id));
  assert(own.tasks.some(x=>x.studentId==='A101' && x.toId==='lin'));
  assert(!(await lu.state()).tasks.some(x=>x.studentId==='A101'));
  await lu.get(file,404);
  await lu.get(history,404);
  await lu.post('records',data,409);
  await lin.get(file);
  await lin.get(history);
  const idem = {'Idempotency-Key':'leader-record-001'};
  const payload = {...data,epoch:2};
  const {record} = await lin.post('records',payload,200,idem);
  assert.equal(record.authorId,'lin');
  assert.equal((await lin.post('analyze',{termId,id:record.id,epoch:2})).title,'已分析');
  await lin.patch('records/'+record.id,{termId,epoch:2,version:1,body:'修订'});
  assert.equal((await lin.get('records/'+record.id+'/history')).versions.length,1);
  await zhou.post('tasks',{...item,toId:'lu',studentId:'A101'},409);
  await zhou.post('tasks',{...item,toId:'lin',recordId:'board-A102'},409);
  const {task} = await zhou.post('tasks',{...item,toId:'lin',recordId:board.id});
  await lin.patch('tasks/'+task.id,{termId,feedback:'已复核',done:true});
  const pending = own.tasks.find(x=>x.studentId==='A101');
  const unassigned = await lin.post(transfer,{termId,assistantId:null,students:[{id:'A101',epoch:2}]});
  assert.equal(unassigned.students[0].assistantId,null);
  assert.equal(unassigned.students[0].epoch,3);
  await lin.get(file,404);
  await lin.get(history,404);
  await lin.post('records',payload,404,idem);
  await lin.patch('tasks/'+pending.id,{termId,done:true},404);
  assert(!(await lin.state()).tasks.some(x=>x.studentId==='A101'));
  await lin.post(transfer,{termId,assistantId:'gu',students:[{id:'A101',epoch:3}]});
  const received = await gu.state();
  assert(received.tasks.some(x=>x.id===pending.id));
  assert(!received.tasks.some(x=>x.id===task.id));
  assert.equal((await zhou.state()).tasks.find(x=>x.id===task.id).feedback,'已复核');
  assert(received.records.some(r=>r.id===record.id));
  await gu.get(file);
  await admin.patch('students/A101',{termId,epoch:4,assistantId:'lin'});
  await lin.post('records',payload,409,idem);
  await admin.patch('terms/'+termId,{archived:true});
  assert.deepEqual((await lin.state()).assignment,{classes:[],students:[],users:[]});
  await lin.get(file);
  for (const [route,body] of [[transfer,batch],['records',payload],['messages',{...item,all:true}],
    ['tasks',{...item,all:true}],['links',{...link,all:true}],['todos',{termId,text:'封存期'}]]) {
    await lin.post(route,body,409);
  }
});

test('组长 · 1500 人跨班转交，末行冲突回滚全部任务，重复分配不推进版本',async t=>{
  const students = Array.from({length:1500},(_,i)=>({id:'extra-'+i,epoch:1}));
  const f = await fixture(t,{},async dir=>{
    const db = open(dir,true);
    try {
      await seed(db);
      db.transaction(()=>{
        for (const [index,{id}] of students.entries()) {
          db.run(`INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt)
            VALUES (?,'autumn',?,?,?,'lu','2026-09-01')`,id,id,'示例生'+index,index%2?'class-a':'class-b');
          db.run(`INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,createdAt)
            VALUES (?,'autumn','跟进','','','zhou','lu',?,'2026-09-01')`,'job-'+index,id);
        }
      });
    } finally { db.raw.close(); }
  });
  const [lin,lu] = await Promise.all([f.signed('lin'),f.signed('lu')]);
  const route = 'students/transfer';
  const body = {termId,assistantId:'lin',students};
  const before = await lin.state();
  await lin.post(route,{...body,students:[...students,{id:'A101',epoch:1}]},400);
  await lin.post(route,{...body,students:students.with(-1,{...students.at(-1),epoch:2})},409);
  assert.deepEqual(await lin.state(),before);
  assert.equal((await lu.state()).tasks.filter(x=>x.id.startsWith('job-')).length,students.length);
  const moved = await lin.post(route,body);
  assert.equal(moved.students.length,students.length);
  assert(moved.students.every(x=>x.epoch===2 && x.assistantId==='lin'));
  const after = await lin.state();
  assert.equal(after.students.length,students.length);
  assert.equal(after.tasks.length,students.length);
  assert(after.tasks.every(x=>x.toId==='lin'));
  assert(!(await lu.state()).tasks.some(x=>x.id.startsWith('job-')));
  await lin.post(route,{...body,students:moved.students.map(({id,epoch})=>({id,epoch}))});
  assert.equal((await lin.state()).version,after.version);
});

test('组长 · 点选主讲和两位联席，每人独立反馈，并发重试不重发也不覆盖进度',async t=>{
  const f = await fixture(t);
  const [lin,zhou,lu,gu,admin] = await Promise.all(['lin','zhou','lu','gu','admin'].map(f.signed));
  const {user,code} = await admin.post('users',{role:'assistant',username:'spare',name:'未选中的联席'});
  const spare = f.client('assistant');
  await spare.activate(user.username,code);
  assert((await lin.state()).users.some(u=>u.id===user.id && u.canContact));
  const untouched = await spare.state();
  const body = {...item,due:'2027-01-08',toIds:['zhou','lu','gu','lu']};
  const idem = {'Idempotency-Key':'leader-selected-teachers'};
  const send = ()=>lin.post('tasks',body,200,idem);
  const results = await Promise.all([send(),send()]);
  const {tasks} = results[0];
  assert.equal(results.filter(x=>x.replayed).length,1);
  assert.deepEqual(results[1].tasks,tasks);
  assert.deepEqual(recipients(tasks),['gu','lu','zhou']);
  assert.equal(new Set(ids(tasks)).size,3);
  for (const task of tasks) {
    assert.partialDeepStrictEqual(task,{...item,due:body.due,fromId:'lin',studentId:null,recordId:null,
      done:false,feedback:'',completedAt:null});
  }
  const byRecipient = Object.fromEntries(tasks.map(task=>[task.toId,'tasks/'+task.id]));
  await lin.patch(byRecipient.zhou,{termId,done:true},404);
  await zhou.patch(byRecipient.lu,{termId,feedback:'代回复'},404);
  await spare.patch(byRecipient.gu,{termId,done:true},404);
  const next = await events(t,f,lin);
  const before = await next();
  await zhou.patch(byRecipient.zhou,{termId,feedback:'已开始核对'});
  assert((await next())>before);
  await lu.patch(byRecipient.lu,{termId,feedback:'已订正',done:true});
  await gu.patch(byRecipient.gu,{termId,feedback:'明天补交',done:false});
  const progress = await lin.state();
  assert.deepEqual(recipients(progress.tasks),['gu','lu','zhou']);
  const feedback = {zhou:'已开始核对',lu:'已订正',gu:'明天补交'};
  for (const teacher of [zhou,lu,gu]) {
    const own = progress.tasks.find(task=>task.toId===teacher.me.id);
    assert.equal(own.feedback,feedback[teacher.me.id]);
    assert.equal(own.done,teacher===lu);
    assert.equal(!!own.completedAt,own.done);
    const state = await teacher.state();
    assert.deepEqual(state.tasks.filter(task=>task.fromId==='lin'),[own]);
  }
  assert.deepEqual(await spare.state(),untouched);
  assert((await send()).replayed);
  await lin.post('tasks',{...body,toIds:['zhou']},409,idem);
  assert.deepEqual(await lin.state(),progress);
});

test('组长 · 只派给本期开班主讲，混入跨期接收人或关联档案时整单拒绝',async t=>{
  const f = await fixture(t);
  const [lin,zhou,lu,admin] = await Promise.all(['lin','zhou','lu','admin'].map(f.signed));
  const {term} = await admin.post('terms',{year:2027,season:'春'});
  const other = term.id;
  const state = await lin.state(other);
  assert.deepEqual(ids(state.users.filter(u=>u.canContact)),['gu','lu']);
  const selected = {...item,termId:other,toIds:['lu','zhou']};
  const idem = {'Idempotency-Key':'leader-term-selection'};
  await lin.post('tasks',selected,403,idem);
  assert.deepEqual(await lin.state(other),state);
  assert.deepEqual((await lu.state(other)).tasks,[]);
  await admin.post('classes',{termId:other,name:'新学期班级',leadId:'zhou'});
  const {tasks} = await lin.post('tasks',selected,200,idem);
  assert.deepEqual(recipients(tasks),['lu','zhou']);
  assert.deepEqual((await lin.state()).tasks,[]);
  const route = 'tasks/'+tasks.find(task=>task.toId==='zhou').id;
  await zhou.patch(route,{termId,done:true},404);
  await admin.patch('terms/'+other,{archived:true});
  await zhou.patch(route,{termId:other,done:true},409);
  assert.deepEqual((await zhou.state(other)).tasks,tasks.filter(task=>task.toId==='zhou'));

  await lin.post('students/transfer',{termId,assistantId:'lin',students:[{id:'A101',epoch:1}]});
  const home = await lin.state();
  assert(home.records.some(row=>row.id==='board-A101'));
  const batch = {...item,toIds:['zhou','lu']};
  for (const extra of [{studentId:'A101'},{recordId:'board-A101'},{recordId:'board-A102'}]) {
    await lin.post('tasks',{...batch,...extra},403);
  }
  for (const extra of [{toIds:[]},{all:true},{toId:'gu'}]) await lin.post('tasks',{...batch,...extra},400);
  assert.deepEqual(await lin.state(),home);
  const {task} = await lin.post('tasks',{...item,toId:'zhou'});
  assert.equal(task.toId,'zhou');
  assert.deepEqual((await zhou.state()).tasks.filter(row=>row.fromId==='lin'),[task]);
});

test('组长 · 主讲跨班范围、定向群发、独立反馈、私有链接、撤回和实时提醒',async t=>{
  const f = await fixture(t);
  const [lin,lu,gu,zhou,admin] = await Promise.all(['lin','lu','gu','zhou','admin'].map(f.signed));
  async function provision(role,username) {
    const {user,code} = await admin.post('users',{role,username,name:'示例老师'});
    const person = f.client(role);
    await person.activate(username,code);
    return person;
  }
  const teammate = await provision('leader','second-leader');
  const outside = await provision('lead','another-lead');
  const spare = await provision('assistant','another-assistant');
  const teamId = teammate.me.id, outsideId = outside.me.id, spareId = spare.me.id;
  const contacts = async person=>ids((await person.state()).users.filter(u=>u.canContact));
  assert.deepEqual(await contacts(zhou),['gu','lin','lu',teamId].sort());
  assert.deepEqual(await contacts(outside),['lin',teamId].sort());
  assert.deepEqual(await contacts(lu),['zhou']);
  assert.deepEqual(await contacts(lin),['gu','lu','zhou',teamId,spareId].sort());
  await outside.post('messages',{...item,toIds:['lin']});
  await outside.post('tasks',{...item,toId:'lin'});
  await outside.post('tasks',{...item,toIds:['lin','lu']},403);
  await zhou.post('tasks',{...item,toId:spareId},403);
  await zhou.post('messages',{...item,toIds:['lin',spareId]},403);
  await lu.post('tasks',{...item,toId:'lin'},403);
  await lu.post('messages',{...item,toIds:['lin']},403);
  await gu.post('links',{...link,toIds:['lin']},403);
  await zhou.post('links',{...link,toIds:['lin']},403);
  await lin.post('links',{...link,toIds:['lu'],kind:'web'},403);
  await lin.post('tasks',{...item,toId:'lu',studentId:'A101'},403);
  await lin.post('tasks',{...item,toId:'lu',recordId:'board-A101'},403);
  await zhou.post('tasks',{...item,toIds:['lin','lu'],studentId:'A101'},400);
  await zhou.post('tasks',{...item,toId:'lin',studentId:'A101'},409);
  await zhou.post('tasks',{...item,toId:'lin',recordId:'board-A101'},409);
  const head = await lin.state();
  for (const invalid of ['admin',outsideId,'lin']) {
    for (const route of ['links','messages','tasks']) {
      await lin.post(route,{...link,toIds:['lu',invalid]},403);
    }
  }
  assert.equal((await lin.state()).version,head.version);
  const {tasks} = await zhou.post('tasks',{...item,toIds:['lin','lu','lin']});
  assert.deepEqual(recipients(tasks),['lin','lu']);
  const mine = tasks.find(x=>x.toId==='lin');
  await lin.patch('tasks/'+mine.id,{termId,done:true,feedback:'组长已完成'});
  await lu.patch('tasks/'+mine.id,{termId,done:true},404);
  const progress = (await zhou.state()).tasks.filter(x=>ids(tasks).includes(x.id));
  assert.equal(progress.filter(x=>x.done).length,1);
  assert.equal(progress.find(x=>x.done).feedback,'组长已完成');
  assert(!(await teammate.state()).tasks.some(x=>x.id===mine.id));
  const sent = await lin.post('messages',{...item,toIds:[teamId]});
  assert.equal(sent.messages.length,1);
  await teammate.patch('messages/'+sent.messages[0].id,{termId,read:true});
  assert((await lin.state()).messages.some(x=>x.id===sent.messages[0].id && x.read));
  const next = await events(t,f,zhou);
  const before = await next();
  const personal = (await lin.post('links',{...link,kind:'web'})).link;
  assert.deepEqual(personal.toIds,['lin']);
  const directed = (await lin.post('links',{...link,toIds:['zhou',teamId]})).link;
  assert((await next())>before);
  const received = await zhou.state();
  assert(!received.links.some(l=>l.id===personal.id));
  assert(!('toIds' in received.links.find(l=>l.id===directed.id)));
  for (const other of [admin,lu,gu,outside]) assert(!(await other.state()).links.some(l=>l.id===directed.id));
  await teammate.patch('links/'+directed.id,{termId,active:false},404);
  await lin.patch('links/'+directed.id,{termId,active:false});
  assert((await next())>received.version);
  assert(!(await zhou.state()).links.some(l=>l.id===directed.id));
  await admin.patch('users/'+spareId,{active:false});
  await spare.get('state',401);
  assert(!(await lin.state()).assignment.users.some(u=>u.id===spareId));
  await lin.post('students/transfer',{termId,students:[{id:'A101',epoch:1}],assistantId:spareId},400);
  for (const route of ['links','messages','tasks']) await lin.post(route,{...link,toIds:[spareId]},403);
  const expected = ['lu','gu','zhou',teamId].sort();
  const all = await lin.post('links',{...link,toIds:[]});
  assert.deepEqual(all.link.toIds.sort(),expected);
  const inbox = await lin.post('messages',{...item,all:true});
  assert.deepEqual(recipients(inbox.messages),expected);
  const idem = {'Idempotency-Key':'leader-task-broadcast'};
  const jobs = await lin.post('tasks',{...item,all:true},200,idem);
  assert.deepEqual(recipients(jobs.tasks),expected);
  assert.deepEqual((await lin.post('tasks',{...item,all:true},200,idem)).tasks,jobs.tasks);
  const taskId = jobs.tasks.find(x=>x.toId==='zhou').id;
  await zhou.patch('tasks/'+taskId,{termId,done:true,feedback:'主讲确认'});
  assert.equal((await lin.state()).tasks.find(x=>x.id===taskId).feedback,'主讲确认');
  assert(!(await outside.state()).links.some(x=>x.id===all.link.id));
  await admin.post('classes',{termId,name:'本期新班',leadId:outsideId});
  assert((await contacts(lin)).includes(outsideId));
  assert(!(await outside.state()).links.some(x=>x.id===all.link.id));
  await lin.post('links',{...link,toIds:[outsideId]});
  assert((await outside.state()).links.some(x=>x.fromId==='lin'));
  await admin.patch('users/'+teamId,{active:false});
  await lin.patch('links/'+all.link.id,{termId,active:false});
  assert(!(await lu.state()).links.some(x=>x.id===all.link.id));
});
