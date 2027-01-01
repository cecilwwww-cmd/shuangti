'use strict';
const {loopback}=require('./room.cjs');
const path=require('node:path');
const https=require('node:https');
const assert=require('node:assert/strict');
const tls=require('node:tls');
const crypto=require('node:crypto');
const profile=path.resolve(__dirname,'../..');
const {decode}=require(path.join(profile,'server','meeting-profile.cjs'));
function ask(room,method,url,role,body,cookie,extra={}){
  return new Promise((resolve,reject)=>{
    const headers={host:room.address+':'+room.port,origin:'https://'+room.address+':'+room.port,
      ...(role?{'x-role':role}:{}),...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...extra};
    const request=https.request({method,host:'127.0.0.1',port:room.port,path:url,headers,agent:false,ca:room.cert,
      checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(room.address,cert),rejectUnauthorized:true,
      signal:AbortSignal.timeout(8000)},res=>{
      let buf='';
      res.on('data',chunk=>{buf+=chunk;});
      res.on('error',reject);
      res.on('end',()=>{
        try{resolve({status:res.statusCode,payload:JSON.parse(buf),cookie:res.headers['set-cookie']?.[0].split(';')[0]});}
        catch{reject(Error('BODY'));}
      });
    });
    request.on('error',reject);
    request.end(body?JSON.stringify(body):undefined);
  });
}
async function check(){
  const room=await loopback(profile,__dirname);
  try{
    assert.ok(decode(room.code).host===room.address);
    // Electron 37 returns Invalid Date through the typed getters while
    // still exposing the valid certificate timestamps as GMT strings.
    const {mock}=require('node:test');
    const proto=crypto.X509Certificate.prototype;
    try{
      mock.getter(proto,'validFromDate',()=>new Date(NaN));
      mock.getter(proto,'validToDate',()=>new Date(NaN));
      assert.equal(decode(room.code).host,room.address);
      const until=mock.getter(proto,'validTo',()=>new Date(Date.now()-2e3).toUTCString());
      assert.throws(()=>decode(room.code),/已过期/);
      until.mock.mockImplementation(()=>new Date(Date.now()+3*86400e3).toUTCString());
      assert.throws(()=>decode(room.code),/已过期/);
      until.mock.mockImplementation(()=>undefined);
      assert.throws(()=>decode(room.code),/已过期/);
    }finally{mock.restoreAll();}

    assert.equal((await ask(room,'GET','/api/health')).payload.demo,false);
    assert.ok((await ask(room,'GET','/api/config')).payload.roles.includes('leader'));
    assert.equal((await ask(room,'GET','/api/health','','','',{origin:'https://example.test'})).status,403);
    assert.equal((await ask(room,'GET','/api/health','','','',{host:'example.test'})).status,403);
    for(const url of ['/admin/','/api/backups','/api/users','/api/state?role=admin','/api/health?role=admin',
        '/api/users/../../api/health','/api/health#'])assert.equal((await ask(room,'GET',url,'lead')).status,403);
    assert.equal((await ask(room,'POST','/api/activate','leader',{role:'admin',username:'admin'})).status,403);
    const tokens={};
    for(const role of ['leader','lead','assistant']){
      const invitation=room.invites[role];
      const username=invitation.match(/账号：(\S+)/)[1],code=invitation.match(/一次性邀请码：(\S+)/)[1];
      assert.ok(invitation.includes(room.code));
      const sign=await ask(room,'POST','/api/activate',role,{role,username,code,password:crypto.randomUUID()});
      assert.equal(sign.status,200,'activate');
      assert.ok(sign.cookie);
      tokens[role]=sign.cookie;
    }
    const api=async(role,method,url,body)=>{
      const r=await ask(room,method,'/api/'+url,role,body,tokens[role]);
      assert.equal(r.status,200,[role,method,url].join(' '));
      return r.payload;
    };
    const state=role=>api(role,'GET','state');
    let s=await state('leader');
    const termId=s.term.id,student=s.assignment.students.find(x=>x.code==='A103');
    assert.equal(student.assistantId,null);
    const assistantId=(await state('assistant')).me.id;
    const live=async role=>{
      let first,second,fail1,fail2;
      const open=new Promise((resolve,reject)=>{first=resolve;fail1=reject;});
      const change=new Promise((resolve,reject)=>{second=resolve;fail2=reject;});
      const req=https.request({host:'127.0.0.1',port:room.port,path:'/api/events?role='+role,
        agent:false,ca:room.cert,checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(room.address,cert),
        headers:{host:room.address+':'+room.port,cookie:tokens[role]},rejectUnauthorized:true,signal:AbortSignal.timeout(6000)},r=>{
        let raw='',last;
        if(r.statusCode!==200){fail1(new Error('event status'));return;}
        r.on('data',bytes=>{
          raw+=bytes;
          let i;
          while((i=raw.indexOf('\n'))>=0){
            const line=raw.slice(0,i);raw=raw.slice(i+1);
            if(!line.startsWith('data: '))continue;
            const version=JSON.parse(line.slice(6)).version;
            if(last===undefined){last=version;first();}
            else if(last!==version){second();req.destroy();}
          }
        });
        r.on('error',()=>{});
      });
      req.on('error',e=>{fail1(e);fail2(e);});
      req.end();await open;
      return {change};
    };
    const stream=await live('assistant');
    await api('leader','POST','students/transfer',{termId,assistantId,students:[{id:student.id,epoch:student.epoch}]});
    await stream.change;
    const a=(await state('assistant')).students.find(x=>x.id===student.id);
    assert.ok(a);
    const canary=crypto.randomUUID();
    const progress=async()=>{
      const flags=await room.state();
      assert.ok(!JSON.stringify(flags).includes(canary),'Private demo content reached the monitor');
      return flags;
    };
    const first=await progress();
    assert.ok(first.assigned&&!first.tasks&&!first.feedback&&!first.linked&&!first.reviewed);
    const leaderId=s.me.id,leadId=(await state('lead')).me.id;
    const send=toIds=>api('lead','POST','tasks',{termId,toIds,title:canary});
    const reply=(role,task,feedback='',done=true)=>api(role,'PATCH','tasks/'+task.id,{termId,done,feedback});
    const one=(await send([leaderId])).tasks[0];
    await reply('leader',one);
    const partial=await progress();
    assert.ok(!partial.tasks&&!partial.feedback&&partial.responses.leader.sent&&!partial.responses.assistant.sent);
    const batch=await send([assistantId,leaderId]);
    const leaderTask=batch.tasks.find(t=>t.toId===leaderId),assistantTask=batch.tasks.find(t=>t.toId===assistantId);
    await reply('assistant',assistantTask,'  \n\t　');
    assert.equal((await progress()).feedback,0);
    await reply('leader',one,canary);
    await reply('leader',leaderTask,canary);
    const duplicate=await progress();
    assert.equal(duplicate.feedback,1);
    assert.ok(duplicate.tasks&&duplicate.responses.leader.finished&&!duplicate.responses.assistant.replied);
    await reply('assistant',assistantTask,canary,false);
    const pending=await progress();
    assert.ok(pending.feedback===2&&pending.responses.assistant.replied&&!pending.responses.assistant.finished);
    await reply('assistant',assistantTask,canary);
    assert.ok((await progress()).responses.assistant.finished);

    const board={termId,studentId:a.id,epoch:a.epoch,type:'board',date:'2026-12-29',title:canary};
    const {record}=await api('assistant','POST','records',{...board,extra:{parts:[{status:'错误'}]}});
    assert.ok((await progress()).judged&&!(await progress()).reviewed);
    await api('assistant','POST','records',{...board,body:canary,extra:{status:'未判'}});
    const split=await progress();
    assert.ok(split.commented&&split.judged&&!split.reviewed,'Do not combine a verdict and text on separate boards');
    await api('assistant','PATCH','records/'+record.id,{termId,epoch:a.epoch,version:record.version,body:canary});
    assert.ok((await progress()).reviewed);
    assert.equal((await state('lead')).records.length,2);

    const link={termId,kind:'feishu',title:canary,url:'https://example.feishu.cn/'+canary};
    await api('leader','POST','links',{...link,toIds:[leadId]});
    await api('leader','POST','links',{...link,toIds:[assistantId]});
    assert.equal((await progress()).linked,false,'Two private sends cannot satisfy a group distribution');
    const sent=(await api('leader','POST','links',{...link,all:true})).link;
    assert.ok((await progress()).linked);
    for(const role of ['assistant','lead'])assert.ok((await state(role)).links.some(l=>l.id===sent.id));
    await api('leader','PATCH','links/'+sent.id,{termId,active:false});
    assert.equal((await progress()).linked,false,'Revoking must clear the milestone');
    await api('leader','POST','links',{...link,toIds:[leadId,assistantId]});
    const st=await progress();
    assert.ok(st.assigned&&st.tasks&&st.feedback===2&&st.boards===2&&st.reviewed&&st.linked&&st.users.every(x=>x.activated));
    console.log('Loopback HTTPS, 3 teacher accounts, transfer, distinct replies, same-board review, active group distribution and redaction passed.');
  }finally{await room.close();}
  assert.ok(room.ended&&Object.keys(room.invites).length===0);
}
check().catch(e=>{console.error('Error',e.code||e.name,e.message?.split('\n')[0],e.stack?.split('\n').filter(s=>s.includes('.cjs:')).slice(0,2));process.exitCode=1;});
