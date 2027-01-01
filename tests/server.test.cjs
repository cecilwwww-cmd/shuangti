'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { start } = require('../server/index.cjs');
const { open, restore, adminInvite } = require('../server/db.cjs');
const { DatabaseSync } = require('node:sqlite');

function sandbox(t) {
  const temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'shuangti-test-'));
  t.after(() => {
    assert.equal(path.resolve(path.dirname(temp.path)),path.resolve(os.tmpdir()));
    assert.match(path.basename(temp.path),/^shuangti-test-[\w-]+$/);
    temp.remove();
  });
  return temp.path;
}

async function run(t, dataDir, options = {}) {
  const service = await start({dataDir,port:0,host:'127.0.0.1',publicURL:'',...options});
  const client = (role = '') => {
    const agent = {role,cookie:''};
    agent.request = async (method, route, body, expected = 200, extra = {}) => {
      const headers = {...(role ? {'X-Role':role} : {}),...extra};
      if (agent.cookie && !headers.cookie) headers.cookie = agent.cookie;
      if (body) headers['Content-Type'] = 'application/json';
      const resp = await fetch(service.url + '/api/' + route, {
        method,headers,body:body && JSON.stringify(body),signal:AbortSignal.timeout(12000)
      });
      if (resp.headers.has('set-cookie')) {
        const cookie = resp.headers.get('set-cookie');
        assert.match(cookie,/HttpOnly; SameSite=Strict/);
        agent.cookie = cookie.split(';')[0];
      }
      const result = resp.headers.get('content-type')?.startsWith('application/json') ?
        await resp.json() : new Uint8Array(await resp.arrayBuffer());
      assert.equal(resp.status,expected,method+' '+route+' '+(result.error || result.code || ''));
      if (expected >= 400) assert.ok(result.code && result.error);
      return result;
    };
    agent.get = (r,status,headers) => agent.request('GET',r,undefined,status,headers);
    agent.post = (r,b,status,headers) => agent.request('POST',r,b,status,headers);
    agent.patch = (r,b,status) => agent.request('PATCH',r,b,status);
    agent.login = (user,status) => agent.post('login',{...user,role},status);
    agent.activate = (username,code,password,status) => agent.post('activate',{username,role,code,password},status);
    return agent;
  };
  return {...service,client};
}

// Register cleanup in one ordered hook. No test reads or opens a teacher's work directory.
async function fixture(t,options = {}) {
  let dispose;
  const dir = sandbox({after:fn=>{dispose=fn;}});
  const services = [];
  const launch = async (sub='',opts={}) => {
    const service = await run(t,path.join(dir,sub),opts);
    services.push(service);
    return service;
  };
  t.after(async () => {
    for (const server of services) await server.close();
    dispose();
  });
  const service = await launch('',{demo:true,...options});
  const config = await service.client().get('config');
  const signed = async name => {
    const account = config.accounts.find(a => a.username === name);
    const browser = service.client(account.role);
    const {me} = await browser.login(account);
    browser.me = me;
    return browser;
  };
  return {...service,dir,config,signed,launch};
}

async function events(url,person) {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal,AbortSignal.timeout(25000)]);
  const response = await fetch(url+'/api/events?role='+person.role,{headers:{cookie:person.cookie},signal});
  assert.equal(response.status,200);
  const reader = response.body.getReader();
  let buffer = '';
  async function next() {
    for (;;) {
      let boundary;
      while ((boundary=buffer.indexOf('\n\n')) >= 0) {
        const packet = buffer.slice(0,boundary);
        buffer = buffer.slice(boundary+2);
        const data = packet.split('\n').find(x=>x.startsWith('data: '));
        if (data) return JSON.parse(data.slice(6));
      }
      const part = await reader.read();
      if (part.done) return null;
      buffer += Buffer.from(part.value).toString('utf8');
    }
  }
  return {next,stop:()=>stop.abort()};
}

const teacherPassword = 'Fictional test password 428';
const demoTerm = {termId:'autumn'};
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const another = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const upload = {
  ...demoTerm, studentId:'A101', epoch:1, type:'board', date:'2026-12-21', lesson:'15',
  stage:'出门测', question:'4', title:'判断静摩擦力方向', body:'保持静止', extra:{topics:['摩擦力']}, image:png
};

test('协作服务 · 独立身份、同源页面、角色优先与历史学期',async t=>{
  const f = await fixture(t);
  assert.equal(f.config.app,'shuangti');
  assert.equal(f.config.demo,true);
  assert.equal(f.initialInvite,null);
  assert.deepEqual(await f.client().get('health'),{app:'shuangti',demo:true});
  const anon = f.client();
  await anon.get('state',401);
  await anon.get('files/old',401);
  await anon.get('state',403,{origin:'https://example.invalid'});
  for (const page of ['/','/admin/','/manual/']) {
    const resp = await fetch(f.url+page);
    assert.equal(resp.status,200,page);
    assert.match(resp.headers.get('content-type'),/text\/html/);
    assert.match(resp.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    await resp.text();
  }
  const [lu,zhou] = await Promise.all([f.signed('lu'),f.signed('zhou')]);
  const shared = {cookie:lu.cookie+'; '+zhou.cookie};
  await anon.get('state',401,shared);
  const a = await lu.get('state',200,shared);
  const b = await zhou.get('state',200,shared);
  assert.equal(a.me.username,'lu');
  assert.equal(b.me.username,'zhou');
  assert.ok(a.classes.length > 1 && b.classes.length > 1);
  assert(a.students.every(s=>s.assistantId === a.me.id));
  assert(b.classes.every(c=>c.leadId === b.me.id));
  assert(b.students.length > a.students.length);
  assert(a.records.every(r=>a.students.some(s=>s.id===r.studentId)));
  assert(!JSON.stringify(a).includes('passwordHash'));
  assert(!b.todos.length);
  const past = await lu.get('state?termId=spring');
  assert(past.term.archived);
  assert(past.records.length && past.records.every(r=>r.termId==='spring'));
  await lu.post('records',{...upload,termId:'spring',studentId:'old-A101'},409);
  await lu.post('todos',{termId:'spring',text:'不可更新'},409);
  await lu.get('state?termId=unknown',404);
  await lu.post('logout',{});
  await lu.get('state',401,shared);
  assert.equal((await zhou.get('state',200,shared)).me.role,'lead');
});

test('归档与转交 · 原图权限、去重、新订正、讲评历史、旧稿冲突与跨学期边界',async t=>{
  const f = await fixture(t);
  const lu = await f.signed('lu'), gu = await f.signed('gu'), zhou = await f.signed('zhou'), admin = await f.signed('admin');
  await zhou.post('records',upload,403);
  await gu.post('records',upload,409);
  await lu.post('records',{...upload,studentId:'old-A101'},404);
  await lu.post('records',{...upload,image:'data:image/svg+xml;base64,QUJD'},400);
  await lu.post('records',{...upload,image:png.replace('image/png','image/webp')},400);
  const created = await lu.post('records',upload);
  assert.equal(created.duplicate,false);
  const {record:r} = created;
  assert.equal(r.authorId,lu.me.id);
  assert.equal(r.version,1);
  assert.equal((await lu.post('records',{...upload,title:'同图 ZIP 上传'})).duplicate,true);
  const retry = await lu.post('records',{...upload,image:another});
  assert.notEqual(retry.record.id,r.id);
  const file = 'files/'+r.fileId;
  const bytes = await zhou.get(file);
  assert.deepEqual(bytes,Uint8Array.from(Buffer.from(png.split(',')[1],'base64')));
  await gu.get(file,404);
  const edits = {...demoTerm,epoch:1,version:1,body:'已订正方向'};
  const path = 'records/'+r.id;
  await zhou.patch(path,edits,403);
  await lu.patch(path,{...edits,fileId:'wrong'},400);
  const v2 = (await lu.patch(path,edits)).record;
  assert.equal(v2.version,2);
  await lu.patch(path,edits,409);
  assert.equal((await zhou.get(path+'/history')).versions[0].body,upload.body);
  await lu.post('analyze',{...demoTerm,id:r.id},503);
  await zhou.post('analyze',{...demoTerm,id:r.id},403);

  const transfer = {...demoTerm,epoch:1,assistantId:gu.me.id};
  await lu.patch('students/A101',transfer,403);
  await zhou.patch('students/A101',transfer,403);
  const moved = (await admin.patch('students/A101',transfer)).student;
  assert.equal(moved.epoch,2);
  await admin.patch('students/A101',transfer,409);
  await lu.get(file,404);
  await lu.get(path+'/history',404);
  await lu.patch(path,{...edits,version:2},409);
  await gu.patch(path,{...edits,version:2},409);
  const revised = (await gu.patch(path,{...edits,epoch:2,version:2,body:'新联席复核'})).record;
  assert.equal(revised.authorId,lu.me.id);
  assert.equal(revised.editorId,gu.me.id);
  assert.equal((await zhou.get('state')).records.find(row=>row.id===r.id).body,'新联席复核');
  assert((await lu.get('state')).students.some(s=>s.code==='A102'));
  assert(!(await lu.get('state')).tasks.some(task=>task.studentId==='A101'));
  assert((await gu.get('state')).tasks.some(task=>task.studentId==='A101'));
  await admin.patch('students/A101',{...demoTerm,active:false,epoch:2});
  await gu.get(file,404);
  await zhou.get(file,404);
  assert.equal((await admin.get(file)).length,bytes.length);
  await admin.patch('students/A101',{...demoTerm,active:true,epoch:3});
  assert.equal((await gu.get(file)).length,bytes.length);
  await admin.patch('students/A101',{...demoTerm,epoch:4,assistantId:lu.me.id});
  await lu.patch(path,{...edits,epoch:1,version:3},409);
});

test('实时协作 · SSE、个人待办隔离、派单回执、指定消息与链接撤销',async t=>{
  const f = await fixture(t);
  const lu = await f.signed('lu'), gu = await f.signed('gu'), zhou = await f.signed('zhou'), admin = await f.signed('admin');
  const otherVersion = (await gu.get('state')).version;
  const adminVersion = (await admin.get('state')).version;
  const {todo} = await lu.post('todos',{...demoTerm,text:'本人待办',due:'2026-12-28'});
  assert(!(await admin.get('state')).todos.some(item=>item.id===todo.id));
  await gu.patch('todos/'+todo.id,{...demoTerm,done:true},404);
  await lu.patch('todos/'+todo.id,{...demoTerm,done:true});
  await lu.request('DELETE','todos/'+todo.id+'?termId=autumn');

  assert.equal((await gu.get('state')).version,otherVersion);
  assert.equal((await admin.get('state')).version,adminVersion);
  const stream = await events(f.url,lu);
  const start = await stream.next();
  const taskData = {...demoTerm,title:'关注作答',studentId:'A102',toId:lu.me.id};
  await lu.post('tasks',taskData,403);
  await zhou.post('tasks',{...taskData,toId:gu.me.id},409);
  const idem = {'Idempotency-Key':'task-ref-1001'};
  const {task} = await zhou.post('tasks',taskData,200,idem);
  const event = await stream.next();
  assert.deepEqual(Object.keys(event),['version']);
  assert(event.version > start.version);
  assert.equal((await gu.get('state')).version,otherVersion);
  assert((await admin.get('state')).version > adminVersion);
  stream.stop();
  assert.equal((await zhou.post('tasks',taskData,200,idem)).task.id,task.id);
  await zhou.post('tasks',{...taskData,title:'内容已经变化'},409,idem);
  assert.equal((await lu.get('state')).tasks.filter(item=>item.id===task.id).length,1);
  assert(!(await gu.get('state')).tasks.some(item=>item.id===task.id));
  await gu.patch('tasks/'+task.id,{...demoTerm,done:true},404);
  await lu.patch('tasks/'+task.id,{...demoTerm,done:true,feedback:'已核对'});
  const result = (await zhou.get('state')).tasks.find(item=>item.id===task.id);
  assert.equal(result.feedback,'已核对');
  assert(result.done && result.completedAt);
  const inbox = {...demoTerm,title:'提醒',body:'上课前看看错图',toIds:[lu.me.id]};
  const sent = (await zhou.post('messages',inbox)).messages[0];
  assert(!(await gu.get('state')).messages.some(item=>item.id===sent.id));
  await gu.patch('messages/'+sent.id,{...demoTerm,read:true},404);
  await lu.patch('messages/'+sent.id,{...demoTerm,read:true});
  assert((await zhou.get('state')).messages.find(m=>m.id===sent.id).read);
  await lu.post('messages',{...inbox,toIds:[zhou.me.id]});
  await gu.post('messages',inbox,403);

  const item = {...demoTerm,title:'课程讲义',kind:'feishu',url:'https://example.org/lesson'};
  const {link} = await admin.post('links',{...item,toIds:[lu.me.id]});
  assert((await lu.get('state')).links.some(x=>x.id===link.id));
  assert(!(await gu.get('state')).links.some(x=>x.id===link.id));
  await lu.patch('links/'+link.id,{...demoTerm,active:false},404);
  await admin.patch('links/'+link.id,{...demoTerm,active:false});
  assert(!(await lu.get('state')).links.some(x=>x.id===link.id));
  const mine = (await lu.post('links',item)).link;
  assert(!(await admin.get('state')).links.some(x=>x.id===mine.id));
  await lu.post('links',{...item,toIds:[gu.me.id]},403);
  await lu.post('links',{...item,url:'file:///tmp/local'},400);
});

test('正式模式 · 首次开通、换密、邀请撤销、停用和恢复不混入演示数据',async t=>{
  const f = await fixture(t,{demo:false});
  const admin = f.client('admin'),teacher=f.client('assistant'),another=f.client('assistant');
  assert.deepEqual(f.config.accounts,[]);
  assert(!f.config.demo && f.initialInvite?.code);
  const pw = 'Private admin example 123';
  const {username,code} = f.initialInvite;
  await admin.activate(username,code,'short',400);
  await f.client('lead').activate(username,code,pw,400);
  await admin.activate(username,code,pw);
  await f.client('admin').activate(username,code,pw,400);
  const state = await admin.get('state');
  assert.equal(state.term,null);
  assert.equal(state.users.length,1);
  assert.deepEqual(state.students,[]);
  assert.equal(state.terms.length,0);
  const account = {role:'assistant',name:'测试联席',username:'new-teacher'};
  const provision = await admin.post('users',account);
  assert(!provision.user.activated);
  await admin.post('users',account,409);
  await admin.post('users',{...account,role:'admin',username:'new-admin'},400);
  const login = {username:account.username,password:teacherPassword};
  await another.login(login,401);
  await teacher.activate(account.username,provision.code,teacherPassword);
  await another.login(login);
  await teacher.post('password',{currentPassword:teacherPassword,password:'Changed password example 1'});
  await another.get('state',401);
  await another.login(login,401);
  const reset = await admin.post('users/'+provision.user.id+'/invite',{});
  await teacher.get('state',401);
  await teacher.activate(account.username,provision.code,teacherPassword,400);
  await teacher.activate(account.username,reset.code,teacherPassword);
  await teacher.post('users',{...account,username:'shadow'},403);
  await admin.patch('users/'+provision.user.id,{active:false});
  await teacher.get('state',401);
  await teacher.login(login,401);
  await admin.patch('users/'+provision.user.id,{active:true});
  await teacher.login(login);
  const term = (await admin.post('terms',{year:2026,season:'秋',subject:'高中物理'})).term;
  assert.equal((await teacher.get('state')).term.id,term.id);
  assert(!(await teacher.get('state')).students.length);
  const privateState = JSON.stringify(await admin.get('state'));
  assert(!privateState.includes(teacherPassword) && !privateState.includes(code) && !privateState.includes(provision.code));
  await f.close();
  const db = open(f.dir,false);
  let reissue;
  try { reissue = adminInvite(db,true); } finally {db.raw.close();}
  const again = await f.launch('',{refreshUnclaimed:true});
  const controller = again.client('admin');
  assert.equal(again.initialInvite,null);
  await controller.login({username,password:pw},401);
  await controller.activate(username,reissue.code,pw);
  assert.equal((await controller.get('state')).term.id,term.id);
  const demo = await f.launch('',{demo:true});
  assert.equal((await demo.client().get('config')).demo,true);
  assert((await demo.client().get('config')).accounts.every(x=>x.username!==account.username));
});

test('本机首启 · 主动续签仅限从未激活的本机管理员，旧码失效且公网和已激活账户不变',async t=>{
  const f = await fixture(t,{demo:false,refreshUnclaimed:true});
  const code = f.initialInvite.code;
  await f.close();
  const standard = await f.launch();
  assert.equal(standard.initialInvite,null);
  await standard.close();

  // Only start a loopback HTTP listener. No external request is made by this test.
  const proxy = await f.launch('',{publicURL:'https://school.example',refreshUnclaimed:true});
  assert.equal(proxy.initialInvite,null);
  await proxy.close();
  const renewed = await f.launch('',{refreshUnclaimed:true});
  const fresh = renewed.initialInvite.code;
  assert(fresh && fresh !== code);
  const local = renewed.client('admin');
  await local.activate('admin',code,teacherPassword,400);
  await local.activate('admin',fresh,teacherPassword);
  const id = (await local.get('state')).me.id;
  await renewed.close();

  const activated = await f.launch('',{refreshUnclaimed:true});
  assert.equal(activated.initialInvite,null);
  assert.equal((await activated.client('admin').login({username:'admin',password:teacherPassword})).me.id,id);
  await activated.close();
  const demo = await f.launch('',{demo:true,refreshUnclaimed:true});
  assert.equal(demo.initialInvite,null);
  await demo.close();
});

test('机构部署 · 生产目录与静态目录分离，HTTPS 代理模式的登录 Cookie 初值',async t=>{
  const f = await fixture(t,{demo:false});
  await f.close();
  const opts = {port:0,host:'127.0.0.1',dataDir:path.join(f.dir,'school'),publicURL:''};
  await assert.rejects(start({...opts,publicDir:f.dir}),/数据目录不能放在网页目录里/);
  await assert.rejects(start({...opts,manualDir:opts.dataDir}),/数据目录不能放在网页目录里/);
  await assert.rejects(start({...opts,publicURL:'http://school.example'}),/需要 HTTPS 根地址/);
  assert(!fs.existsSync(opts.dataDir));

  // Simulate a TLS-terminating proxy. The socket target is always 127.0.0.1.
  const publicURL = 'https://school.example';
  const service = await f.launch('school',{publicURL});
  assert.equal(service.url,publicURL);
  const {username,code} = service.initialInvite;
  const result = await new Promise((resolve,reject)=>{
    const headers={host:'school.example',origin:publicURL,'content-type':'application/json'};
    const req=http.request({hostname:'127.0.0.1',port:service.server.address().port,
      path:'/api/activate',method:'POST',headers,signal:AbortSignal.timeout(10000)},res=>{
      res.resume();
      res.once('end',()=>resolve({status:res.statusCode,headers:res.headers}));
    });
    req.once('error',reject);
    req.end(JSON.stringify({username,code,role:'admin',password:teacherPassword}));
  });
  assert.equal(result.status,200);
  const cookie = result.headers['set-cookie'][0];
  assert(cookie.startsWith('__Host-shuangti-') && cookie.includes('; Path=/; HttpOnly; SameSite=Strict;') &&
    cookie.endsWith('; Secure') && !cookie.includes('Domain='));
  assert.equal(result.headers['cache-control'],'private, no-store');
  assert.equal(result.headers['referrer-policy'],'no-referrer');
});

test('主控台 · 期次隔离、同名提示、名册批量回滚、跨班与冻结',async t=>{
  const f = await fixture(t);
  const lu = await f.signed('lu'),admin=await f.signed('admin'),zhou=await f.signed('zhou');
  const invite=await admin.post('users',{username:'lead.two',name:'第二主讲',role:'lead'});
  const lead=f.client('lead');
  await lead.activate(invite.user.username,invite.code,teacherPassword);
  await lead.post('tasks',{...demoTerm,toId:lu.me.id,title:'不能跨班指派'},403);
  const create=async phase=>(await admin.post('terms',{year:2027,season:'寒',phase,subject:'高中物理'})).term;
  const one=await create('一期'), two=await create('二期');
  assert.notEqual(one.id,two.id);
  const semester={termId:one.id},name='高一物理基础班';
  const c1=(await admin.post('classes',{...semester,name,leadId:zhou.me.id})).class;
  const c2=(await admin.post('classes',{termId:two.id,name,leadId:invite.user.id})).class;
  const learner={name:'晓月',code:'W01',classId:c1.id,assistantId:lu.me.id};
  await admin.post('students',{...semester,...learner,classId:c2.id},400);
  await admin.post('students/batch',{...semester,students:[learner,{...learner,name:'晓风'}]},409);
  assert.equal((await admin.get('state?termId='+one.id)).students.length,0);
  const {students} = await admin.post('students/batch',{...semester,students:[
    learner,{...learner,name:'晓风',aliases:['晓月'],assistantId:'gu',code:'W02'}
  ]});
  assert.equal(students.length,2);
  const transfers = students.map(({id,epoch})=>({id,epoch}));
  transfers[1].epoch++;
  await admin.post('students/transfer',{...semester,assistantId:'gu',students:transfers},409);
  const own = await lu.get('state?termId='+one.id);
  assert.equal(own.students[0].epoch,students[0].epoch);
  assert.equal(own.students.length,1);
  assert.equal(own.students[0].nameAmbiguous,true);
  assert.deepEqual(own.students[0].ambiguousNames,['晓月']);
  await admin.post('students',{...learner,termId:two.id,classId:c2.id});
  const first=(await lu.post('records',{...upload,...semester,studentId:students[0].id})).record;
  await lead.get('files/'+first.fileId,404);
  await zhou.get('files/'+first.fileId);
  await lead.post('tasks',{...semester,toId:lu.me.id,title:'另一班任务'},403);
  assert.equal((await lead.get('state?termId='+one.id)).records.length,0);
  assert.equal((await lu.get('state?termId='+two.id)).records.length,0);
  await admin.patch('classes/'+c1.id,{...semester,leadId:invite.user.id});
  await zhou.get('files/'+first.fileId,404);
  await lead.get('files/'+first.fileId);
  await admin.patch('terms/'+one.id,{archived:true});
  await admin.patch('students/'+students[0].id,{...semester,active:false,epoch:2},409);
  await lead.post('tasks',{...semester,toId:lu.me.id,title:'封存任务'},409);
  await lu.patch('records/'+first.id,{...semester,epoch:2,version:1,body:'封存写入'},409);
  await lu.get('files/'+first.fileId);
  await admin.patch('terms/'+one.id,{archived:false});
  await lu.patch('records/'+first.id,{...semester,epoch:2,version:1,body:'恢复可写'});
});

test('备份 · 正式库一致快照、受限访问、异地恢复、原库保留及旧会话失效',async t=>{
  const f=await fixture(t,{demo:false});
  const admin=f.client('admin');
  const pw='Fictional admin password';
  await admin.activate('admin',f.initialInvite.code,pw);
  const {term} = await admin.post('terms',{year:2026,season:'秋'});
  const {class:group} = await admin.post('classes',{termId:term.id,name:'A班'});
  const user=await admin.post('users',{role:'assistant',username:'assistant1',name:'甲老师'});
  const teacher=f.client('assistant');
  await teacher.activate(user.user.username,user.code,teacherPassword);
  const {student} = await admin.post('students',{termId:term.id,name:'小麦',code:'A001',classId:group.id,assistantId:user.user.id});
  const {record} = await teacher.post('records',{...upload,termId:term.id,studentId:student.id});
  await teacher.get('backups',403);
  await teacher.post('backups',{},403);
  const {backup} = await admin.post('backups',{});
  const list = await admin.get('backups');
  assert(list.backups.some(copy=>copy.name===backup.name && copy.size>0));
  const file=path.join(f.dir,'production','backups',backup.name);
  const copied=new DatabaseSync(file,{readOnly:true});
  try {
    for (const table of ['invites','sessions','requests']) {
      assert.equal(copied.prepare('SELECT count(*) AS n FROM '+table).get().n,0);
    }
  } finally { copied.close(); }
  const folder=path.join(f.dir,'restored');
  assert.throws(()=>restore(file,folder,true),/快照不能混用/);
  assert.throws(()=>restore(file,f.dir,false),/空白数据目录/);
  restore(file,folder,false);
  assert.throws(()=>restore(file,folder,false),/空白数据目录/);
  const service=await f.launch('restored');
  const restored=service.client('admin');
  assert.equal(service.initialInvite,null);
  await restored.get('state',401,{cookie:admin.cookie});
  await restored.login({username:'admin',password:pw});
  assert.equal((await restored.get('state')).records[0].id,record.id);
  assert.deepEqual(await restored.get('files/'+record.fileId),await admin.get('files/'+record.fileId));
  assert((await restored.get('backups')).backups.some(x=>x.name.startsWith('auto-')));
  assert.equal((await admin.get('state')).students[0].id,student.id);
});

test('测评和异步分析 · 周汇总唯一、分析期间转交不覆盖现任联席',async t=>{
  let resolveAnalyze, started;
  const startedPromise=new Promise(resolve=>{started=resolve;});
  const f=await fixture(t,{analyze:(record,image)=>{
    assert.equal(record.studentId,'A101');
    assert.equal(image,png);
    started();
    return new Promise(resolve=>{resolveAnalyze=resolve;});
  }});
  const lu=await f.signed('lu'),zhou=await f.signed('zhou'),admin=await f.signed('admin');
  const assessment={...demoTerm,studentId:'A101',epoch:1,type:'assessment',stage:'三关',date:'2025-01-06',extra:{gates:['合格']}};
  await lu.post('records',assessment);
  await lu.post('records',assessment,409);
  await lu.post('records',{...assessment,date:'2025-01-07'},400);
  const {record}=await lu.post('records',upload);
  const analysis={...demoTerm,id:record.id};
  await zhou.post('analyze',analysis,403);
  const waiting=lu.post('analyze',analysis,409);
  await startedPromise;
  await admin.patch('students/A101',{...demoTerm,epoch:1,assistantId:'gu'});
  resolveAnalyze({title:'建议',body:'待确认',extra:{}});
  await waiting;
  const latest=(await zhou.get('state')).records.find(r=>r.id===record.id);
  assert.equal(latest.version,1);
  assert.equal(latest.body,upload.body);
});
