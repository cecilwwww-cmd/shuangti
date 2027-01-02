'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');

const plugin=readFileSync(require.resolve('../plugin/main.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Exercise the real host callbacks without opening a vault, socket or browser.
// The guest also runs the actual invitation dispatch script in a separate VM.
function fixture(t,{cloud=true}={}){
  t.mock.timers.enable({apis:['setTimeout']});
  const mod={},pages=[],created=[],buttons=new Map(),deliveries=[];
  const stats={reconnects:0,clears:0,updates:0,notices:0};
  vm.runInNewContext(plugin+'\nmodule.exports.WorkPage=WorkPage;',{
    module:mod,URL,URLSearchParams,setTimeout,clearTimeout,
    require(name){
      if(name==='obsidian')return {Plugin:class{},ItemView:class{},Modal:class{},PluginSettingTab:class{},Notice:class{constructor(){stats.notices++;}},setIcon(){}};
      if(name==='electron')return {shell:{}};
      if(name==='node:fs'||name==='node:child_process')return {};
      if(name==='node:path'||name==='node:crypto')return require(name);
      throw Error('Unexpected dependency '+name);
    }
  });
  const host=Object.assign(new mod.exports(),{
    prefs:{origin:'http://127.0.0.1:54001',theme:'linen',cloudCode:cloud?'STC1-fixture':''},
    manifest:{version:'2.1.3'},partition:'fixture',pages:()=>pages,
    chrome(){},markUpdate(){},local:()=>assert.fail('不能切换到本机体验库'),
    updateInfo(){stats.updates++;},async check(){stats.updates++;},
    clearInvitation(){stats.clears++;this.pending=null;}
  });
  if(cloud)host.channel={
    state:'ready',
    reconnect(){
      stats.reconnects++;
      this.state='connecting';
      host.prefs.origin='';
      for(const page of pages)this.render(page);
      return true;
    },
    render(page){page.generation++;page.web=null;page.contentEl.empty();},
    async ready(port=54002){
      this.state='ready';
      host.prefs.origin='http://127.0.0.1:'+port;
      await Promise.all(pages.map(page=>page.loadPage()));
    }
  };
  function createWeb(){
    const listeners=new Map(),attrs={},window=new EventTarget();
    window.addEventListener('st-invitation',event=>{
      deliveries.push(event);
      if(web.accept)event.preventDefault();
    });
    const web={
      attrs,accept:true,setAttribute(k,v){attrs[k]=v;},getURL(){return attrs.src;},
      addEventListener(type,fn){listeners.set(type,fn);},
      emit(type,event={}){listeners.get(type)?.(event);},
      fail(code=-102,main=true){this.emit('did-fail-load',{isMainFrame:main,errorCode:code,validatedURL:this.getURL()});},
      invite(ack=true){
        const cmd={action:'invitation-ready'};
        if(ack)cmd.ack=1;
        this.emit('console-message',{message:'shuangti-host:'+JSON.stringify(cmd)});
      },
      async executeJavaScript(script){
        return vm.runInNewContext(script,{window,location:new URL(web.getURL()),CustomEvent});
      }
    };
    created.push(web);
    return web;
  }
  function newPage(teacherTab=false){
    const page=new mod.exports.WorkPage({},host,teacherTab);
    page.contentEl={
      ownerDocument:{createElement:createWeb},isConnected:true,appendChild(){},
      createDiv(){return this;},createSpan(){return {};},empty(){buttons.clear();},
      createEl(tag,{text}={}){
        const el={};
        if(tag==='button')buttons.set(text,el);
        return el;
      }
    };
    pages.push(page);
    return page;
  }
  const invite=()=>host.pending={code:host.prefs.cloudCode,partition:host.partition,expires:Date.now()+600000,invitation:'synthetic invitation'};
  const tick=async(ms=1000)=>{t.mock.timers.tick(ms);await flush();};
  return {host,stats,created,buttons,deliveries,newPage,invite,tick,page:newPage()};
}

test('机构页面首次加载失败先重载一次，再重建一次中转，持续失败转为手动操作',async t=>{
  const {page,host,created,stats,tick,buttons}=fixture(t);
  await page.loadPage();
  const first=page.web;
  first.fail();
  await tick(300);
  assert.equal(created.length,1);
  await tick(700);
  assert.equal(created.length,2);
  assert.equal(page.web.getURL(),first.getURL());
  assert.equal(stats.reconnects,0);
  first.emit('render-process-gone');
  page.web.fail();
  await tick();
  assert.equal(stats.reconnects,1);
  await host.channel.ready();
  assert.equal(new URL(page.web.getURL()).origin,'http://127.0.0.1:54002');
  page.web.fail();
  await tick();
  if(page.web){page.web.fail();await tick();}
  await tick(60000);
  assert.equal(stats.reconnects,1);
  assert.equal(page.web,null);
  assert.ok(buttons.has('重新连接'));
  assert.ok(buttons.has('软件更新'));
  await buttons.get('软件更新').onclick();
  assert.equal(stats.updates,1);
});

test('渲染进程退出只重载失效页面，不打断另一位教师的工作台',async t=>{
  const {page,newPage,created,stats,tick}=fixture(t);
  await page.loadPage();
  page.web.emit('render-process-gone',{reason:'crashed'});
  await tick();
  assert.equal(created.length,2);
  const other=newPage(true);
  await other.loadPage();
  const healthy=other.web;
  healthy.emit('dom-ready');
  healthy.emit('did-finish-load');
  page.web.fail();
  await tick(5000);
  assert.equal(other.web,healthy);
  assert.equal(stats.reconnects,0);
});

test('关闭页面后，过期的重载计时器和失败回调不会重开页面',async t=>{
  const {page,created,stats,tick}=fixture(t);
  await page.loadPage();
  const stale=page.web;
  stale.fail();
  await page.onClose();
  stale.emit('render-process-gone');
  await tick(10000);
  assert.equal(created.length,1);
  assert.equal(page.web,null);
  assert.equal(stats.reconnects,0);
});

test('切换机构后旧页面的定时重载和迟到事件不打断新连接',async t=>{
  const {page,host,created,stats,tick}=fixture(t);
  await page.loadPage();
  const first=page.web;
  first.fail();
  host.prefs.cloudCode='STC1-second';
  host.partition='second-partition';
  await host.channel.ready();
  const active=page.web;
  assert.equal(active.attrs.partition,'second-partition');
  first.emit('render-process-gone');
  await tick(5000);
  assert.equal(created.length,2);
  assert.equal(page.web,active);
  assert.equal(stats.reconnects,0);
});

test('手填本机联调地址保留手动重试，不擅自改端口',async t=>{
  const {page,buttons,tick,host}=fixture(t,{cloud:false});
  await page.loadPage();
  const original=page.web.getURL();
  page.web.fail();
  await tick();
  if(page.web){page.web.fail();await tick();}
  assert.ok(buttons.has('重试'));
  await buttons.get('重试').onclick();
  assert.equal(page.web.getURL(),original);
  assert.equal(host.channel,undefined);
});

test('尚未连上机构或本机服务时仍可从错误页打开软件更新',async t=>{
  const {page,buttons,host,stats}=fixture(t,{cloud:false});
  host.local=async()=>{throw Error('fixture service unavailable');};
  for(const origin of ['http://127.0.0.1:54001','https://school.example.org','']){
    host.prefs.origin=origin;
    await page.loadPage();
    if(origin)page.web.fail();
    assert.ok(buttons.has('软件更新'));
    const before=stats.updates;
    await buttons.get('软件更新').onclick();
    assert.equal(stats.updates,before+1);
    assert.equal(host.prefs.origin,origin);
    assert.ok(buttons.has('重试'));
  }
});

test('忽略初始空白页、子框架失败和取消加载，拒绝不可信主导航',async t=>{
  const {page,stats,created,tick}=fixture(t);
  await page.loadPage();
  const web=page.web;
  const navigate=url=>web.emit('did-navigate',{url,isMainFrame:true,preventDefault(){}});
  navigate('about:blank');
  web.fail(-102,false);
  web.fail(-3);
  await tick();
  assert.equal(page.web,web);
  navigate(web.getURL());
  let prevented=false;
  web.emit('will-navigate',{url:'https://other.invalid/',isMainFrame:true,preventDefault(){prevented=true;}});
  await tick(5000);
  assert.ok(prevented);
  assert.equal(page.web,null);
  assert.equal(created.length,1);
  assert.equal(stats.reconnects,0);
});

test('邀请由首次注册页明确接收，成功后清除，同一页面重复就绪也只投递一次',async t=>{
  const {page,host,invite,deliveries,stats}=fixture(t);
  const pending=invite();
  await page.loadPage();
  assert.ok(!decodeURIComponent(page.web.getURL()).includes(pending.invitation));
  page.web.invite();
  page.web.invite();
  await flush();
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].cancelable,true);
  assert.equal(deliveries[0].detail.text,pending.invitation);
  assert.equal(host.pending,null);
  assert.equal(stats.clears,1);
  page.web.invite();
  await flush();
  assert.equal(deliveries.length,1);
});

test('教师粘贴正式邀请后首次加载中断，重新连接同一机构只投递一次，不保存邀请',async t=>{
  const {page,host,created,deliveries,stats,tick}=fixture(t);
  const bridge=host.channel,saved=[];
  const code='STC1-'+'b'.repeat(56);
  const invitation=['双提工作台 · 教师邀请','机构连接码：'+code,'身份：联席老师','账号：test.teacher','一次性邀请码：'+'A'.repeat(30)].join('\n');
  host.control=false;
  host.channel=null;
  host.prefs={origin:'',theme:'linen'};
  host.saveData=data=>saved.push(data);
  host.makeChannel=target=>{assert.equal(target,code);return bridge;};
  bridge.begin=()=>{bridge.state='connecting';bridge.render(page);};
  await host.change('',code,invitation);
  const pending=host.pending,clears=stats.clears;
  assert.equal(created.length,0);
  assert.equal(saved.length,1);
  assert.equal(saved[0].cloudCode,code);
  assert.ok(!JSON.stringify(saved).includes('test.teacher'));
  assert.ok(!JSON.stringify(saved).includes('A'.repeat(30)));

  await bridge.ready();
  page.web.fail();
  await tick();
  const old=page.web;
  old.fail();
  await tick();
  assert.equal(stats.reconnects,1);
  assert.equal(host.pending,pending);
  await bridge.ready(54003);
  old.invite();
  await flush();
  assert.equal(deliveries.length,0);
  assert.equal(page.web.attrs.partition,pending.partition);
  assert.equal(new URL(page.web.getURL()).port,'54003');
  assert.ok(!decodeURIComponent(page.web.getURL()).includes(code));
  page.web.invite();
  page.web.invite();
  await flush();
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].detail.text,invitation);
  assert.equal(stats.clears,clears+1);
  assert.equal(host.pending,null);
});

test('旧版页面没有声明回执能力，正常投递后不误报失败',async t=>{
  const {page,host,invite,deliveries,stats}=fixture(t);
  const pending=invite();
  await page.loadPage();
  page.web.accept=false;
  page.web.invite(false);
  page.web.invite(false);
  await flush();
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].detail.text,pending.invitation);
  assert.equal(host.pending,null);
  assert.equal(stats.clears,1);
  assert.equal(stats.notices,0);
});

for(const ack of [true,false]){
  test('等待投递时机构地址或页面路径发生变化，保留邀请并中止投递 · '+(ack?'新版':'旧版'),async t=>{
    const {page,host,invite,deliveries,stats}=fixture(t);
    const pending=invite();
    for(const target of ['https://other.invalid/',host.prefs.origin+'/admin/']){
      await page.loadPage();
      const web=page.web,execute=web.executeJavaScript;
      // Navigate after the host checked the sender, before the guest handled the event.
      web.executeJavaScript=script=>{web.attrs.src=target;return execute(script);};
      web.invite(ack);
      await flush();
      assert.equal(deliveries.length,0);
      assert.equal(host.pending,pending);
      assert.equal(stats.clears,0);
    }
  });
}

for(const outcome of ['false','reject']){
  test('邀请未确认时保留，再次加载可以接收 · '+outcome,async t=>{
    const {page,host,invite,deliveries,stats}=fixture(t);
    const pending=invite();
    await page.loadPage();
    let calls=0;
    const dispatch=page.web.executeJavaScript;
    page.web.accept=false;
    page.web.executeJavaScript=async script=>{
      calls++;
      if(outcome==='reject')throw Error('simulated guest close');
      return dispatch(script);
    };
    page.web.invite();
    page.web.invite();
    await flush();
    assert.equal(calls,1);
    assert.equal(host.pending,pending);
    assert.equal(stats.clears,0);
    const before=deliveries.length;
    await page.loadPage();
    page.web.invite();
    await flush();
    assert.equal(deliveries.length,before+1);
    assert.equal(stats.clears,1);
  });
}

test('上一机构的迟到确认不能清除新机构的邀请',async t=>{
  const {page,host,invite,stats}=fixture(t);
  invite();
  await page.loadPage();
  const result=Promise.withResolvers();
  let sent=0;
  page.web.executeJavaScript=()=>{sent++;return result.promise;};
  page.web.invite();
  await flush();
  assert.equal(sent,1);
  host.partition='second-partition';
  host.prefs.cloudCode='STC1-second';
  const next=invite();
  await host.channel.ready();
  result.resolve(true);
  await flush();
  assert.equal(host.pending,next);
  assert.equal(stats.clears,0);
  page.web.invite();
  await flush();
  assert.equal(stats.clears,1);
});

test('不向过期、机构不符、分区不符或独立教师标签投递邀请',async t=>{
  const {page,newPage,invite,deliveries}=fixture(t);
  await page.loadPage();
  invite().expires=Date.now()-1;
  page.web.invite();
  invite().code='STC1-other';
  page.web.invite();
  invite().partition='another-partition';
  page.web.invite();
  invite();
  const other=newPage(true);
  await other.loadPage();
  other.web.invite();
  await flush();
  assert.equal(deliveries.length,0);
});
