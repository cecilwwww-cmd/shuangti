'use strict';
// Real loopback TLS and the shipped 2.1.3 teacher listener. No user profile,
// external host, institution key, database or real account participates.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const https=require('node:https');
const tls=require('node:tls');
const {once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {setImmediate:turn}=require('node:timers/promises');
const {session}=require('../server/teacher-transport.cjs');
const profiles=require('../server/cloud-profile.cjs');
const trust=require('../server/teacher-trust.cjs');
const {createService}=require('../deploy/teacher/service.cjs');
const {certificate}=require('./teacher-fixture.cjs');
const host='127.0.0.1',health='/api/health',events='/api/events?role=leader';
const code=profiles.encode('192.0.2.17',Buffer.concat([
  Buffer.from('0000000b7373682d6564323535313900000020','hex'),randomBytes(32)]).toString('base64'));
const ok=res=>res.end('{"app":"shuangti","demo":false}');
const beginStream=res=>{
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write('data: 1\n\n');
};
function ask(port,path,method='GET',stream=false) {
  return new Promise((resolve,reject)=>{
    const body=['POST','PATCH'].includes(method)?'{"task":"test"}':undefined;
    const req=http.request({host,port,path,method,agent:false,signal:AbortSignal.timeout(6000),headers:{
      'x-role':'leader',...(body?{'content-type':'application/json','idempotency-key':'test-only-id'}:{})
    }},res=>{
      if(stream)return resolve(res);
      let data='';
      res.setEncoding('utf8');
      res.on('data',s=>{data+=s;});
      res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,data}));
    });
    req.on('error',reject);
    req.end(body);
  });
}

async function fixture(t) {
  const material=certificate(),sockets=new Set(),client=new Map();
  const f={calls:[],notifications:[],discoveries:0};
  const remote=createService({...material,signature:'unused',gateway:async(req,res)=>{
    for await(const _ of req){} // consume the upload before simulating a failure
    f.calls.push({path:req.url,method:req.method,port:req.socket.remotePort});
    if(!f.handle?.(req,res))ok(res);
  }});
  remote.on('connection',socket=>{
    sockets.add(socket);
    socket.once('close',()=>sockets.delete(socket));
  });
  remote.listen(0,host);
  await once(remote,'listening');
  const decode=profiles.decode,connect=tls.connect;
  t.mock.method(profiles,'decode',value=>{
    assert.equal(value,code);
    return {...decode(value),host};
  });
  t.mock.method(trust,'discover',async value=>{
    assert.equal(value,code);
    f.discoveries++;
    return {host,port:remote.address().port,cert:material.leaf};
  });
  t.mock.method(tls,'connect',options=>{
    assert.equal(options.host,host);
    assert.equal(options.port,remote.address().port);
    assert.equal(options.rejectUnauthorized,true);
    assert.equal(options.ca,material.cert);
    assert.deepEqual(options.ALPNProtocols,['shuangti-teacher/1']);
    const socket=connect(options);
    socket.once('secureConnect',()=>client.set(socket.localPort,socket));
    return socket;
  });
  const link=session(code,msg=>{f.notifications.push(msg.type);f.notice?.(msg);});
  t.after(async()=>{
    link.stop();
    for(const socket of sockets)socket.destroy();
    await new Promise(resolve=>remote.close(resolve));
  });
  const port=await link.begin();
  f.link=link;
  f.read=path=>ask(port,path);
  f.write=(path,method='POST')=>ask(port,path,method);
  f.stream=()=>ask(port,events,'GET',true);
  f.count=path=>f.calls.filter(c=>c.path===path).length;
  f.socket=path=>client.get(f.calls.findLast(c=>c.path===path)?.port);
  f.steady=()=>{
    assert.deepEqual(f.notifications,[]);
    assert.equal(f.discoveries,1);
    assert.equal(link.local.address().port,port);
  };
  return f;
}

test('读请求遇到已失效的复用连接，只在新的已核验连接重试一次',{timeout:8000},async t=>{
  const f=await fixture(t),path='/api/files/sample';
  await f.read('/api/state');
  const idle=f.socket('/api/state');
  const ports=[];
  f.handle=(req,res)=>{
    if(req.url!==path)return;
    ports.push(req.socket.remotePort);
    if(ports.length===1){res.destroy();return true;}
  };
  const result=await f.read(path);
  assert.equal(result.status,200);
  assert.equal(ports.length,2);
  assert.equal(ports[0],f.calls.find(c=>c.path==='/api/state').port);
  assert.notEqual(ports[1],ports[0]);
  assert.equal(idle.destroyed,true);
  assert.equal(f.count(health),1);
  f.steady();
});

test('一次上传异常不打断正在保存的任务和实时推送，失败请求不重放',{timeout:8000},async t=>{
  const f=await fixture(t);
  const pending=Promise.withResolvers(),checked=Promise.withResolvers();
  let live;
  f.handle=(req,res)=>{
    if(req.url===events){live=res;beginStream(res);return true;}
    if(req.url==='/api/tasks'){pending.resolve(res);return true;}
    if(req.url==='/api/records'){res.destroy();return true;}
    if(req.url===health)checked.resolve();
  };
  const feed=await f.stream();
  await once(feed,'data');
  const saving=f.write('/api/tasks').catch(()=>({status:0}));
  const held=await pending.promise;
  assert.equal((await f.write('/api/records')).status,503);
  f.steady();
  await checked.promise;
  ok(held);
  assert.equal((await saving).status,200);
  const message=once(feed,'data');
  live.write('data: 2\n\n');
  assert.equal((await message)[0].toString(),'data: 2\n\n');
  feed.destroy();
  assert.equal(f.count('/api/records'),1);
  assert.equal(f.count('/api/tasks'),1);
  assert.equal((await f.read('/api/state')).status,200);
  f.steady();
});

test('并发失败只检查一次健康状态。迟到的失败不覆盖已成功的新请求',{timeout:8000},async t=>{
  const f=await fixture(t);
  const pending=Promise.withResolvers();
  f.handle=(req,res)=>{
    if(req.url===health){pending.resolve(res);return true;}
    if(req.method!=='GET'){res.destroy();return true;}
  };
  const methods=['POST','PATCH','DELETE','POST'];
  const replies=await Promise.all(methods.map((method,i)=>f.write('/api/todos/'+i,method)));
  assert.deepEqual(replies.map(x=>x.status),methods.map(()=>503));
  assert.deepEqual(f.calls.filter(x=>x.method!=='GET').map(x=>x.method).sort(),methods.slice().sort());
  f.steady();
  const outstanding=await pending.promise;
  assert.equal(f.count(health),2);
  assert.equal((await f.read('/api/state')).status,200);
  const finished=once(outstanding,'close');
  outstanding.destroy();
  await finished;await turn();
  assert.equal((await f.read('/api/state')).status,200);
  assert.equal(f.count(health),2);
  f.steady();
});

test('空闲连接早于网关过期，SSE 超时仅结束这一条，下一次仍可订阅',{timeout:8000},async t=>{
  const f=await fixture(t);
  const path='/api/state';
  await f.read(path);
  const idle=f.socket(path);
  assert.ok(idle.timeout>0 && idle.timeout<12000);
  f.handle=(req,res)=>{if(req.url===events){beginStream(res);return true;}};
  const feed=await f.stream();
  await once(feed,'data');
  const sse=f.socket(events);
  assert.ok(sse.timeout>40000 && sse.timeout<=105000);
  const closed=once(feed,'end');
  sse.emit('timeout'); // deterministic idle notification, no wall-clock sleep
  await closed;
  assert.equal((await f.read(path)).status,200);
  const next=await f.stream();
  assert.equal((await once(next,'data'))[0].toString(),'data: 1\n\n');
  next.destroy();
  assert.equal(f.count(events),2);
  f.steady();
});

test('网关短暂不可用时，SSE 保留浏览器自动重连能力，登录失效仍返回 401',{timeout:8000},async t=>{
  const f=await fixture(t);
  let status=503;
  f.handle=(req,res)=>{if(req.url===events){res.writeHead(status);res.end('{}');return true;}};
  const interrupted=await f.read(events);
  assert.equal(interrupted.status,200);
  assert.match(interrupted.headers['content-type'],/^text\/event-stream/);
  assert.equal(interrupted.data,'retry: 3000\n\n');
  status=401;
  assert.equal((await f.read(events)).status,401);
  assert.equal(f.count(events),2);
  f.steady();
});

test('一旦开始返回数据，断线不能拼接第二份响应；失败的读取最多进行两次',{timeout:8000},async t=>{
  const f=await fixture(t);
  f.handle=(req,res)=>{
    if(req.url==='/api/files/partial'){
      res.writeHead(200,{'content-type':'image/png','content-length':'100'});
      res.write('partial',()=>setImmediate(()=>res.destroy()));
      return true;
    }
    if(req.url==='/api/state'){res.destroy();return true;}
  };
  await assert.rejects(f.read('/api/files/partial'));
  assert.equal(f.count('/api/files/partial'),1);
  assert.equal((await f.read('/api/state')).status,503);
  assert.equal(f.count('/api/state'),2);
  assert.equal((await f.read('/api/files/other')).status,200);
  f.steady();
});

test('旧连接迟到的错误和超时不能取消已经发出的安全重试',{timeout:8000},async t=>{
  const f=await fixture(t),path='/api/state';
  const next=Promise.withResolvers(),requests=[];
  const request=https.request;
  t.mock.method(https,'request',(options,cb)=>{
    const route=request(options,cb);
    if(options.path===path)requests.push(route);
    return route;
  });
  f.handle=(req,res)=>{
    if(req.url!==path)return;
    if(f.count(path)===1)res.destroy();
    else next.resolve(res);
    return true;
  };
  const pending=f.read(path);
  const reply=await next.promise;
  assert.equal(requests.length,2);
  requests[0].emit('error',Object.assign(Error('late close'),{code:'ECONNRESET'}));
  requests[0].emit('timeout');
  ok(reply);
  assert.equal((await pending).status,200);
  assert.equal(f.count(path),2);
  assert.equal(f.count(health),1);
  f.steady();
});

test('页面主动关闭订阅不触发探活，关闭通道时取消仍在进行的检查',{timeout:8000},async t=>{
  const f=await fixture(t);
  const finished=Promise.withResolvers(),pending=Promise.withResolvers();
  f.handle=(req,res)=>{
    if(req.url===events){res.once('close',finished.resolve);beginStream(res);return true;}
    if(req.url===health){pending.resolve(res);return true;}
    if(req.method==='POST'){res.destroy();return true;}
  };
  const feed=await f.stream();
  await once(feed,'data');
  feed.destroy();
  await finished.promise;
  assert.equal(f.count(health),1);
  f.steady();
  assert.equal((await f.write('/api/records')).status,503);
  const checking=await pending.promise;
  const closed=once(checking,'close');
  f.link.stop();
  await closed;
  assert.equal(f.count(health),2);
  assert.equal(f.discoveries,1);
  assert.deepEqual(f.notifications,[]);
  assert.equal(f.link.local.listening,false);
});
