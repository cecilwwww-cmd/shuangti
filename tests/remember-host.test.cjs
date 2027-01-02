'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {EventEmitter}=require('node:events');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const profiles=require('../server/cloud-profile.cjs');
const {createLoginStore}=require('../server/device-login.cjs');
const {stage,ticketInbox}=require('../server/login-ticket.cjs');

const plugin=readFileSync(require.resolve('../plugin/main.js'),'utf8');
const guest=readFileSync(require.resolve('../public/device-login.js'),'utf8')
  .replace(/^import .* from '\.\/base\.js';/m,'').replace('export function prepareDeviceLogin','function prepareDeviceLogin');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const days=n=>n*86400000;
function school(){
  const header=Buffer.from('0000000b7373682d6564323535313900000020','hex');
  return profiles.encode('203.0.113.17',Buffer.concat([header,randomBytes(32)]).toString('base64'));
}

// The two stores and the relay are in-memory only. No app, real vault, OS
// credential service, child process, network or browser is opened.
function fixture(t){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.UTC(2026,0,1)});
  const code=school(),vaultRoot='/synthetic/'+randomUUID(),local=new Map(),secure=new Map();
  const password=['',randomUUID(),''].join(' ');
  const person={role:'leader',userId:randomUUID(),username:'u.'+randomUUID(),password};
  const trace=[],results=[],requests=[],submissions=[],staged=[];
  const app={
    loadLocalStorage:key=>local.get(key)??null,
    saveLocalStorage(key,value){if(value==null)local.delete(key);else local.set(key,value);},
    secretStorage:{getSecret:key=>secure.get(key),setSecret:(key,value)=>secure.set(key,value),deleteSecret:key=>secure.delete(key)}
  };
  const mod={};
  vm.runInNewContext(plugin+'\nmodule.exports.WorkPage=WorkPage;',{
    module:mod,URL,URLSearchParams,Date,setTimeout,clearTimeout,
    document:{body:{classList:{remove(){}},dataset:{}}},
    require(name){
      if(name==='obsidian')return {Plugin:class{},ItemView:class{},Modal:class{},PluginSettingTab:class{},
        Notice:class{constructor(msg){trace.push(msg);}},setIcon(){}};
      if(name==='electron'||name==='node:fs'||name==='node:child_process')return {};
      if(name==='node:path'||name==='node:crypto')return require(name);
      throw Error('Unexpected dependency '+name);
    }
  });

  // Exercise the real single-use ticket protocol across a pair of event emitters.
  function channel(key){
    const child=new EventEmitter(),owner=new EventEmitter();
    child.connected=true;
    child.send=data=>owner.emit('message',data);
    owner.send=data=>child.emit('message',data);
    const inbox=ticketInbox(key,owner);
    t.after(inbox.close);
    return {
      state:'ready',begin(){},shutdown(){child.connected=false;inbox.close();},
      async stageLogin(record){staged.push(record.userId);return stage(child,key,record);},
      consume(ticket,role,origin){
        const headers={origin,'sec-fetch-site':'same-origin','x-role':role,'x-st-login':ticket,
          'content-length':'2','content-type':'application/json'};
        const body=inbox.consume({headers,url:'/api/login',method:'POST'},origin);
        if(!body)return false;
        try{
          const data=JSON.parse(body);
          return data.role===person.role&&data.username===person.username&&Object.is(data.password,person.password);
        }finally{body.fill(0);}
      }
    };
  }
  let settings={cloudCode:code},port=54100;
  async function open({key=settings.cloudCode,version='2.1.5',control=false,teacherTab=false,
    supported=true,origin='http://127.0.0.1:'+(++port),setup=()=>{}}={}){
    const store=createLoginStore({app,vaultRoot,platform:'darwin',requireApiVersion:()=>supported});
    const host=Object.assign(new mod.exports(),{
      app,profiles,control,loginStore:store,channel:channel(key),makeChannel:channel,
      partition:randomUUID(),manifest:{version},prefs:{cloudCode:key,origin,theme:'linen'},
      chrome(){},pages:()=>[page],local:async()=>'http://127.0.0.1:54999',
      loadData:async()=>structuredClone(settings),async saveData(data){settings=structuredClone(data);trace.push(settings);}
    });
    setup(host);
    const page=new mod.exports.WorkPage({},host,teacherTab);
    function makeWeb(){
      const listeners=new Map(),window=new EventTarget(),attrs={};
      const web={
        attrs,window,setAttribute(k,v){attrs[k]=v;},getURL(){return attrs.src;},
        addEventListener(type,fn){listeners.set(type,fn);},
        send(command){
          const message='shuangti-host:'+JSON.stringify(command);
          trace.push(message);requests.push(command);
          listeners.get('console-message')({message});
        },
        async executeJavaScript(script){
          trace.push(script);
          const value=vm.runInNewContext(script,{window,location:new URL(web.getURL()),CustomEvent});
          if(web.hold)await web.hold;
          return value;
        }
      };
      window.addEventListener('st-device-result',e=>{results.push(e.detail);trace.push(e.detail);});
      return web;
    }
    page.contentEl={
      ownerDocument:{createElement:makeWeb},isConnected:true,appendChild(){},empty(){},
      createSpan(){return {};},createDiv(){return this;},createEl(){return {};}
    };
    await page.loadPage();
    const web=page.web;
    assert.ok(web,'expected a simulated work page');
    trace.push({...web.attrs});
    // As in public/main.js, consume the theme before starting the login bridge.
    const url=new URL(web.getURL());
    url.searchParams.delete('theme');
    web.attrs.src=url.href;
    const ctx={
      config:{app:'shuangti',accounts:[],roles:['lead','assistant','leader'],demo:false,cloudCode:key},
      async api(route,body,method,headers){
        submissions.push({route,body:{...body},method});
        if(route==='/api/logout')return {};
        if(!host.channel.consume(headers['X-ST-Login'],ctx.role,url.origin))throw Error('expired');
        return {me:{id:person.userId,role:person.role}};
      }
    };
    const prepare=vm.runInNewContext(guest+'\nprepareDeviceLogin;',{
      window:web.window,URL,location:url,crypto:{randomUUID},AbortController,clearTimeout,setTimeout,
      hostCommand(action,data){web.send({action,...data});return true;},toast(msg){trace.push(msg);}
    });
    const enabled=url.searchParams.get('deviceLogin')==='1';
    const device=enabled?prepare(ctx):null;
    const resume=()=>device.resume(async()=>{},()=>{});
    const save=()=>ctx.rememberLogin({...person,remember:true});
    const request=(op,id=randomUUID())=>web.send({action:'device-login',id,op});
    return {host,page,store,web,ctx,enabled,request,resume,save};
  }
  function privateOnly(...extra){
    const visible=JSON.stringify([trace,requests,submissions,settings,[...local],[...secure]]);
    for(const text of [person.username,person.password.trim(),...extra])assert.ok(!visible.includes(text),'a private field escaped the handoff');
    for(const req of requests)assert.deepEqual(Object.keys(req).sort(),['action','id','op']);
  }
  return {code,person,open,privateOnly,results,requests,submissions,staged};
}

test('教师主标签只在受支持的正式通道提供保持登录',async t=>{
  const {open,results,staged}=fixture(t);
  const primary=await open();
  assert.ok(primary.enabled&&primary.ctx.canRemember);
  await primary.save();
  for(const opts of [
    {teacherTab:true},{control:true},{control:true,teacherTab:true},{supported:false},
    {origin:'https://school.invalid'},{setup:h=>{h.meetingReturn={};}},
    {setup:h=>{delete h.channel.stageLogin;}},{setup:h=>{h.prefs.cloudCode='STL1-'+'a'.repeat(300);}},
    {setup:h=>{h.prefs.cloudCode='';h.channel=null;}},
    {setup:h=>{h.prefs.cloudCode='';h.prefs.origin='';h.channel=null;}}
  ]){
    const other=await open(opts);
    assert.equal(other.enabled,false);
    other.request('resume');other.request('forget');
    await flush();
    assert.equal(primary.store.hasSaved,true);
  }
  assert.equal(results.length,1);
  assert.deepEqual(staged,[]);
});

test('升级重开只用一次性票据恢复，主机命令、脚本、网页回执和设置不含账号密码',async t=>{
  const {open,person,privateOnly,results,submissions,staged}=fixture(t);
  const old=await open();
  assert.equal(await old.resume(),false);
  await old.save();
  old.host.onunload();
  const next=await open({version:'3.0.0'});
  assert.notEqual(old.host.partition,next.host.partition);
  assert.notEqual(old.host.prefs.origin,next.host.prefs.origin);
  old.request('forget');
  assert.equal(await next.resume(),true);
  assert.deepEqual(staged,[person.userId]);
  assert.deepEqual(submissions,[{route:'/api/login',method:'POST',body:{}}]);
  const reply=results.find(r=>r.ticket);
  assert.ok(reply?.ticket);
  assert.equal(next.host.channel.consume(reply.ticket,person.role,next.host.prefs.origin),false);
  assert.equal(await next.resume(),false);
  assert.equal(staged.length,1);
  privateOnly();
});

test('退出或下次未勾选时清除本机记录，已打开的旧页不能恢复',async t=>{
  const {open,person,staged,privateOnly}=fixture(t);
  const a=await open();
  for(const forget of [()=>a.ctx.forgetLogin(),()=>a.ctx.rememberLogin({...person,remember:false})]){
    await a.save();
    const later=await open();
    await forget();
    assert.equal(a.store.hasSaved,false);
    assert.equal(await later.resume(),false);
  }
  assert.equal(staged.length,0);
  privateOnly();
});

test('过期、错机构或有待接收邀请时不自动进入旧账号',async t=>{
  const {open,staged,code}=fixture(t);
  const a=await open();
  await a.save();
  const pending=await open();
  pending.host.pending={partition:pending.host.partition,code,expires:Date.now()+10000};
  assert.equal(await pending.resume(),false);
  assert.equal(pending.store.hasSaved,true);
  assert.equal(await (await open({key:school()})).resume(),false);
  await a.save();
  t.mock.timers.tick(days(30));
  const expired=await open();
  assert.equal(await expired.resume(),false);
  assert.equal(expired.store.hasSaved,false);
  assert.deepEqual(staged,[]);
});

test('机构切换或返回本机时停用旧授权，重新连接同一机构保留',async t=>{
  const {open,code,privateOnly}=fixture(t);
  const a=await open();
  await a.save();
  await a.host.change('',code);
  assert.ok(a.store.hasSaved);
  await a.host.change('',school());
  assert.equal(a.store.hasSaved,false);
  const b=await open();
  await b.save();
  await b.host.change('');
  assert.equal(b.store.hasSaved,false);
  privateOnly();
});

test('不接受错误命令、未消费主题的页面或已离开原机构和原标签的请求',async t=>{
  const {open,results,staged}=fixture(t);
  const a=await open();
  await a.save();
  a.request('forget','bad');a.request('unknown');
  for(const update of [
    x=>{x.web.attrs.src+='&theme=linen';},x=>{x.web.attrs.src+='&teacherTab=1';},
    x=>{x.web.attrs.src='https://school.invalid/';},x=>{x.web.attrs.src=x.host.prefs.origin+'/admin/';},
    x=>{x.host.prefs.cloudCode=school();},x=>{x.host.partition=randomUUID();},
    x=>{x.host.changing=true;},x=>{x.host.channel.state='connecting';},
    x=>{x.host.channel={...x.host.channel};},x=>x.page.onClose(),x=>x.page.loadPage()
  ]){
    const x=await open();
    await update(x);
    x.request('forget');x.request('resume');
    await flush();
    assert.ok(a.store.hasSaved);
  }
  assert.equal(results.length,1);
  assert.deepEqual(staged,[]);
});

test('收集结果晚于清除请求时，迟到的保存不会恢复旧授权',async t=>{
  const {open,privateOnly}=fixture(t);
  const a=await open(),gate=Promise.withResolvers();
  a.web.hold=gate.promise;
  const rejected=assert.rejects(a.save());
  await flush();
  a.web.hold=null;
  await a.ctx.forgetLogin();
  gate.resolve();
  await rejected;
  assert.equal(a.store.hasSaved,false);
  privateOnly();
});

test('无法交接或未明确同意时，保存请求没有副作用',async t=>{
  const {open,results,person,privateOnly}=fixture(t);
  const a=await open();
  a.request('save');
  await flush();
  assert.equal(results.at(-1)?.ok,false);
  a.web.window.addEventListener('st-device-collect',ev=>{ev.detail.value={...person,remember:false};},{once:true});
  a.request('save');
  await flush();
  assert.equal(results.at(-1)?.ok,false);
  assert.equal(a.store.hasSaved,false);
  privateOnly();
});

test('只收取一次表单的登录字段，不传递邀请码或重复使用交接命令',async t=>{
  const {open,code,person,privateOnly,results,requests}=fixture(t);
  const a=await open(),invite=randomBytes(15).toString('hex');
  await a.ctx.rememberLogin({...person,remember:true,code:invite});
  assert.deepEqual(Object.keys(a.store.read(code)).sort(),['password','role','userId','username']);
  const original=requests[0];
  await a.ctx.forgetLogin();
  a.web.send(original);
  await flush();
  assert.equal(results.at(-1)?.ok,false);
  assert.equal(a.store.hasSaved,false);
  privateOnly(invite);
});

test('恢复票据过期后，原标签也不能再用空请求登录',async t=>{
  const {open,privateOnly,submissions}=fixture(t);
  const a=await open();
  await a.save();
  const next=await open(),send=next.ctx.api;
  next.ctx.api=(...args)=>{
    t.mock.timers.tick(10000);
    return send(...args);
  };
  assert.equal(await next.resume(),false);
  assert.deepEqual(submissions,[{route:'/api/login',method:'POST',body:{}}]);
  privateOnly();
});

test('网页已超时放弃时，迟到的私密交接不可再写入本机登录',async t=>{
  const {open,results,privateOnly}=fixture(t);
  const a=await open(),gate=Promise.withResolvers();
  // The guest already collected the record but its IPC response is still in flight.
  a.web.hold=gate.promise;
  const rejected=assert.rejects(a.save());
  t.mock.timers.tick(10000);
  await rejected;
  assert.equal(a.store.hasSaved,false);
  gate.resolve();
  await flush();
  assert.equal(a.store.hasSaved,false);
  assert.ok(results.every(r=>!r.ok));
  privateOnly();
});

test('等候票据时退出、切换机构或关闭标签，旧网页收不到登录票据',async t=>{
  const {open,results,submissions,privateOnly}=fixture(t);
  for(const stop of [x=>x.ctx.forgetLogin(),x=>x.host.change('',school()),x=>x.page.onClose()]){
    const seed=await open();
    await seed.save();
    const a=await open(),gate=Promise.withResolvers();
    const relay=a.host.channel,stage=relay.stageLogin;
    relay.stageLogin=async record=>{
      const ticket=await stage(record);
      await gate.promise;
      return ticket;
    };
    const pending=a.resume();
    await flush();
    await stop(a);
    gate.resolve();
    await flush();
    t.mock.timers.tick(10000);
    assert.equal(await pending,false);
  }
  assert.ok(!results.some(r=>r.ticket));
  assert.equal(submissions.length,0);
  privateOnly();
});
