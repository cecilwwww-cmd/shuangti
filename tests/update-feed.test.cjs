'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const {preferences,due,remind,valid,compare,latest,fromSite,fromGithub,
  download,targetFolder,localBundle}=require('../plugin/updates.cjs');

const minute=60000, hour=60*minute;
const site='https://cecilwwww-cmd.github.io/shuangti/updates.json';
const github='https://api.github.com/repos/cecilwwww-cmd/shuangti/releases?per_page=20';
const assetBase='https://github.com/cecilwwww-cmd/shuangti/releases/download/';
const old='2.1.0-beta.1', next='2.1.0-beta.12';
const title='新增课程反馈板块';
const hash=data=>createHash('sha256').update(data).digest('hex');
const bytes=Buffer.from('offline teacher update fixture');
const sha256=hash(bytes);
const name=v=>'shuangti-teacher-update-v'+v+'.stupdate';
const patch={version:next,sha256,bytes:bytes.length};
const foreign='https://example.invalid/redirect';
function feed(version=next) {
  return {format:1,version,history:[{version,items:[{type:'新增',text:title}]}],
    teacher:{sha256,bytes:bytes.length,url:foreign}};
}
function release(version=next){
  return {tag_name:'v'+version,draft:false,prerelease:version.includes('-'),
    body:'## 更新\r\n- 【新增】**'+title+'**\r\n* 【调整】查看[说明书]('+foreign+')',
    assets:[{name:name(version),size:bytes.length,state:'uploaded',digest:'sha256:'+sha256,browser_download_url:foreign}]};
}
function mockFetch(t,steps){
  const calls=[];
  t.after(()=>{
    assert.equal(calls.length,steps.length,'意外的请求次数');
    for(const [i,req] of calls.entries()){
      const url=steps[i][0];
      // Also verify requests whose errors were intentionally caught for fallback.
      const accept=url===github?'application/vnd.github+json':url===site?'application/json':'application/octet-stream';
      assert.deepEqual(req,{url,headers:{Accept:accept,'Cache-Control':'no-cache'}});
    }
  });
  return async req=>{
    const i=calls.push(req)-1;
    const response=steps[i][1];
    if(response instanceof Error) throw response;
    return response;
  };
}
const ok=json=>({status:200,json});

test('教师端和新主控台默认接收更新，保留旧主控台设置及显式关闭的选择',()=>{
  assert.equal(preferences().automaticUpdates,true);
  assert.equal(preferences({check:false}).automaticUpdates,true);
  assert.equal(preferences({check:true}).automaticUpdates,true);
  assert.equal(preferences({},false).automaticUpdates,true);
  assert.equal(preferences({check:false},false).automaticUpdates,false);
  assert.equal(preferences({check:true},false).automaticUpdates,true);
  assert.equal(preferences({check:true,automaticUpdates:false},false).automaticUpdates,false);
  assert.equal(preferences({check:false,automaticUpdates:true},false).automaticUpdates,true);
  const off=preferences({check:true,automaticUpdates:false});
  assert.equal(preferences(off).automaticUpdates,false);
  assert.equal(due(off,Date.now()),false);
  const prefs=preferences({available:next,announced:'unavailable',checkedAt:'bad',lastCheck:Date.now()});
  assert.equal(prefs.available,next);
  assert.equal(prefs.announced,'');
  assert.equal(prefs.checkedAt,0);
  assert(due(prefs,Date.now()));
});

test('每 6 小时检查一次，失败 15 分钟后重试，时钟回拨后仍能检查',()=>{
  const date=Date.UTC(2027,0,1);
  const checked=preferences({checkedAt:date});
  assert(!due(checked,date+6*hour-1));
  assert(due(checked,date+6*hour));
  const failure=date+6*hour;
  assert(!due(checked,failure+15*minute-1,failure));
  assert(due(checked,failure+15*minute,failure));
  assert(due(checked,date-1));
  assert(due(checked,date-1,failure));
  assert(!due(preferences({automaticUpdates:false}),failure+hour,failure));
});

test('同一版本的自动提醒去重，新功能版本可立即提醒，跳过多个版本仍按数字排序',()=>{
  const date=Date.UTC(2027,0,1);
  const p=preferences({announced:old,remindedAt:date});
  assert(!remind(p,old,date+24*hour-1));
  assert(remind(p,old,date+24*hour));
  assert(remind(p,next,date+1));
  assert(remind(p,old,date-1));
  assert(remind(preferences(),next,date));
  const versions=[old,'2.1.0-beta.2',next,'2.1.0-rc.1','2.1.0-rc.11','2.1.0','2.1.1','2.10.0','3.0.0'];
  assert.deepEqual([...versions].reverse().sort(compare),versions);
  for(const value of [null,2,'v2.1.0','2.01.0','2.1.0-beta.03','2.1','2.1.0-next.2','2.1.0/other','2.1.0?redirect']){
    assert(!valid(value));
    assert.throws(()=>compare(value,old),{code:'ST_VERSION'});
  }
});

test('版本清单只展示最新版本前六条有效变化，下载信息仅来自可识别的字段',async t=>{
  const data=feed();
  data.history[0].items.push(null,{type:'其他',text:'额外内容'},{type:'修复',text:'  '},
    {type:'修复',text:'测'.repeat(150)},...Array.from({length:8},(_,i)=>({type:'调整',text:'调整 '+i})));
  data.history.push({version:old,items:[{type:'修复',text:'旧版本'}]});
  const info=await latest(mockFetch(t,[[site,ok(data)]]),old);
  assert.equal(info.version,next);
  assert.deepEqual(info.patch,patch);
  assert.equal(info.items.length,6);
  assert.deepEqual(info.items[0],{type:'新增',text:title});
  assert.equal(info.items[1].text.length,145);
  assert.equal(info.items[5].text,'调整 3');
  assert.equal(fromSite({...data,teacher:null}).patch,null);
  for(const broken of [null,{...data,format:0},{...data,history:[]},{...data,version:old}]){
    assert.throws(()=>fromSite(broken),{code:'ST_FEED'});
  }
});

test('官网异常时从 GitHub 恢复，只用已发布的最新有效版本，不把源代码包当更新包',async t=>{
  const list=[{...release('3.0.0'),draft:true},null,release('invalid'),release('2.1.0-beta.2'),release(),release(old)];
  for(const failure of [new Error('offline'),{status:404},ok({format:1})]){
    const get=mockFetch(t,[[site,failure],[github,ok(list)]]);
    const info=await latest(get,old);
    assert.deepEqual(info.patch,patch);
    assert.deepEqual(info.items,[{type:'新增',text:title},{type:'调整',text:'查看说明书'}]);
  }
  for(const change of [{state:'open'},{name:'source.zip'},{digest:undefined},{digest:123},{size:0}]){
    const data=release();
    Object.assign(data.assets[0],change);
    assert.equal(fromGithub([data]).patch,null);
  }
  for(const assets of [null,{},[null]])assert.equal(fromGithub([{...release(),assets}]).patch,null);
  for(const data of [{},[],[{draft:true,tag_name:'v9.0.0'}]]){
    assert.throws(()=>fromGithub(data),{code:'ST_FEED'});
  }
  await assert.rejects(latest(mockFetch(t,[[site,{status:503}],[github,{status:403}]]),old),{code:'ST_NETWORK'});
});

test('官网仍是旧版本时补查 GitHub，补查限流不影响已成功的官网查询',async t=>{
  for(const version of [old,'2.0.0']){
    const fresh=await latest(mockFetch(t,[[site,ok(feed(version))],[github,ok([release()])]]),old);
    assert.equal(fresh.version,next);
    for(const other of [ok([release(old)]),{status:429},new Error('offline')]){
      assert.equal(await latest(mockFetch(t,[[site,ok(feed(version))],[github,other]]),old),null);
    }
  }
});

test('beta.2 可直升正式版，正式版跳过测试版和候选版，仍能找到下一次正式发布',async t=>{
  const beta='2.1.0-beta.2',stable='2.1.0',later='2.1.1';
  const offer=await latest(mockFetch(t,[[site,ok(feed(stable))]]),beta);
  assert.deepEqual(offer.patch,{...patch,version:stable});
  const previews=[release('2.3.0-beta.1'),{...release('2.2.0-rc.2'),prerelease:false},
    {...release('2.2.0'),prerelease:true}];
  for(const releases of [previews,[...previews,release(stable)]]){
    const get=mockFetch(t,[[site,ok(feed('2.3.0-beta.1'))],[github,ok(releases)]]);
    assert.equal(await latest(get,stable),null);
  }
  const get=mockFetch(t,[[site,ok(feed('2.2.0-rc.2'))],[github,ok([...previews,release(later)])]]);
  assert.deepEqual((await latest(get,stable)).patch,{...patch,version:later});
  assert.equal((await latest(mockFetch(t,[[site,ok(feed(later))]]),stable)).version,later);
});

test('主控台只选自己的清单和 GitHub 附件，缺包时不回退到教师端',async t=>{
  const current='2.1.0',version='2.1.1';
  const blob=Buffer.from('control program fixture');
  const control={sha256:hash(blob),bytes:blob.length};
  const expected={...control,version,edition:'control'};
  const filename='shuangti-control-update-v'+version+'.stupdate';
  const data={...feed(version),control};
  const both=release(version);
  both.assets.push({name:filename,size:blob.length,digest:'sha256:'+control.sha256,state:'uploaded'});
  assert.deepEqual(fromSite(data).patch,{...patch,version});
  assert.deepEqual(fromGithub([both]).patch,{...patch,version});
  assert.deepEqual(fromSite(data,'control').patch,expected);
  assert.deepEqual(fromGithub([both],true,'control').patch,expected);
  for(const item of [null,{...control,bytes:0},{...control,sha256:'wrong'}]){
    assert.equal(fromSite({...data,control:item},'control').patch,null);
  }
  assert.equal(fromGithub([release(version)],true,'control').patch,null);
  assert.equal(fromSite({...data,teacher:null}).patch,null);
  assert.equal(fromGithub([{...both,assets:both.assets.slice(1)}]).patch,null);
  const siteOnly=mockFetch(t,[[site,ok(data)]]);
  const offer=await latest(siteOnly,current,'control');
  assert.deepEqual(offer.patch,expected);
  for(const page of [ok(feed(version)),{status:503}]){
    const get=mockFetch(t,[[site,page],[github,ok([both])]]);
    assert.deepEqual((await latest(get,current,'control')).patch,expected);
  }
  const missing=mockFetch(t,[[site,ok(feed(version))],[github,ok([release(version)])]]);
  assert.equal((await latest(missing,current,'control')).patch,null);
  const remote=mockFetch(t,[[assetBase+'v'+version+'/'+filename,{status:200,arrayBuffer:blob}]]);
  assert.deepEqual(await download(remote,offer.patch,'control'),blob);
  const never=mockFetch(t,[]);
  await assert.rejects(download(never,patch,'control'),{code:'ST_EDITION'});
  await assert.rejects(download(never,offer.patch),{code:'ST_EDITION'});
  await assert.rejects(download(never,offer.patch,'teacher'),{code:'ST_EDITION'});
  for(const invalid of ['../control','admin','',null]){
    assert.throws(()=>fromSite(data,invalid),{code:'ST_EDITION'});
    assert.throws(()=>fromGithub([both],false,invalid),{code:'ST_EDITION'});
    await assert.rejects(latest(never,current,invalid),{code:'ST_EDITION'});
    await assert.rejects(download(never,{...expected,edition:invalid},invalid),{code:'ST_EDITION'});
  }
});

test('超时自动切换来源并释放计时器，无法下载时不返回部分数据',async t=>{
  // Mock only the deadline callbacks and keep both simulated hosts offline.
  const pending=new Set();
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
    const timer={fn,ms};
    pending.add(timer);
    queueMicrotask(()=>{if(pending.has(timer))fn();});
    return timer;
  });
  t.mock.method(globalThis,'clearTimeout',timer=>pending.delete(timer));
  const urls=[];
  const timeout=req=>{urls.push(req.url);return new Promise(()=>{});};
  await assert.rejects(latest(timeout,old),/offline/);
  assert.deepEqual(urls,[site,github]);
  assert.equal(pending.size,0);
  await assert.rejects(download(timeout,patch),/offline/);
  assert.equal(pending.size,0);
});

test('下载只访问官方版本对应的教师端包，长度或摘要不符时拒收',async t=>{
  const url=assetBase+'v'+next+'/'+name(next);
  const result=buf=>({status:200,arrayBuffer:Uint8Array.from(buf).buffer});
  const remote=mockFetch(t,[[url,result(bytes)]]);
  assert.deepEqual(await download(remote,{...patch,url:foreign,filename:'unexpected.txt'}),bytes);
  const corrupt=Buffer.from(bytes);
  corrupt[0]^=1;
  for(const blob of [bytes.subarray(1),corrupt]){
    await assert.rejects(download(mockFetch(t,[[url,result(blob)]]),patch),{code:'ST_HASH'});
  }
  await assert.rejects(download(mockFetch(t,[[url,{status:404}]]),patch),{code:'ST_NETWORK'});
  const never=mockFetch(t,[]);
  for(const invalid of [{version:next+'/file'},{sha256:'x'.repeat(64)},{sha256:'a'.repeat(63)},
    {bytes:24*1024*1024+1},{bytes:1.5},{bytes:0},{bytes:-1},{bytes:'200'}]){
    await assert.rejects(download(never,{...patch,...invalid}),{code:'ST_FORMAT'});
  }
});

function tmp(t){
  const base=fs.realpathSync(os.tmpdir());
  const dir=fs.mkdtempDisposableSync(path.join(base,'st-feed-'));
  assert.equal(path.dirname(dir.path),base);
  t.after(()=>dir.remove());
  return dir.path;
}

test('升级旧仓库只接受同系统旧教师端，拒绝本仓库、主控台和更早的直连版',t=>{
  const base=tmp(t);
  const current=path.join(base,'new');
  fs.mkdirSync(current);
  const platform='windows-x64';
  const select=root=>targetFolder(root,current,platform,next);
  assert.throws(()=>select(path.join(base,'missing')),{code:'ST_TARGET'});
  assert.throws(()=>select(current),{code:'ST_TARGET'});
  assert.throws(()=>select('relative'),{code:'ST_TARGET'});
  const folder=path.join(base,'.obsidian','plugins','shuangti-sync');
  fs.mkdirSync(folder,{recursive:true});
  const save=(name,obj)=>fs.writeFileSync(path.join(folder,name+'.json'),JSON.stringify(obj));
  const teacher={edition:'teacher',platform};
  const manifest={id:'shuangti-sync',name:'双提工作台',version:old};
  save('manifest',manifest);
  save('flavor',teacher);
  assert.deepEqual(select(base),{folder,version:old});
  assert.throws(()=>targetFolder(base,folder,platform,next),{code:'ST_SELF'});
  save('flavor',{...teacher,edition:'control'});
  assert.throws(()=>select(base),{code:'ST_EDITION'});
  save('flavor',{...teacher,platform:'macos-arm64'});
  assert.throws(()=>select(base),{code:'ST_DEVICE'});
  save('flavor',teacher);
  for(const version of ['2.0.0',next,'2.1.0']){
    save('manifest',{...manifest,version});
    assert.throws(()=>select(base),{code:'ST_VERSION'});
  }
  save('manifest',{...manifest,id:'some-other-plugin'});
  assert.throws(()=>select(base),{code:'ST_EDITION'});
  assert(!fs.existsSync(path.join(folder,'.updates')));
});

test('离线升级只取清单中的程序，拒绝改动的文件、越界目录和个人设置',t=>{
  const root=tmp(t);
  const source='example module';
  const index=files=>fs.writeFileSync(path.join(root,'program.json'),JSON.stringify({version:next,files}));
  fs.mkdirSync(path.join(root,'public'));
  fs.writeFileSync(path.join(root,'public','feedback.js'),source);
  fs.writeFileSync(path.join(root,'data.json'),'{}');
  index({'public/feedback.js':hash(source)});
  const bundle=localBundle(root,next);
  assert.equal(hash(bundle.bytes),bundle.sha256);
  const unpacked=JSON.parse(gunzipSync(bundle.bytes));
  assert.equal(unpacked.version,next);
  assert.deepEqual(Object.keys(unpacked.files).sort(),['program.json','public/feedback.js']);
  assert.equal(Buffer.from(unpacked.files['public/feedback.js'],'base64').toString(),source);
  assert.throws(()=>localBundle(root,old),{code:'ST_FORMAT'});
  fs.writeFileSync(path.join(root,'public','feedback.js'),'incomplete');
  assert.throws(()=>localBundle(root,next),{code:'ST_HASH'});
  for(const bad of ['data.json','public/../data.json','server/.private','manual//placeholder.js','runtime/node']){
    index({[bad]:hash('{}')});
    assert.throws(()=>localBundle(root,next),{code:'ST_PATH'});
  }
});

// Run the real Obsidian host method without opening Obsidian, connecting a
// network or obtaining access to a real vault. Each case owns its clock.
function hostFixture(){
  const out={};
  const queue=[],requests=[],notices=[],saved=[],opened=[];
  let now=Date.UTC(2027,0,1);
  const deps={
    Plugin:class {},ItemView:class {},Modal:class {},PluginSettingTab:class {},
    requestUrl:async req=>{
      requests.push(req.url);
      return queue.shift();
    }
  };
  require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../plugin/main.js'),'utf8'),{
    module:out, Date:{now:()=>now},URL,URLSearchParams,setTimeout,clearTimeout,
    require(name){
      if(name==='electron')return {shell:{}};
      if(name==='obsidian')return deps;
      if(name.startsWith('node:'))return require(name);
      throw Error('Unexpected dependency');
    }
  });
  const host=new out.exports();
  host.manifest={version:old};
  host.releases=require('../plugin/updates.cjs');
  host.prefs=preferences();
  host.pages=()=>[];
  host.announce=result=>notices.push(result.version);
  host.updateInfo=()=>opened.push(true);
  host.saveData=data=>saved.push(data);
  return {host,requests,notices,saved,opened,queue,advance:ms=>{now+=ms;}};
}

test('主控台宿主请求正式版的独立在线更新',async()=>{
  const {host,queue,notices,requests}=hostFixture();
  host.control=true;
  host.manifest.version='2.1.0';
  host.prefs=preferences({},false);
  const control={sha256:hash('control'),bytes:7};
  queue.push(ok({...feed('2.1.1'),control}));
  await host.check(false,true);
  assert.deepEqual(requests,[site]);
  assert.deepEqual(notices,['2.1.1']);
  assert.deepEqual(host.offer.patch,{version:'2.1.1',edition:'control',...control});
});

test('工作台同时启动、回到前台和手动检查只发起一次查询，自动提醒仅在版本变化时提前出现',async()=>{
  const {host,requests,notices,saved,opened,queue,advance}=hostFixture();
  const wait=Promise.withResolvers();
  queue.push(wait.promise);
  const start=host.check(false,true);
  await Promise.all([host.check(),host.check(false,true),host.check(true)]);
  assert.deepEqual(requests,[site]);
  assert.equal(opened.length,1);
  wait.resolve(ok(feed()));
  await start;
  assert(!host.checking);
  assert.deepEqual(notices,[next]);
  assert.equal(saved.length,1);
  assert.equal(saved[0].available,next);
  advance(6*hour-1);
  await host.check();
  assert.equal(requests.length,1);
  advance(1);
  queue.push(ok(feed()));
  await host.check();
  assert.equal(requests.length,2);
  assert.deepEqual(notices,[next]);
  advance(6*hour);
  queue.push(ok(feed('2.2.0')));
  await host.check();
  assert.deepEqual(notices,[next,'2.2.0']);
  assert.equal(saved.at(-1).announced,'2.2.0');
});

test('两个版本源都失败时不记录成功，保留原提醒，重试成功后恢复常规检查',async()=>{
  const {host,requests,notices,saved,queue,advance}=hostFixture();
  host.prefs.available=next;
  queue.push({status:503},{status:429});
  await host.check();
  assert.equal(saved.length,0);
  assert.equal(host.prefs.available,next);
  assert.equal(host.prefs.checkedAt,0);
  assert(host.failedAt);
  advance(15*minute-1);
  await host.check();
  assert.deepEqual(requests,[site,github]);
  advance(1);
  queue.push(ok(feed()));
  await host.check();
  assert.deepEqual(requests,[site,github,site]);
  assert.deepEqual(notices,[next]);
  assert.equal(host.failedAt,0);
  assert(saved[0].checkedAt>0);
});

test('工作台在查询完成前关闭或停用提醒时，不显示迟到的版本弹窗',async()=>{
  for(const end of ['closed','disabled']){
    const {host,notices,saved,requests,queue}=hostFixture();
    const wait=Promise.withResolvers();
    queue.push(wait.promise);
    const running=host.check(false,true);
    if(end==='closed')host.ended=true;
    else await host.toggleChecks(false);
    wait.resolve(ok(feed()));
    await running;
    assert(!host.checking);
    assert.equal(notices.length,0);
    assert.equal(host.prefs.available,'');
    assert.equal(host.prefs.checkedAt,0);
    assert.equal(saved.length,end==='closed'?0:1);
    await host.check(false,true);
    assert.deepEqual(requests,[site]);
    if(end==='disabled'){
      queue.push(ok(feed()));
      await host.check(true);
      assert.equal(host.offer.version,next);
      assert.equal(notices.length,0);
      assert.equal(host.prefs.automaticUpdates,false);
    }
  }
});
