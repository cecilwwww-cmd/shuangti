'use strict';
// A meeting has its own temporary database, session cookies and signing key.
// No participant gets an administrative account. No data is imported from
// an existing vault, an online class or a teacher's own storage.
const http=require('node:http');
const https=require('node:https');
const fs=require('node:fs');
const fsp=fs.promises;
const path=require('node:path');
const os=require('node:os');
const {isIPv4}=require('node:net');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {randomBytes,X509Certificate,createPrivateKey}=require('node:crypto');
const {pipeline}=require('node:stream');
const exec=promisify(execFile);
const LO='127.0.0.1', TRIAL=[192,168,50,100].join('.'), TTL=2*3600000;
// Public fictional identities. Each room generates fresh, single-use invitations.
const fixedRoles=[
  ['leader','林知行','lin','组长'],
  ['lead','周明远','zhou','主讲老师'],
  ['assistant','陆知夏','lu','联席老师']
].map(([role,name,username,label])=>({role,name,username,label}));
const teachers=new Set(fixedRoles.map(t=>t.role));
const privateAddress=address=>{
  if(!isIPv4(address))return false;
  const [a,b]=address.split('.').map(Number);
  return a===10||a===192&&b===168||a===172&&b>=16&&b<=31;
};
const bits=ip=>ip.split('.').reduce((n,b)=>((n<<8)+Number(b))>>>0,0);
function sameLan(ip,address,netmask){
  if(![ip,address].every(privateAddress)||!isIPv4(netmask))return false;
  // The source must be on the *selected* interface's subnet.
  const mask=bits(netmask);
  if(mask<0xff000000||mask>0xfffffffe||((~mask)&((~mask)+1))!==0)return false;
  return (bits(ip)&mask)===(bits(address)&mask);
}
function choices(){
  const list=[];
  for(const [name,entries] of Object.entries(os.networkInterfaces())){
    for(const {family,address,netmask,internal} of entries||[]){
      if(internal||family!=='IPv4'||!sameLan(address,address,netmask))continue;
      // Ignore virtual, VPN and tunnel devices by default. A separate bridge
      // should never be the only interface the presenter sees and accepts.
      if(/hyper-v|vethernet|docker|virtual|host.only|tunnel|vpn|vmware|tailscale|wireguard|wsl|loopback|zerotier|tap-windows|隧道|虚拟/i.test(name))continue;
      list.push({name,address,netmask});
    }
  }
  return list;
}
async function certificate(address){
  if(!privateAddress(address))throw Error('ADDRESS');
  const programs=process.env.ProgramW6432||process.env.ProgramFiles||'';
  if(process.platform==='win32'&&!path.win32.isAbsolute(programs))throw Error('openssl');
  const executable=process.platform==='win32'?path.join(programs,'Git','usr','bin','openssl.exe'):'/usr/bin/openssl';
  const args=['req','-x509','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
    '-nodes','-sha256','-days','1','-subj','/CN=ShuangTi Classroom',
    '-addext','subjectAltName=IP:'+address,'-addext','basicConstraints=critical,CA:FALSE',
    '-addext','extendedKeyUsage=serverAuth','-addext','keyUsage=critical,digitalSignature',
    '-keyout','-','-out','-'];
  const env={};
  for(const k of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG','TZ','PATH'])if(process.env[k])env[k]=process.env[k];
  try{
    // Both PEM blocks go to a pipe. Nothing is written to the shell or disk.
    // Small clock differences between the three laptops should not block
    // the first join. Older OpenSSL builds lack the not_before option.
    const options={shell:false,windowsHide:true,timeout:15000,maxBuffer:32768,encoding:'utf8',env};
    const from=new Date(Date.now()-300000).toISOString().replace(/\D/g,'').slice(0,14)+'Z';
    let output;
    try{output=await exec(executable,[...args,'-not_before',from],options);}
    catch(e){
      if(!/unknown (?:option|argument).*not_before/i.test(e.stderr||''))throw e;
      output=await exec(executable,args,options);
    }
    const stdout=output.stdout;
    const key=stdout.match(/-----BEGIN (?:EC )?PRIVATE KEY-----[\s\S]+?-----END (?:EC )?PRIVATE KEY-----/)[0];
    const cert=stdout.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0]+'\n';
    const leaf=new X509Certificate(cert);
    if(!leaf.checkPrivateKey(createPrivateKey(key)) || leaf.checkIP(address)!==address || leaf.ca ||
        !leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.1'))throw Error();
    return {key,cert};
  }catch{throw Error('CERTIFICATE');}
}
function reply(res,status,payload){
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.destroy();
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
    'x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin'});
  res.end(JSON.stringify(payload));
}
const keep=(headers,allow)=>Object.fromEntries(Object.entries(headers).filter(([k])=>allow.has(k)));
const asks=new Set(['accept','content-type','content-length','cookie','x-role','idempotency-key',
  'last-event-id','cache-control','if-none-match','sec-fetch-site','sec-fetch-mode']);
const replies=new Set(['content-type','content-length','content-disposition','etag','set-cookie']);
function route(method,pathname){
  if(method==='GET'){
    if(['/api/health','/api/config'].includes(pathname))return 'public';
    if(['/api/state','/api/events'].includes(pathname)||/^\/api\/(?:files\/[\w-]{1,60}|records\/[\w-]{1,60}\/history)$/.test(pathname))return 'teacher';
  }
  if(method==='POST'){
    if(['/api/activate','/api/login'].includes(pathname))return 'entry';
    if(['/api/logout','/api/password','/api/students/transfer','/api/records','/api/todos','/api/tasks','/api/messages','/api/links'].includes(pathname))return 'teacher';
  }
  if(method==='PATCH'&&/^\/api\/(?:records|todos|tasks|messages|links)\/[\w-]{1,60}$/.test(pathname))return 'teacher';
  if(method==='DELETE'&&/^\/api\/todos\/[\w-]{1,60}$/.test(pathname))return 'teacher';
  return '';
}
function serveTeachers(address,upstream,admitted,until){
  const dest=new URL(upstream);
  if(dest.hostname!==LO||dest.protocol!=='http:'||!dest.port)throw Error('LOCAL');
  return async function handle(req,res){
    let request;
    const stop=(status=403)=>{
      req.resume();
      reply(res,status,{error:status===403?'请从本场教师端访问。':'请检查演示连接。'});
      request?.destroy();
    };
    req.on('error',()=>request?.destroy());
    try{
      const headers=req.headers, authority=address+':'+req.socket.localPort;
      if(!admitted(req.socket.remoteAddress)||Date.now()>=until||
         headers.host!==authority || headers.origin&&headers.origin!=='https://'+authority ||
         headers['sec-fetch-site']&&!['same-origin','none'].includes(headers['sec-fetch-site'])||
         !/^\/api\/[a-zA-Z0-9/_-]+(?:\?[\x21-\x7e]*)?$/.test(req.url)||req.url.length>8192||/[\\#]/.test(req.url))return stop();
      const url=new URL(req.url,'https://'+authority);
      const kind=route(req.method,url.pathname);
      if(!kind||url.origin!=='https://'+authority||url.pathname!==req.url.split('?')[0])return stop();
      const roles=url.searchParams.getAll('role'),headerRole=headers['x-role']||'',queryRole=roles[0]||'';
      if(roles.length>1||headerRole&&!teachers.has(headerRole)||queryRole&&!teachers.has(queryRole)||
         headerRole&&queryRole&&headerRole!==queryRole||kind==='teacher'&&!teachers.has(headerRole||queryRole))return stop();
      const out=keep(headers,asks);
      out.host=dest.host;
      if(headers.origin)out.origin=dest.origin;
      // The local administrator session never leaves the process. Restrict the
      // proxy to cookies matching this one request's explicit teacher role.
      const active=headerRole||queryRole;
      if(active)out['x-role']=active;
      if(out.cookie){
        out.cookie=out.cookie.split(';').map(v=>v.trim()).filter(v=>
          active&&/^shuangti-[\w-]+-(?:lead|leader|assistant)=[\w-]*$/.test(v)&&v.split('=')[0].endsWith('-'+active)
        ).join('; ');
        if(!out.cookie)delete out.cookie;
      }
      let body=null;
      if(kind==='entry'){
        if(!/^application\/json(?:;|$)/i.test(headers['content-type']||''))return stop();
        const chunks=[];
        let bytes=0;
        for await(const chunk of req){if((bytes+=chunk.length)>16384)return stop(413);chunks.push(chunk);}
        body=Buffer.concat(chunks);
        let value;
        try{value=JSON.parse(body.toString('utf8'));}catch{return stop(400);}
        if(!teachers.has(value?.role)||active&&value.role!==active||typeof value.username!=='string'||
            value.username.trim().toLowerCase()==='admin')return stop();
        out['content-length']=String(body.length);
      }
      request=http.request({host:LO,port:Number(dest.port),agent:false,method:req.method,path:req.url,headers:out},response=>{
        response.on('error',()=>stop(502));
        if(res.destroyed||res.writableEnded)return response.destroy();
        if(response.statusCode>=300&&response.statusCode<400){response.resume();return stop(502);}
        const send=keep(response.headers,replies);
        if(send['set-cookie']){
          send['set-cookie']=send['set-cookie'].filter(x=>/^shuangti-[\w-]+-(?:lead|leader|assistant)=/.test(x));
          if(!send['set-cookie'].length)delete send['set-cookie'];
        }
        res.writeHead(response.statusCode,{...send,'cache-control':'private, no-store',
          'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox",
          'cross-origin-resource-policy':'same-origin'});
        res.flushHeaders(); // Do not buffer server-sent events.
        pipeline(response,res,()=>{});
      });
      request.setTimeout(100000,()=>request.destroy());
      request.on('error',()=>stop(502));
      res.on('close',()=>request.destroy());
      res.on('error',()=>request.destroy());
      req.on('aborted',()=>request.destroy());
      if(body)request.end(body);else req.pipe(request);
    }catch{stop(400);}
  };
}
async function populate(service,folder){
  if(!service.initialInvite?.code||new URL(service.url).hostname!==LO)throw Error('INITIAL');
  let cookie='';
  const invoke=async(route,body)=>{
    const response=await fetch(service.url+route,{method:body?'POST':'GET',redirect:'error',
      headers:{'x-role':'admin','content-type':'application/json',origin:service.url,...(cookie?{cookie}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(9000)});
    if(!response.ok){await response.body?.cancel();throw Error('SEED');}
    if(!cookie)cookie=response.headers.get('set-cookie').split(';')[0];
    return response.json();
  };
  const signed=await invoke('/api/activate',{username:service.initialInvite.username,role:'admin',
    code:service.initialInvite.code,password:randomBytes(27).toString('base64url')});
  service.initialInvite=null;
  if(signed.me.role!=='admin')throw Error('SEED');
  const roster={};
  for(const {role,name,username} of fixedRoles)roster[role]=await invoke('/api/users',{role,name,username});
  const termId=(await invoke('/api/terms',{year:2026,season:'秋',subject:'高中物理'})).term.id;
  const classId=(await invoke('/api/classes',{termId,name:'高二物理 A 班',leadId:roster.lead.user.id})).class.id;
  const {students}=await invoke('/api/students/batch',{termId,students:[
    {code:'A101',name:'小禾',classId,assistantId:roster.leader.user.id},
    {code:'A102',name:'沐川',classId,assistantId:roster.assistant.user.id},
    {code:'A103',name:'予安',classId,assistantId:null}
  ]});
  const student=students.find(s=>s.code==='A103');
  if(!student||student.assistantId!==null)throw Error('SEED');
  await invoke('/api/logout',{});
  cookie='';
  // The teacher API deliberately hides private recipient lists. Inspect only
  // this room's freshly seeded database, never a vault or a caller's DB file.
  // The monitor never requests full records, recipient lists or user text.
  const {DatabaseSync}=require('node:sqlite');
  const file=path.join(folder,'production','shuangti.sqlite');
  const id=role=>roster[role].user.id;
  async function state(){
    if(fs.realpathSync(file)!==file)throw Error('SEED');
    const db=new DatabaseSync(file,{readOnly:true});
    try{
      db.exec('PRAGMA query_only=ON; BEGIN');
      const active=db.prepare('SELECT 1 FROM users WHERE id=? AND active=1 AND passwordHash IS NOT NULL');
      const users=fixedRoles.map(({role,label,name,username})=>({role,label,name,username,activated:!!active.get(id(role))}));
      const assigned=!!db.prepare('SELECT 1 FROM students WHERE termId=? AND id=? AND active=1 AND assistantId=?')
        .get(termId,student.id,id('assistant'));
      // Each teacher contributes at most one response. Text is trimmed on
      // write. Marking a blank task done does not complete a written reply.
      const summary=db.prepare(`SELECT COUNT(*) AS sent,
          MAX(length(trim(feedback))>0) AS replied,
          MAX(done=1 AND length(trim(feedback))>0) AS finished
        FROM tasks WHERE termId=? AND fromId=? AND toId=?`);
      const responses={};
      for(const role of ['leader','assistant']){
        const {sent,replied,finished}=summary.get(termId,id('lead'),id(role));
        responses[role]={sent:!!sent,replied:!!replied,finished:!!finished};
      }
      const tasks=Object.values(responses).every(r=>r.sent);
      const feedback=Object.values(responses).filter(r=>r.replied).length;
      // A single active distribution must cover both recipients. Two private
      // links (even with identical names and URLs) cannot satisfy this step.
      const linked=!!db.prepare(`SELECT 1 FROM links AS l
        WHERE l.termId=? AND l.fromId=? AND l.kind='feishu' AND l.active=1
          AND EXISTS(SELECT 1 FROM json_each(l.toIds) WHERE value=?)
          AND EXISTS(SELECT 1 FROM json_each(l.toIds) WHERE value=?) LIMIT 1`)
        .get(termId,id('leader'),id('lead'),id('assistant'));
      // A verdict and the feedback must occur on the same saved board.
      const board=db.prepare(`WITH marks AS (
        SELECT length(trim(body))>0 AS note,
          CASE WHEN json_type(extra,'$.parts')='array' AND json_array_length(extra,'$.parts')>0 THEN
            EXISTS (SELECT 1 FROM json_each(extra,'$.parts') AS p
              WHERE CASE WHEN p.type='object' THEN json_extract(p.value,'$.status') END
              IN ('正确','部分正确','错误','未作答'))
          ELSE json_extract(extra,'$.status') IN ('正确','部分正确','错误','未作答') END AS verdict
        FROM records WHERE termId=? AND studentId=? AND type='board' AND coalesce(editorId,authorId)=?
      ) SELECT COUNT(*) AS boards,MAX(note) AS commented,MAX(verdict) AS judged,
          MAX(note AND verdict) AS reviewed FROM marks`).get(termId,student.id,id('assistant'));
      return {users,assigned,tasks,responses,feedback,linked,boards:board.boards,
        commented:!!board.commented,judged:!!board.judged,reviewed:!!board.reviewed};
    }finally{db.close();}
  }
  return {roster,state};
}
const title='双提工作台 · 教师邀请';
function invitationText(cloudCode,role,info,until){
  const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(until));
  return [title,'官网下载：https://cecilwwww-cmd.github.io/shuangti/download/','机构连接码：'+cloudCode,
    '身份：'+fixedRoles.find(t=>t.role===role).label,'账号：'+info.user.username,
    '一次性邀请码：'+info.code,'有效期至：'+date+'（北京时间）',
    '打开双提教师端，点「连接机构」，粘贴这条邀请，按提示设置密码。','仅供本人使用，请勿转发。'].join('\n');
}
async function bind(server,host){
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen({host,port:0,exclusive:true},()=>{server.off('error',reject);resolve();});
  });
  return server.address().port;
}
function boundServer(server,ok){
  const sockets=new Set();
  server.on('connection',s=>{
    if(!ok(s.remoteAddress)){s.destroy();return;}
    sockets.add(s);
    s.once('close',()=>sockets.delete(s));
  });
  server.maxConnections=64;
  for(const k of ['connect','clientError','upgrade'])server.on(k,(_req,s)=>s.destroy());
  return ()=>new Promise(resolve=>{
    if(!server.listening)return resolve();
    server.close(()=>resolve());
    for(const s of sockets)s.destroy();
    server.closeAllConnections();
  });
}
async function openRoom(plugin,sandbox,selected,testing=false){
  const address=selected.address,netmask=selected.netmask;
  if(testing?address!==TRIAL:!choices().some(c=>c.address===address&&c.netmask===netmask))throw Error('ADDRESS');
  const listen=testing?LO:address;
  const permitted=testing?ip=>ip===LO:ip=>sameLan(ip,address,netmask);
  const {encode}=require(path.resolve(plugin,'server','meeting-profile.cjs'));
  const {start}=require(path.resolve(plugin,'server','index.cjs'));
  const bundle=await certificate(address);
  const parent=await fsp.realpath(sandbox||os.tmpdir());
  const folder=await fsp.mkdtemp(path.join(parent,'shuangti-meeting-'));
  let service,disconnect,shutdown,deadline,ended=false;
  const invites={};
  const close=()=>{
    if(!shutdown)shutdown=(async()=>{
      ended=true;clearTimeout(deadline);
      for(const key of Object.keys(invites))delete invites[key];
      await disconnect?.();
      await service?.close();
      const info=await fsp.lstat(folder);
      // Never permit a path supplied by the session or a replaced junction.
      if(!info.isDirectory()||info.isSymbolicLink()||
         path.dirname(folder)!==parent||!/^shuangti-meeting-[A-Za-z0-9]{6}$/.test(path.basename(folder))||
         await fsp.realpath(folder)!==folder)throw Error('CLEANUP');
      await fsp.rm(folder,{recursive:true,force:false,maxRetries:4,retryDelay:150});
    })();
    return shutdown;
  };
  try{
    service=await start({port:0,host:LO,publicURL:'',dataDir:folder,demo:false});
    const {roster,state}=await populate(service,folder);
    const until=Date.now()+TTL;
    const secure=https.createServer({...bundle,minVersion:'TLSv1.2',handshakeTimeout:7000,
      headersTimeout:15000,requestTimeout:95000,keepAliveTimeout:8000,maxHeaderSize:16384},
      serveTeachers(address,service.url,permitted,until));
    disconnect=boundServer(secure,permitted);
    const port=await bind(secure,listen);
    const code=encode(address,port,bundle.cert);
    for(const {role} of fixedRoles)invites[role]=invitationText(code,role,roster[role],until);
    deadline=setTimeout(()=>close().catch(()=>{}),TTL);
    return {port,cert:bundle.cert,code,until,invites,address,close,state,get ended(){return ended;}};
  }catch(e){await close();throw e;}
}
// The test seam never listens on a private or public adapter. It simulates
// certificate identity while binding every socket to loopback.
function loopback(plugin,sandbox){return openRoom(plugin,sandbox,{address:TRIAL},true);}
function launchOnAdapter(plugin,address){
  const selected=choices().find(c=>c.address===address);
  if(!selected)throw Error('ADDRESS');
  return openRoom(plugin,os.tmpdir(),selected,false);
}
module.exports={TRIAL,choices,loopback,launchOnAdapter,bind,boundServer,reply,privateAddress,sameLan};
