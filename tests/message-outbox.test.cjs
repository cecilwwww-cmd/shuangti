'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {getEventListeners}=require('node:events');
const {setImmediate:tick}=require('node:timers/promises');
const vm=require('node:vm');

// Keep the real composer, queue, recipient checks and message list. Replace
// storage, network, dialogs, and time so no service, vault or real clock is used.
const source=['class-leads','base','sharing'].map(name=>readFileSync(require.resolve('../public/'+name+'.js'),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'')).join('\n');
const fail=status=>Object.assign(new Error('模拟失败 <test>'),{status});
const message={title:'课前 <提醒>',body:'仅供模拟的内容'};
function fixture(){
  const window=new EventTarget(),panel={},page={},timers=new Map(),alerts=[],checks=[],posts=[],writes=[];
  const storage={setItem:(...args)=>writes.push(args)};
  const state={version:7,me:{id:'sender',role:'lead'},term:{id:'spring'},
    users:['a','b','c'].map(id=>({id,role:'assistant',name:id})),
    students:['a','b','c'].map(assistantId=>({assistantId,classId:assistantId==='c'?'other':'ours'})),
    classes:[{id:'ours',name:'模拟班'}],messages:[]};
  const f={window,panel,timers,alerts,checks,posts,writes,now:1e9,refreshes:0};
  const document={body:{dataset:{},append(node){f.badge=node;}},
    createElement:()=>({remove(){f.badge=null;}}),querySelector:s=>s==='[data-message-outbox]'?panel:null};
  const sandbox=vm.createContext({
    window,document,location:{search:''},URLSearchParams,crypto,localStorage:storage,sessionStorage:storage,
    Date:class extends Date{static now(){return f.now;}},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}
  });
  vm.runInContext(source,sandbox);
  sandbox.toast=text=>alerts.push(text);
  sandbox.modal=(title,html,{onSubmit}={})=>{
    const d=Object.assign(new EventTarget(),{title,html,dataset:{},elements:{},querySelector:()=>null,querySelectorAll:()=>[],
      submit:(values=message,ids=['a','b'])=>onSubmit(values,{elements:{},querySelectorAll:()=>ids.map(value=>({value}))})});
    return f.dialog=d;
  };
  f.ack=data=>({messages:data.toIds.map(toId=>({termId:data.termId,fromId:'sender',toId}))});
  f.check=()=>({unchanged:true});
  f.post=({data})=>f.ack(data);
  const ctx=f.ctx={role:'lead',settings:{},classId:'ours',params:{},state,
    get canSend(){return !!this.state.term&&!this.state.term.archived;},
    async api(path,body,method,headers,timeout){
      if(method==='GET'){
        checks.push({path,timeout});return f.check();
      }
      const record={path,method,data:structuredClone(body),key:headers['Idempotency-Key'],timeout};
      posts.push(record);return f.post(record);
    },syncSoon(){f.refreshes++;},go(view,params){f.location={view,params};}};
  sandbox.renderMessages(ctx,page);
  f.open=()=>{sandbox.sendMessage(ctx);return f.dialog;};
  f.submit=async (...args)=>{await f.open().submit(...args);await tick();};
  f.has=()=>sandbox.hasQueuedMessages(ctx);
  f.clear=()=>sandbox.clearQueuedMessages(ctx);
  f.event=async name=>{window.dispatchEvent(new Event(name));await tick();};
  f.advance=async()=>{
    assert.equal(timers.size,1);
    const [[fn,ms]]=timers;
    timers.delete(fn);f.now+=ms;await fn();await tick();return ms;
  };
  f.click=action=>{
    const key=panel.innerHTML.match(new RegExp('data-'+action+'-message="([^"]+)"'))?.[1];
    assert.ok(key,'missing '+action);
    page.onclick({target:{closest:()=>({dataset:{[action+'Message']:key}})}});
  };
  return f;
}

test('共同主讲的消息待补发时被调离原班，不再按旧名单投递',async()=>{
  const f=fixture(),state=f.ctx.state;
  state.features={multiLead:true};
  Object.assign(state.classes[0],{leadId:'another',secondaryLeadId:state.me.id});
  f.check=()=>{throw fail(503);};
  await f.submit();
  assert.equal(f.has(),true);
  assert.equal(f.posts.length,0);
  // The same assistants still work in the other class. Their presence in the
  // directory is not evidence that the original class is still in scope.
  f.check=()=>({...state,classes:[{...state.classes[0],secondaryLeadId:null}]});
  await f.advance();
  assert.equal(f.posts.length,0);
  assert.match(f.panel.innerHTML,/分工已更新/);
  assert.equal(f.timers.size,0);
  f.clear();
});

test('共带联席取消分工后不能收到待补发的本班群发消息，不擅自缩减收件人',async()=>{
  const f=fixture(),state=f.ctx.state;
  state.features={multiAssistant:true};
  state.students[0].secondaryAssistantId='c';
  f.check=()=>{throw fail(503);};
  await f.submit(message,['a','c']);
  assert.equal(f.has(),true);
  state.students[0].secondaryAssistantId=null;
  f.check=()=>state;
  await f.advance();
  assert.equal(f.posts.length,0);
  assert.match(f.panel.innerHTML,/分工已更新/);
  assert.equal(f.timers.size,0);
  f.clear();
});

test('回执丢失后保持同一个请求键、相同收件人及正文，重复提交和恢复信号不会多发',async()=>{
  const f=fixture(),committed=new Map();
  f.post=({data,key})=>{
    if(!committed.has(key)){
      committed.set(key,f.ack(data));
      throw fail(); // Commit succeeded, the connection closed before the reply.
    }
    return {...committed.get(key),replayed:true};
  };
  await f.submit();
  assert.equal(f.has(),true);
  assert.match(f.panel.innerHTML,/data-message-state="waiting"/);
  assert.match(f.panel.innerHTML,/&lt;提醒&gt;/);
  assert.doesNotMatch(f.panel.innerHTML,/仅供模拟的内容/);
  assert.equal(f.window.dispatchEvent(new Event('beforeunload',{cancelable:true})),false);
  await f.submit(message,['b','a']);
  assert.equal(f.posts.length,1);
  assert.match(f.alerts.at(-1),/重复发送/);
  await f.event('online');
  assert.equal(f.posts.length,1);
  f.window.dispatchEvent(new Event('st-sync-restored'));
  await f.event('st-sync-restored');
  assert.equal(f.posts.length,2);
  assert.equal(committed.size,1);
  assert.deepEqual(f.posts[0],f.posts[1]);
  const {key,path,method,data,timeout}=f.posts[0];
  assert.match(key,/^[A-Za-z0-9.:_-]{8,100}$/);
  assert.equal(path,'/api/messages');assert.equal(method,'POST');assert.equal(timeout,10000);
  assert.deepEqual(data,{...message,toIds:['a','b'],termId:'spring'});
  assert.equal(f.checks.length,2);
  assert.match(f.checks[0].path,/^\/api\/state\?termId=spring&knownUser=sender&knownVersion=7/);
  assert.equal(f.has(),false);assert.equal(f.panel.hidden,true);assert.equal(f.badge,null);
  assert.equal(f.timers.size,0);assert.equal(f.refreshes,1);
  assert.equal(getEventListeners(f.window,'st-sync-restored').length,0);
  assert.equal(getEventListeners(f.window,'beforeunload').length,0);
  assert.match(f.alerts.at(-1),/已发送给 2 位老师/);
  assert.deepEqual(f.writes,[]);
});

test('提交时已离线也可离开发送框，恢复前退避，按提交时的班级和接收人补发',async()=>{
  const f=fixture();
  f.check=()=>{throw fail();};
  await f.submit();
  assert.equal(f.posts.length,0);assert.equal(f.has(),true);
  for(const delay of [1500,3000,6000,12000,24000,30000,30000])assert.equal(await f.advance(),delay);
  f.ctx.classId='other';
  f.check=()=>structuredClone(f.ctx.state);
  await f.event('st-sync-restored');
  assert.deepEqual(f.posts[0].data.toIds,['a','b']);
  assert.equal(f.has(),false);
});

test('超时、限流、5xx 和不完整的回执只按原键补发，不会并发或错误确认',async()=>{
  const f=fixture(),failures=[408,429,500,502,503,504];
  f.post=()=>{if(failures.length)throw fail(failures.shift());return {messages:[{toId:'a'}]};};
  await f.submit();
  for(let i=0;i<6;i++)await f.advance();
  assert.equal(f.has(),true);
  assert.equal(f.refreshes,0);
  assert.equal(f.posts.length,7);
  await f.event('st-sync-restored'); // 5xx is still subject to backoff.
  assert.equal(f.posts.length,7);
  const pending=Promise.withResolvers();
  f.post=()=>pending.promise;
  f.click('retry');
  assert.match(f.panel.innerHTML,/data-message-state="sending"/);
  assert.doesNotMatch(f.panel.innerHTML,/data-retry-message/);
  await f.event('st-sync-restored');
  assert.equal(f.posts.length,8);assert.equal(f.timers.size,0);
  pending.resolve(f.ack(f.posts[0].data));await tick();
  assert.equal(f.has(),false);
  assert.equal(new Set(f.posts.map(p=>p.key)).size,1);
});

test('拒绝和权限错误停止自动补发，可查看原文、主动重试或确认移除',async()=>{
  for(const status of [400,403,404,409,422]){
    const f=fixture();
    f.post=()=>{throw fail(status);};
    await f.submit();
    assert.match(f.panel.innerHTML,/data-message-state="failed"/);
    assert.match(f.panel.innerHTML,/模拟失败 &lt;test&gt;/);
    assert.equal(f.timers.size,0);
    await f.event('st-sync-restored');
    assert.equal(f.posts.length,1);
    f.click('view');
    assert.match(f.dialog.html,/仅供模拟的内容/);
    f.click('retry');await tick();
    assert.equal(f.posts.length,2);
    assert.deepEqual(f.posts[0],f.posts[1]);
    f.click('discard');
    assert.equal(f.has(),true);
    await f.dialog.submit();
    assert.equal(f.has(),false);
  }
});

test('登录或学期发生变化，旧表单和已排队内容都不能再发出',async()=>{
  for(const change of [
    ctx=>ctx.settings={},
    ctx=>ctx.state.me.id='different',
    ctx=>ctx.state.term.id='autumn',
    ctx=>ctx.state.term.archived=true,
    ctx=>ctx.role='assistant'
  ]){
    const f=fixture(),form=f.open();
    f.check=()=>{throw fail();};
    await f.submit();change(f.ctx);
    await assert.rejects(form.submit());
    await f.event('st-sync-restored');
    assert.equal(f.has(),false);assert.equal(f.posts.length,0);
    assert.equal(f.timers.size,0);assert.equal(f.checks.length,1);
  }
});

test('预检返回不同账号、学期、分工或停用状态时拦截，不缩减群发对象',async()=>{
  for(const change of [
    s=>s.me.id='other',
    s=>s.me.role='assistant',
    s=>s.term.id='other',
    s=>s.term.archived=true,
    s=>s.users[0].canContact=false,
    s=>s.users[0].active=false,
    s=>s.students[0].assistantId='c'
  ]){
    const f=fixture(),remote=structuredClone(f.ctx.state);
    change(remote);f.check=()=>remote;
    await f.submit();
    assert.equal(f.posts.length,0);assert.equal(f.timers.size,0);
    assert.ok(!f.has()||/data-message-state="failed"/.test(f.panel.innerHTML));
    f.clear();
  }
});

test('退出后迟到的身份校验和发送结果不会污染重新登录后的队列',async()=>{
  for(const stage of ['check','post']){
    const f=fixture(),delayed=Promise.withResolvers();
    f[stage]=()=>delayed.promise;
    await f.submit();
    assert.match(f.panel.innerHTML,/data-message-state="sending"/);
    f.clear();f.ctx.settings={};
    f.check=()=>{throw fail();};
    await f.submit();
    delayed.resolve(stage==='check'?{unchanged:true}:f.ack(f.posts[0].data));await tick();
    assert.equal(f.has(),true);assert.equal(f.posts.length,stage==='check'?0:1);
    assert.equal(f.refreshes,0);assert.equal(f.timers.size,1);
    assert.doesNotMatch(f.alerts.join('\n'),/已发送给/);
    f.clear();
  }
});

test('在服务端 24 小时去重期限前停止补发，避免休眠或改时钟后重发',async()=>{
  for(const offset of [23*3600000,-1]){
    const f=fixture();
    f.post=()=>{throw fail();};
    await f.submit();f.now+=offset;
    await f.event('st-sync-restored');
    assert.equal(f.posts.length,1);assert.equal(f.timers.size,0);
    assert.match(f.panel.innerHTML,/已停止补发/);
    assert.doesNotMatch(f.panel.innerHTML,/data-retry-message/);
    f.clear();
  }
});

test('移除确认期间暂停补发，取消移除后按原键恢复',async()=>{
  const f=fixture();
  f.post=()=>{throw fail();};
  await f.submit();f.click('discard');
  assert.equal(f.timers.size,0);
  await f.event('st-sync-restored');
  assert.equal(f.posts.length,1);
  f.dialog.dispatchEvent(new Event('close'));
  f.post=({data})=>f.ack(data);
  await f.advance();
  assert.deepEqual(f.posts[0],f.posts[1]);
  assert.equal(f.has(),false);
});

test('残缺的身份回执不能触发发送或将待发内容丢弃',async()=>{
  const f=fixture();
  f.check=()=>({unchanged:'true'});
  await f.submit();
  assert.equal(f.posts.length,0);assert.equal(f.has(),true);
  f.check=()=>({unchanged:true});
  await f.advance();
  assert.equal(f.posts.length,1);assert.equal(f.has(),false);
});

test('不同消息各有独立请求键，共用一个恢复监听器，逐条确认后清理',async()=>{
  const f=fixture();
  f.post=()=>{throw fail();};
  await f.submit(message,['a']);
  await f.submit(message,['b']);
  await f.submit({...message,body:'另一条消息'},['a']);
  assert.equal(new Set(f.posts.map(p=>p.key)).size,3);
  assert.equal(getEventListeners(f.window,'st-sync-restored').length,1);
  assert.equal(f.timers.size,3);
  f.post=({data})=>{if(data.toIds.includes('b'))throw fail(403);return f.ack(data);};
  await f.event('st-sync-restored');
  assert.deepEqual(f.posts.slice(0,3),f.posts.slice(3));
  assert.equal(f.timers.size,0);assert.equal(f.has(),true);
  assert.equal(f.refreshes,2);
  assert.equal(f.badge.textContent,'消息 · 1 条需核对');
  f.post=({data})=>f.ack(data);
  f.click('retry');await tick();
  assert.deepEqual(f.posts.at(-1),f.posts[1]);
  assert.equal(f.has(),false);
  assert.equal(getEventListeners(f.window,'st-sync-restored').length,0);
});
