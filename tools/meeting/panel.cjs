'use strict';
// Private host controls always stay on a separate, loopback-only HTTP endpoint.
// In particular, the TLS proxy never serves the invite list or these routes.
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {TRIAL,choices,loopback,launchOnAdapter,bind,boundServer,reply}=require('./room.cjs');
const LO='127.0.0.1';
const types={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',svg:'image/svg+xml'};
async function panel(plugin,testSandbox=null){
  if(!path.isAbsolute(plugin))throw Error('PLUGIN');
  const fixture=testSandbox!==null;
  const assets=new Map();
  for(const name of ['index.html','screen.css','screen.js','book.svg']){
    const resource=path.join(name==='book.svg'?path.join(plugin,'public'):__dirname,name);
    assets.set(name==='index.html'?'/':'/'+name,[types[name.split('.').at(-1)],fs.readFileSync(resource)]);
  }
  const adapters=()=>fixture?[{address:TRIAL,name:'Wi-Fi'}]:choices().map(({address,name})=>({address,name}));
  let active=null,starting=null,ending=null,ended=false,url='',timer,closing,reason='';
  let latest=0,save=null;
  async function stop(){
    if(!ending){
      ended=true;
      clearTimeout(timer);
      ending=(async()=>{
        if(starting)await starting.catch(()=>{});
        try{if(active)await active.close();}
        catch{reason='CLEANUP';}
        active=null;save=null;
      })();
    }
    return ending;
  }
  async function status(){
    if(ended||active?.ended){
      await stop();
      return {stage:'ended',reason};
    }
    if(starting)return {stage:'starting'};
    if(!active)return {stage:'setup',networks:adapters()};
    const current=active;
    if(!save||Date.now()-latest>700){
      latest=Date.now();
      save=current.state();
    }
    const summary=await save;
    if(ended||active!==current)return {stage:'ended',reason};
    for(const info of summary.users)if(info.activated)delete current.invites[info.role];
    return {stage:'active',address:current.address,until:current.until,...summary};
  }
  async function start(address){
    if(ended||active||starting)throw Error('BUSY');
    if(!adapters().some(n=>n.address===address))throw Error('ADDRESS');
    starting=(async()=>{
      active=await (fixture?loopback(plugin,testSandbox):launchOnAdapter(plugin,address));
      if(!ended){
        clearTimeout(timer);
        timer=setTimeout(()=>close(),Math.max(1,active.until-Date.now()+1000));
      }
    })();
    try{await starting;}finally{starting=null;}
    return status();
  }
  async function run(route,data){
    if(route==='/present/status')return status();
    if(route==='/present/start')return start(data.address);
    if(route==='/present/end'){
      await stop();
      // Let the HTTP response finish, then release the control listener too.
      timer=setTimeout(()=>close(),1600);
      return {stage:'ended',reason};
    }
    if(route==='/present/invitation'){
      if(ended||!active||active.ended||Date.now()>=active.until)throw Error('ENDED');
      const who=data.role;
      if(!['leader','lead','assistant'].includes(who))throw Error('ROLE');
      const q=await status();
      if(q.stage!=='active'||ended||!active)throw Error('ENDED');
      const teacher=q.users.find(u=>u.role===who);
      if(!teacher)throw Error('ROLE');
      const text=teacher.activated?active.code:active.invites[who];
      if(!text)throw Error('ROLE');
      return {text,activated:teacher.activated};
    }
    throw Error('ROUTE');
  }
  const control=http.createServer({headersTimeout:10000,requestTimeout:15000,maxHeaderSize:8192},async(req,res)=>{
    const refuse=()=>{req.resume();reply(res,403,{error:'DENIED'});};
    try{
      res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      res.setHeader('Cache-Control','private, no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
      if(req.socket.remoteAddress!==LO||req.headers.host!==LO+':'+req.socket.localPort)return refuse();
      const h=req.headers;
      if(h.origin&&h.origin!==url||h['sec-fetch-site']&&!['none','same-origin'].includes(h['sec-fetch-site']))return refuse();
      if(req.method==='GET'&&assets.has(req.url)){
        const [type,file]=assets.get(req.url);
        res.writeHead(200,{'content-type':type,'content-length':file.length});
        res.end(file);
        return;
      }
      if(req.method!=='POST'||h.origin!==url||h['x-shuangti-control']!=='1'||!/^application\/json(?:;|$)/i.test(h['content-type']||'')||
          !/^\/present\/(?:status|start|end|invitation)$/.test(req.url))return refuse();
      const parts=[];let n=0;
      for await(const part of req){
        if((n+=part.length)>512)return refuse();
        parts.push(part);
      }
      const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
      const result=await run(req.url,data);
      reply(res,200,result);
    }catch(e){
      reply(res,400,{error:['ADDRESS','CERTIFICATE','SEED','ROLE','ENDED','BUSY','CLEANUP'].includes(e.message)?e.message:'UNKNOWN'});
    }
  });
  const disconnect=boundServer(control,ip=>ip===LO);
  async function close(){
    if(!closing)closing=(async()=>{
      await stop();
      clearTimeout(timer);
      await disconnect();
      if(reason)console.error('演示连接已关闭。临时资料可能仍在系统临时目录内，请在关闭所有演示程序后再清理。');
    })();
    return closing;
  }
  const port=await bind(control,LO);
  url='http://'+LO+':'+port;
  timer=setTimeout(()=>close(),2*3600000);
  return {url,close,...(fixture?{room:()=>active}:{})};
}
module.exports={panel};
