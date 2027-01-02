'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {EventEmitter}=require('node:events');
const {encode}=require('../server/cloud-profile.cjs');
const {stage,ticketInbox,writeLogin}=require('../server/login-ticket.cjs');

const institution=()=>encode('192.0.2.19',Buffer.concat([
  Buffer.from('0000000b7373682d6564323535313900000020','hex'),randomBytes(32)
]).toString('base64'));
const origin='http://127.0.0.1:31129';
function setup(t,role='assistant'){
  const code=institution(),child=new EventEmitter(),owner=new EventEmitter(),replies=[];
  const password=['',randomUUID(),''].join(' ');
  const record={role,username:'teacher-'+randomUUID(),password};
  child.connected=true;
  child.send=(m,callback)=>{queueMicrotask(()=>owner.emit('message',m));callback();};
  owner.send=(m,callback)=>{replies.push(m);queueMicrotask(()=>child.emit('message',m));callback();};
  const box=ticketInbox(code,owner);
  const request=token=>({
    method:'POST',url:'/api/login',headers:{
      origin,'sec-fetch-site':'same-origin','x-role':role,'x-st-login':token,
      'content-type':'application/json','content-length':'2'
    }
  });
  t.after(()=>box.close());
  return {code,record,child,owner,box,request,replies};
}
for(const role of ['assistant','lead','leader']){
  test('教师自动登录交接仅限本次请求 · '+role,async t=>{
    const {code,record,child,box,request,replies}=setup(t,role);
    const ticket=await stage(child,code,record),req=request(ticket);
    assert.deepEqual(replies,[{type:'teacher-login-once',ticket,ok:true}]);
    assert.equal(child.listenerCount('message'),0);
    assert.equal(child.listenerCount('disconnect'),0);
    const body=box.consume(req,origin);
    assert.deepEqual(JSON.parse(body.toString()),record);
    assert.equal(req.headers['content-length'],String(body.length));
    assert.equal(req.headers['x-st-login'],undefined);
    assert.equal(box.consume(request(ticket),origin),null);
    let drained=false;
    const upstream=new EventEmitter();
    upstream.end=(buffer,finish)=>{
      assert.deepEqual(JSON.parse(buffer.toString()),record);finish();
    };
    writeLogin({resume(){drained=true;}},upstream,body);
    assert.equal(drained,true);assert.ok(body.every(v=>v===0));
  });
}
test('不同机构、角色或非正式登录请求均无法使用交接信息',async t=>{
  const {code,record,child,box,request}=setup(t);
  await assert.rejects(stage(child,institution(),record),/无法恢复/);
  for(const changed of [{role:'admin'},{username:'admin'},{password:''},{role:'unknown'}]){
    await assert.rejects(stage(child,code,{...record,...changed}),/无法恢复/);
  }
  const token=await stage(child,code,record);
  for(const edit of [
    {'content-encoding':'deflate'},{'content-length':'3'},{'transfer-encoding':'chunked'},
    {'sec-fetch-site':'cross-site'},{'sec-fetch-site':undefined},{'x-role':'leader'},
    {origin:'https://example.invalid'},{'content-type':'text/plain'},{'x-st-login':randomUUID()}
  ]){
    const req=request(token);Object.assign(req.headers,edit);
    assert.equal(box.consume(req,origin),null);
  }
  for(const change of [{method:'GET'},{url:'/api/login?extra'},{url:'/api/activate'},{url:'/api/state'}]){
    assert.equal(box.consume({...request(token),...change},origin),null);
  }
  assert.equal(box.consume(request(token),origin+'1'),null);
  assert.ok(box.consume(request(token),origin));
});
test('新交接会使旧交接失效，进程断开后立即撤销',async t=>{
  const {code,record,child,box,request,owner}=setup(t);
  const old=await stage(child,code,record);
  const current=await stage(child,code,record);
  assert.notEqual(current,old);
  assert.equal(box.consume(request(old),origin),null);
  owner.emit('disconnect');
  assert.equal(box.consume(request(current),origin),null);
  assert.equal(owner.listenerCount('message'),0);
});
test('自动登录交接到期后不可用，传输失败不会暴露凭据或无限等待',async t=>{
  const {code,record,child,box,request}=setup(t);
  const ticket=await stage(child,code,record);
  const now=Date.now;
  try{
    Date.now=()=>now()+8100;
    assert.equal(box.consume(request(ticket),origin),null);
  }finally{Date.now=now;}
  child.send=(_message,cb)=>cb(new Error('simulated failure'));
  await assert.rejects(stage(child,code,record),{message:'无法恢复上次登录'});
  child.send=()=>child.emit('disconnect');
  await assert.rejects(stage(child,code,record),{message:'无法恢复上次登录'});
  child.send=()=>{throw Error('simulated failure');};
  await assert.rejects(stage(child,code,record),{message:'无法恢复上次登录'});
  child.connected=false;
  await assert.rejects(stage(child,code,record),{message:'无法恢复上次登录'});
  for(const event of ['message','close','disconnect'])assert.equal(child.listenerCount(event),0);
});
