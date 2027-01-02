'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const {compileFunction}=require('node:vm');
const {gzipSync}=require('node:zlib');
const {version,platforms}=require('../server/assistant-assets.cjs');
const digest=data=>createHash('sha256').update(data).digest('hex');
const moduleSource=fs.readFileSync(require.resolve('../server/assistant-runtime.cjs'),'utf8');

function member(name,data=Buffer.alloc(0),type='0') {
  const header=Buffer.alloc(512);
  header.write(name);
  header.write(data.length.toString(8).padStart(11,'0'),124);
  header.write(type,156);
  header.write('ustar',257);
  header.fill(32,148,156);
  header.write(header.reduce((sum,b)=>sum+b,0).toString(8).padStart(6,'0')+'\0 ',148);
  return Buffer.concat([header,data,Buffer.alloc((512-data.length%512)%512)]);
}
function pack(...entries) {
  return gzipSync(Buffer.concat([member('package/',undefined,'5'),member('package/bin/',undefined,'5'),
    member('package/package.json',Buffer.from('{}')),...entries,Buffer.alloc(1024)]));
}

// Use the real implementation, but no real home, download, OS probe or executable.
function isolated(t,platform='win32',arch='x64') {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'st-assistant-test-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const folder=path.join(home,'示例 库','shuangti-sync');
  const name=platform==='win32'?'opencode.exe':'opencode';
  const key=platform==='win32'?'windows-x64':'darwin-'+arch;
  const preferred=arch==='x64'?key+'-baseline':key;
  const fixture={
    folder,home,name,preferred,key,events:[],urls:[],probes:[],modes:[],
    cache:(id=preferred)=>path.join(home,'.shuangti','opencode',version,id,name),
    copilot:path.join(home,'.obsidian-copilot','opencode',version,'bin',name),
    bundled:path.join(folder,'runtime',name),
    put(file,data) {
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,data,{mode:0o700});
    }
  };
  const assets={},binaries={},archives={};
  for (const [id,original] of Object.entries(platforms)) {
    const data=binaries[id]=Buffer.alloc(270123,Object.keys(assets).length+1);
    const tgz=archives[id]=pack(member(original.member,data));
    assets[id]={...original,bytes:tgz.length,sha256:digest(tgz),binaryBytes:data.length,binarySha256:digest(data)};
  }
  fixture.assets=assets;
  fixture.binary=binaries[preferred];
  fixture.standard=binaries[key];
  fixture.archive=archives[preferred];
  fixture.asset=assets[preferred];
  fixture.setArchive=bytes=>{
    fixture.archive=bytes;
    Object.assign(fixture.asset,{bytes:bytes.length,sha256:digest(bytes)});
  };
  const fileApi={...fs,promises:{...fs.promises,
    lstat:async file=>{
      if (file===fixture.junction) return {isDirectory:()=>false};
      if (file===fixture.swap && fixture.seen++) fs.writeFileSync(file,'changed');
      return fs.promises.lstat(file);
    },
    access:async file=>{ if (fixture.noExec===file) throw new Error('chmod needed'); },
    chmod:async (file,mode)=>{ fixture.modes.push(mode); await fs.promises.chmod(file,mode); }
  }};
  const modules={
    './assistant-assets.cjs':{version,platforms:assets},
    'node:fs':fileApi,
    'node:os':{homedir:()=>home,platform:()=>platform,arch:()=>arch},
    'node:child_process':{execFile(file,args,options,cb) {
      fixture.probes.push({file,args,options});
      cb(fixture.incompatible?new Error('SIGILL'):null,fixture.stdout ?? version+'\n');
    }},
    'node:https':{get(url,options,respond) {
      fixture.urls.push(url);
      assert.equal(options.rejectUnauthorized,true);
      const request=new EventEmitter();
      let stopped=false;
      request.setTimeout=(ms,fire)=>{ if (fixture.timeout) setImmediate(fire); };
      request.destroy=err=>{ stopped=true; if (err) request.emit('error',err); };
      setImmediate(()=>{
        if (stopped || fixture.timeout) return;
        const reply=fixture.reply?.(url) || {};
        if (reply.error) return request.emit('error',reply.error);
        const bytes=reply.bytes || fixture.archive;
        const stream=Readable.from([bytes.subarray(0,13),bytes.subarray(13)]);
        respond(Object.assign(stream,{statusCode:reply.status || 200,headers:reply.headers || {}}));
      });
      return request;
    }}
  };
  const mod={};
  compileFunction(moduleSource,['module','require','process'])(
    mod,id=>Object.hasOwn(modules,id)?modules[id]:require(id),{env:{}});
  fixture.own=file=>mod.exports.isOwnPath(file,folder);
  fixture.run=opts=>mod.exports.ensureRuntime({folder,onProgress:event=>fixture.events.push(event),...opts});
  return fixture;
}
function cleanCache(f) {
  const dir=path.dirname(f.cache());
  assert.deepEqual(fs.existsSync(dir)?fs.readdirSync(dir):[],[]);
}

test('新装校验随包组件，离线可用。只认产品和自有缓存的确切位置',async t=>{
  const f=isolated(t);
  f.put(f.bundled,f.binary);
  assert.deepEqual(await f.run(),{path:f.bundled,version});
  assert.deepEqual(f.events.map(p=>p.phase),['check','ready']);
  assert.deepEqual(f.probes,[]);
  assert.deepEqual(f.urls,[]);
  assert(f.own(f.bundled));
  assert(f.own(f.cache()));
  assert(f.own(f.cache(f.key)));
  for (const file of [null,'opencode.exe',f.copilot,f.bundled+'.bak',f.cache()+'1',
    path.join(f.home,'bin',f.name),path.join(f.folder,'runtime','other',f.name)]) assert(!f.own(file));
});

test('同大小错误文件绝不执行。核验已有 Copilot 标准版后才探测，保留原文件',async t=>{
  const f=isolated(t);
  const invalid=Buffer.alloc(f.binary.length,99);
  f.put(f.bundled,invalid);
  f.put(f.copilot,f.standard);
  assert.deepEqual(await f.run(),{path:f.copilot,version});
  assert.equal(f.probes.length,1);
  const [{file,args,options}]=f.probes;
  assert.equal(file,f.copilot);
  assert.deepEqual(args,['--version']);
  assert.equal(options.shell,false);
  assert.equal(options.windowsHide,true);
  assert(options.timeout>0 && options.timeout<15000);
  assert.deepEqual(f.urls,[]);
  assert.deepEqual(fs.readFileSync(f.bundled),invalid);
  assert.deepEqual(fs.readFileSync(f.copilot),f.standard);
});

test('老设备不能启动标准版时复用已校验的 baseline 缓存',async t=>{
  const f=isolated(t,'darwin');
  f.put(f.copilot,f.standard);
  f.put(f.cache(),f.binary);
  f.incompatible=true;
  assert.deepEqual(await f.run(),{path:f.cache(),version});
  assert.equal(f.probes.length,1);
  assert.deepEqual(f.urls,[]);
});

test('Windows 标准版真实输出 opencode v加版本号时直接复用，不触发下载',async t=>{
  const f=isolated(t);
  f.put(f.copilot,f.standard);
  f.stdout='opencode v'+version+'\r\n';
  assert.deepEqual(await f.run(),{path:f.copilot,version});
  assert.equal(f.probes.length,1);
  assert.deepEqual(f.urls,[]);
});

test('只接受固定版本的两种完整格式，拒绝相近版本、后缀及额外输出',async t=>{
  const f=isolated(t);
  f.put(f.copilot,f.standard);
  f.put(f.cache(),f.binary);
  const invalid=['v'+version,'opencode '+version,'opencode v'+version+'0',
    version+'-rc.1','warning\nopencode v'+version,'opencode v'+version+'\nother',' '+version,''];
  for (const line of invalid) {
    f.stdout=line;
    assert.deepEqual(await f.run(),{path:f.cache(),version});
  }
  assert.equal(f.probes.length,invalid.length);
  assert.deepEqual(f.urls,[]);
});

test('校验期间被其他程序替换的文件不得探测或使用',async t=>{
  const f=isolated(t);
  f.put(f.copilot,f.standard);
  f.put(f.cache(),f.binary);
  f.swap=f.copilot;
  f.seen=0;
  assert.deepEqual(await f.run(),{path:f.cache(),version});
  assert.deepEqual(f.probes,[]);
  assert.deepEqual(f.urls,[]);
});

test('旧版升级只下载一次，写入前校验压缩包与程序，后续启动离线复用',async t=>{
  const f=isolated(t);
  assert.deepEqual(await f.run({url:'https://invalid.example'}),{path:f.cache(),version});
  assert.deepEqual(f.urls,[f.asset.url]);
  assert.deepEqual(f.probes,[]);
  assert.deepEqual(fs.readdirSync(path.dirname(f.cache())),[f.name]);
  assert.deepEqual(fs.readFileSync(f.cache()),f.binary);
  assert.deepEqual(f.events,[
    {phase:'check',received:0,total:0},
    {phase:'download',received:0,total:f.asset.bytes},
    {phase:'download',received:f.asset.bytes,total:f.asset.bytes},
    {phase:'verify',received:0,total:f.binary.length},
    {phase:'verify',received:f.binary.length,total:f.binary.length},
    {phase:'ready',received:f.binary.length,total:f.binary.length}
  ]);
  assert.deepEqual(await f.run(),{path:f.cache(),version});
  assert.equal(f.urls.length,1);
});

test('Apple 芯片 Mac 的压缩包丢失执行位时，私有副本可执行，原文件不变',async t=>{
  const f=isolated(t,'darwin','arm64');
  f.put(f.bundled,f.binary);
  f.noExec=f.bundled;
  assert.deepEqual(await f.run(),{path:f.cache(),version});
  assert.deepEqual(f.urls,[]);
  assert.deepEqual(f.modes,[0o700]);
  assert.deepEqual(fs.readFileSync(f.bundled),f.binary);
  assert.deepEqual(fs.readFileSync(f.cache()),f.binary);
});

test('固定镜像只用于网络失败，禁止跟随外部重定向，仍需校验官方摘要',async t=>{
  const f=isolated(t,'darwin','arm64');
  f.reply=url=>url===f.asset.url?{status:302,headers:{location:'https://untrusted.example'}}:{};
  assert.deepEqual(await f.run(),{path:f.cache(),version});
  assert.deepEqual(f.urls,[f.asset.url,f.asset.url.replace('registry.npmjs.org','registry.npmmirror.com')]);
  assert.deepEqual(f.modes,[0o700]);
});

test('超时或离线时及时结束，清理临时目录',async t=>{
  const f=isolated(t);
  f.timeout=true;
  await assert.rejects(f.run(),{code:'ST_ASSISTANT_NETWORK'});
  assert.equal(f.urls.length,2);
  cleanCache(f);
});

test('镜像返回同长度错误数据时保持原缓存和第三方程序不变',async t=>{
  const f=isolated(t);
  const previous=Buffer.from('old binary');
  f.put(f.cache(),previous);
  f.put(f.copilot,previous);
  f.reply=url=>url===f.asset.url?{error:new Error('offline')}:{bytes:Buffer.alloc(f.archive.length)};
  await assert.rejects(f.run(),{code:'ST_ASSISTANT_VERIFY'});
  assert.equal(f.urls.length,2);
  assert.deepEqual(fs.readdirSync(path.dirname(f.cache())),[f.name]);
  assert.deepEqual(fs.readFileSync(f.cache()),previous);
  assert.deepEqual(fs.readFileSync(f.copilot),previous);
});

test('修复自身损坏的缓存时只在校验成功后原子替换，不改其他文件',async t=>{
  const f=isolated(t);
  const previous=Buffer.from('old binary');
  f.put(f.cache(),previous);
  f.put(f.copilot,previous);
  let pending;
  await f.run({onProgress:e=>{
    if (e.phase==='verify' && e.received===e.total) pending=fs.readFileSync(f.cache());
  }});
  assert.deepEqual(pending,previous);
  assert.deepEqual(fs.readFileSync(f.cache()),f.binary);
  assert.deepEqual(fs.readFileSync(f.copilot),previous);
});

test('下载前拒绝非固定地址与不支持的设备',async t=>{
  const f=isolated(t);
  f.asset.url='https://registry.npmjs.org.bad.example/tool.tgz';
  await assert.rejects(f.run(),{code:'ST_ASSISTANT_VERIFY'});
  assert.deepEqual(f.urls,[]);
  const other=isolated(t,'linux');
  await assert.rejects(other.run(),{code:'ST_ASSISTANT_PLATFORM'});
  assert.deepEqual(other.urls,[]);
});

for (const [label,alter] of Object.entries({
  '压缩包超长':f=>{ f.asset.bytes--; },
  '压缩包截断':f=>{ f.archive=f.archive.subarray(0,-1); },
  '响应长度错误':f=>{ f.reply=()=>({headers:{'content-length':'9999999'}}); },
  '压缩包摘要错误':f=>{ f.asset.sha256='a'.repeat(64); },
  '程序摘要错误':f=>{ f.asset.binarySha256='a'.repeat(64); },
  '程序大小错误':f=>{ f.asset.binaryBytes--; },
  '不能解压':f=>f.setArchive(Buffer.from('not gzip')),
  '越界文件名':f=>f.setArchive(pack(member('../../opencode.exe',f.binary))),
  '重复的程序':f=>f.setArchive(pack(member(f.asset.member,f.binary),member(f.asset.member,f.binary))),
  '链接成员':f=>f.setArchive(pack(member(f.asset.member,f.binary,'2'))),
  '缺少程序':f=>f.setArchive(pack())
})) {
  test('校验失败不发布、不重试镜像并清理临时文件 · '+label,async t=>{
    const f=isolated(t);
    alter(f);
    await assert.rejects(f.run(),{code:'ST_ASSISTANT_VERIFY'});
    assert.equal(f.urls.length,1);
    assert.deepEqual(f.probes,[]);
    cleanCache(f);
  });
}

for (const phase of ['check','download','verify']) {
  test('取消后停止准备并清理 · '+phase,async t=>{
    const f=isolated(t);
    const ctrl=new AbortController();
    await assert.rejects(f.run({signal:ctrl.signal,onProgress:e=>{
      if (e.phase===phase && (!e.total || e.received)) ctrl.abort();
    }}),{name:'AbortError',code:'ABORT_ERR'});
    assert.equal(f.urls.length,phase==='check'?0:1);
    cleanCache(f);
  });
}

test('不得通过缓存中的目录链接向其他位置写入',async t=>{
  const f=isolated(t);
  const outside=path.join(f.home,'个人目录');
  fs.mkdirSync(outside);
  const link=path.join(f.home,'.shuangti');
  try { fs.symlinkSync(outside,link,process.platform==='win32'?'junction':'dir'); }
  catch (e) {
    // A restricted Windows token may prohibit junctions. Simulate lstat there.
    if (process.platform!=='win32' || e.code!=='EPERM') throw e;
    fs.mkdirSync(link);
    f.junction=link;
  }
  await assert.rejects(f.run(),{code:'ST_ASSISTANT_WRITE'});
  assert.deepEqual(f.urls,[]);
  assert.deepEqual(fs.readdirSync(link),[]);
  assert.deepEqual(fs.readdirSync(outside),[]);
});
