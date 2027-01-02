'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {Readable,Writable,PassThrough}=require('node:stream');
const {finished}=require('node:stream/promises');
const {randomBytes,randomUUID}=require('node:crypto');
const {createGateway}=require('../deploy/teacher/gateway.cjs');

const origin='http://127.0.0.1:4317',host='school.invalid';
const roles=['assistant','lead','leader'];
const id=()=>randomBytes(15).toString('base64url');
const token=()=>randomBytes(32).toString('base64url');
const json=(data,status=200,headers={})=>({data:JSON.stringify(data),status,
  headers:{'content-type':'application/json; charset=utf-8',...headers}});

// Every request, including the loopback leg, is an in-memory stream.
function fixture(t){
  const requests=[],service=new Map(),people=new Map(),instance=id();
  const f={requests,enabled:false,handle:createGateway({origin})};
  function signed(me){
    const raw='shuangti-'+instance+'-'+me.role+'='+token();
    service.set(raw,me);
    return json({me},200,{'set-cookie':[raw+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200']});
  }
  function serve({path,headers,body}){
    if(path==='/api/config')return json({app:'shuangti',demo:false,roles:[...roles,'admin'],
      accounts:[],aiEnabled:f.enabled,private:'not public'});
    if(path==='/api/health')return json({app:'shuangti',demo:false,private:'not public'});
    if(['/api/login','/api/activate'].includes(path)){
      const {role,username}=JSON.parse(body);
      if(!people.has(username))people.set(username,id());
      return signed({id:people.get(username),name:'Teacher',role,username,active:true,activated:true});
    }
    const me=service.get(headers.cookie);
    if(!me||headers['x-role']!==me.role)return json({code:'session_expired'},401);
    if(path==='/api/password')return signed(me);
    if(path==='/api/logout')return json({ok:true});
    if(path.startsWith('/api/events?')){
      f.stream=new PassThrough();
      f.stream.write('data: {"version":1}\n\n');
      return {stream:f.stream,status:200,headers:{'content-type':'text/event-stream'}};
    }
    if(path.startsWith('/api/files/'))return {status:200,data:'image',headers:{'content-type':'image/png'}};
    return json({ok:true,role:me.role},200,{'set-cookie':['ignored=1']});
  }
  t.mock.method(http,'request',(options,callback)=>{
    const call={...options,size:0,body:''};
    requests.push(call);
    const req=new Writable({
      write(chunk,encoding,done){call.size+=chunk.length;if(call.size<=16384)call.body+=chunk.toString();done();},
      final(done){
        const result=f.override?.(call)??serve(call);
        const stream=result.stream||Readable.from([Buffer.from(result.data)]);
        stream.statusCode=result.status;
        stream.headers=result.headers;
        callback(stream);done();
      }
    });
    req.setTimeout=()=>req;
    return req;
  });
  f.open=async(url,{body,role,cookie,method=body===undefined?'GET':'POST',headers={},chunks}={})=>{
    const blocks=chunks|| (body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    const req=Object.assign(Readable.from(blocks),{method,url,headers:{host,
      ...(role?{'x-role':role}:{}),...(cookie?{cookie}:{}),
      ...((body!==undefined||chunks)?{'content-type':'application/json'}:{}),...headers}});
    const res=new Writable({write(chunk,enc,done){this.text+=chunk.toString();done();}});
    Object.assign(res,{headers:{},text:'',setHeader(k,v){this.headers[k]=v;},
      writeHead(status,h){this.status=status;this.headersSent=true;Object.assign(this.headers,h);},
      flushHeaders(){this.flushed=true;}});
    await f.handle(req,res);
    return res;
  };
  f.call=async(...args)=>{
    const res=await f.open(...args);
    await finished(res);
    res.cookie=res.headers['set-cookie']?.split(';')[0];
    res.json=res.headers['content-type']?.startsWith('application/json')?JSON.parse(res.text):null;
    return res;
  };
  f.login=(role='lead',username=role,activate=false,cookie)=>f.call(activate?'/api/activate':'/api/login',{
    role,cookie,body:{username,role,password:randomUUID(),...(activate?{code:randomBytes(15).toString('hex')}:{})}});
  return f;
}

test('仅允许指定回环服务，健康检查和配置不公开额外字段',async t=>{
  const f=fixture(t);
  for(const target of ['https://127.0.0.1:4317','http://school.invalid:4317',origin+'/admin/',origin+'?other']){
    assert.throws(()=>createGateway({origin:target}));
  }
  assert.deepEqual((await f.call('/api/health')).json,{app:'shuangti',demo:false});
  for(const enabled of [false,true]){
    f.enabled=enabled;
    assert.deepEqual((await f.call('/api/config')).json,{app:'shuangti',demo:false,accounts:[],roles,aiEnabled:enabled});
  }
  f.override=()=>json({app:'shuangti',demo:true,roles,accounts:[]});
  assert.equal((await f.call('/api/config')).status,502);
  f.override=()=>json({},302);
  assert.equal((await f.call('/api/health')).status,502);
});

test('匿名请求、管理员入口、原始会话及跨来源请求在网关拦截',async t=>{
  const f=fixture(t);
  for(const path of ['/api/state','/api/files/item?role=lead','/api/events?role=lead','/api/records/item/history']){
    assert.equal((await f.call(path,{role:'lead'})).status,401);
  }
  for(const path of ['/api/logout','/api/password','/api/tasks','/api/records','/api/students/transfer']){
    assert.equal((await f.call(path,{role:'leader',body:{}})).status,401);
  }
  for(const path of ['/','/admin/','/admin/index.html','/manual/','/api/backups','/api/users/u/invite','/api/classes','/api/students/batch',
    '/api/users','/api/terms','/api/students/item','/api/state?role=admin','/api/events?role=lead&role=leader',
    '/api/events?role=admin','/api/records/../state','/api/%73tate','/api/state?extra=1']){
    for(const method of ['GET','POST'])assert.equal((await f.call(path,{role:'lead',method})).status,403,path);
  }
  for(const headers of [{origin:'https://other.invalid'},{'sec-fetch-site':'cross-site'},{'x-role':'admin'},
    {cookie:'shuangti-'+id()+'-admin='+token()},{cookie:'shuangti-'+id()+'-lead='+token()}]){
    assert.equal((await f.call('/api/config',{headers})).status,403);
  }
  for(const path of ['/api/login','/api/activate']){
    for(const [header,role,username] of [['lead','admin','x1'],['leader','lead','x1'],['lead','lead',' AdMin ']]){
      assert.equal((await f.call(path,{role:header,body:{role,username,password:randomUUID()}})).status,403);
    }
  }
  assert.equal(f.requests.length,0);
});

test('三种教师可首登或激活，服务会话只留在网关，身份与机构不能串用',async t=>{
  const f=fixture(t),cookies=[];
  for(const role of roles){
    const signed=await f.login(role,role,role!=='lead');
    assert.equal(signed.status,200);
    assert.equal(signed.json.me.role,role);
    assert.match(signed.headers['set-cookie'],new RegExp('^st-teacher-[\\w-]{16}-'+role+
      '=[\\w-]{43}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200$'));
    cookies.push(signed.cookie);
  }
  const cookie=cookies.join('; ');
  for(const role of roles){
    const out=await f.call('/api/state?termId=term&knownUser=user&knownVersion=2',
      {role,cookie,headers:{'x-forwarded-for':'ignored',origin:'https://'+host}});
    assert.equal(out.status,200);
    assert.equal(out.json.role,role);
    assert.equal(out.cookie,undefined);
    const sent=f.requests.at(-1);
    assert.equal(sent.host,'127.0.0.1');assert.equal(sent.port,4317);
    assert.equal(sent.headers.origin,origin);
    assert.match(sent.headers.cookie,new RegExp('^shuangti-[\\w-]{20}-'+role+'=[\\w-]{43}$'));
    assert.ok(!cookie.includes(sent.headers.cookie));
    assert.equal(sent.headers['x-forwarded-for'],undefined);
  }
  const count=f.requests.length;
  assert.equal((await f.call('/api/state',{role:'lead',cookie:cookies[0]})).status,401);
  assert.equal((await f.call('/api/state',{role:'lead',cookie:cookies[0].replace('-assistant=','-lead=')})).status,401);
  assert.equal((await f.call('/api/events?role=leader',{role:'lead',cookie})).status,403);
  assert.equal((await f.call('/api/state',{role:'lead',cookie:cookie+'; '+cookies[1]})).status,403);
  f.handle=createGateway({origin});
  assert.equal((await f.call('/api/state',{role:'lead',cookie})).status,401);
  assert.equal(f.requests.length,count);
});

test('已登录也无管理和备份入口，教师业务保留方法、幂等键和原图',async t=>{
  const f=fixture(t),role='leader',{cookie}=await f.login(role);
  const key=randomUUID();
  for(const name of ['records','todos','tasks','messages','links']){
    const path='/api/'+name;
    assert.equal((await f.call(path,{role,cookie,body:{},headers:{'idempotency-key':key}})).status,200);
    assert.equal(f.requests.at(-1).headers['idempotency-key'],key);
    assert.equal((await f.call(path+'/rid',{role,cookie,method:'PATCH',body:{}})).status,200);
  }
  assert.equal((await f.call('/api/todos/item?termId=term',{role,cookie,method:'DELETE'})).status,200);
  assert.equal((await f.call('/api/students/transfer',{role,cookie,body:{}})).status,200);
  assert.equal((await f.call('/api/records/item/history',{role,cookie})).status,200);
  assert.equal((await f.call('/api/files/item?role=leader',{cookie})).text,'image');
  for(const path of ['/api/backups','/api/terms','/api/students','/api/users','/api/users/id/invite','/api/class-duties','/api/analyze']){
    assert.equal((await f.call(path,{role,cookie,body:{}})).status,403);
  }
  f.enabled=true;
  await f.call('/api/config');
  assert.equal((await f.call('/api/analyze',{role,cookie,body:{}})).status,200);
  const assistant=await f.login('assistant');
  assert.equal((await f.call('/api/students/transfer',{role:'assistant',cookie:assistant.cookie,body:{}})).status,403);
  assert.equal((await f.call('/api/tasks',{role:'assistant',cookie:assistant.cookie,body:{}})).status,403);
  assert.equal((await f.call('/api/tasks/task',{role:'assistant',cookie:assistant.cookie,method:'PATCH',body:{}})).status,200);
});

test('改密失败保留会话，成功后轮换凭据并终止旧设备事件流，退出后无法再访问',async t=>{
  const f=fixture(t),role='lead',a=await f.login(),b=await f.login(),c=await f.login(role,'another');
  const sse=await f.open('/api/events?role=lead',{cookie:a.cookie});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sse.flushed,true);
  assert.equal(sse.headers['x-accel-buffering'],'no');
  assert.match(sse.text,/version/);
  const body={currentPassword:randomUUID(),password:randomUUID()};
  f.override=()=>json({code:'login_failed',error:'wrong'},401);
  assert.equal((await f.call('/api/password',{role,cookie:b.cookie,body})).status,401);
  f.override=null;
  assert.equal((await f.call('/api/state',{role,cookie:b.cookie})).status,200);
  const updated=await f.call('/api/password',{role,cookie:b.cookie,body});
  assert.equal(updated.status,200);
  assert.notEqual(updated.cookie,b.cookie);
  assert.ok(sse.writableEnded);
  const count=f.requests.length;
  for(const old of [a,b])assert.equal((await f.call('/api/state',{role,cookie:old.cookie})).status,401);
  assert.equal(f.requests.length,count);
  assert.equal((await f.call('/api/state',{role,cookie:c.cookie})).status,200);
  assert.equal((await f.call('/api/state',{role,cookie:updated.cookie})).status,200);
  const logout=await f.call('/api/logout',{role,cookie:updated.cookie,body:{}});
  assert.match(logout.headers['set-cookie'],/-lead=; .*Max-Age=0$/);
  assert.equal((await f.call('/api/state',{role,cookie:updated.cookie})).status,401);
});

test('切换同身份账号不向新账号发送旧凭据，过期和原服务撤销均要求重登',async t=>{
  const f=fixture(t),role='lead',old=await f.login(),fresh=await f.login(role,'other',false,old.cookie);
  assert.equal(f.requests.at(-1).headers.cookie,undefined);
  assert.equal((await f.call('/api/state',{role,cookie:old.cookie})).status,401);
  f.override=()=>json({code:'session_expired'},401);
  assert.equal((await f.call('/api/state',{role,cookie:fresh.cookie})).status,401);
  f.override=null;
  const count=f.requests.length;
  assert.equal((await f.call('/api/state',{role,cookie:fresh.cookie})).status,401);
  assert.equal(f.requests.length,count);
  const signed=await f.login(),future=Date.now()+43201000;
  t.mock.method(Date,'now',()=>future);
  assert.equal((await f.call('/api/state',{role,cookie:signed.cookie})).status,401);
  assert.equal(f.requests.length,count+1);
});

test('登录限速按规范化账号合并激活和登录请求，到时恢复且不阻塞其他账号',async t=>{
  const f=fixture(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  f.override=()=>json({code:'login_failed',error:'login failed'},401);
  for(let i=0;i<10;i++)assert.equal((await f.login('lead',i%2?' TEACHER ':'teacher',!!(i%2))).status,401);
  assert.equal((await f.login('lead','teacher')).status,429);
  assert.equal(f.requests.length,10);
  f.override=null;
  assert.equal((await f.login('lead','someone')).status,200);
  now+=300001;
  assert.equal((await f.login('lead','teacher')).status,200);
});

test('上游返回非教师身份或其他身份的凭据均拒绝发放会话',async t=>{
  const f=fixture(t);
  const me={id:id(),role:'leader',username:'leader',active:true,activated:true};
  const raw=role=>'shuangti-'+id()+'-'+role+'='+token()+'; Path=/; HttpOnly';
  for(const [person,values] of [[{...me,role:'admin'},[raw('leader')]],[{...me,username:'other'},[raw('leader')]],
    [me,[raw('admin')]],[me,[raw('assistant')]],[me,[raw('leader'),raw('admin')]],[me,[]]]){
    f.override=()=>json({me:person},200,{'set-cookie':values});
    const blocked=await f.login('leader');
    assert.equal(blocked.status,502);
    assert.equal(blocked.cookie,undefined);
  }
});

test('登录正文 16 KiB、普通操作 2 MiB、原图记录 15 MiB，分块上传同样限长',async t=>{
  const f=fixture(t),role='assistant',{cookie}=await f.login(role);
  const mib=1024*1024,block=Buffer.alloc(mib,32);
  const chunks=n=>Array(n).fill(block);
  const before=f.requests.length;
  for(const [path,limit] of [['login',16384],['password',16384],['todos',2*mib],['records',15*mib]]){
    const res=await f.call('/api/'+path,{role,cookie,body:{},headers:{'content-length':String(limit+1)}});
    assert.equal(res.status,413);
  }
  assert.equal(f.requests.length,before);
  const post=(name,blocks)=>f.call('/api/'+name,{method:'POST',role,cookie,chunks:blocks,
    headers:{'transfer-encoding':'chunked'}});
  assert.equal((await post('login',[Buffer.alloc(16385)])).status,413);
  assert.equal((await post('todos',chunks(3))).status,413);
  assert.equal((await post('records',chunks(16))).status,413);
  assert.equal((await post('records',[Buffer.from('{}'),...chunks(14),block.subarray(2)])).status,200);
  assert.equal(f.requests.at(-1).size,15*mib);
});

test('总额度滚动计算五分钟，跨时间段只释放已经到期的次数',async t=>{
  const f=fixture(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  f.override=()=>json({code:'login_failed'},401);
  assert.equal((await f.login('lead','first')).status,401);
  now+=299000;
  for(let i=1;i<300;i++)assert.equal((await f.login('lead','user'+i)).status,401);
  assert.equal((await f.login('lead','next')).status,429);
  now+=1001;
  assert.equal((await f.login('lead','next')).status,401);
  assert.equal((await f.login('lead','another')).status,429);
  assert.equal(f.requests.length,301);
});
