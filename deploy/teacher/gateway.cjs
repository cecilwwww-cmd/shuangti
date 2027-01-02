'use strict';
// The TLS listener supplies the transport. The only upstream is the existing
// loopback service. Its session cookies never appear on this listener.
const http=require('node:http');
const {randomBytes}=require('node:crypto');
const {Transform}=require('node:stream');
const roles=['assistant','lead','leader'];
const names=new Set(roles);
const lifetime=12*60*60, windowMs=300000, capacity=4096;
const safe={
  'cache-control':'private, no-store, no-transform','x-content-type-options':'nosniff',
  'cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'none'; sandbox",
  'referrer-policy':'no-referrer'
};
function reply(res,status,value){
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.destroy();
  res.writeHead(status,{...safe,'content-type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}
function requireThat(ok,status=403){
  if(!ok)throw Object.assign(Error('teacher gateway'),{status});
}
function route(method,path){
  if(method==='GET'){
    if(path==='/api/config'||path==='/api/health')return 'public';
    if(path==='/api/events')return 'events';
    if(/^\/api\/files\/[\w-]{1,60}$/.test(path))return 'file';
    if(path==='/api/state'||/^\/api\/records\/[\w-]{1,60}\/history$/.test(path))return 'data';
  }
  if(method==='POST'){
    if(path==='/api/login'||path==='/api/activate')return 'entry';
    if(path==='/api/logout'||path==='/api/password')return 'account';
    if(/^\/api\/(?:students\/transfer|records|todos|tasks|messages|links|analyze)$/.test(path))return 'data';
  }
  if(method==='PATCH'&&/^\/api\/(?:records|todos|tasks|messages|links)\/[\w-]{1,60}$/.test(path))return 'data';
  if(method==='DELETE'&&/^\/api\/todos\/[\w-]{1,60}$/.test(path))return 'data';
  return '';
}
function inspect(req){
  const {url,headers:h,method}=req;
  requireThat(h.host&&(!h.origin||h.origin==='https://'+h.host)&&
    (!h['sec-fetch-site']||['same-origin','none'].includes(h['sec-fetch-site']))&&
    !h.authorization&&!h['content-encoding']);
  // Accept only the literal request targets used by the teacher UI. There is
  // no separate decoded routing path or second set of query parameters.
  requireThat(url.length<=1024&&/^\/api\/[\w/-]+(?:\?[\w-]+=[\w-]+(?:&[\w-]+=[\w-]+)*)?$/.test(url));
  const [path,search]=url.split('?'),kind=route(method,path);
  requireThat(kind);
  const query=new URLSearchParams(search);
  const allowed=kind==='events'||kind==='file'?['role']:
    path==='/api/state'?['termId','knownUser','knownVersion']:method==='DELETE'?['termId']:[];
  for(const [k,v] of query){
    requireThat(allowed.includes(k)&&query.getAll(k).length===1&&v.length<=60);
    if(k==='knownVersion')requireThat(/^\d+$/.test(v));
  }
  const header=h['x-role'],param=query.get('role'),role=header||param;
  requireThat((!header||names.has(header))&&(!param||names.has(param))&&(!header||!param||header===param));
  if(kind!=='public'&&kind!=='entry')requireThat(names.has(role),401);
  if(path==='/api/students/transfer')requireThat(role==='leader');
  if(path==='/api/tasks')requireThat(role!=='assistant');
  if(method!=='GET'&&/^\/api\/(?:records(?:\/|$)|analyze$)/.test(path))requireThat(role!=='lead');
  const body=method==='POST'||method==='PATCH';
  const bytes=Number(h['content-length']||0);
  const limit=kind==='entry'||kind==='account'?16384:path==='/api/records'?15*1024*1024:2*1024*1024;
  requireThat(Number.isSafeInteger(bytes)&&bytes>=0&&bytes<=limit,413);
  if(body)requireThat(/^application\/json(?:\s*;|$)/i.test(h['content-type']||''),415);
  else requireThat(bytes===0&&!h['transfer-encoding']);
  return {path,kind,role,body,limit};
}
async function smallJSON(stream,fromClient){
  const parts=[];
  let total=0;
  for await(const chunk of stream.iterator({destroyOnReturn:!fromClient})){
    total+=chunk.length;
    requireThat(total<=(fromClient?16384:32768),fromClient?413:502);
    parts.push(chunk);
  }
  let value;
  try{value=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{}
  requireThat(value&&typeof value==='object'&&!Array.isArray(value),fromClient?400:502);
  return value;
}
function cookieFor(response,role){
  const rows=response.headers['set-cookie'];
  requireThat(rows?.length===1,502);
  const pair=rows[0].split(';')[0];
  const match=/^shuangti-[\w-]{20}-(assistant|leader|lead)=[\w-]{43}$/.exec(pair);
  requireThat(match?.[1]===role,502);
  return pair;
}

function createGateway({origin}){
  const dest=new URL(origin);
  requireThat(dest.protocol==='http:'&&dest.hostname==='127.0.0.1'&&Number(dest.port)>0&&
    (origin===dest.origin||origin===dest.origin+'/'));
  const sessions=new Map(),attempts=[];
  const prefix='st-teacher-'+randomBytes(12).toString('base64url')+'-';
  let aiEnabled=false,pending=0;
  function clear(session){
    if(!session||!sessions.delete(session.token))return;
    clearTimeout(session.timer);
    session.cookie='';
    for(const stream of session.events)stream.end();
    session.events.clear();
  }
  // The timer closes over session metadata only, never a request or password.
  function remember(role,cookie,username,userId){
    requireThat(sessions.size<capacity,429);
    const token=randomBytes(32).toString('base64url');
    const fresh={token,role,cookie,username,userId,events:new Set(),until:Date.now()+lifetime*1000};
    fresh.timer=setTimeout(()=>clear(fresh),lifetime*1000);
    fresh.timer.unref();
    sessions.set(token,fresh);
    return token;
  }
  function find(cookies,role){
    const pairs=(cookies||'').split(';').map(x=>x.trim());
    requireThat(!pairs.some(x=>/^(?:__Host-)?shuangti-|^[^=]*-admin=/i.test(x)));
    const key=prefix+role+'=';
    const matches=pairs.filter(x=>x.startsWith(key));
    requireThat(matches.length<=1);
    const session=matches.length?sessions.get(matches[0].slice(key.length)):null;
    if(session&&session.until<=Date.now())clear(session);
    else if(session?.role===role)return session;
    return null;
  }
  function issue(res,role,token=''){
    res.setHeader('set-cookie',prefix+role+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+(token?lifetime:0));
  }
  function throttle(username){
    const now=Date.now();
    // All SSH and TLS requests share 2.1.0's loopback address bucket. Leave
    // headroom for SSH and bound both hashing work and this in-memory table.
    while(attempts.length&&attempts[0].at<=now-windowMs)attempts.shift();
    requireThat(attempts.length<300&&pending<8,429);
    let count=0;
    for(const row of attempts)if(row.username===username)count++;
    requireThat(count<10,429);
    attempts.push({at:now,username});
  }
  return async function handle(req,res){
    let request,upstream,upload,charged=false;
    const cancel=()=>{request?.destroy();upstream?.destroy();upload?.destroy();};
    req.on('aborted',cancel);
    req.on('error',cancel);
    res.on('error',cancel);
    res.on('close',cancel);
    try{
      const {path,kind,body,limit,role:hint}=inspect(req);
      const login=kind==='entry',password=path==='/api/password',logout=path==='/api/logout';
      if(path==='/api/analyze')requireThat(aiEnabled);
      let role=hint,account,username;
      if(login||kind==='account'){
        account=await smallJSON(req,true);
        if(login){
          role=account.role;
          requireThat(names.has(role)&&(!hint||role===hint)&&typeof account.username==='string');
          username=account.username.trim().toLowerCase();
          requireThat(username!=='admin'&&/^[a-z0-9_.@-]{2,48}$/.test(username));
        }else requireThat(!('role' in account)||account.role===role);
      }
      const session=find(req.headers.cookie,role);
      if(!login&&kind!=='public')requireThat(session,401);
      if(password)username=session.username;
      if(login||password){
        throttle(username);
        requireThat(session||sessions.size+pending<capacity,429);
        pending++;charged=true;
      }
      if(kind==='events'){
        requireThat(session.events.size<8,429);
        session.events.add(res);
        res.once('close',()=>session.events.delete(res));
      }
      const headers={host:dest.host,origin:dest.origin};
      if(kind!=='public'){
        headers['x-role']=role;
        // A new login may replace a session for this same account only.
        if(session&&(!login||session.username===username))headers.cookie=session.cookie;
      }
      if(req.headers['idempotency-key']&&kind==='data')headers['idempotency-key']=req.headers['idempotency-key'];
      if(body)headers['content-type']='application/json';
      const data=account?Buffer.from(JSON.stringify(account)):null;
      if(data)headers['content-length']=String(data.length);
      else if(body&&req.headers['content-length'])headers['content-length']=req.headers['content-length'];
      if(res.destroyed||req.aborted)return;
      upstream=await new Promise((resolve,reject)=>{
        request=http.request({host:dest.hostname,port:Number(dest.port),path:req.url,method:req.method,
          headers,agent:false},resolve);
        request.on('error',reject);
        request.setTimeout(100000,()=>request.destroy());
        if(data||!body)return request.end(data);
        let size=0;
        upload=new Transform({transform(chunk,encoding,done){
          size+=chunk.length;
          if(size>limit)return done(Object.assign(Error('body'),{status:413}));
          done(null,chunk);
        }});
        upload.on('error',err=>{req.unpipe(upload);reject(err);request.destroy();});
        req.pipe(upload).pipe(request);
      });
      if(res.destroyed||res.writableEnded)return cancel();
      const status=upstream.statusCode;
      requireThat(status===200||status>=400&&status<600,502);
      if(status!==200){
        const error=await smallJSON(upstream,false);
        if(status===401&&session&&!login&&(error.code==='session_expired'||!password)){
          clear(session);
          if(logout)issue(res,role);
        }
        return reply(res,status,{code:error.code,error:error.error});
      }
      if(kind==='public'){
        const cfg=await smallJSON(upstream,false);
        requireThat(cfg.app==='shuangti'&&cfg.demo===false,502);
        if(path==='/api/health')return reply(res,200,{app:'shuangti',demo:false});
        requireThat(Array.isArray(cfg.accounts)&&!cfg.accounts.length&&Array.isArray(cfg.roles)&&
          roles.every(r=>cfg.roles.includes(r)),502);
        aiEnabled=cfg.aiEnabled===true;
        return reply(res,200,{app:'shuangti',demo:false,accounts:[],roles,aiEnabled});
      }
      if(login||kind==='account'){
        const result=await smallJSON(upstream,false);
        if(logout){
          requireThat(result.ok===true,502);
          clear(session);issue(res,role);
          return reply(res,200,{ok:true});
        }
        const {me}=result;
        requireThat(me?.role===role&&me.username===username&&me.active===true&&
          typeof me.id==='string'&&me.id&&(!password||me.id===session.userId),502);
        const cookie=cookieFor(upstream,role);
        clear(session);
        if(password||path==='/api/activate'){
          // The service revoked every old device session in the same transaction.
          for(const old of sessions.values())if(old.userId===me.id)clear(old);
        }
        for(const row of attempts)if(row.username===username)row.username=null;
        issue(res,role,remember(role,cookie,username,me.id));
        return reply(res,200,{me:{id:me.id,role,username,name:me.name,active:true,activated:!!me.activated}});
      }
      // A logout or password change may have completed while the request was in flight.
      requireThat(sessions.get(session.token)===session&&session.until>Date.now(),401);
      const type=upstream.headers['content-type']||'';
      requireThat(kind==='events'?type.startsWith('text/event-stream'):
        kind==='file'?/^image\/(?:png|jpeg|webp|gif)$/.test(type):type.startsWith('application/json'),502);
      const out={...safe,'content-type':type};
      if(kind==='events')out['x-accel-buffering']='no';
      if(upstream.headers['content-length'])out['content-length']=upstream.headers['content-length'];
      upstream.on('error',()=>res.destroy());
      upstream.on('aborted',()=>res.destroy());
      res.writeHead(200,out);
      res.flushHeaders();
      upstream.pipe(res);
    }catch(error){
      cancel();req.resume();
      const status=error.status||502;
      const failure={
        400:['invalid','请检查输入内容。'],401:['session_expired','登录已失效，请重新登录。'],
        403:['forbidden','请从教师端访问。'],413:['too_large','请求过大。'],
        415:['content_type','请使用 JSON 提交。'],429:['too_many','尝试次数过多，请稍后再试。']
      }[status]||['unavailable','暂时无法连接机构，请稍后重试。'];
      reply(res,status,{code:failure[0],error:failure[1]});
    }finally{if(charged)pending--;}
  };
}

module.exports={createGateway};
