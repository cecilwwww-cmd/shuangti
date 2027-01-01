'use strict';
// Only explicitly joined, time-limited practice rooms use this transport.
// Obsidian serves the installed UI. The remote host can respond only to API
// requests. Verified TLS and a second exact leaf check precede sending a body.
const http=require('node:http');
const https=require('node:https');
const tls=require('node:tls');
const {decode}=require('./meeting-profile.cjs');
const {desktopResource}=require('./index.cjs');
const headerNames=new Set(['accept','content-type','content-length','cookie','sec-fetch-site',
  'sec-fetch-mode','x-role','idempotency-key','last-event-id','cache-control','if-none-match']);
const replyNames=new Set(['content-type','content-length','cache-control','etag','content-disposition','set-cookie']);
const allow=(h,fields)=>Object.fromEntries(Object.entries(h).filter(([k])=>fields.has(k)));
const fail=(res,status=503)=>{
  if(res.destroyed||res.writableEnded)return;
  if(res.headersSent)return res.destroy();
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end('{"error":"暂时连不上同网演示。请确认主持人的电脑仍在同一网络，或退出演示。"}');
};
function session(code) {
  const {host,port,cert}=decode(code);
  const options={
    host,port,minVersion:'TLSv1.2',ca:cert.toString(),rejectUnauthorized:true,
    checkServerIdentity(name,raw){
      return tls.checkServerIdentity(host,raw)||
        (!raw.raw?.equals(cert.raw)?Error('主持人身份不符'):undefined);
    }
  };
  const authority=host+':'+port;
  const agent=new https.Agent({...options,keepAlive:true,maxSockets:16,maxCachedSessions:0});
  let local,origin;
  const request=(attrs,cb)=>https.request({...options,...attrs,agent},cb);
  function handle(req,res){
    const url=req.url,h=req.headers;
    const deny=()=>{req.resume();fail(res,403);};
    if(h.host!==new URL(origin).host||h.origin&&h.origin!==origin||
      h['sec-fetch-site']&&!['same-origin','none'].includes(h['sec-fetch-site'])||
      !['GET','HEAD','POST','PATCH','DELETE'].includes(req.method)||
      !/^\/(?!\/)[\x21-\x7e]*$/.test(url)||url.length>8192||/[\\#]/.test(url))return deny();
    const u=new URL(url,origin);
    if(u.origin!==origin||u.pathname!==url.split('?')[0])return deny();
    if(!u.pathname.startsWith('/api/')){
      if(u.pathname.startsWith('/admin')&&!u.pathname.endsWith('.js'))return deny();
      return desktopResource(req,res);
    }
    if(u.pathname.startsWith('/api/admin')||u.pathname.startsWith('/api/backups')||
      h['x-role']==='admin'||u.searchParams.get('role')==='admin')return deny();
    const headers={...allow(h,headerNames),host:authority};
    if(h.origin)headers.origin='https://'+authority;
    let route;
    try{
      route=request({method:req.method,path:url,headers},reply=>{
        reply.on('error',()=>fail(res));
        if(res.destroyed||res.writableEnded)return reply.destroy();
        const status=reply.statusCode;
        if(status>=300&&status<400){reply.resume();return fail(res,502);}
        const safe={'x-content-type-options':'nosniff','cache-control':'private, no-store',
          'cross-origin-resource-policy':'same-origin','content-security-policy':"default-src 'none'; sandbox"};
        if(u.pathname==='/api/config'){
          if(status!==200||req.method!=='GET'){reply.resume();return fail(res,502);}
          const parts=[];let size=0;
          reply.on('data',x=>{
            if((size+=x.length)>32768){reply.destroy();return fail(res,502);}
            parts.push(x);
          });
          reply.on('end',()=>{
            try{
              const cfg=JSON.parse(Buffer.concat(parts).toString('utf8'));
              if(cfg.app!=='shuangti'||cfg.demo!==false||!Array.isArray(cfg.accounts)||cfg.accounts.length||
                !Array.isArray(cfg.roles)||!cfg.roles.includes('leader'))return fail(res,502);
              res.writeHead(200,{...safe,'content-type':'application/json; charset=utf-8'});
              res.end(JSON.stringify({app:'shuangti',demo:false,accounts:[],roles:['assistant','lead','leader'],
                meeting:true,cloudCode:code,aiEnabled:false}));
            }catch{fail(res,502);}
          });
          return;
        }
        try{
          res.writeHead(status,{...allow(reply.headers,replyNames),...safe});
          res.flushHeaders();
          reply.pipe(res);
        }catch{reply.destroy();fail(res,502);}
      });
      route.setTimeout(105000,()=>route.destroy());
      req.on('aborted',()=>route.destroy());
      req.on('error',()=>route.destroy());
      res.on('close',()=>route.destroy());
      res.on('error',()=>route.destroy());
      route.once('error',()=>fail(res));
      req.pipe(route);
    }catch{route?.destroy();fail(res);}
  }
  function stop(){
    agent.destroy();
    if(local){local.closeAllConnections();local.close();}
  }
  async function begin(){
    await new Promise((resolve,reject)=>{
      const probe=request({method:'GET',path:'/api/health',headers:{host:authority},signal:AbortSignal.timeout(12000)},reply=>{
        const failProbe=()=>reject(Error('未识别演示服务'));
        reply.on('error',failProbe);
        let buf='';
        reply.setEncoding('utf8');
        reply.on('data',chunk=>{buf+=chunk;if(buf.length>1024){reply.destroy();failProbe();}});
        reply.on('end',()=>{
          try{
            const d=JSON.parse(buf);
            if(reply.statusCode===200&&d.app==='shuangti'&&d.demo===false)return resolve();
          }catch{}
          failProbe();
        });
      });
      probe.on('error',reject);
      probe.end();
    });
    return new Promise((resolve,reject)=>{
      local=http.createServer({headersTimeout:15000,requestTimeout:110000},handle);
      for(const name of ['connect','upgrade','clientError'])local.on(name,(_e,socket)=>socket.destroy());
      local.on('error',reject);
      local.listen(0,'127.0.0.1',()=>{
        const port=local.address().port;
        origin='http://127.0.0.1:'+port;
        resolve(port);
      });
    });
  }
  return {begin,stop};
}
if(require.main===module){
  if(!process.send||!process.connected||process.argv.length!==2)process.exitCode=1;
  else{
    let link,closed=false;
    const stop=()=>{
      if(closed)return;
      closed=true;link?.stop();
      if(process.connected)process.disconnect();
    };
    process.once('disconnect',stop);
    for(const name of ['SIGTERM','SIGINT','SIGHUP'])process.once(name,stop);
    const send=(info,end=false)=>process.connected?process.send(info,e=>{if(e||end)stop();}):stop();
    process.once('message',async input=>{
      try{
        link=session(input.code);
        const port=await link.begin();
        if(closed){link.stop();return;}
        send({type:'connected',port});
      }catch{send({type:'error',reason:'network'},true);}
    });
  }
}
module.exports={session};
