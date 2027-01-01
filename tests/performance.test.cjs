'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start } = require('../server/index.cjs');

// Exercise the real route and cookie checks on an isolated loopback demo.
async function demo(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const temp = fs.mkdtempDisposableSync(path.join(parent,'shuangti-state-'));
  let service;
  t.after(async () => {
    await service?.close();
    const target = fs.realpathSync(temp.path);
    assert.equal(path.dirname(target),parent);
    assert.match(path.basename(target),/^shuangti-state-[\w-]+$/);
    temp.remove();
  });
  service = await start({demo:true,host:'127.0.0.1',port:0,dataDir:temp.path});
  const base = service.url + '/api/';
  const {accounts} = await (await fetch(base+'config')).json();
  return async username => {
    const user = accounts.find(a=>a.username === username);
    const headers = {'X-Role':user.role,'Content-Type':'application/json'};
    const login = await fetch(base+'login',{method:'POST',headers,body:JSON.stringify(user)});
    assert.equal(login.status,200);
    const {me} = await login.json();
    headers.cookie = login.headers.get('set-cookie').split(';')[0];
    async function request(route,method='GET',body,status=200) {
      const res = await fetch(base+route,{headers,method,body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
      assert.equal(res.status,status,route);
      return res.headers.get('content-type').startsWith('image/') ? res.arrayBuffer() : res.json();
    }
    return {me,request,state:(query='',status)=>request('state?'+query,'GET',undefined,status)};
  };
}

const known = s => new URLSearchParams({termId:s.term.id,knownUser:s.me.id,knownVersion:s.version});

test('主控摘要保留本期总数和前四条，普通请求与教师权限不变',async t=>{
  const signIn = await demo(t);
  const admin = await signIn('admin');
  const full = await admin.state();
  assert.ok(full.records.length>4);
  assert.equal(full.compact,false);
  assert.equal(full.recordCount,full.records.length);
  assert.deepEqual(await admin.state('compact=1'),{...full,compact:true,records:full.records.slice(0,4)});
  assert.deepEqual(await admin.state('compact=0'),full);
  const past = await admin.state('termId=spring');
  assert.ok(past.term.archived && past.records.length>0 && past.records.length<4);
  assert.deepEqual(await admin.state('termId=spring&compact=1'),{...past,compact:true});
  assert.equal(past.recordCount,past.records.length);
  for (const name of ['lu','zhou']) {
    const teacher = await signIn(name);
    const own = await teacher.state();
    assert.ok(own.records.length>4 && own.records.length<=full.records.length);
    assert.deepEqual(await teacher.state('compact=1'),own);
    assert.deepEqual(await teacher.state(known(own)),{unchanged:true});
  }
  const {term} = await admin.request('terms','POST',{year:2027,season:'春'});
  const empty = await admin.state('termId='+term.id+'&compact=1');
  assert.equal(empty.recordCount,0);
  assert.deepEqual(empty.records,[]);
});

test('实时查询校验会话、账号、学期和版本，变更后刷新原图与转交权限',async t=>{
  const signIn = await demo(t);
  const admin = await signIn('admin'), teacher = await signIn('lu');
  const home = await admin.state('compact=1'), own = await teacher.state();
  const poll = known(home)+'&compact=1';
  assert.deepEqual(await admin.state(poll),{unchanged:true});
  for (const [key,value] of [['knownUser',teacher.me.id],['knownVersion','0'+home.version],
    ['knownVersion',null],['knownUser',null],['termId',null]]) {
    const query = known(home);
    if (value===null) query.delete(key);
    else query.set(key,value);
    assert.deepEqual(await admin.state(query+'&compact=1'),home);
  }
  const invalid = known(home);
  invalid.set('termId','unknown');
  await admin.state(invalid,404);

  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const {record} = await teacher.request('records','POST',{
    termId:own.term.id,studentId:'A101',epoch:1,date:'2099-01-01',type:'board',title:'测试图片',
    lesson:'18',stage:'课中',question:'4',image
  });
  const next = await admin.state(poll);
  assert.equal(next.recordCount,home.recordCount+1);
  assert.equal(next.records.length,4);
  assert.deepEqual(next.records[0],record);
  assert.deepEqual((await admin.state()).records.slice(0,4),next.records);
  const file = 'files/'+record.fileId;
  assert.deepEqual(Buffer.from(await admin.request(file)),Buffer.from(image.split(',')[1],'base64'));
  const latest = await teacher.state(known(own));
  assert.ok(latest.records.some(r=>r.id===record.id));
  await admin.request('students/A101','PATCH',{termId:own.term.id,epoch:1,assistantId:'gu'});
  const moved = await teacher.state(known(latest));
  assert.ok(!moved.students.some(s=>s.id==='A101'));
  assert.ok(!moved.records.some(r=>r.id===record.id));
  await teacher.request(file,'GET',undefined,404);
  await admin.request('users/'+teacher.me.id,'PATCH',{active:false});
  await teacher.state(known(moved),401);
  const final = await admin.state('compact=1');
  await admin.request('logout','POST',{});
  await admin.state(known(final)+'&compact=1',401);
});
