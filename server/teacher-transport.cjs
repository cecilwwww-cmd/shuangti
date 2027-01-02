'use strict';
// The teacher desktop serves its installed UI. Only API requests cross the
// institution channel. A STC1 invitation authenticates the service, not a user.
const http=require('node:http');
const https=require('node:https');
const tls=require('node:tls');
const {setTimeout:pause}=require('node:timers/promises');
const {X509Certificate,createHash}=require('node:crypto');
const profiles=require('./cloud-profile.cjs');
const {desktopResource}=require('./index.cjs');
const localHost='127.0.0.1', protocol='shuangti-teacher/1';
const roles=['assistant','lead','leader'];
const inbound=new Set(['accept','content-type','content-length','sec-fetch-site','sec-fetch-mode',
  'idempotency-key','last-event-id','cache-control','if-none-match']);
const outbound=new Set(['content-type','content-length','etag','content-disposition']);
const keep=(headers,keys)=>Object.fromEntries(Object.entries(headers).filter(([k])=>keys.has(k)));
const safe={'x-content-type-options':'nosniff','cache-control':'private, no-store',
  'cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'none'; sandbox"};
const json={...safe,'content-type':'application/json; charset=utf-8'};
const failure=reason=>Object.assign(Error('机构连接未完成'),{reason});
const reason=e=>['mismatch','runtime'].includes(e?.reason)?e.reason:'network';
function fail(res,status=503) {
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.destroy();
  res.writeHead(status,json);
  res.end(JSON.stringify({error:status===403?'请从当前教师工作台访问。':
    '机构连接暂时中断。请保留本页，恢复后核对最后一次保存。'}));
}
function interrupted(req,res,path) {
  req.resume();
  // A 503 JSON response would permanently stop a reconnecting EventSource.
  // A complete event stream with no data lets it reconnect to the same port.
  if(req.method!=='GET'||path!=='/api/events')return fail(res);
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.end();
  res.writeHead(200,{...safe,'content-type':'text/event-stream; charset=utf-8'});
  res.end('retry: 3000\n\n');
}

// A fresh agent belongs to exactly one verified discovery result. Do not return
// a pending TLSSocket to HTTP: only the async callback releases a checked socket.
function channel(profile,target) {
  const {host,port,cert}=target||{};
  if(host!==profile.host||!Number.isInteger(port)||port<1||port>65535||
    !(cert instanceof X509Certificate)||cert.checkIP(host)!==host)throw failure('mismatch');
  const authority=port===443?host:host+':'+port;
  // The 2.1.3 gateway closes idle connections after 12s. Retire pooled reads
  // earlier. Writes, long-lived streams and probes never borrow an idle socket.
  const agent=new https.Agent({keepAlive:true,maxSockets:16,maxFreeSockets:4,maxCachedSessions:0,timeout:8000});
  const direct=new https.Agent({keepAlive:false,maxCachedSessions:0});
  const pending=new Set(),routes=new Set();
  let closed=false;
  direct.createConnection=agent.createConnection=(_options,done)=>{
    if(closed){done(failure('network'));return;}
    const socket=tls.connect({host,port,family:4,ca:cert.toString(),rejectUnauthorized:true,
      minVersion:'TLSv1.3',maxVersion:'TLSv1.3',ALPNProtocols:[protocol],
      checkServerIdentity:(_name,leaf)=>tls.checkServerIdentity(host,leaf)||
        (leaf.raw?.equals(cert.raw)?undefined:failure('mismatch'))});
    pending.add(socket);
    const timer=setTimeout(()=>socket.destroy(failure('network')),12000);
    const gone=()=>finish(failure('network'));
    function finish(err) {
      if(!pending.delete(socket))return;
      clearTimeout(timer);
      socket.off('error',finish);
      socket.off('close',gone);
      if(err){
        socket.destroy();
        const network=err.reason==='network'||/^(?:EHOST|ENET|ECONN|ETIMEDOUT|EPIPE)/.test(err.code||'');
        done(failure(network?'network':'mismatch'));
      }else done(null,socket);
    }
    socket.once('error',finish);
    socket.once('close',gone);
    socket.once('secureConnect',()=>{
      if(closed)return finish(failure('network'));
      if(!socket.authorized||socket.remoteAddress!==host||socket.getProtocol()!=='TLSv1.3'||
        socket.alpnProtocol!==protocol||!socket.getPeerCertificate().raw?.equals(cert.raw))return finish(failure('mismatch'));
      finish();
    });
  };
  function request(attrs,cb,fresh=false) {
    if(closed)throw failure('network');
    const route=https.request({...attrs,host,port,agent:fresh?direct:agent,
      headers:{...attrs.headers,host:authority}},cb);
    routes.add(route);
    route.once('close',()=>routes.delete(route));
    return route;
  }
  function close() {
    if(closed)return;
    closed=true;
    for(const req of routes)req.destroy();
    for(const socket of pending)socket.destroy(failure('network'));
    agent.destroy();
    direct.destroy();
  }
  return {request,close,origin:'https://'+authority,checking:false,activity:0};
}

function readJSON(reply,limit) {
  return new Promise((resolve,reject)=>{
    let size=0;
    const parts=[];
    reply.on('error',reject);
    reply.on('data',chunk=>{
      if((size+=chunk.length)>limit){reject(failure('mismatch'));reply.destroy();return;}
      parts.push(chunk);
    });
    reply.on('end',()=>{
      try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}
      catch{reject(failure('mismatch'));}
    });
  });
}
function probe(peer,signal) {
  return new Promise((resolve,reject)=>{
    const route=peer.request({method:'GET',path:'/api/health',signal},reply=>{
      if(reply.statusCode!==200){
        reject(failure(reply.statusCode>=500?'network':'mismatch'));reply.destroy();return;
      }
      readJSON(reply,2048).then(data=>{
        if(data?.app!=='shuangti'||data.demo!==false)return reject(failure('mismatch'));
        resolve();
      },reject);
    },true);
    route.once('error',reject);
    route.end();
  });
}

// Keep only the gateway's teacher cookies issued to this session. The secure
// attribute is removed exclusively on the final hop to the loopback HTTP UI.
const cookiePattern=/^(st-teacher-[\w-]{16}-(assistant|lead|leader))=([\w-]{43}|)$/;
const digest=pair=>createHash('sha256').update(pair).digest('hex');
function cookiesForUI(lines,issued,role) {
  const result=[];
  for(const line of lines||[]){
    const [pair,...parts]=line.split(';').map(x=>x.trim());
    const match=cookiePattern.exec(pair);
    if(!match||role&&match[2]!==role)continue;
    const [,name,tag,value]=match;
    const attrs=new Set(parts.map(x=>x.toLowerCase()));
    if(parts.length!==5||!['path=/','httponly','secure','samesite=strict','max-age='+(value?'43200':'0')]
      .every(a=>attrs.has(a)))continue;
    // A different local port can have a same-named cookie for another account.
    if(value)issued.set(tag,{name,digest:digest(pair)});
    else if(issued.get(tag)?.name===name)issued.delete(tag);
    result.push([pair,...parts.filter(x=>x.toLowerCase()!=='secure')].join('; '));
  }
  return result;
}
function requestHeaders(h,peer,role,issued) {
  const headers=keep(h,inbound);
  if(h.origin)headers.origin=peer.origin;
  if(role)headers['x-role']=role;
  const current=issued.get(role);
  if(current&&h.cookie){
    const pairs=h.cookie.split(';').map(s=>s.trim()).filter(pair=>pair.startsWith(current.name+'='));
    if(pairs.length===1&&digest(pairs[0])===current.digest)headers.cookie=pairs[0];
  }
  return headers;
}

function session(code,notice=()=>{},inbox=null) {
  let profile;
  try{profile=profiles.decode(code);}catch{throw failure('mismatch');}
  const issued=new Map(),lifetime=new AbortController();
  let local,origin,peer,opening,retry,started,attempt=0,stopped=false;
  function stop() {
    if(stopped)return;
    stopped=true;
    clearTimeout(retry);
    lifetime.abort();
    issued.clear();inbox?.close();
    opening?.close();peer?.close();
    if(local){local.close();local.closeAllConnections();}
  }
  function fatal(e) {
    if(stopped)return;
    stop();
    notice({type:'error',reason:reason(e)});
  }
  async function establish() {
    const signal=AbortSignal.any([lifetime.signal,AbortSignal.timeout(24000)]);
    const target=await require('./teacher-trust.cjs').discover(code,{signal});
    if(signal.aborted)throw failure('network');
    opening=channel(profile,target);
    try{
      await probe(opening,signal);
      if(signal.aborted)throw failure('network');
      peer=opening;
      attempt=0;
    }catch(e){opening.close();throw e;}
    finally{opening=null;}
  }
  function schedule() {
    if(stopped)return;
    retry=setTimeout(async()=>{
      try{
        await establish();
        if(!stopped)notice({type:'connected',port:local.address().port});
      }catch(e){if(reason(e)==='network')schedule();else fatal(e);}
    },Math.min(30000,1000*2**Math.min(attempt++,5)));
  }
  async function checkLink(current) {
    if(stopped||peer!==current||current.checking)return;
    // Coalesce a burst of network errors. A successful request or SSE heartbeat
    // after a failed call makes its pending network diagnosis obsolete.
    current.checking=true;
    const activity=current.activity;
    try{
      for(let i=0;i<2;i++){
        if(i)await pause(350,undefined,{signal:lifetime.signal}).catch(()=>{});
        if(stopped||peer!==current||activity!==current.activity)return;
        try{
          await probe(current,AbortSignal.any([lifetime.signal,AbortSignal.timeout(5000)]));
          return;
        }catch(e){
          if(stopped||peer!==current)return;
          if(reason(e)!=='network')return fatal(e);
        }
      }
    }finally{current.checking=false;}
    if(stopped||peer!==current||activity!==current.activity)return;
    peer=null;
    current.close();
    notice({type:'reconnecting'});
    schedule(); // Only redo discovery and health. Never replay a teacher's submission.
  }
  function forward(req,res,u,role,current,loginBody) {
    let route,canceled=false;
    const stream=u.pathname==='/api/events'&&req.method==='GET';
    const read=!stream&&['GET','HEAD'].includes(req.method)&&
      !req.headers['transfer-encoding']&&Number(req.headers['content-length']||0)===0;
    const headers=requestHeaders(req.headers,current,role,issued);
    const cancel=()=>{canceled=true;route?.destroy();};
    req.on('aborted',cancel);
    req.on('error',cancel);
    res.on('error',cancel);
    res.on('close',()=>{if(!res.writableEnded)cancel();});
    const startRequest=retried=>{
      try{send(retried);}catch{cancel();req.resume();fail(res,502);}
    };
    function send(retried) {
      let answered=false;
      const fault=e=>{
        if(canceled||route!==attempt||res.writableEnded||res.destroyed)return;
        const live=!stopped&&peer===current;
        if(live&&reason(e)!=='network')return fatal(e);
        // Only bodyless reads before the first response byte can be repeated.
        // A late callback from the old socket cannot cancel the new attempt.
        if(live&&read&&!answered&&!retried&&!res.headersSent)return startRequest(true);
        canceled=true;
        interrupted(req,res,u.pathname);
        // EventSource owns its own retry. Its socket failing is not an outage.
        if(live&&!stream)void checkLink(current);
      };
      const attempt=route=current.request({method:req.method,path:req.url,headers},reply=>{
        answered=true;
        reply.on('error',fault);
        if(canceled||route!==attempt||res.destroyed||res.writableEnded)return reply.destroy();
        const status=reply.statusCode;
        if(stream&&(status===408||status===429||status>=500)){
          cancel();return interrupted(req,res,u.pathname);
        }
        if(status<500)current.activity++;
        if(status>=300&&status<400){cancel();return fail(res,502);}
        if(u.pathname==='/api/config'){
          if(status!==200){cancel();return fail(res,502);}
          readJSON(reply,32768).then(cfg=>{
            if(canceled||res.destroyed)return;
            if(cfg?.app!=='shuangti'||cfg.demo!==false||!Array.isArray(cfg.accounts)||cfg.accounts.length||
              !Array.isArray(cfg.roles)||!roles.every(r=>cfg.roles.includes(r)))return fail(res,502);
            res.writeHead(200,json);
            res.end(JSON.stringify({app:'shuangti',demo:false,accounts:[],roles,
              cloudCode:code,aiEnabled:cfg.aiEnabled===true}));
          }).catch(()=>fail(res,502));
          return;
        }
        try{
          const out=keep(reply.headers,outbound);
          if(req.method==='POST'&&/^\/api\/(?:login|activate|password|logout)$/.test(u.pathname)){
            const cookies=cookiesForUI(reply.headers['set-cookie'],issued,role);
            if(cookies.length)out['set-cookie']=cookies;
          }
          res.writeHead(status,{...out,...safe});
          res.flushHeaders(); // SSE must reach the UI before the next heartbeat.
          if(stream)reply.on('data',()=>{current.activity++;});
          reply.pipe(res);
        }catch{cancel();fail(res,502);}
      },retried||!read);
      // The service sends heartbeats every 20s. A stalled stream should be
      // renewed independently, without interrupting uploads or other tabs.
      attempt.setTimeout(stream?65000:105000,()=>attempt.destroy(failure('network')));
      attempt.on('error',fault);
      attempt.once('socket',()=>{
        if(canceled||route!==attempt)return;
        if(read){req.resume();attempt.end();}
        else if(loginBody)require('./login-ticket.cjs').writeLogin(req,attempt,loginBody);
        else req.pipe(attempt);
      });
    }
    startRequest(false);
  }
  function handle(req,res) {
    const h=req.headers,path=req.url;
    const deny=()=>{req.resume();fail(res,403);};
    if(!origin||h.host!==localHost+':'+req.socket.localPort||h.origin&&h.origin!==origin||
      h['sec-fetch-site']&&!['same-origin','none'].includes(h['sec-fetch-site'])||
      !['GET','HEAD','POST','PATCH','DELETE'].includes(req.method)||
      !/^\/(?!\/)[\x21-\x7e]*$/.test(path)||path.length>8192||/[\\#]/.test(path))return deny();
    const u=new URL(path,origin);
    if(u.origin!==origin||u.pathname!==path.split('?')[0])return deny();
    if(!u.pathname.startsWith('/api/')){
      let name;
      try{name=decodeURIComponent(u.pathname);}catch{return deny();}
      if(name.startsWith('/admin')&&name!=='/admin/admin.js')return deny();
      return desktopResource(req,res);
    }
    if(!/^\/api\/[\w/-]+$/.test(u.pathname)||/^\/api\/(?:admin|backups|users|classes|terms)/.test(u.pathname)||
      u.pathname.startsWith('/api/students')&&u.pathname!=='/api/students/transfer')return deny();
    const tags=u.searchParams.getAll('role'),header=h['x-role'],role=header||tags[0];
    if(tags.length>1||tags.length&&!roles.includes(tags[0])||header&&tags.length&&tags[0]!==header||
      role&&!roles.includes(role))return deny();
    const basic=['/api/config','/api/health'].includes(u.pathname);
    const entry=['/api/login','/api/activate'].includes(u.pathname);
    if(basic?req.method!=='GET':entry?req.method!=='POST':!role)return deny();
    if(!peer)return interrupted(req,res,u.pathname);
    let loginBody;
    if('x-st-login' in h){
      loginBody=inbox?.consume(req,origin);
      if(!loginBody)return deny();
      res.once('close',()=>loginBody.fill(0));
    }
    forward(req,res,u,basic?undefined:role,peer,loginBody);
  }
  async function start() {
    try{
      await establish();
      if(stopped)throw failure('network');
      return await new Promise((resolve,reject)=>{
        local=http.createServer({headersTimeout:15000,requestTimeout:110000},handle);
        for(const name of ['connect','upgrade','clientError'])local.on(name,(_e,socket)=>socket.destroy());
        local.on('error',()=>origin?fatal(failure('runtime')):reject(failure('runtime')));
        local.once('close',()=>{if(!origin)reject(failure('network'));});
        local.listen({port:0,host:localHost,signal:lifetime.signal},()=>{
          if(stopped)return reject(failure('network'));
          const port=local.address().port;
          origin='http://'+localHost+':'+port;
          resolve(port);
        });
      });
    }catch(e){
      stop();
      throw failure(e.code==='MODULE_NOT_FOUND'?'runtime':reason(e));
    }
  }
  return {begin(){return started??=start();},stop,get local(){return local;},get origin(){return origin;}};
}

if(require.main===module){
  if(!process.send||!process.connected||process.argv.length!==2)process.exitCode=1;
  else{
    let link,closed=false;
    const stop=()=>{
      if(closed)return;
      closed=true;
      link?.stop();
      if(process.connected)process.disconnect();
    };
    const send=info=>{
      if(closed||!process.connected)return stop();
      process.send(info,e=>{if(e||info.type==='error')stop();});
    };
    process.once('disconnect',stop);
    for(const sig of ['SIGTERM','SIGINT','SIGHUP','SIGBREAK'])process.once(sig,stop);
    process.once('message',async input=>{
      try{
        link=session(input?.code,send,require('./login-ticket.cjs').ticketInbox(input?.code,process));
        const port=await link.begin();
        send({type:'connected',port});
      }catch(e){send({type:'error',reason:reason(e)});}
    });
  }
}
module.exports={session};
