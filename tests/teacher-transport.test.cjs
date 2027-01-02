'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const http=require('node:http');
const tls=require('node:tls');
const {session}=require('../server/teacher-transport.cjs');
const profiles=require('../server/cloud-profile.cjs');
const trust=require('../server/teacher-trust.cjs');

const {randomBytes}=require('node:crypto');
const {certificate}=require('./teacher-fixture.cjs');

const host='127.0.0.1',protocol='shuangti-teacher/1';
const roles=['assistant','lead','leader'];
const code=profiles.encode('192.0.2.24',Buffer.concat([
  Buffer.from('0000000b7373682d6564323535313900000020','hex'),randomBytes(32)]).toString('base64'));
const health={app:'shuangti',demo:false};
const config={...health,accounts:[],roles:[...roles,'admin'],aiEnabled:true};
const token=()=>randomBytes(32).toString('base64url');
const name=role=>'st-teacher-'+randomBytes(12).toString('base64url')+'-'+role;
const setCookie=(pair,ttl=43200)=>pair+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+ttl;

function request(port,path,{headers={},body,method=body===undefined?'GET':'POST',stream=false}={}) {
  return new Promise((resolve,reject)=>{
    const req=http.request({host,port,path,method,headers,agent:false,signal:AbortSignal.timeout(5000)},res=>{
      if(stream)return resolve(res);
      const parts=[];
      res.on('error',reject);
      res.on('data',data=>parts.push(data));
      res.on('end',()=>{
        const text=Buffer.concat(parts).toString('utf8');
        resolve({text,status:res.statusCode,headers:res.headers,json:()=>JSON.parse(text)});
      });
    });
    req.on('error',reject);
    req.end(body);
  });
}
async function fixture(t,options={}) {
  const keys=certificate(),calls=[],events=[],sockets=new Set();
  const f={calls,events,bytes:0,lookups:0,keys};
  // Only the designated, locally generated TEST-NET invitation is mapped.
  const original=profiles.decode;
  t.mock.method(profiles,'decode',value=>{
    const profile=original(value);
    assert.equal(profile.code,code);
    return {...profile,host};
  });
  const server=http.createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    calls.push({path:req.url,method:req.method,headers:req.headers,body:Buffer.concat(chunks).toString('utf8')});
    if(f.handle?.(req,res))return;
    res.writeHead(200,{'content-type':'application/json',connection:'close'});
    res.end(JSON.stringify(req.url==='/api/health'?health:req.url==='/api/config'?config:{ok:true}));
  });
  const remote=tls.createServer({key:keys.key,cert:keys.cert,ALPNProtocols:[protocol],...options},socket=>{
    socket.on('data',data=>{f.bytes+=data.length;});
    server.emit('connection',socket);
  });
  remote.on('connection',socket=>{
    sockets.add(socket);
    socket.once('close',()=>sockets.delete(socket));
  });
  remote.listen(0,host);
  await once(remote,'listening');
  f.target={host,port:remote.address().port,cert:keys.leaf};
  f.remote=remote;
  t.mock.method(trust,'discover',async(value,{signal})=>{
    assert.equal(value,code);assert.equal(signal.aborted,false);
    f.lookups++;
    return f.lookup?f.lookup(signal):f.target;
  });
  f.link=session(code,event=>{events.push(event);f.notice?.(event);});
  f.start=async()=>{
    f.port=await f.link.begin();
    return f.port;
  };
  f.request=(path,opts)=>request(f.port,path,opts);
  t.after(async()=>{
    f.link.stop();
    for(const socket of sockets)socket.destroy();
    await new Promise(resolve=>remote.close(resolve));
  });
  return f;
}

test('教师连接只接受完整 STC1，拒绝错误的发现主机、端口或证书地址',async t=>{
  for(const value of [null,'','STL1-abc',code+'x','https://example.org','login\n'+code]){
    assert.throws(()=>session(value),{reason:'mismatch'});
  }
  const f=await fixture(t);
  for(const change of [{host:'127.0.0.2'},{port:0},{port:65536},{cert:certificate(2).leaf}]){
    f.lookup=()=>({...f.target,...change});
    const link=session(code);
    await assert.rejects(link.begin(),{reason:'mismatch'});
    assert.equal(link.local,undefined);
  }
  assert.equal(f.bytes,0);
});

test('仅本机提供 UI，配置仅保留正式教师角色、机构码与分析服务状态',async t=>{
  const f=await fixture(t);
  const port=await f.start();
  assert.equal(f.link.origin,'http://'+host+':'+port);
  assert.equal(f.link.local.address().address,host);
  assert.equal(await f.link.begin(),port);
  for(const path of ['/','/admin/admin.js','/manual/'])assert.equal((await f.request(path)).status,200);
  assert.deepEqual(f.calls.map(c=>c.path),['/api/health']);
  const expected={app:'shuangti',demo:false,accounts:[],roles,cloudCode:code,aiEnabled:true};
  const answer=await f.request('/api/config',{headers:{'x-role':''}});
  assert.deepEqual(answer.json(),expected);
  assert.equal(answer.headers['x-content-type-options'],'nosniff');
  for(const extra of [{aiEnabled:false,meeting:true,private:'omit'},{demo:true},{accounts:[{}]},{roles:['lead']}]){
    f.handle=(_,res)=>{res.end(JSON.stringify({...config,...extra}));return true;};
    const r=await f.request('/api/config');
    if(extra.aiEnabled===false)assert.deepEqual(r.json(),{...expected,aiEnabled:false});
    else assert.equal(r.status,502);
  }
  f.handle=(_,res)=>{res.end('x'.repeat(40000));return true;};
  assert.equal((await f.request('/api/config')).status,502);
});

test('本机源、路径和角色不符时不转发。拒绝重定向和远端 UI',async t=>{
  const f=await fixture(t);
  await f.start();
  for(const path of ['/admin/','/admin/index.html','/admin/roster-ui.js','/admin/legacy-setup.js','/adm%69n/','//other','/api/users','/api/backups','/api/../admin/',
    '/api/%61dmin','/api/state?role=admin','/api/events?role=lead&role=admin','/api/events?role=assistant']){
    assert.equal((await f.request(path,{headers:{'x-role':'lead'}})).status,403);
  }
  for(const h of [{host:'localhost'},{origin:'https://example.org'},{'sec-fetch-site':'cross-site'},{'x-role':'admin'}]){
    assert.equal((await f.request('/api/config',{headers:h})).status,403);
  }
  assert.equal(f.calls.length,1);
  f.handle=(_,res)=>{res.writeHead(302,{location:'https://example.org'});res.end();return true;};
  const r=await f.request('/api/state',{headers:{'x-role':'leader'}});
  assert.equal(r.status,502);
  assert.equal(r.headers.location,undefined);
});

test('只传当前机构发给当前角色的 Cookie。回环移除 Secure，保留注销和限制属性',async t=>{
  const f=await fixture(t);
  await f.start();
  const key=name('lead'),pair=key+'='+token(),foreign=name('lead')+'='+token();
  const headers={'x-role':'lead',origin:f.link.origin,'sec-fetch-site':'same-origin','content-type':'application/json',
    cookie:'other=ignored; '+foreign,'x-forwarded-for':host,authorization:'ignored'};
  f.handle=(req,res)=>{
    if(req.url==='/api/login')res.setHeader('set-cookie',[setCookie(pair),setCookie(name('admin')+'='+token()),
      setCookie(name('lead')+'='+token())+'; Domain=example.org',setCookie(name('leader')+'='+token()),'ignored=1']);
    if(req.url==='/api/logout')res.setHeader('set-cookie',setCookie(key+'=',0));
    res.end('{}');return true;
  };
  const body=JSON.stringify({role:'lead',username:'demo'});
  const signed=await f.request('/api/login',{headers,body});
  assert.deepEqual(signed.headers['set-cookie'],[setCookie(pair).replace('; Secure','')]);
  const call=f.calls.at(-1);
  assert.equal(call.body,body);
  assert.equal(call.headers.host,host+':'+f.target.port);
  assert.equal(call.headers.origin,'https://'+call.headers.host);
  for(const k of ['authorization','cookie','x-forwarded-for'])assert.equal(call.headers[k],undefined);
  headers.cookie+='; '+pair+'; shuangti-ignored-admin=value';
  await f.request('/api/state',{headers});
  assert.equal(f.calls.at(-1).headers.cookie,pair);
  for(const cookie of [key+'='+token(),pair+'; '+pair]){
    await f.request('/api/state',{headers:{...headers,cookie}});
    assert.equal(f.calls.at(-1).headers.cookie,undefined);
  }
  await f.request('/api/state',{headers:{...headers,'x-role':'assistant'}});
  assert.equal(f.calls.at(-1).headers.cookie,undefined);
  const out=await f.request('/api/logout',{headers,body:'{}'});
  assert.deepEqual(out.headers['set-cookie'],[setCookie(key+'=',0).replace('; Secure','')]);
  await f.request('/api/state',{headers});
  assert.equal(f.calls.at(-1).headers.cookie,undefined);
});

for(const [label,options] of [['没有教师 ALPN',{ALPNProtocols:undefined}],
  ['不同 ALPN',{ALPNProtocols:['http/1.1']}],['TLS 1.2',{maxVersion:'TLSv1.2'}]]){
  test('未通过 TLS 身份验证，连健康检查也不发送 · '+label,async t=>{
    const f=await fixture(t,options);
    await assert.rejects(f.start(),{reason:'mismatch'});
    assert.equal(f.bytes,0);
    assert.equal(f.link.local,undefined);
  });
}

test('健康检查后证书更换，后续登录不发送任何 HTTP 数据并关闭监听',async t=>{
  const f=await fixture(t);
  await f.start();
  const next=certificate(),bytes=f.bytes;
  f.remote.setSecureContext({key:next.key,cert:next.cert});
  const closed=once(f.link.local,'close');
  await f.request('/api/login',{headers:{'x-role':'lead'},body:'{}'}).catch(()=>{});
  await closed;
  assert.equal(f.bytes,bytes);
  assert.deepEqual(f.events,[{type:'error',reason:'mismatch'}]);
  await assert.rejects(f.request('/'),{code:'ECONNREFUSED'});
});

test('真实 SSE 立即到达，停止时断开流并释放回环端口',async t=>{
  const f=await fixture(t);
  await f.start();
  f.handle=(_,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: 42\n\n');return true;};
  const stream=await f.request('/api/events?role=leader',{stream:true,headers:{'last-event-id':'41'}});
  assert.equal(stream.headers['content-type'],'text/event-stream');
  assert.equal(f.calls.at(-1).headers['last-event-id'],'41');
  assert.equal((await once(stream,'data'))[0].toString(),'data: 42\n\n');
  const ended=new Promise(resolve=>stream.once('close',resolve));
  const closed=once(f.link.local,'close');
  f.link.stop();f.link.stop();
  await Promise.all([ended,closed]);
  await assert.rejects(f.request('/'),{code:'ECONNREFUSED'});
  assert.deepEqual(f.events,[]);
});

test('两次独立探活确认网络中断后保留原端口重新发现，不重放提交', {timeout:8000},async t=>{
  const f=await fixture(t);
  await f.start();
  const lost=Promise.withResolvers(),connected=Promise.withResolvers();
  f.notice=msg=>{
    if(msg.type==='reconnecting')lost.resolve();
    if(msg.type==='connected')connected.resolve(msg);
  };
  let offline=true;
  f.handle=(_req,res)=>{if(offline){res.destroy();return true;}};
  const body=JSON.stringify({task:'test'});
  const interrupted=await f.request('/api/tasks',{headers:{'x-role':'lead'},body});
  assert.equal(interrupted.status,503);
  await lost.promise;
  offline=false;
  assert.equal((await f.request('/api/config')).status,503);
  const retry=await f.request('/api/events?role=lead');
  assert.equal(retry.status,200);
  assert.match(retry.headers['content-type'],/^text\/event-stream/);
  assert.equal(retry.text,'retry: 3000\n\n');
  assert.equal((await f.request('/')).status,200);
  assert.deepEqual(await connected.promise,{type:'connected',port:f.port});
  assert.deepEqual(f.events,[{type:'reconnecting'},{type:'connected',port:f.port}]);
  assert.equal(f.lookups,2);
  assert.deepEqual(f.calls.map(c=>c.path),['/api/health','/api/tasks','/api/health','/api/health','/api/health']);
  assert.equal((await f.request('/api/config')).status,200);
});

test('取消发现立即停止。演示服务和运行环境错误不创建本机端口',async t=>{
  const f=await fixture(t);
  f.lookup=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('closed')),{once:true}));
  const opening=f.start();
  f.link.stop();
  await assert.rejects(opening,{reason:'network'});
  f.lookup=()=>{throw Object.assign(Error(),{reason:'runtime'});};
  await assert.rejects(session(code).begin(),{reason:'runtime'});
  f.lookup=null;
  f.handle=(_,res)=>{res.end(JSON.stringify({...health,demo:true}));return true;};
  const link=session(code);
  await assert.rejects(link.begin(),{reason:'mismatch'});
  assert.equal(link.local,undefined);
});
