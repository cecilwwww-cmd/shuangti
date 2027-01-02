'use strict';
// Dedicated teacher transport. Never binds the existing application, a web
// site, or a shell to an outside address. No files from a working vault.
const net=require('node:net'),http=require('node:http'),tls=require('node:tls');
const fs=require('node:fs'),path=require('node:path');
const {constants}=require('node:crypto');
const probe=Buffer.from('SHUANGTI-TEACHER-CERT 1\n','ascii');
const protocol='shuangti-teacher/1';
const bounded=(bucket,limit,now=Date.now())=>{
  if(now>=bucket.until){bucket.n=0;bucket.until=now+60000;}
  return ++bucket.n<=limit;
};
function createService({gateway,cert,key,signature}){
  if(typeof gateway!=='function')throw Error('Invalid teacher gateway');
  const proof=Buffer.from(JSON.stringify({version:1,cert:cert.toString(),signature:signature.toString()}));
  if(proof.length>8192)throw Error('Invalid certificate size');
  const peers=new Map(),initialHeader=Symbol('initialHeader');
  const total={n:0,until:0};
  const app=http.createServer({maxHeaderSize:16384,headersTimeout:15000,requestTimeout:115000,
    keepAliveTimeout:12000,joinDuplicateHeaders:false},(req,res)=>{
    req.socket[initialHeader]?.();
    if(req.socket.alpnProtocol!==protocol||!req.socket.encrypted)return req.socket.destroy();
    if(req.method==='POST'&&/^\/api\/(?:login|activate|password)(?:\?|$)/.test(req.url)){
      const row=peers.get(req.socket.remoteAddress);
      if(!row||!bounded(row.entries,90)){
        res.writeHead(429,{'cache-control':'no-store','retry-after':'60','connection':'close',
          'content-type':'application/json; charset=utf-8'});
        return res.end(JSON.stringify({error:'登录请求较多，请稍后再试。'}));
      }
    }
    try{Promise.resolve(gateway(req,res)).catch(()=>res.destroy());}catch{res.destroy();}
  });
  // The HTTP server accepts decrypted sockets via emit(), so it does not
  // inherit the ordinary listen() connection sweep. Bound idle peers here.
  app.setTimeout(115000,socket=>socket.destroy());
  app.maxHeadersCount=72;app.maxRequestsPerSocket=512;
  app.on('connect',(_,socket)=>socket.destroy());
  app.on('upgrade',(_,socket)=>socket.destroy());
  app.on('clientError',(_,socket)=>socket.destroy());
  const secure=tls.createServer({cert,key,minVersion:'TLSv1.3',maxVersion:'TLSv1.3',
    handshakeTimeout:7500,ALPNProtocols:[protocol],secureOptions:constants.SSL_OP_NO_TICKET},socket=>{
    socket.on('error',()=>socket.destroy());
    if(socket.alpnProtocol!==protocol)return socket.destroy();
    app.emit('connection',socket);
    const deadline=setTimeout(()=>socket.destroy(),15000);
    const clear=()=>{clearTimeout(deadline);socket.off('close',clear);};
    socket.once('close',clear);
    socket[initialHeader]=clear;
  });
  secure.on('tlsClientError',(_,socket)=>socket.destroy());
  const listener=net.createServer(socket=>{
    socket.on('error',()=>socket.destroy());
    const addr=socket.remoteAddress,now=Date.now();
    if(!addr||!bounded(total,3600,now))return socket.destroy();
    if(peers.size>3000){
      for(const [name,row] of peers)if(!row.active&&row.until<now)peers.delete(name);
      if(peers.size>3000&&!peers.has(addr))return socket.destroy();
    }
    const row=peers.get(addr)||{n:0,active:0,until:0,entries:{n:0,until:0}};
    if(row.active>=256||!bounded(row,1250,now))return socket.destroy();
    row.active++;peers.set(addr,row);
    socket.once('close',()=>{row.active--;});
    socket.setNoDelay(true);
    // Before TLS, only a constant probe for a public certificate is accepted.
    const timer=setTimeout(()=>socket.destroy(),5000);
    socket.once('close',()=>clearTimeout(timer));
    let count=0;
    function classify(chunk){
      if(count===0&&chunk[0]===0x16){
        clearTimeout(timer);socket.removeListener('data',classify);socket.pause();
        socket.unshift(chunk);secure.emit('connection',socket);return;
      }
      if(count+chunk.length>probe.length||!probe.subarray(count,count+chunk.length).equals(chunk))return socket.destroy();
      count+=chunk.length;
      if(count===probe.length){
        socket.removeListener('data',classify);socket.end(proof);
      }
    }
    socket.on('data',classify);
  });
  listener.maxConnections=768;
  return listener;
}
module.exports={createService};
if(require.main===module){
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Run as the configured teacher service');
  const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
  const {createGateway}=require('./gateway.cjs');
  const server=createService({gateway:createGateway({origin:'http://127.0.0.1:4317'}),
    cert:read('server.crt'),key:read('server.key'),signature:read('server.sig')});
  server.once('error',()=>{console.error('Teacher listener unavailable');process.exitCode=1;});
  server.listen(443,'0.0.0.0');
  process.once('SIGTERM',()=>{
    const timer=setTimeout(()=>process.exit(0),6000);timer.unref();
    server.close(()=>process.exit(0));
  });
}
