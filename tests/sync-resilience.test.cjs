'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {setImmediate:flush}=require('node:timers/promises');
const main=readFileSync(require.resolve('../public/main.js'),'utf8').replace(/^import .*$/gm,'');
const noop=()=>{};

// Run the real browser state loop. Keep credentials, time, HTTP, SSE and DOM
// in memory, including the v2.1.0 conditional state response.
async function fixture(t,options={}){
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:Date.UTC(2027,0,1)});
  const window=new EventTarget(),document=new EventTarget(),panel=new EventTarget();
  const role='assistant',term='example-term',who='example-teacher';
  const p={window,document,net:{hidden:true},streams:[],reads:[],writes:[],notices:[],
    restores:0,renders:0,panels:0,logins:0,attempts:0,editing:false,
    state:{me:{id:who,role},term:{id:term},version:1,tasks:[],messages:[],links:[],students:[],classes:[]},
    ...options};
  const ui={focus:noop};
  document.documentElement={dataset:{}};
  panel.addEventListener('st-live',()=>p.panels++);
  window.addEventListener('st-sync-restored',()=>{p.restores++;p.atRestore=p.ctx.state.version;});
  class EventSource {
    constructor(url){
      assert.equal(url,'/api/events?role='+role);
      p.attempts++;
      if(p.noStream)throw Error('stream unavailable');
      this.readyState=1;p.streams.push(this);
      if(p.flapping)setTimeout(()=>{this.send(1);this.fail();},40);
    }
    send(version){this.onmessage({data:JSON.stringify({version})});}
    fail(){this.readyState=2;this.onerror();}
    close(){this.closed=true;this.readyState=2;}
  }
  const reply=(json,status=200)=>({ok:status===200,status,json:async()=>json});
  const fetch=async (path,{method})=>{
    const {pathname,searchParams:q}=new URL(path,'https://test.invalid');
    if(method!=='GET')p.writes.push(pathname);
    if(pathname==='/api/config')return reply({roles:[role]});
    if(pathname==='/api/logout')return reply({});
    if(pathname==='/api/state'){
      p.reads.push(q);
      if(p.hold){const wait=p.hold;p.hold=null;return reply(await wait.promise);}
      if(p.status)return reply({error:'unavailable'},p.status);
      if(!p.full&&q.get('knownUser')===p.state.me.id&&q.get('knownVersion')===String(p.state.version)&&
        q.get('termId')===p.state.term.id)return reply({unchanged:true});
      return reply(structuredClone(p.state));
    }
    if(pathname==='/api/messages'){
      if(p.disconnect)throw Error('network unavailable');
      return reply({error:'unavailable'},503);
    }
    throw Error('unexpected fixture request');
  };
  vm.runInNewContext(main,{
    window,document,Event,URLSearchParams,URL,AbortController,crypto,Date,console,
    setTimeout,clearTimeout,setInterval,clearInterval,EventSource,fetch,
    location:new URL('https://test.invalid/'),APP:'fixture',embedded:false,isAdminApp:false,
    sessionStorage:{getItem:()=>JSON.stringify({role,term,who}),setItem:noop,removeItem:noop},
    stored:{get:noop},toast:text=>p.notices.push(text),closeDialogs:noop,
    hasQueuedMessages:()=>false,clearQueuedMessages:noop,prepareDeviceLogin:noop,
    $:s=>s==='#net'?p.net:['#app','#page','#scroll'].includes(s)?ui:s.startsWith('dialog[open]')&&p.editing,
    $$:s=>s==='dialog[open][data-watch]'?[panel]:[],
    icon:noop,E:noop,shell:()=>'',installShell:ctx=>{p.ctx=ctx;p.renders++;},
    renderDesk:noop,showMessageCount:noop,chooseRole:noop,login:()=>p.logins++
  });
  await flush();
  assert.equal(p.ctx.state.me.id,who);
  p.reads.length=0;
  p.advance=async ms=>{
    for(let n=0;n<ms;n+=100){t.mock.timers.tick(Math.min(ms-n,100));await flush();}
  };
  p.emit=async name=>{window.dispatchEvent(new Event(name));await flush();};
  return p;
}

test('推送彻底关闭时自行补拉并重建，忽略已关闭连接的迟到事件',async t=>{
  const p=await fixture(t),old=p.streams[0];
  p.state.version=2;old.fail();
  await p.advance(2200);
  assert.equal(p.ctx.state.version,2);
  assert.equal(p.streams.length,2);
  assert.ok(old.closed&&p.net.hidden&&p.ctx.live);
  assert.equal(p.restores,0);
  const reads=p.reads.length;
  old.send(3);old.fail();
  await p.advance(1000);
  assert.equal(p.reads.length,reads);
  assert.equal(p.streams.length,2);
  assert.equal(p.reads[0].get('knownUser'),p.state.me.id);
  assert.equal(p.reads[0].get('knownVersion'),'1');
});

test('短暂断线无横幅，断线前发出的成功响应和普通 API 成功都不能宣告恢复',async t=>{
  const p=await fixture(t,{disconnect:true});
  const held=p.hold=Promise.withResolvers();
  const old=p.ctx.refresh(false);
  await assert.rejects(p.ctx.api('/api/messages',{}));
  assert.ok(!p.ctx.live&&p.net.hidden);
  held.resolve(structuredClone(p.state));
  assert.equal(await old,null);
  await p.ctx.api('/api/config');
  assert.ok(!p.ctx.live&&p.net.hidden);
  assert.equal(p.restores,0);
  await p.advance(2300);
  assert.ok(p.ctx.live&&p.net.hidden);
  assert.equal(p.restores,1);
  await p.emit('online');
  assert.equal(p.restores,1);
  assert.deepEqual(p.writes,['/api/messages']);
});

test('服务持续返回 503 时限制请求频率，恢复后用已核验状态只通知一次',async t=>{
  const p=await fixture(t);
  p.status=503;
  await assert.rejects(p.ctx.api('/api/messages',{}),{status:503});
  await p.emit('online');
  p.streams[0].send(p.state.version);
  await p.advance(10000);
  assert.ok(!p.ctx.live&&p.net.hidden);
  await p.advance(5000);
  assert.ok(!p.net.hidden&&!p.ctx.live);
  await p.advance(45000);
  assert.ok(p.reads.length>=4&&p.reads.length<12);
  assert.equal(p.restores,0);
  p.status=0;p.state.version=2;
  await p.advance(33000);
  assert.ok(p.ctx.live&&p.net.hidden);
  assert.equal(p.restores,1);
  assert.equal(p.atRestore,2);
  assert.deepEqual(p.writes,['/api/messages']);
  assert.deepEqual(p.notices,[]);
});

test('连续无法创建推送连接也会退避，兼容旧服务返回完整状态并自动补漏',async t=>{
  const p=await fixture(t,{noStream:true,full:true});
  p.state.version=2;
  await p.advance(45000);
  assert.equal(p.ctx.state.version,2);
  assert.ok(p.attempts>=4&&p.attempts<=8);
  assert.ok(p.reads.length>=3&&p.reads.length<=12);
  assert.ok(p.ctx.live&&p.net.hidden);
  p.noStream=false;p.state.version=3;
  await p.advance(33500);
  assert.equal(p.streams.length,1);
  assert.equal(p.ctx.state.version,3);
});

test('持续收到过期心跳时定时核对版本，沉默的推送连接会自动替换',async t=>{
  const p=await fixture(t),stream=p.streams[0];
  p.state.version=2;
  for(let n=0;n<3;n++){await p.advance(19500);stream.send(1);}
  assert.equal(p.reads.length,0);
  await p.advance(2500);
  assert.equal(p.ctx.state.version,2);
  assert.equal(p.reads.length,1);
  assert.ok(!stream.closed);
  await p.advance(54000);
  assert.ok(stream.closed&&p.streams.length===2);
  assert.ok(p.net.hidden);
});

test('推送刚打开就中断，首个心跳不会反复重置退避或误报服务不可用',async t=>{
  const p=await fixture(t,{flapping:true});
  await p.advance(45000);
  assert.ok(p.attempts>=4&&p.attempts<=8);
  assert.ok(p.reads.length>=3&&p.reads.length<=12);
  assert.ok(p.ctx.live&&p.net.hidden);
  p.flapping=false;p.state.version=3;
  await p.emit('online');
  assert.equal(p.ctx.state.version,3);
  assert.equal(p.streams.filter(s=>!s.closed).length,1);
  assert.equal(p.restores,0);
});

test('写入后的多次同步提示与同一批推送合成一次状态读取',async t=>{
  const p=await fixture(t);
  p.state.version=2;
  p.ctx.syncSoon();p.ctx.syncSoon();p.streams[0].send(2);
  await p.advance(100);
  assert.equal(p.reads.length,0);
  await p.advance(1000);
  assert.equal(p.ctx.state.version,2);
  assert.equal(p.reads.length,1);
  assert.equal(p.restores,0);
});

test('事件连发不挤掉刷新，读取中漏掉的下一版会再拉一次，编辑中的表单保持不变',async t=>{
  const p=await fixture(t),stream=p.streams[0];
  p.editing=true;
  const held=p.hold=Promise.withResolvers();
  for(let n=0;n<6;n++){stream.send(2);await p.advance(100);}
  assert.equal(p.reads.length,1);
  p.state.version=3;stream.send(3);
  await p.advance(600);
  assert.equal(p.reads.length,1);
  held.resolve({...structuredClone(p.state),version:2});
  await p.advance(1100);
  assert.equal(p.reads.length,2);
  assert.equal(p.ctx.state.version,3);
  assert.equal(p.renders,1);
  assert.equal(p.panels,2);
  p.editing=false;p.document.dispatchEvent(new Event('focusout'));
  await p.advance(300);
  assert.equal(p.renders,2);
});

for(const outcome of ['退出登录','身份变更','登录过期']){
  test(outcome+'后停止重连和补拉，不向新页面发旧会话恢复事件',async t=>{
    const p=await fixture(t),stream=p.streams[0];
    await p.emit('offline');
    stream.fail();
    if(outcome==='退出登录')await p.ctx.signOut();
    else{
      if(outcome==='身份变更')p.state.me.id='different';
      else p.status=401;
      await p.advance(1000);
      assert.equal(p.logins,1);
    }
    const reads=p.reads.length;
    stream.send(9);stream.fail();await p.emit('online');
    await p.advance(70000);
    assert.equal(p.reads.length,reads);
    assert.equal(p.streams.length,1);
    assert.equal(p.restores,0);
  });
}
