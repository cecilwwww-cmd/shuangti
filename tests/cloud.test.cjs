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
const { decode, encode, fromHost, deviceCode, devicePath, destination } = require('../server/cloud-profile.cjs');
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
  assert.equal(destination('http://127.0.0.1:4317/').origin,'http://127.0.0.1:4317');
  const accountURL = new URL('https://example.org/');
  accountURL.username='example';
  for (const value of ['官网下载：https://example.org/download/',message+'\n'+message,
    message+'\n机构地址：https://example.org',message.replace('机构连接码','机构地址'),
    message.replace('机构连接码：'+code,'机构地址：http://127.0.0.1:4317'),
    'http://example.org','https://example.org/path','https://example.org?next=1','file:example',
    accountURL.href,'\0'+code,' '.repeat(4097)]) assert.throws(()=>destination(value));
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

// Exercise the Obsidian state machine with a fake file system and IPC child.
// The invitation must survive device registration without being sent to SSH.
test('新电脑登记和短暂断网保留邀请会话，拒绝重连时换端口，退出后不接受陈旧回调', () => {
  const launches=[], notices=[], sent=[];
  const child=Object.assign(new EventEmitter(),{
    stderr:new PassThrough(),send(message,cb){sent.push(message);cb();},
    kill(){this.killed=true;}
  });
  const profile=require('../server/cloud-profile.cjs');
  const mod={};
  const device='fixture-device';
  let registered=false;
  const fakeFS={
    lstatSync(file){
      if (!registered && (file===device||file===device+'.pub')) return;
      return {isFile:()=>true,mode:0o700};
    }
  };
  const deps = new Map([
    ['node:fs',fakeFS],
    ['node:path',path],
    ['node:crypto',require('node:crypto')],
    ['node:child_process',{spawn(bin,args,opts){launches.push({bin,args,opts});return child;}}],
    ['./cloud-profile.cjs',{...profile,devicePath:()=>device}]
  ]);
  require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../server/cloud.cjs'),'utf8'),{
    module:mod,process:{platform:'win32',env:{}},setTimeout,clearTimeout,
    require(name){assert.ok(deps.has(name),'unexpected dependency '+name);return deps.get(name);}
  });
  const host={folder:'mock-plugin',prefs:{origin:''},pages:()=>[],partition:'new-partition',
    pending:{code,partition:'new-partition',invitation:'example invitation'}};
  const channel=mod.exports(host,{Notice:class {constructor(s){notices.push(s);}}},code);
  try {
    channel.begin();
    assert.equal(channel.state,'create');
    assert.equal(launches.length,0);
    registered=true;
    channel.start();
    channel.start();
    assert.equal(launches.length,1);
    assert.equal(launches[0].opts.shell,false);
    assert.ok(launches[0].args.every(a=>!a.includes(code)));
    assert.deepEqual(JSON.parse(JSON.stringify(sent)),[{code,legacy:false}]);
    const ready=(port=51234)=>child.emit('message',{type:'connected',port});
    ready(0);
    assert.equal(host.prefs.origin,'');
    ready();
    assert.equal(host.partition,host.pending.partition);
    assert.equal(channel.state,'ready');
    assert.equal(host.prefs.origin,'http://127.0.0.1:51234');
    child.emit('message',{type:'reconnecting'});
    child.emit('message',{type:'reconnecting'});
    ready();
    assert.equal(host.partition,host.pending.partition);
    assert.equal(notices.length,2);
    ready(51235);
    assert.equal(channel.state,'mismatch');
    assert.equal(host.prefs.origin,'');
    assert.equal(child.killed,true);
  } finally {
    channel.shutdown();
    child.emit('message',{type:'connected',port:51234});
    child.stderr.destroy();
  }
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
