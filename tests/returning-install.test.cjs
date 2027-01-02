'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const profiles=require('../server/cloud-profile.cjs');
const releases=require('../plugin/updates.cjs');
const source=readFileSync(require.resolve('../plugin/main.js'),'utf8');
const next='2.1.4',patch=Buffer.from('in-memory teacher update');
const teacher={bytes:patch.length,sha256:createHash('sha256').update(patch).digest('hex')};
const feed={status:200,json:{format:1,version:next,history:[{version:next,items:[]}],teacher}};

// Documentation addresses and synthetic public pins. No device identity or invitation.
function school(n,legacy=false){
  const header=Buffer.from('0000000b7373682d6564323535313900000020','hex');
  const cloudCode=profiles.encode('192.0.2.'+n,Buffer.concat([header,Buffer.alloc(32,n)]).toString('base64'));
  return {cloudCode,origin:'',localOnly:false,...(legacy?{authorizedProfile:cloudCode}:{})};
}

// Same VM boundary as host.test.cjs and update-feed.test.cjs. Only the serialized
// data.json and installed version survive unloading and constructing a new plugin.
function fixture(initial,opts={}){
  const local=new Map(),buttons=new Map();
  let json=JSON.stringify(initial),version='2.1.3';
  const read=()=>JSON.parse(json);
  const write=value=>{json=JSON.stringify(value);};
  async function start(){
    const out={},views=new Map(),dialogs=[],connections=[],requests=[],commands=[];
    const response=Promise.withResolvers();
    let ready,checking,opening,reload,blocked,localStarts=0;
    class Plugin {
      async loadData(){if(opts.unreadable)throw Error('not readable');return read();}
      async saveData(value){
        if(blocked){
          const gate=blocked;
          blocked=null;
          gate.started.resolve();
          await gate.release.promise;
        }
        write(value);
      }
      registerView(name,factory){views.set(name,factory);}
      registerInterval(){} registerDomEvent(){} registerEvent(){}
      addSettingTab(){} addCommand(){} addRibbonIcon(){}
    }
    const obsidian={Plugin,ItemView:class{},PluginSettingTab:class{},setIcon(){},
      Modal:class{open(){dialogs.push(this);}},Notice:class{},
      requestUrl:async({url})=>{
        requests.push(url);
        if(url.endsWith('/updates.json'))return response.promise;
        if(url.endsWith('.stupdate'))return {status:200,arrayBuffer:patch};
        return {status:200,json:[]};
      }};
    const disk={
      lstatSync(){return undefined;},
      readFileSync(file){
        assert.equal(path.basename(file),'flavor.json');
        return JSON.stringify({edition:'teacher',platform:'windows-x64'});
      }
    };
    function channel(host,api,code,legacy){
      const {host:ip}=profiles.decode(code);
      const origin='http://127.0.0.1:'+(54100+Number(ip.split('.').at(-1)));
      return {code,legacy,origin,shutdown(){this.state='closed';},begin(){
        connections.push(code);
        this.state='ready';host.prefs.origin=origin;
      }};
    }
    vm.runInNewContext(source+'\nmodule.exports.UpdateCenter=UpdateCenter;',{
      module:out,URL,URLSearchParams,setTimeout,clearTimeout,
      document:{body:{classList:{remove(){}},dataset:{}}},
      window:{setInterval(){},setTimeout(fn){reload=fn;}},
      require(name){
        if(name==='obsidian')return obsidian;
        if(name==='electron')return {shell:{}};
        if(name==='node:fs')return disk;
        if(name==='node:child_process')return {};
        if(name==='node:path'||name==='node:crypto')return require(name);
        switch(path.basename(name)){
          case 'cloud-profile.cjs':return profiles;
          case 'cloud.cjs':return channel;
          case 'updates.cjs':return releases;
          case 'upgrade.cjs':return {install(options){
            assert.equal(options.edition,'teacher');
            assert.deepEqual(options.bytes,patch);
            version=options.version;return {version};
          }};
          default:throw Error('Unexpected dependency '+name);
        }
      }
    });
    const host=new out.exports();
    host.app={loadLocalStorage:key=>local.get(key)??null,
      saveLocalStorage:(key,value)=>value===null?local.delete(key):local.set(key,value),
      vault:{adapter:{getBasePath:()=>'fixture'},configDir:'.obsidian'},
      commands:{executeCommandById(id){commands.push(id);return true;}},
      workspace:{on(){},onLayoutReady(fn){ready=fn;},getLeavesOfType:()=>[]}};
    host.manifest={version};
    host.chrome=host.announce=()=>{};
    host.local=async()=>{localStarts++;return 'http://127.0.0.1:54999';};
    host.check=(...args)=>checking=out.exports.prototype.check.call(host,...args);
    await host.onload();
    const page=views.get('shuangti-sync')({});
    page.contentEl={empty(){buttons.clear();},createDiv(){return this;},createSpan(){},
      createEl(tag,props){const el={};if(tag==='button')buttons.set(props.text,el);return el;},
      appendChild(){},ownerDocument:{createElement(){return {
        listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},setAttribute(k,v){this[k]=v;},getURL(){return this.src;}
      };}}};
    host.show=()=>opening=page.loadPage();
    ready();
    await opening;
    assert.equal(requests.length,opts.unreadable?0:1);
    assert.equal(!!host.checking,!opts.unreadable);
    return {host,connections,buttons,
      async readyForLogin(){
        page.web.listeners['console-message']({message:'shuangti-host:{"action":"invitation-ready","ack":1}'});
        await new Promise(resolve=>setImmediate(resolve));
      },
      open:()=>page.loadPage(),
      url:()=>new URL(page.web.getURL()),
      get localStarts(){return localStarts;},
      holdNextSave(){
        blocked={started:Promise.withResolvers(),release:Promise.withResolvers()};
        return {started:blocked.started.promise,...blocked.release};
      },
      async finishCheck(){
        response.resolve(feed);await checking;
        assert.equal(host.failedAt,0);
        assert.ok(host.prefs.checkedAt>0);
      },
      async apply(){
        const dialog=new out.exports.UpdateCenter(host);
        dialog.info={empty(){},createEl(){return {setText(){}};}};
        dialog.paint=()=>{};
        await dialog.apply(host.offer);
        assert.equal(host.updated,next);
        assert.equal(typeof reload,'function');
        reload();
        assert.deepEqual(commands,['app:reload']);
      },
      assertSchool(expected){
        assert.equal(localStarts,0,'误入本机体验库');
        assert.ok(connections.at(-1)===expected.cloudCode,'没有使用最后保存的机构');
        assert.ok(host.channel.code===expected.cloudCode,'当前机构与页面不一致');
        assert.equal(host.channel.state,'ready');
        assert.equal(host.channel.legacy,expected.authorizedProfile===expected.cloudCode);
        const url=new URL(page.web.getURL());
        assert.equal(url.origin,host.channel.origin);
        assert.equal(url.searchParams.get('institution'),'1');
        assert.equal(url.searchParams.has('practice'),false);
        assert.ok(!url.href.includes(expected.cloudCode));
        assert.ok(!host.pending&&!host.firstCode&&!host.joinDialog);
        assert.equal(dialogs.length,0);
      }
    };
  }
  return {read,write,start,local};
}

for(const [scenario,initial,target,apply] of [
  ['初次启动后写入机构，稍后完成更新检查',{},school(2,true),false],
  ['从原机构改到另一机构，稍后完成更新检查',school(1),school(2),false],
  ['检查过程中改到另一机构，接着应用更新并再次保存',school(1),school(2,true),true]
]){
  test(scenario+'，不能覆盖磁盘上的连接',async()=>{
    const vault=fixture(initial),before=await vault.start();
    // The running plugin still has the old snapshot while another writer saves data.json.
    vault.write({...vault.read(),...target});
    await before.finishCheck();
    if(apply)await before.apply();
    before.host.onunload();
    const saved=vault.read(),after=await vault.start();
    await after.finishCheck();
    after.assertSchool(target);
    assert.equal(saved.cloudCode,target.cloudCode);
    assert.equal(saved.authorizedProfile,target.authorizedProfile);
    assert.equal(saved.origin,'');
    after.host.onunload();
  });
}

for(const [label,original] of [['普通教师',school(3)],['已迁移的旧设备',school(4,true)]]){
  test(label+'检查并应用更新，重载原仓库回到同一机构，不再需要首次邀请',async()=>{
    const vault=fixture(original),before=await vault.start();
    await before.finishCheck();
    before.assertSchool(original);
    assert.equal(vault.read().available,next);
    await before.apply();
    assert.equal(vault.read().available,'');
    assert.equal(vault.read().origin,'');
    before.host.onunload();
    const after=await vault.start();
    await after.finishCheck();
    assert.equal(after.host.manifest.version,next);
    after.assertSchool(original);
    assert.equal(vault.read().cloudCode,original.cloudCode);
    after.host.onunload();
  });
}

for(const [label,target] of [
  ['明确返回本机',{localOnly:true,cloudCode:'',origin:''}],
  ['改用 HTTPS 机构',{localOnly:false,cloudCode:'',origin:'https://school.example.org'}]
]){
  for(const action of ['后台更新检查','切换主题']){
    test('其他窗口'+label+'后，'+action+'不会恢复旧机构',async()=>{
      const vault=fixture(school(5)),first=await vault.start();
      if(action==='切换主题')await first.finishCheck();
      vault.write({...vault.read(),...target});
      if(action==='切换主题')await first.host.handle({action:'theme',theme:'night'});
      else await first.finishCheck();
      first.host.onunload();
      const saved=vault.read(),again=await vault.start();
      await again.finishCheck();
      assert.equal(again.connections.length,0,'旧机构不应再连接');
      assert.equal(again.localStarts,target.localOnly?1:0);
      assert.equal(again.url().searchParams.has('institution'),!target.localOnly);
      if(target.origin)assert.equal(again.url().origin,target.origin);
      assert.equal(!!saved.localOnly,target.localOnly);
      assert.equal(saved.origin||'',target.origin);
      assert.ok(!saved.cloudCode);
      if(action==='切换主题')assert.equal(saved.theme,'night');
      again.host.onunload();
    });
  }
}

test('主题只修改自己的字段，保留另一窗口的更新状态和未知设置',async()=>{
  const vault=fixture({...school(6),theme:'linen'});
  const first=await vault.start(),second=await vault.start();
  await first.finishCheck();
  const current={...vault.read(),futureSetting:{enabled:true,values:['a','b']}};
  assert.equal(current.available,next);
  vault.write(current);
  await second.host.handle({action:'theme',theme:'ocean'});
  const saved=vault.read();
  await second.finishCheck();
  first.host.onunload();second.host.onunload();
  assert.deepEqual(saved,{...current,theme:'ocean'});
});

test('切换期间后台更新等待保存，打开页面不会启动体验库，写入完成后可以再次切换',async()=>{
  const original=school(7),middle=school(8),last=school(9);
  const vault=fixture(original),session=await vault.start();
  const save=session.holdNextSave();
  const first=session.host.change('',middle.cloudCode);
  await save.started;
  const pending=Promise.allSettled([first,session.open(),session.finishCheck()]);
  await new Promise(resolve=>setImmediate(resolve));
  const whileWaiting=vault.read();
  save.resolve();
  const results=await pending;
  assert.ok(whileWaiting.cloudCode===original.cloudCode&&!whileWaiting.checkedAt,'后发的更新检查先写入了配置');
  for(const result of results)if(result.status==='rejected')throw result.reason;
  await session.open();
  session.assertSchool(middle);
  assert.ok(vault.read().cloudCode===middle.cloudCode,'稍后完成的更新检查覆盖了刚选择的机构');
  assert.equal(vault.read().available,next);
  await session.host.change('',last.cloudCode);
  await session.open();
  assert.ok(vault.read().cloudCode===last.cloudCode,'重启将回到较早的选择');
  session.assertSchool(last);
  session.host.onunload();
});

test('切换机构保存失败，等待时打开的工作台不进入体验库，仍能使用原机构',async()=>{
  const original=school(10),vault=fixture(original),session=await vault.start();
  await session.finishCheck();
  const save=session.holdNextSave();
  const change=session.host.change('',school(11).cloudCode);
  await save.started;
  const opening=session.open();
  save.reject(Error('simulated data.json write failure'));
  await assert.rejects(change);
  await opening;
  await session.open();
  session.assertSchool(original);
  assert.ok(vault.read().cloudCode===original.cloudCode);
  session.host.onunload();
});

test('从已有机构临时连接开发者本机地址，重启回到原机构',async()=>{
  const original=school(12),vault=fixture(original),first=await vault.start();
  const temporary='http://127.0.0.1:45676';
  await first.host.change(temporary);
  await first.open();
  assert.equal(first.url().origin,temporary);
  await first.finishCheck();
  first.host.onunload();
  assert.ok(!JSON.stringify(vault.read()).includes(temporary));
  const again=await vault.start();
  await again.finishCheck();
  again.assertSchool(original);
  again.host.onunload();
});

test('同库已核对的教师机构在配置丢失后可一键找回，不保存账号、邀请码或授权',async()=>{
  const original=school(9,true),vault=fixture({...original,theme:'night'}),before=await vault.start();
  await before.finishCheck();
  assert.equal(vault.local.size,0);
  await before.readyForLogin();
  assert.deepEqual([...vault.local.values()],[original.cloudCode]);
  before.host.onunload();
  vault.write({});
  const after=await vault.start();
  await after.finishCheck();
  assert.equal(after.localStarts,0);
  assert.equal(after.connections.length,0,'配置异常时不擅自连接旧机构');
  assert.ok(after.buttons.has('连接上次的机构'));
  await after.buttons.get('连接上次的机构').onclick();
  assert.deepEqual(after.connections,[original.cloudCode]);
  assert.equal(vault.read().cloudCode,original.cloudCode);
  assert.ok(!vault.read().authorizedProfile&&!after.host.pending);
  after.host.onunload();
  const again=await vault.start();await again.finishCheck();
  again.assertSchool(school(9));
  again.host.onunload();
});

test('未核对的机构、过时窗口与已退出的机构不能留下自动恢复目标',async()=>{
  const vault=fixture(school(10)),first=await vault.start();
  await first.finishCheck();vault.write(school(12));
  await first.readyForLogin();
  assert.equal(vault.local.size,0);
  first.host.onunload();
  const second=await vault.start();await second.finishCheck();
  await second.readyForLogin();assert.equal(vault.local.size,1);
  await second.host.change('');assert.equal(vault.local.size,0);
  assert.ok(vault.read().localOnly);second.host.onunload();
  const third=await vault.start();await third.finishCheck();
  assert.equal(third.connections.length,0);
  assert.equal(third.localStarts,1);third.host.onunload();
});

test('首次打开的体验库不会借用同台电脑上其他仓库的身份或机构',async()=>{
  const a=fixture(school(21)),b=fixture({});
  const schoolA=await a.start();await schoolA.finishCheck();await schoolA.readyForLogin();
  assert.equal(a.local.size,1);
  const blank=await b.start();await blank.finishCheck();
  assert.equal(blank.localStarts,1);assert.equal(blank.connections.length,0);
  assert.ok(!blank.buttons.has('连接上次的机构'));
  blank.host.onunload();schoolA.host.onunload();
});

test('配置无法读取时不自动覆盖，不降级到体验或打开旧机构',async()=>{
  const initial=school(18),vault=fixture(initial,{unreadable:true});
  const host=await vault.start();
  assert.equal(host.localStarts,0);assert.equal(host.connections.length,0);
  await assert.rejects(host.host.change(''),/busy/);
  assert.deepEqual(vault.read(),initial);
  host.host.onunload();
});
