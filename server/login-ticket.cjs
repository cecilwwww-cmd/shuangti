'use strict';
// This handoff is process-local. Only an existing verified teacher relay gets
// the login via private parent-child IPC. The webview receives a short-lived
// single-use ticket, never the recovered password. There is no HTTP lookup.
const {randomUUID}=require('node:crypto');
const {decode}=require('./cloud-profile.cjs');
const roles=new Set(['assistant','lead','leader']);
const pendingError=()=>new Error('无法恢复上次登录');
const id=key=>typeof key==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key);
const type='teacher-login-once';

function stage(child,code,record){
  return new Promise((resolve,reject)=>{
    if(!child?.connected||!roles.has(record?.role))return reject(pendingError());
    const ticket=randomUUID();
    const finish=ok=>{
      clearTimeout(timer);
      child.off('message',ack);child.off('disconnect',cancel);child.off('close',cancel);
      if(ok)resolve(ticket);else reject(pendingError());
    };
    function ack(message){
      if(message?.type===type&&message.ticket===ticket)finish(message.ok===true);
    }
    function cancel(){finish(false);}
    const timer=setTimeout(cancel,2500);
    child.on('message',ack);child.once('disconnect',cancel);child.once('close',cancel);
    const {role,username,password}=record;
    try{child.send({type,code,ticket,role,username,password},err=>{if(err)cancel();});}
    catch{cancel();}
  });
}
function ticketInbox(code,owner){
  decode(code);
  let held,timeout;
  const discard=()=>{
    clearTimeout(timeout);held?.body.fill(0);held=null;
  };
  function receive(message){
    if(message?.type!==type||!id(message.ticket))return;
    const {role,ticket,username,password}=message;
    const ok=code===message.code&&roles.has(role)&&typeof username==='string'&&
      /^[a-z0-9_.@-]{2,48}$/.test(username)&&username!=='admin'&&
      typeof password==='string'&&password.length>=10&&password.length<=128;
    if(ok){
      discard();
      held={role,ticket,until:Date.now()+8000,body:Buffer.from(JSON.stringify({role,username,password}))};
      timeout=setTimeout(discard,8000);timeout.unref?.();
    }
    try{owner.send({type,ticket,ok},error=>{if(error&&held?.ticket===ticket)discard();});}
    catch{discard();}
  }
  owner.on('message',receive);
  const close=()=>{owner.off('message',receive);owner.off('disconnect',close);discard();};
  owner.once('disconnect',close);
  function consume(req,origin){
    const h=req.headers;
    if(!held||held.until<=Date.now()||req.method!=='POST'||req.url!=='/api/login'||
       !origin||h.origin!==origin||h['sec-fetch-site']!=='same-origin'||h['x-role']!==held.role||
       h['x-st-login']!==held.ticket||h['content-type']!=='application/json'||
       h['content-length']!=='2'||h['transfer-encoding']||h['content-encoding'])return null;
    const {body}=held;
    held=null;clearTimeout(timeout);
    delete h['x-st-login'];
    h['content-length']=String(body.length);
    return body;
  }
  return {consume,close};
}
function writeLogin(req,request,body){
  req.resume();
  const erase=()=>body.fill(0);
  request.once('close',erase);
  request.end(body,erase);
}
module.exports={stage,ticketInbox,writeLogin};
