'use strict';
// Node 24. One SSH session, HTTP/2 on stdin/stdout, no arbitrary TCP destinations.
// The server serves only the application on its own loopback interface. Clients
// validate the public key delivered privately by their administrator.
const {decode,fromHost,devicePath}=require('./cloud-profile.cjs');
const http = require('node:http');
const h2 = require('node:http2');
const { Duplex } = require('node:stream');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');

const HOST = '127.0.0.1', PORT = 4317, ADDRESS = HOST + ':' + PORT;
const ORIGIN = 'http://' + ADDRESS;
const methods = new Set(['GET','HEAD','POST','PATCH','DELETE']);
const input = new Set(['accept','content-type','content-length','cookie','origin','sec-fetch-site',
  'sec-fetch-mode','x-role','idempotency-key','last-event-id','cache-control','if-none-match']);
const hop = new Set(['connection','keep-alive','upgrade','transfer-encoding','te','trailer',
  'proxy-connection','proxy-authenticate','proxy-authorization','http2-settings']);
const settings = {maxConcurrentStreams:96,maxHeaderListSize:16384};
const valid = (method, url) => methods.has(method) && typeof url === 'string' &&
  /^\/(?!\/)[\x21-\x7e]*$/.test(url) && url.length <= 8192 && !url.includes('\\') && !url.includes('#');
const keep = (headers, req) => Object.fromEntries(Object.entries(headers).filter(([k]) =>
  req ? input.has(k) : !k.startsWith(':') && !hop.has(k)));
const log = text => console.error(text);
function wire(readable,writable){
  const io=Duplex.from({readable,writable});
  io.on('error',()=>{}); // the session handles connection failure
  return io;
}
function upstream(stream, h) {
  let req, res;
  stream.on('error',()=>{});
  stream.on('close',()=>{ req?.destroy(); res?.destroy(); });
  function fail(status) {
    if (stream.closed || stream.destroyed) return;
    if (stream.headersSent) return stream.close(h2.constants.NGHTTP2_CANCEL);
    stream.respond({':status':status,'content-type':'application/json; charset=utf-8'});
    stream.end('{"error":"双提服务暂时无法连接"}');
  }
  const method=h[':method'], url=h[':path'];
  if (h[':authority']!==ADDRESS || h[':scheme']!=='http' || !valid(method,url)) {
    stream.resume(); return fail(400);
  }
  // No URL parsing, redirect following, proxy or destination supplied by the client.
  try {
    req=http.request({host:HOST,port:PORT,method,path:url,agent:false,
      headers:{...keep(h,true),host:ADDRESS}}, reply=>{
      res=reply;
      if(stream.closed || stream.destroyed) return res.destroy();
      res.on('error',()=>fail(502));
      res.on('aborted',()=>fail(502));
      try {
        stream.respond({':status':res.statusCode,...keep(res.headers,false)});
        if (method==='HEAD' || [204,304].includes(res.statusCode)) {
          res.resume(); if(!stream.writableEnded) stream.end();
        } else res.pipe(stream);
      } catch { res.destroy(); fail(502); }
    });
    req.on('error',()=>fail(502));
    req.setTimeout(100000,()=>req.destroy());
    stream.setTimeout(105000,()=>stream.close(h2.constants.NGHTTP2_CANCEL));
    stream.pipe(req);
  } catch { req?.destroy(); stream.resume(); fail(400); }
}
function serve(){
  if (process.env.SSH_ORIGINAL_COMMAND) throw Error('不接受远程命令。');
  const session=h2.performServerHandshake(wire(process.stdin,process.stdout),{settings});
  session.on('stream',upstream);
  // A forced command serves exactly one channel. EOF must close even an open SSE.
  const stop=()=>process.exit(0);
  for(const event of ['error','goaway','close']) session.once(event,stop);
  session.setTimeout(30*60*1000,stop);
  process.stdin.once('end',stop);
  process.stdin.once('error',stop);
  process.stdout.once('error',stop);
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}

function sshOptions(hostFile, key) {
  const profile=decode(fromHost(fs.readFileSync(hostFile,'utf8')));
  if(!fs.statSync(key,{throwIfNoEntry:false})?.isFile())
    throw Error('此电脑还未配置设备密钥，请联系管理员为这台电脑开通。');
  const known=hostFile.replaceAll('\\','/');
  if(/["%\r\n]|\$\{/.test(known)) throw Error('连接程序目录含特殊字符，请换一个简单路径。');
  const opts=['BatchMode=yes','IdentitiesOnly=yes','IdentityAgent=none','CertificateFile=none',
    'PreferredAuthentications=publickey','PasswordAuthentication=no','KbdInteractiveAuthentication=no',
    'StrictHostKeyChecking=yes','UpdateHostKeys=no','GlobalKnownHostsFile=none',
    'UserKnownHostsFile="'+known+'"','HostKeyAlgorithms=ssh-ed25519','ClearAllForwardings=yes',
    'PermitLocalCommand=no','ConnectionAttempts=1','ConnectTimeout=12','ServerAliveInterval=15',
    'ServerAliveCountMax=3','LogLevel=ERROR'];
  return ['-T','-a','-x','-F','none','-i',key,...opts.flatMap(o=>['-o',o]),'stlink@'+profile.host];
}
function startDevice(code,legacy){
  const profile=decode(code);
  const key=devicePath(code,legacy);
  const windows=process.env.SystemRoot||process.env.WINDIR||'';
  if(process.platform==='win32'&&!path.win32.isAbsolute(windows))throw Error('找不到系统目录，请检查 Windows 安装。');
  const exe=process.platform==='win32'
    ? path.join(windows,'System32','OpenSSH','ssh.exe'):'/usr/bin/ssh';
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'st-pin-'));
  const file=path.join(dir,'known_hosts');
  const clear=()=>{
    try{fs.unlinkSync(file);}catch{}
    try{fs.rmdirSync(dir);}catch{}
  };
  try {
    fs.writeFileSync(file,profile.line,{flag:'wx',mode:0o600});
    const args=sshOptions(file,key);
    const child=spawn(exe,args,{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
    child.once('close',clear);
    child.once('error',clear);
    return child;
  } catch(err) {clear();throw err;}
}
function unavailable(res,code=503) {
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.destroy();
  res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  res.end('{"error":"双提连接暂时中断，请稍后刷新。尚未确认的提交请核对后再试。"}');
}
function forward(session,req,res,code,loginBody){
  let s;
  const cancel=()=>{if(s && !s.closed && !s.destroyed)s.close(h2.constants.NGHTTP2_CANCEL);};
  try{
    const hasBody=!['HEAD','GET'].includes(req.method);
    s=session.request({...keep(req.headers,true),':authority':ADDRESS,':method':req.method,
      ':scheme':'http',':path':req.url},{endStream:!hasBody});
    s.on('error',()=>unavailable(res,502));
    s.on('aborted',()=>unavailable(res,502));
    s.on('close',()=>{ if(!res.writableEnded)unavailable(res,502); });
    s.setTimeout(110000,()=>{cancel();unavailable(res,504);});
    req.on('aborted',cancel);
    req.on('error',cancel);
    res.on('close',cancel);
    res.on('error',cancel);
    s.on('response',h=>{
      if(res.destroyed||res.writableEnded)return cancel();
      try{
        if(code&&req.method==='GET'&&req.url.split('?')[0]==='/api/config'){
          if(h[':status']!==200){cancel();return unavailable(res,502);}
          const parts=[];let length=0;
          s.on('data',chunk=>{
            if((length+=chunk.length)>32768){cancel();return unavailable(res,502);}
            parts.push(chunk);
          });
          s.on('end',()=>{
            try{
              const cfg=JSON.parse(Buffer.concat(parts).toString('utf8'));
              if(cfg.app!=='shuangti'||cfg.demo!==false||!Array.isArray(cfg.accounts)||cfg.accounts.length!==0)return unavailable(res,502);
              res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
                'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff'});
              res.end(JSON.stringify({...cfg,cloudCode:code}));
            }catch{unavailable(res,502);}
          });
          return;
        }
        res.writeHead(h[':status'],keep(h,false));
        res.flushHeaders();
        s.pipe(res);
      }catch{cancel();unavailable(res,502);}
    });
    if(loginBody)require('./login-ticket.cjs').writeLogin(req,s,loginBody);
    else if(hasBody)req.pipe(s);else req.resume();
  }catch{cancel();unavailable(res,502);}
}
function check(session,ok,fail){
  const probe=session.request({':method':'GET',':path':'/api/health'});
  let data='',status;
  probe.on('response',headers=>{status=headers[':status'];});
  probe.on('data',chunk=>{data+=chunk;if(data.length>2048)fail();});
  probe.on('error',fail);
  probe.on('end',()=>{
    try{
      const obj=JSON.parse(data);
      if(status===200&&obj.app==='shuangti'&&obj.demo===false)return ok();
    }catch{}
    fail();
  });
  probe.end();
}
// Arguments are private test seams. The CLI never accepts a target, a command, or a port.
function connect(start,port=0,notice=log,code='',inbox=null) {
  if(code)decode(code);
  const assets=code?require('./index.cjs').desktopResource:null;
  let child,session,ready=false,stopped=false,retry,deadline,fatal='',attempt=0;
  let origin;
  const local=http.createServer({headersTimeout:15000,requestTimeout:110000},(req,res)=>{
    const h=req.headers;
    if(!valid(req.method,req.url)||h.host!==HOST+':'+port || (h.origin&&h.origin!==origin) ||
      (h['sec-fetch-site']&&!['none','same-origin'].includes(h['sec-fetch-site']))){
      req.resume();return unavailable(res,403);
    }
    if(assets&&new URL(req.url,ORIGIN).pathname!==req.url.split('?')[0]){
      req.resume();return unavailable(res,403);
    }
    if(assets&&!req.url.startsWith('/api/'))return assets(req,res);
    if(!ready||session?.closed||session?.destroyed){req.resume();return unavailable(res);}
    // The exact local Origin was validated above. Preserve same-origin checks at the fixed upstream port.
    let loginBody;
    if('x-st-login' in h){
      loginBody=inbox?.consume(req,origin);
      if(!loginBody){req.resume();return unavailable(res,403);}
      res.once('close',()=>loginBody.fill(0));
    }
    if(h.origin) h.origin=ORIGIN;
    forward(session,req,res,code,loginBody);
  });
  for(const name of ['connect','upgrade','clientError'])local.on(name,(_e,socket)=>socket.destroy());
  function drop(){
    ready=false;clearTimeout(deadline);session?.destroy();
    child?.stdin.destroy();child?.stdout.destroy();child?.kill();
  }
  function stop(){
    if(stopped)return;
    stopped=true; clearTimeout(retry);inbox?.close();drop();local.close();local.closeAllConnections();
  }
  function stopError(msg){if(stopped)return;notice(msg);process.exitCode=1;stop();}
  function run(){
    if(stopped)return;
    let current;
    try {current=start();}catch(err){return stopError(err.message);}
    child=current;
    current.once('error',()=>stopError('无法启动系统 OpenSSH，请先安装 OpenSSH 客户端。'));
    current.stderr.setEncoding('utf8');
    current.stderr.on('data',msg=>{
      if(/host key verification failed|host identification has changed|no matching host key|strict checking/i.test(msg))
        fatal='服务器身份校验失败，已停止连接。请向管理员重新确认机构连接码。';
      else if(/permission denied|bad permissions|load key|invalid format|identity file/i.test(msg))
        fatal='此电脑的设备密钥未通过验证，请管理员核实授权和密钥权限。';
    });
    current.once('close',()=>{
      if(current!==child)return;
      child=null;clearTimeout(deadline);ready=false;session?.destroy();session=null;
      if(stopped)return;
      if(fatal)return stopError(fatal);
      const ms=Math.min(30000,1000*2**Math.min(attempt++,5));
      notice('双提连接中断，'+ms/1000+' 秒后重连。请保持此窗口打开。');
      retry=setTimeout(run,ms);
    });
    const failed=()=>{if(child===current)drop();};
    current.stdout.once('end',failed);
    deadline=setTimeout(failed,22000);
    session=h2.connect(ORIGIN,{settings:{...settings,enablePush:false},
      createConnection:()=>wire(current.stdout,current.stdin)});
    for(const name of ['goaway','error','close'])session.once(name,failed);
    session.once('remoteSettings',()=>{
      if(child!==current||stopped)return;
      try{check(session,()=>{
        if(child!==current||stopped||session?.destroyed)return;
        ready=true;attempt=0;clearTimeout(deadline);
        notice('双提已连接。请保持本窗口打开，按 Ctrl+C 断开。\n教师端 '+origin+'/\n主控台 '+origin+'/admin/');
      },failed);}catch{failed();}
    });
  }
  local.once('error',e=>stopError(e.code==='EADDRINUSE'?'本机 4317 端口已在使用，请检查是否重复打开。':'无法打开本机双提端口。'));
  local.listen(port,HOST,()=>{port=local.address().port;origin='http://'+HOST+':'+port;run();});
  return {stop,local};
}

if(require.main===module){
  if(process.argv.length===3&&process.argv[2]==='serve')serve();
  else if(process.send&&process.connected&&process.argv.length===2){
    let client;
    const stop=()=>{client?.stop();if(process.connected)process.disconnect();};
    for(const sig of ['SIGINT','SIGTERM','SIGHUP','SIGBREAK'])process.once(sig,stop);
    process.once('disconnect',stop);
    const send=obj=>{if(process.connected)process.send(obj,err=>{if(err)stop();});};
    process.once('message',msg=>{
      try{
        const {code}=decode(msg?.code);
        client=connect(()=>startDevice(code,msg.legacy===true),0,line=>{
          if(line.startsWith('双提已连接。'))send({type:'connected',port:client.local.address().port});
          else if(line.includes('后重连'))send({type:'reconnecting'});
          else send({type:'error',reason:line.includes('设备密钥')?'register':
            line.includes('身份校验')?'mismatch':line.includes('OpenSSH')?'runtime':'network'});
        },code,msg.teacher===true?require('./login-ticket.cjs').ticketInbox(code,process):null);
        client.local.once('close',stop);
      }catch{send({type:'error',reason:'mismatch'});stop();}
    });
  } else process.exitCode=1;
}
module.exports={connect,serve,startDevice,sshOptions};
