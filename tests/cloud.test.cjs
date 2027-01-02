'use strict';

// The only listener is the local side of the production bridge (random loopback
// port). The other side is an in-memory HTTP/2 peer. No ssh executable, user
// profile, Internet connection, school key, database or installed vault is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const h2 = require('node:http2');
const { createHash, generateKeyPairSync, randomBytes } = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const { Duplex, PassThrough } = require('node:stream');
const { decode, encode, fromHost, deviceCode, devicePath, destination, developmentOrigin } = require('../server/cloud-profile.cjs');
const { connect, sshOptions } = require('../server/cloud-transport.cjs');

const host = '192.0.2.9'; // TEST-NET-1. Never dialed.
const loopback = '127.0.0.1';
const target = loopback + ':4317';
function publicKey() {
  const { publicKey } = generateKeyPairSync('ed25519');
  const wire = Buffer.concat([
    Buffer.from('0000000b7373682d6564323535313900000020','hex'),
    Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
  ]);
  return wire.toString('base64');
}
const key = publicKey();
const code = encode(host,key);
const row = host + ' ssh-ed25519 ' + key;
const service = {app:'shuangti',demo:false};
const config = {...service,accounts:[],roles:['assistant','lead','leader','admin'],aiEnabled:false};

test('机构码往返保留公钥和指纹，拒绝损坏、错误类型和非公网目标', () => {
  const fingerprint = createHash('sha256').update(Buffer.from(key,'base64')).digest('base64').replace(/=+$/,'');
  assert.match(code,/^STC1-[\w-]{56}$/);
  assert.deepEqual(decode(code),{code,host,key,fingerprint,line:row+'\n'});
  assert.equal(fromHost(row + '\r\n'),code);
  for (const bad of [code.slice(1),code+'x',code.slice(0,-1)+(code.endsWith('A')?'B':'A'),'',null]) {
    assert.throws(()=>decode(bad));
  }
  for (const value of [row+'\n'+row, row.replace('ed25519','rsa'), row+' extra',row.slice(0,-2)]) {
    assert.throws(()=>fromHost(value));
  }
  for (const value of [Buffer.alloc(51).toString('base64'),key.slice(1),'ssh-ed25519 '+key,
    Buffer.concat([Buffer.from(key,'base64').subarray(0,19),Buffer.alloc(32)]).toString('base64')]) {
    assert.throws(()=>encode(host,value));
  }
  const prohibited = [[0,0],[10,0],[100,64],[100,127],[127,0],[169,254],[172,16],
    [172,31],[192,168],[198,18],[198,19],[224,0],[255,255]].map(([a,b])=>[a,b,0,1].join('.'));
  for (const address of [...prohibited,'::1','localhost','127.1','example.org',host+':22',host+' -F example']) {
    assert.throws(()=>encode(address,key));
  }
});

test('整条邀请只接受明确指定的机构；不会选中官网、混合邀请或意外地址', () => {
  const message = ['双提工作台 · 教师邀请','官网下载：https://example.org/download/',
    '机构连接码：'+code,'身份：组长','账号：example','一次性邀请码：'+randomBytes(15).toString('hex')].join('\n');
  assert.deepEqual(destination(message),{...decode(code),invitation:message});
  assert.equal(destination(code).invitation,'');
  assert.equal(destination('机构地址：https://example.org/').origin,'https://example.org');
  const https=message.replace('机构连接码：'+code,'机构地址: https://school.example.org:8443/').replaceAll('\n','\r\n');
  assert.deepEqual(destination(https),{origin:'https://school.example.org:8443',invitation:https});
  assert.equal(destination('https://localhost.example.org/').origin,'https://localhost.example.org');
  assert.equal(destination('https://local-test.example.org/').origin,'https://local-test.example.org');
  assert.equal(destination('https://127.0.0.1.example.org/').origin,'https://127.0.0.1.example.org');
  for(const account of ['000000','2130706433','stc1-test','teacher@localhost']){
    const pasted=message.replace('账号：example','账号： '+account);
    assert.equal(destination(pasted).invitation,pasted);
  }
  const accountURL = new URL('https://example.org/');
  accountURL.username='example';
  for (const value of ['官网下载：https://example.org/download/',message+'\n'+message,
    message+'\n机构地址：https://example.org',message.replace('机构连接码','机构地址'),
    message.replace('机构连接码：'+code,'机构地址：http://127.0.0.1:4317'),
    'http://example.org','https://example.org/path','https://example.org?next=1','file:example',
    accountURL.href,'\0'+code,' '.repeat(4097)]) assert.throws(()=>destination(value));
});

test('同网演示码仍交给原本的证书校验，混入本机地址时先拒绝',t=>{
  const meeting=require('../server/meeting-profile.cjs');
  const mockRoomCode='STL1-'+randomBytes(225).toString('base64url');
  const decode=t.mock.method(meeting,'decode',value=>({code:value,meeting:true}));
  const invitation='机构连接码：'+mockRoomCode+'\n一次性邀请码：'+randomBytes(15).toString('hex');
  assert.deepEqual(destination(mockRoomCode),{code:mockRoomCode,meeting:true,invitation:''});
  assert.deepEqual(destination(invitation),{code:mockRoomCode,meeting:true,invitation});
  assert.throws(()=>destination(invitation+'\n本机地址：http://localhost:5000'),/先连接机构/);
  assert.equal(decode.mock.callCount(),2);
});

test('机构入口拒绝本机邀请及藏在有效机构信息中的回环地址，提示重新邀请',()=>{
  const school='机构连接码：'+code;
  const local='本机地址：http://127.0.0.1:45671';
  const reason=/本机.*管理员先连接机构.*重新邀请/;
  for(const marker of ['双提工作台 · 仅限本机联调','双提工作台 · 仅限本机体验','仅供本机试用',
    '此为示例账号，不能加入正式机构。',local,'本机地址: https://school.example.org',
    '本机地址 http://localhost:5000','Local address: http://localhost:45671','Local-only invitation',
    'http://127.0.0.1:45671','http://[::1]:45671/','https://LOCALHOST.:45671',
    'https://teacher.localhost/','http://127.1:45671','https://127.42.2.1:45671',
    'https://2130706433:45671','https://0177.0.0.1','https://0x7f000001','https://%6cocalhost',
    'https://[::ffff:127.0.0.1]','https://[::7f00:1]','https://[0:0:0:0:0:0:0:1]',
    'https://0.0.0.0','https://[::]','https://[::ffff:0.0.0.0]','127.0.0.1:45671','localhost:45671','[::1]:45671',
    'Address: 127.0.0.1:45671','Local: [::1]:5000','Local:127.0.0.1:45671','仅限本机','同机联调']){
    for(const text of [marker,school+'\n'+marker,marker+'\r\n'+school]){
      assert.throws(()=>destination(text),reason);
    }
  }
  for(const localURL of ['http://127.0.0.1:45671/','https://127.1/','https://[::ffff:7f00:1]']){
    assert.throws(()=>destination('机构地址：'+localURL),reason);
  }
});

test('机构入口拒绝多目标、重复邀请字段、反斜线和拆行，不能退回其它可用的目标',()=>{
  const school='机构连接码：'+code;
  for(const extra of [code,'机构地址 https://second.example.org','机构地址：','机构连接码: ',
    'https://second.example.org','Address: https://second.example.org','一次性邀请码：aaa\n邀请码: bbb',
    '账号: first\n登录账号：second','身份：组长\n身份: 联席老师','http:\\\\127.0.0.1:45671',
    'https://example.org\\@127.0.0.1:45671','本机地址:\r\nhttp://127.0.0.1:45671',
    'http://127.\n0.0.1:45671','https\n://127.0.0.1:45671','http:\r\n//localhost:45671',
    '机构地址：\nhttps://school.example.org','机构地址：https://school.example.org']){
    for(const separator of ['\n','\r\n','\r','\u2028','\u2029']){
      assert.throws(()=>destination(school+separator+extra));
    }
  }
  for(const text of ['https://school.example.org\\','https:\\\\localhost:4317','https://localhost:4317'.replace('loc','loc\n'),
    'https://127.0.0.1\\@school.example.org','https://school.example.org:99999'])assert.throws(()=>destination(text));
});

test('本机联调只接受带显式端口的标准 HTTP 回环根地址',()=>{
  for(const host of ['127.0.0.1','localhost','[::1]']){
    const url='http://'+host+':45671';
    assert.equal(developmentOrigin(url),url);
    assert.equal(developmentOrigin(url+'/'),url);
    for(const invalid of ['本机地址：'+url,'Local address: '+url,url+'\n'+code,url+'\n',url+'\r',
      ' '+url,url+' ',url+'?debug',url+'#test',url+'/admin/',url+'\\',url.replace('http:','https:'),
      url.replace('://','://user@'),url.replace('45671','0'),url.replace('45671','65536'),
      url.replace('45671','05000'),url.replace(':45671','')]){
      assert.throws(()=>developmentOrigin(invalid),/本机/);
    }
  }
  for(const raw of [null,code,'https://example.org','http://127.1:5000','http://127.0.0.2:5000',
    'http://0x7f000001:5000','http://2130706433:5000','http://localhost.:5000','http://LOCALHOST:5000',
    'http://[::ffff:127.0.0.1]:5000','http://[0:0:0:0:0:0:0:1]:5000','http://localhost:5000'.replace('local','local\n'),
    'http://127.0.0.1\\:5000','http:\\\\localhost:5000','http://localhost:5000\n机构连接码：'+code]){
    assert.throws(()=>developmentOrigin(raw),/本机/);
  }
});

test('设备标识按机构分开，SSH 只接受指定公钥与固定账户，不回退到密码或系统代理', t => {
  const parent = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempDisposableSync(path.join(parent,'shuangti cloud '));
  t.after(()=>tmp.remove());
  const f = devicePath(code,false,tmp.path);
  assert.equal(path.dirname(f),path.join(tmp.path,'.ssh'));
  assert.notEqual(f,devicePath(encode(host,publicKey()),false,tmp.path));
  assert.notEqual(f,devicePath(encode('192.0.2.10',key),false,tmp.path));
  assert.equal(devicePath(code,true,tmp.path),path.join(tmp.path,'.ssh','shuangti-pilot-device'));
  const pin = path.join(tmp.path,'host.txt');
  const stub = path.join(tmp.path,'device');
  const pub = stub + '.pub';
  fs.writeFileSync(pin,row);
  assert.throws(()=>sshOptions(pin,stub));
  fs.writeFileSync(stub,'fixture, not a working key');
  const device = publicKey();
  fs.writeFileSync(pub,'ssh-ed25519 ' + device + ' example\n');
  assert.equal(deviceCode(pub),'ST1-'+device);
  for (const bad of ['not a key', 'ssh-ed25519 '+device+'\n'+row, 'x'.repeat(1025)]) {
    fs.writeFileSync(pub,bad);
    assert.throws(()=>deviceCode(pub));
  }
  const args = sshOptions(pin,stub);
  assert.equal(args.at(-1),'stlink@'+host);
  assert.equal(args[args.indexOf('-F')+1],'none');
  assert.equal(args[args.indexOf('-i')+1],stub);
  for (const value of ['StrictHostKeyChecking=yes','UpdateHostKeys=no','HostKeyAlgorithms=ssh-ed25519',
    'GlobalKnownHostsFile=none','UserKnownHostsFile="'+pin.replaceAll('\\','/')+'"','BatchMode=yes',
    'IdentitiesOnly=yes','IdentityAgent=none','PasswordAuthentication=no','KbdInteractiveAuthentication=no',
    'ClearAllForwardings=yes','PermitLocalCommand=no']) assert.ok(args.includes(value),value);
  fs.writeFileSync(pin,row+'\n'+row);
  assert.throws(()=>sshOptions(pin,stub));
});

function reply(stream,data,status=200,headers={}) {
  stream.respond({':status':status,'content-type':'application/json',...headers});
  stream.end(JSON.stringify(data));
}

async function bridge(t,respond) {
  const events = new EventEmitter();
  const requests = [];
  const connections = [];
  function start() {
    const child = Object.assign(new EventEmitter(),{
      stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()
    });
    const pipe = Duplex.from({readable:child.stdin,writable:child.stdout});
    pipe.on('error',()=>{});
    const peer = h2.performServerHandshake(pipe);
    peer.on('error',()=>{});
    peer.on('stream',(stream,headers)=>{
      stream.on('error',()=>{});
      const parts = [];
      stream.on('data',chunk=>parts.push(chunk));
      stream.on('end',()=>{
        if (stream.destroyed) return;
        const item = {headers,body:Buffer.concat(parts).toString(),url:headers[':path']};
        requests.push(item);
        if (item.url==='/api/health') return reply(stream,service);
        respond(stream,item);
      });
    });
    child.kill = ()=>{
      if (child.killed) return;
      child.killed=true;
      peer.destroy();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      queueMicrotask(()=>child.emit('close'));
    };
    connections.push(child);
    return child;
  }
  const connected = once(events,'connected');
  const client = connect(start,0,line=>{
    if (line.includes('已连接')) events.emit('connected');
    if (line.includes('后重连')) events.emit('retry');
  },code);
  t.after(()=>{
    client.stop();
    for (const child of connections) child.kill();
  });
  await connected;
  const {address,port} = client.local.address();
  assert.equal(address,loopback);
  const origin='http://'+address+':'+port;
  const get=(url,opts={})=>fetch(origin+url,{redirect:'error',signal:AbortSignal.timeout(5000),...opts});
  function raw(url,headers={},method='GET') {
    return new Promise((resolve,reject)=>{
      const req=http.request({host:loopback,port,path:url,headers,method,agent:false,signal:AbortSignal.timeout(5000)},r=>{
        r.on('error',reject);
        r.on('end',()=>resolve(r.statusCode));
        r.resume();
      });
      req.on('error',reject);
      req.end();
    });
  }
  return {client,events,connections,requests,origin,get,raw};
}

test('云工作台加载已安装的页面；连接码仅写入通过校验的机构配置', {timeout:12000}, async t=>{
  let response=config;
  const {get,requests}=await bridge(t,stream=>reply(stream,response));
  for (const [url,marker] of [['/?obsidian=1','data-surface="teacher"'],['/admin/','data-surface="admin"'],
    ['/main.js','chooseRole'],['/manual/','双提']]) {
    const r=await get(url);
    assert.equal(r.status,200,url);
    assert.ok((await r.text()).includes(marker),url);
    assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  }
  assert.deepEqual(requests.map(r=>r.url),['/api/health']);
  for (const url of ['/api/config','/api/config?fresh=1']) {
    response={...config,cloudCode:'untrusted'};
    const r=await get(url);
    assert.match(r.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await r.json(),{...config,cloudCode:code});
    for (response of [{...config,demo:true},{...config,app:'other'},{...config,accounts:[{name:'example'}]},
      {...config,accounts:{length:0,name:'example'}},{...config,padding:'x'.repeat(33000)}]) {
      const bad=await get(url);
      assert.equal(bad.status,502,url);
      assert.doesNotMatch(await bad.text(),/example|accounts|cloudCode/);
    }
  }
  // A rejected config must not break subsequent calls.
  response=config;
  assert.equal((await (await get('/api/config')).json()).cloudCode,code);
});

test('拒绝站外来源、错误主机和异常路径；仅转发白名单标头和原始提交', {timeout:12000}, async t=>{
  const {requests,raw,get,origin}=await bridge(t,stream=>reply(stream,{ok:true},201,{'set-cookie':['example=1; HttpOnly']}));
  for (const headers of [{host:'example.org'},{origin:'https://example.org'},
    {'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{origin:'null'}]) {
    assert.equal(await raw('/api/state',headers),403);
  }
  for (const url of ['//'+new URL('https://example.org').host+'/api/config','/api/../index.html','/api/other/../config','/api/\\config','/api/config#test']) {
    assert.equal(await raw(url),403,url);
  }
  assert.equal(await raw('/api/state',{},'PUT'),403);
  assert.equal(requests.length,1);
  const body=JSON.stringify({title:'示例任务',notes:'讲评\n完成'});
  const r=await get('/api/tasks?scope=example',{method:'POST',headers:{
    origin,'x-role':'lead','content-type':'application/json','cookie':'example=2',
    'idempotency-key':'test-example','x-forwarded-host':'example.org','x-unused':'example',
    'authorization':'unit-test-only'
  },body});
  assert.equal(r.status,201);
  assert.equal(r.headers.get('set-cookie'),'example=1; HttpOnly');
  assert.deepEqual(await r.json(),{ok:true});
  assert.equal(requests.length,2);
  const {headers,body:actual,url}=requests[1];
  assert.equal(headers[':scheme'],'http');
  assert.equal(headers[':authority'],target);
  assert.equal(headers[':method'],'POST');
  assert.equal(url,'/api/tasks?scope=example');
  assert.equal(headers.origin,'http://'+target);
  assert.equal(headers['idempotency-key'],'test-example');
  assert.equal(headers['x-role'],'lead');
  assert.equal(headers.cookie,'example=2');
  for (const k of ['x-forwarded-host','authorization','x-unused']) assert.equal(headers[k],undefined);
  assert.equal(actual,body);
});

test('实时推送和普通请求可并发；断线不重放提交，重连保留本机地址，关闭释放端口', {timeout:15000}, async t=>{
  let sse;
  const {client,raw,get,requests,connections,events,origin}=await bridge(t,(stream,{url})=>{
    if (url.startsWith('/api/events?')) {
      sse=stream;
      stream.respond({':status':200,'content-type':'text/event-stream'});
      stream.write('data: {"version":1}\n\n');
    } else reply(stream,{ok:true});
  });
  const r=await get('/api/events?role=assistant',{headers:{'last-event-id':'example'}});
  const reader=r.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(),'data: {"version":1}\n\n');
  assert.equal(requests.at(-1).headers['last-event-id'],'example');
  const submit={method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'};
  assert.equal((await get('/api/records',submit)).status,200);
  sse.write('data: {"version":2}\n\n');
  assert.equal(Buffer.from((await reader.read()).value).toString(),'data: {"version":2}\n\n');
  const retry=once(events,'retry');
  const back=once(events,'connected');
  const ended=reader.read().then(item=>item.done,()=>true);
  connections[0].kill();
  await retry;
  assert.equal(await raw('/api/tasks',{},'POST'),503);
  assert.ok(await ended);
  await back;
  assert.equal(connections.length,2);
  assert.equal(await raw('/api/state'),200);
  assert.deepEqual(requests.map(r=>r.url),['/api/health','/api/events?role=assistant','/api/records','/api/health','/api/state']);
  const closed=once(client.local,'close');
  client.stop();
  await closed;
  assert.ok(connections.every(c=>c.killed));
  assert.equal(client.local.listening,false);
  await assert.rejects(raw('/api/state'),{code:'ECONNREFUSED'});
});

// Exercise the Obsidian state machine with a fake file system and independent IPC children.
function channelFixture(t,{registered=true,publicOnly=false,legacy=false,control=false,meeting=false}={}){
  const launches=[], notices=[], sent=[], pages=[], copied=[];
  const targetCode=meeting?'STL1-fixture':code;
  function spawn(bin,args,opts){
    const child=Object.assign(new EventEmitter(),{
      stderr:new PassThrough(),send(message,cb){sent.push(message);cb();},
      kill(){this.killed=true;},
      ready(port=51234){this.emit('message',{type:'connected',port});}
    });
    launches.push({bin,args,opts,child,entry:path.basename(args[0])});
    return child;
  }
  const profile=require('../server/cloud-profile.cjs');
  const mod={};
  const device='fixture-device';
  const fakeFS={
    lstatSync(file){
      if(!registered&&(file===device||file===device+'.pub'&&!publicOnly))return;
      return {isFile:()=>true,mode:0o700};
    }
  };
  const deps = new Map([
    ['node:fs',fakeFS],
    ['node:path',path],
    ['node:crypto',require('node:crypto')],
    ['node:child_process',{spawn}],
    ['./meeting-profile.cjs',{decode:value=>({code:value})}],
    ['./cloud-profile.cjs',{...profile,devicePath:()=>device,deviceCode(file){
      assert.ok(control,'只有主控台需要读取设备公钥');
      assert.equal(file,device+'.pub');
      return 'ST1-fixture';
    }}]
  ]);
  require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../server/cloud.cjs'),'utf8'),{
    module:mod,process:{platform:'win32',env:{}},setTimeout,clearTimeout,
    require(name){assert.ok(deps.has(name),'unexpected dependency '+name);return deps.get(name);}
  });
  const host={folder:'mock-plugin',control,prefs:{origin:'',cloudCode:targetCode},pages:()=>pages,partition:'new-partition',
    pending:{code:targetCode,partition:'new-partition',invitation:'example invitation'}};
  const channel=host.channel=mod.exports(host,{
    Notice:class {constructor(s){notices.push(s);}},setIcon(){},clipboard:{writeText:s=>copied.push(s)}
  },targetCode,legacy);
  t.after(()=>{
    channel.shutdown();
    for(const {child} of launches)child.stderr.destroy();
  });
  return {host,channel,launches,notices,sent,pages,copied,register(){registered=true;}};
}

function statusPage(){
  const buttons=new Map(),shown=[];
  const contentEl={
    empty(){buttons.clear();},createSpan(){return this;},createDiv(){return this;},
    createEl(tag,{text}){
      const el={};
      shown.push(text);
      if(tag==='button')buttons.set(text,el);
      if(tag==='p')this.note=text;
      return el;
    }
  };
  return {buttons,contentEl,web:null,generation:0,shown};
}

test('等待连接和机构故障时可手动检查更新，重复点击不会并发或重新启动连接',async t=>{
  const {channel,host,pages,launches,notices}=channelFixture(t);
  const first=statusPage(),second=statusPage(),checks=[];
  pages.push(first,second);
  const pending=Promise.withResolvers();
  host.check=manual=>{checks.push(manual);return pending.promise;};
  channel.begin();
  const update=first.buttons.get('软件更新');
  const checking=update.onclick();
  assert.equal(update.disabled,true);
  await update.onclick();
  await second.buttons.get('软件更新').onclick();
  assert.deepEqual(checks,[true]);
  assert.equal(channel.state,'connecting');
  assert.equal(launches.length,1);
  launches[0].child.emit('close',1);
  assert.equal(channel.state,'network');
  const retry=first.buttons.get('软件更新');
  await retry.onclick();
  assert.deepEqual(checks,[true]);
  pending.resolve();
  await checking;
  await update.onclick();
  assert.deepEqual(checks,[true]);
  host.check=async manual=>{checks.push(manual);throw Error('offline');};
  await retry.onclick();
  assert.deepEqual(checks,[true,true]);
  assert.equal(retry.disabled,false);
  assert.match(notices.at(-1),/检查更新/);
  assert.ok(first.buttons.has('更换机构')&&first.buttons.has('返回本机'));
  first.buttons.get('重新连接').onclick();
  assert.equal(launches.length,2);
  assert.equal(channel.state,'connecting');
});

test('主控台设备核准前也可检查更新，仍需管理员登记并通过验证',async t=>{
  const {host,channel,pages,launches,copied,register}=channelFixture(t,{registered:false,control:true});
  const page=statusPage(),checks=[];
  pages.push(page);
  host.check=async manual=>{checks.push(manual);};
  channel.begin();
  assert.ok(page.buttons.has('生成设备码'));
  await page.buttons.get('软件更新').onclick();
  assert.equal(launches.length,0);
  register();
  channel.start();
  launches[0].child.emit('message',{type:'error',reason:'register'});
  launches[0].child.emit('close',1);
  assert.equal(channel.state,'register');
  assert.equal(launches[0].entry,'cloud-transport.cjs');
  assert.equal(launches.length,1);
  assert.match(page.contentEl.note,/技术管理员.*密码或完整邀请.*已登记，重新连接/);
  await page.buttons.get('软件更新').onclick();
  assert.deepEqual(checks,[true,true]);
  assert.deepEqual(copied,[]);
  page.buttons.get('复制设备码').onclick();
  assert.deepEqual(copied,['ST1-fixture']);
  page.buttons.get('已登记，重新连接').onclick();
  assert.equal(host.prefs.origin,'');
  assert.equal(channel.state,'connecting');
  assert.equal(launches.length,2);
  launches[1].child.emit('message',{type:'error',reason:'mismatch'});
  launches[1].child.emit('close',1);
  assert.equal(channel.state,'mismatch');
  assert.equal(host.prefs.origin,'');
  assert.match(page.contentEl.note,/核对机构连接码/);
  assert.ok(page.buttons.has('软件更新'));
});

test('主控台登记和短暂断网保留会话，拒绝重连时换端口，退出后不接受陈旧回调', t=>{
  const {host,channel,launches,notices,sent,register}=channelFixture(t,{registered:false,control:true});
  channel.begin();
  assert.equal(channel.state,'create');
  assert.equal(launches.length,0);
  register();
  channel.start();
  channel.start();
  assert.equal(launches.length,1);
  assert.equal(launches[0].opts.shell,false);
  assert.ok(launches[0].args.every(a=>!a.includes(code)));
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{code,legacy:false}]);
  const {child}=launches[0];
  child.ready(0);
  assert.equal(host.prefs.origin,'');
  child.ready();
  assert.equal(host.partition,host.pending.partition);
  assert.equal(channel.state,'ready');
  assert.equal(host.prefs.origin,'http://127.0.0.1:51234');
  child.emit('message',{type:'reconnecting'});
  child.emit('message',{type:'reconnecting'});
  child.ready();
  assert.equal(host.partition,host.pending.partition);
  assert.equal(notices.length,0,'短时重连由工作台合并提示，不弹出两条通知');
  child.ready(51235);
  assert.equal(channel.state,'mismatch');
  assert.equal(host.prefs.origin,'');
  assert.equal(child.killed,true);
  channel.shutdown();
  child.ready();
  assert.equal(host.prefs.origin,'');
});

test('新教师、仅余公钥和缺少旧密钥的教师直接使用机构教师入口，验证后才打开待激活邀请',t=>{
  for(const opts of [{},{publicOnly:true},{legacy:true}]){
    const {channel,host,pages,launches,sent,copied}=channelFixture(t,{registered:false,...opts});
    const invitation=host.pending,page=statusPage(),loads=[];
    page.loadPage=()=>loads.push(host.prefs.origin);
    pages.push(page);
    channel.begin();
    channel.begin();
    channel.copy();
    channel.generate();
    assert.equal(launches.length,1);
    assert.equal(launches[0].entry,'teacher-transport.cjs');
    assert.equal(launches[0].opts.shell,false);
    assert.ok(!launches[0].args.some(s=>s.includes(code)));
    assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{code,legacy:!!opts.legacy}]);
    assert.equal(host.prefs.origin,'');
    assert.deepEqual(loads,[]);
    launches[0].child.ready();
    assert.deepEqual(loads,['http://127.0.0.1:51234']);
    assert.equal(host.pending,invitation);
    assert.equal(host.partition,invitation.partition);
    assert.equal(host.prefs.cloudCode,code);
    assert.deepEqual(copied,[]);
    assert.doesNotMatch(page.shown.join(' '),/登记|生成设备码|复制设备码|私发/);
  }
});

test('原教师设备被拒后只切换一次，丢弃旧回调，重试和软件更新不清除邀请',async t=>{
  for(const reason of ['register','device']){
    const {channel,host,launches,pages,sent,copied}=channelFixture(t,{legacy:true});
    const invitation=host.pending,page=statusPage(),checks=[];
    pages.push(page);
    host.check=async manual=>checks.push(manual);
    channel.begin();
    const old=launches[0].child;
    assert.equal(launches[0].entry,'cloud-transport.cjs');
    old.emit('message',{type:'error',reason});
    old.emit('close',1);
    assert.equal(launches.length,2);
    assert.equal(launches[1].entry,'teacher-transport.cjs');
    assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{code,legacy:true},{code,legacy:true}]);
    old.ready();
    assert.equal(host.prefs.origin,'');
    const next=launches[1].child;
    next.emit('message',{type:'error',reason:'register'});
    next.emit('close',1);
    assert.equal(launches.length,2);
    assert.equal(channel.state,'network');
    assert.equal(page.contentEl.note,'机构教师登录暂未开通或无法连接。请重试，或请管理员检查机构服务。无需发送设备码。');
    assert.doesNotMatch(page.shown.join(' '),/生成设备码|复制设备码|私发|登记设备/);
    assert.deepEqual(copied,[]);
    await page.buttons.get('软件更新').onclick();
    assert.deepEqual(checks,[true]);
    page.buttons.get('重新连接').onclick();
    assert.equal(launches[2].entry,'teacher-transport.cjs');
    page.loadPage=()=>{};
    launches[2].child.ready(51237);
    assert.equal(channel.state,'ready');
    assert.equal(host.prefs.origin,'http://127.0.0.1:51237');
    assert.equal(host.pending,invitation);
    assert.equal(host.partition,invitation.partition);
  }
});

test('教师端机构身份不符立即停止，迟到的设备拒绝和成功消息都不能切换入口',t=>{
  for(const registered of [true,false]){
    const {host,channel,launches}=channelFixture(t,{registered});
    channel.begin();
    const child=launches[0].child;
    child.emit('message',{type:'error',reason:'mismatch'});
    child.emit('message',{type:'error',reason:'register'});
    child.ready();
    child.emit('close',1);
    assert.equal(launches.length,1);
    assert.equal(child.killed,true);
    assert.equal(channel.state,'mismatch');
    assert.equal(host.prefs.origin,'');
  }
});

test('已授权的教师继续使用原通道，网络异常不自动改道，同网演示独立连接',t=>{
  for(const meeting of [false,true]){
    const {channel,host,launches}=channelFixture(t,{meeting,registered:!meeting});
    channel.begin();
    assert.equal(launches[0].entry,meeting?'meeting-transport.cjs':'cloud-transport.cjs');
    const child=launches[0].child;
    child.ready();
    child.emit('message',{type:'reconnecting'});
    child.ready();
    assert.equal(channel.state,'ready');
    assert.equal(host.prefs.origin,'http://127.0.0.1:51234');
    child.emit('message',{type:'error',reason:'network'});
    child.emit('close',1);
    assert.equal(launches.length,1);
    assert.equal(channel.state,'network');
  }
});

test('机构恢复时只唤醒本通道的失败页一次，不动其它标签或未保存的内容', t=>{
  const {channel,launches,pages}=channelFixture(t);
  channel.begin();
  const {child}=launches[0];
  child.ready();
  const resumed=[];
  const other={loadPage:assert.fail,resumeConnection:assert.fail};
  pages.push({...other,connectionFailed:channel,web:{draft:'keep'}},
    {...other,connectionFailed:{}},other,
    {...other,connectionFailed:channel,web:null,resumeConnection:c=>resumed.push(c)});
  child.ready();
  assert.equal(resumed.length,0);
  child.emit('message',{type:'reconnecting'});
  child.emit('message',{type:'reconnecting'});
  child.ready();
  child.ready();
  assert.deepEqual(resumed,[channel]);
  assert.equal(pages[0].web.draft,'keep');
  assert.equal(launches.length,1);
});

test('手动重建仅限当前无活动页的通道，新进程重新授权前不复用端口，不丢待投递邀请', t=>{
  const {host,channel,launches,pages,sent}=channelFixture(t,{legacy:true});
  const invitation=host.pending;
  channel.begin();
  assert.equal(channel.reconnect(),false);
  const old=launches[0].child;
  old.ready();
  host.channel={};
  assert.equal(channel.reconnect(),false);
  host.channel=channel;
  host.ended=true;
  assert.equal(channel.reconnect(),false);
  host.ended=false;
  pages.push({web:{}});
  assert.equal(channel.reconnect(),false);
  pages.pop();
  assert.equal(old.killed,undefined);
  assert.equal(host.prefs.origin,'http://127.0.0.1:51234');
  const loads=[];
  pages.push({...statusPage(),connectionFailed:channel,loadPage(){loads.push(host.prefs.origin);}});
  assert.equal(channel.reconnect(),true);
  assert.equal(channel.reconnect(),false);
  assert.equal(old.killed,true);
  assert.equal(launches.length,2);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{code,legacy:true},{code,legacy:true}]);
  const next=launches[1].child;
  old.ready(51235);
  old.emit('error',new Error('stale'));
  old.emit('close',1);
  next.ready(65536);
  assert.equal(channel.child,next);
  assert.equal(channel.state,'connecting');
  assert.equal(host.prefs.origin,'');
  assert.deepEqual(loads,[]);
  next.ready(51236);
  old.ready();
  assert.equal(channel.state,'ready');
  assert.equal(host.prefs.origin,'http://127.0.0.1:51236');
  assert.deepEqual(loads,['http://127.0.0.1:51236']);
  assert.equal(host.pending,invitation);
  assert.equal(host.partition,invitation.partition);
  assert.equal(host.prefs.cloudCode,code);
  next.ready(51237);
  assert.equal(channel.state,'mismatch');
  assert.equal(channel.reconnect(),false);
  assert.equal(host.prefs.origin,'');
});

test('两份独立工作台各自收发，关闭其中一份不影响另一份', {timeout:12000}, async t=>{
  const first=await bridge(t,stream=>reply(stream,{source:'first'}));
  const second=await bridge(t,stream=>reply(stream,{source:'second'}));
  assert.notEqual(first.origin,second.origin);
  const ask=async (b,role)=>{
    const r=await b.get('/api/state',{headers:{origin:b.origin,'x-role':role,cookie:'example='+role}});
    assert.equal(r.status,200);
    return (await r.json()).source;
  };
  assert.deepEqual(await Promise.all([ask(first,'lead'),ask(second,'assistant')]),['first','second']);
  assert.equal(first.requests.at(-1).headers.cookie,'example=lead');
  assert.equal(second.requests.at(-1).headers.cookie,'example=assistant');
  assert.equal(await first.raw('/api/state',{origin:second.origin}),403);
  first.client.stop();
  assert.equal(await ask(second,'assistant'),'second');
  assert.equal(second.connections.length,1);
});
