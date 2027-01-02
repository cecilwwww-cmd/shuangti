import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {open,listBackups} from '../server/db.cjs';
import {accounts,seed} from '../server/demo.cjs';
import {api} from '../server/api.cjs';
import {planRoster} from '../public/admin/roster-model.js';

// Only base.js needs the two browser globals during import.
async function hostModule(){
  const saved=['document','location'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
  try{
    globalThis.document={body:{dataset:{surface:'admin'}}};
    globalThis.location=new URL('https://demo.invalid/admin/');
    return await import('../public/admin/roster-submit.js');
  }finally{
    for(const [k,desc] of saved)if(desc)Object.defineProperty(globalThis,k,desc);else delete globalThis[k];
  }
}
const {commitRoster,rosterRevision}=await hostModule();
const statePath='/api/state?compact=1&termId=autumn';
const header=['学生姓名','学号','班级','联席老师','主讲老师','跟课','别名'];
const sheet=rows=>[{name:'学生明细',rows:[header,...rows]}];
const preview=(ctx,rows,options)=>planRoster(sheet(rows),ctx.state,undefined,options);
const writes=ctx=>ctx.calls.filter(c=>c.method!=='GET').map(c=>c.path);

// Real API, authentication, SQLite transactions and snapshots, all in-process.
// No network listener, production data, spreadsheet files or external accounts.
async function fixture(t,{legacy=false}={}){
  const dir=mkdtempDisposableSync(join(tmpdir(),'st-stars-'));
  let db,server;
  t.after(()=>{server?.close();db?.raw.close();dir.remove();});
  db=open(dir.path,true);
  await seed(db);
  server=api({db,secure:false,accounts});
  function session(role){
    let cookie='';
    return async(path,body,method=body?'POST':'GET')=>{
      const bytes=body?Buffer.from(JSON.stringify(body)):null;
      const req=Object.assign(Readable.from(bytes?[bytes]:[]),{
        method,socket:{remoteAddress:'127.0.0.1'},headers:{cookie,'x-role':role,'content-type':'application/json',
          'content-length':String(bytes?.length||0)}
      });
      let response;
      const res={
        setHeader(key,value){if(key==='Set-Cookie')cookie=value.split(';')[0];},
        writeHead(status){assert.equal(status,200);},
        end(value){response=JSON.parse(value);}
      };
      await server.handle(req,res,new URL(path,'https://demo.invalid'));
      return response;
    };
  }
  const call=session('admin');
  await call('/api/login',accounts.find(a=>a.role==='admin'));
  const ctx={
    calls:[],config:await call('/api/config'),
    async api(path,data,method=data?'POST':'GET'){
      ctx.calls.push({path,method,count:data?.students?.length});
      if(legacy){
        assert.notEqual(path,'/api/class-duties');
        assert(!Object.hasOwn(data||{},'secondaryLeadId'));
        assert(!data?.students?.some(row=>Object.hasOwn(row,'secondaryAssistantId')));
      }
      const value=await call(path,data,method);
      if(legacy&&path.startsWith('/api/state?')){
        delete value.features;delete value.classDuties;
      }
      return value;
    },
    async refresh(){ctx.state=await ctx.api(statePath);}
  };
  await ctx.refresh();
  return {ctx,db,call,session};
}

test('40 个班 1520 名虚构学生按批导入，保留旧档案，原表重导和旧预览都不能重复建档',async t=>{
  const {ctx,db}=await fixture(t);
  const before=ctx.state,events=[];
  const rows=Array.from({length:40*38},(_,i)=>{
    const group=Math.floor(i/38),inClass=i%38;
    return ['示例学生'+i,'','示例班'+group,inClass<32?'虚构联席'+group%8:'虚构答疑',
      '虚构主讲'+group%4,inClass<32?'是':'否','昵称'+i];
  });
  const plan=preview(ctx,rows);
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.generated,rows.length);
  const result=await commitRoster(ctx,plan,event=>events.push(event));
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.created,rows.length);
  assert.equal(result.newTeachers,13);
  assert.equal(result.newClasses,40);
  assert.equal(result.savedDuties,80);
  assert.equal(result.invites.length,13);
  assert.equal(new Set(result.invites.map(r=>r.user.id)).size,13);
  assert.ok(result.invites.every(r=>r.code&&r.expiresAt));
  assert.equal(events.at(-1).done,events.at(-1).total);
  assert.ok(events.every((e,i)=>e.total===events[0].total&&(!i||e.done>=events[i-1].done)));
  assert.equal(writes(ctx)[0],'/api/backups');
  assert.deepEqual(ctx.calls.filter(x=>x.path==='/api/students/batch').map(x=>x.count),[1500,20]);
  assert.equal(writes(ctx).at(-1),'/api/class-duties');
  const [backup]=listBackups(db);
  assert.ok(backup.name.startsWith('manual-'));
  const copy=new DatabaseSync(join(db.backups,backup.name),{readOnly:true});
  try{
    assert.equal(copy.prepare('SELECT count(*) AS n FROM students WHERE termId=?').get('autumn').n,before.students.length);
    assert.equal(copy.prepare('SELECT count(*) AS n FROM users').get().n,before.users.length);
  }finally{copy.close();}
  const after=ctx.state;
  assert.equal(after.students.length,before.students.length+rows.length);
  assert.equal(after.classes.length,before.classes.length+40);
  assert.equal(after.users.length,before.users.length+13);
  assert.deepEqual(after.records,before.records);
  assert.deepEqual(after.students.filter(x=>before.students.some(s=>s.id===x.id)),before.students);
  for(const group of after.classes.filter(c=>!before.classes.some(b=>b.id===c.id))){
    const students=after.students.filter(s=>s.classId===group.id);
    const duties=after.classDuties.filter(d=>d.classId===group.id);
    assert.equal(students.length,38);
    assert.equal(duties.length,2);
    for(const [kind,n] of [['follow',32],['qa',6]]){
      const person=duties.find(d=>d.kind===kind).assistantId;
      assert.equal(students.filter(s=>s.assistantId===person).length,n);
    }
  }
  const count=writes(ctx).length;
  await assert.rejects(commitRoster(ctx,plan,undefined,before),/预览后/);
  const repeated=preview(ctx,rows.toReversed());
  assert.deepEqual(repeated.errors,[]);
  assert.equal(repeated.summary.skipped,rows.length);
  assert.equal(repeated.students.length,0);
  await assert.rejects(commitRoster(ctx,repeated),/没有可新增/);
  assert.equal(writes(ctx).length,count);
  assert.equal(listBackups(db).length,1);
  assert.equal(rosterRevision(await ctx.api(statePath)),rosterRevision(after));
});

test('同班交接按组合确认，个人指定优先，另一班不受影响，共同主讲只看到获准的班',async t=>{
  const {ctx,session}=await fixture(t);
  const group='示例交接班',other='示例独立班',joint='周明远、示例副讲';
  const rows=[
    ['示例甲','J01',group,'陆知夏、顾书宁',joint],
    ['示例乙','J02',group,'顾书宁、陆知夏',joint],
    ['示例丙','J03',group,'顾书宁、陆知夏',joint],
    ['示例丁','J04',other,'陆知夏、顾书宁','周明远']
  ];
  const first=preview(ctx,rows);
  assert.equal(first.handovers.length,2);
  assert.match(first.errors.join(),/多位联席/);
  assert.match(first.errors.join(),/共同授课/);
  await assert.rejects(commitRoster(ctx,first),/核对/);
  assert.deepEqual(writes(ctx),[]);
  const [one,two]=first.handovers;
  const pick=(pair,name)=>pair.choices.find(c=>c.name===name).key;
  const plan=preview(ctx,rows,{
    handoverKeys:{[one.key]:pick(one,'顾书宁'),[two.key]:pick(two,'陆知夏')},
    assistantKeys:{[first.rows[1].key]:pick(one,'陆知夏')},
    jointLeads:{[first.leadGroups[0].key]:true}
  });
  assert.deepEqual(plan.errors,[]);
  const result=await commitRoster(ctx,plan);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.created,4);
  assert.equal(result.newTeachers,1);
  assert.equal(result.newClasses,2);
  const [invite]=result.invites;
  const getClass=name=>ctx.state.classes.find(c=>c.name===name);
  const co=getClass(group);
  assert.equal(co.leadId,'zhou');
  assert.equal(co.secondaryLeadId,invite.user.id);
  assert.equal(getClass(other).secondaryLeadId,undefined);
  assert.deepEqual(rows.map(r=>ctx.state.students.find(s=>s.code===r[1]).assistantId),['gu','lu','gu','lu']);
  const second=session('lead');
  await second('/api/activate',{role:'lead',username:invite.user.username,code:invite.code,password:randomUUID()});
  const view=await second(statePath);
  assert.deepEqual(view.classes.map(c=>c.id),[co.id]);
  assert.deepEqual(view.students.map(s=>s.code).sort(),['J01','J02','J03']);
  const next=preview(ctx,[['示例戊','J05',group,'陆知夏、顾书宁','示例副讲、周明远']],{sharedAssistants:true});
  assert.deepEqual(next.errors,[]);
  const more=await commitRoster(ctx,next);
  assert.deepEqual(more.errors,[]);
  assert.deepEqual([more.created,more.newTeachers,more.newClasses],[1,0,0]);
  assert.deepEqual(getClass(group),co);
  const enrolled=(await second(statePath)).students;
  assert.equal(enrolled.length,4);
  const shared=enrolled.find(s=>s.code==='J05');
  assert.deepEqual([shared.assistantId,shared.secondaryAssistantId],['lu','gu']);
  const mismatch=preview(ctx,[['示例己','J06',group,'顾书宁','周明远']]);
  assert.match(mismatch.errors.join(),/原班主讲/);
  await assert.rejects(commitRoster(ctx,mismatch),/核对/);
  assert.equal((await second(statePath)).students.length,4);
});

test('旧版服务只提交单主讲与学生负责老师，不保存跟课标记，也不静默添加共同主讲',async t=>{
  const {ctx}=await fixture(t,{legacy:true});
  const rows=[
    ['示例一','O01','旧版示例班','陆知夏','周明远、示例副讲','是'],
    ['示例二','O02','旧版示例班','顾书宁','周明远、示例副讲','否']
  ];
  const refused=preview(ctx,rows,{jointLeads:true});
  assert.match(refused.errors.join(),/升级机构服务/);
  const modern=planRoster(sheet(rows),{...ctx.state,features:{multiLead:true},classDuties:[]},undefined,{jointLeads:true});
  assert.deepEqual(modern.errors,[]);
  await assert.rejects(commitRoster(ctx,modern),/双主讲/);
  assert.deepEqual(writes(ctx),[]);
  const [group]=refused.leadGroups;
  const plan=preview(ctx,rows,{leadKeys:{[group.key]:group.choices.find(c=>c.name==='周明远').key}});
  assert.deepEqual(plan.errors,[]);
  const result=await commitRoster(ctx,plan);
  assert.deepEqual(result.errors,[]);
  assert.deepEqual([result.created,result.newClasses,result.newTeachers,result.savedDuties],[2,1,0,0]);
  assert.match(result.warnings.join(),/未保存/);
  assert.deepEqual(writes(ctx),['/api/backups','/api/classes','/api/students/batch']);
  assert.deepEqual(rows.map(r=>ctx.state.students.find(s=>s.code===r[1]).assistantId),['lu','gu']);
  assert.equal(ctx.state.classes.find(c=>c.name==='旧版示例班').leadId,'zhou');
});

test('备份无回执或备份期间有人交接学生，名单停止写入，原有交接保留',async t=>{
  const {ctx,db,call}=await fixture(t);
  const rows=[['示例试读','P01','示例新班','新联席','周明远']];
  const plan=preview(ctx,rows),normal=ctx.api;
  assert.deepEqual(plan.errors,[]);
  ctx.api=async(...args)=>args[0]==='/api/backups'?{}:normal(...args);
  await assert.rejects(commitRoster(ctx,plan),/备份回执/);
  assert.deepEqual(writes(ctx),[]);
  const original=ctx.state.students.find(s=>s.id==='A101');
  ctx.api=async(...args)=>{
    const result=await normal(...args);
    if(args[0]==='/api/backups'){
      await call('/api/students/transfer',{termId:'autumn',assistantId:'gu',students:[{id:original.id,epoch:original.epoch}]});
    }
    return result;
  };
  await assert.rejects(commitRoster(ctx,plan),/预览后/);
  assert.deepEqual(writes(ctx),['/api/backups']);
  assert.equal(listBackups(db).length,1);
  const now=await call(statePath);
  assert.equal(now.students.find(s=>s.id===original.id).assistantId,'gu');
  assert.equal(now.students.length,ctx.state.students.length);
  assert.deepEqual(now.classes,ctx.state.classes);
  assert.deepEqual(now.users,ctx.state.users);
});

test('建班后学生提交中断，刷新重试只补学生，不重复开户或发邀请',async t=>{
  const {ctx}=await fixture(t);
  const rows=[['示例甲','R01','重试班','新联席','新主讲','是'],['示例乙','R02','重试班','新联席','新主讲','是']];
  const plan=preview(ctx,rows),normal=ctx.api;
  ctx.api=async(...args)=>{
    if(args[0]==='/api/students/batch')throw new Error('模拟中断');
    return normal(...args);
  };
  const first=await commitRoster(ctx,plan);
  assert.match(first.errors.join(),/模拟中断/);
  assert.deepEqual([first.newTeachers,first.newClasses,first.created,first.invites.length],[2,1,0,2]);
  assert.ok(ctx.state.classes.some(c=>c.name==='重试班'));
  assert.ok(!ctx.state.students.some(s=>s.code==='R01'));
  ctx.api=normal;
  const retry=preview(ctx,rows);
  assert.deepEqual(retry.errors,[]);
  const saved=await commitRoster(ctx,retry);
  assert.deepEqual(saved.errors,[]);
  assert.deepEqual([saved.newTeachers,saved.newClasses,saved.created,saved.invites.length,saved.savedDuties],[0,0,2,0,1]);
  assert.equal(writes(ctx).filter(path=>path==='/api/users').length,2);
  assert.equal(writes(ctx).filter(path=>path==='/api/classes').length,1);
});

test('教师端启动不静态加载受限主控台组件，主控台按需加载名单导入',()=>{
  const root=new URL('../public/',import.meta.url);
  const seen=new Set(),pending=[new URL('main.js',root)];
  while(pending.length){
    const file=pending.pop();
    if(seen.has(file.href))continue;
    seen.add(file.href);
    assert(file.href.startsWith(root.href));
    const name=file.href.slice(root.href.length);
    if(name.startsWith('admin/'))assert.equal(name,'admin/admin.js');
    const source=readFileSync(file,'utf8');
    for(const m of source.matchAll(/^\s*(?:import|export)\s+(?:(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)\s+from\s+)?['"](\.[^'"]+)['"]/gm)){
      pending.push(new URL(m[1],file));
    }
  }
  const admin=new URL('admin/admin.js',root);
  assert.ok(seen.has(admin.href));
  const source=readFileSync(admin,'utf8');
  const dynamic=[...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map(m=>m[1]);
  for(const module of ['roster-ui.js','roster-submit.js']){
    assert.ok(dynamic.includes('./'+module));
    assert.ok(readFileSync(new URL(module,admin),'utf8').length);
  }
});

test('40 班 1600 人由两位联席共带，保留组内交接与个人选择，每名学生只有一条档案',async t=>{
  const {ctx,session}=await fixture(t);
  assert.equal(ctx.state.features.multiAssistant,true);
  const left='共带甲师',right='共带乙师',pair=left+'、'+right;
  const rows=Array.from({length:1600},(_,i)=>['虚构学员'+i,'C'+i,'共带示例班'+Math.floor(i/40),pair,'周明远']);
  const before=ctx.state,initial=preview(ctx,rows);
  assert.equal(initial.handovers.length,40);
  const first=initial.handovers[0];
  const person=name=>first.choices.find(t=>t.name===name).key;
  const options={
    sharedAssistants:true,
    handoverKeys:{[first.key]:person(right)},
    sharedRows:{[initial.rows[1].key]:true},
    assistantKeys:{[initial.rows[0].key]:person(left)}
  };
  const plan=preview(ctx,rows,options);
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.students.filter(s=>s.secondaryAssistantKey).length,1561);
  // Use independent explicit duties for both teachers, including classes where
  // the second teacher only appears as a co-assignee.
  const followKinds=Object.fromEntries(plan.classes.map(c=>[c.key,{[person(left)]:'follow',[person(right)]:'qa'}]));
  const ready=preview(ctx,rows,{...options,followKinds});
  assert.deepEqual(ready.errors,[]);
  const result=await commitRoster(ctx,ready);
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.warnings,[]);
  assert.deepEqual([result.created,result.newTeachers,result.newClasses,result.savedDuties],[1600,2,40,80]);
  assert.deepEqual(ctx.calls.filter(c=>c.path==='/api/students/batch').map(c=>c.count),[1500,100]);
  const invite=name=>result.invites.find(r=>r.user.name===name);
  const a=invite(left).user.id,b=invite(right).user.id;
  const lookup=new Map(ctx.state.students.map(s=>[s.code,s]));
  assert.equal(ctx.state.students.length,before.students.length+1600);
  assert.equal(lookup.size,ctx.state.students.length);
  for(let i=0;i<rows.length;i++){
    const student=lookup.get('C'+i);
    const shared=i===1||i>=40;
    assert.equal(student.assistantId,shared||i===0?a:b);
    assert.equal(student.secondaryAssistantId,shared?b:undefined);
  }
  for(const [id,kind] of [[a,'follow'],[b,'qa']]){
    assert.equal(ctx.state.classDuties.filter(d=>d.assistantId===id&&d.kind===kind).length,40);
  }
  for(const name of [left,right]){
    const access=session('assistant'),{user,code}=invite(name);
    await access('/api/activate',{username:user.username,role:user.role,code,password:randomUUID()});
    const view=await access(statePath);
    const visible=new Set(view.students.map(s=>s.id));
    const allowed=ctx.state.students.filter(s=>s.assistantId===user.id||s.secondaryAssistantId===user.id);
    assert.equal(view.students.length,allowed.length);
    assert.deepEqual(visible,new Set(allowed.map(s=>s.id)));
    assert(visible.has(lookup.get('C1').id));
    assert.equal(visible.has(lookup.get('C0').id),name===left);
    assert.equal(visible.has(lookup.get('C2').id),name===right);
  }
  const leader=session('leader');
  await leader('/api/login',accounts.find(a=>a.role==='leader'));
  const assignment=(await leader(statePath)).assignment;
  assert.equal(assignment.students.find(s=>s.id===lookup.get('C1').id).secondaryAssistantId,b);
  const reverse=rows.slice(40,80).map(row=>row.with(3,right+'、'+left));
  const repeated=preview(ctx,reverse);
  assert.deepEqual(repeated.errors,[]);
  assert.equal(repeated.summary.skipped,40);
  assert.equal(repeated.students.length,0);
  const old=rosterRevision(ctx.state),index=ctx.state.students.indexOf(lookup.get('C1'));
  const changed=structuredClone(ctx.state);
  delete changed.students[index].secondaryAssistantId;
  assert.notEqual(rosterRevision(changed),old);
  const oldFeatures=structuredClone(ctx.state);
  delete oldFeatures.features.multiAssistant;
  assert.notEqual(rosterRevision(oldFeatures),old);
});

test('旧版服务遇到两名联席需先选定一位，40 个班都不提交共带字段',async t=>{
  const {ctx}=await fixture(t,{legacy:true});
  const rows=Array.from({length:40},(_,i)=>['模拟学员'+i,'L'+i,'旧服务示例'+i,'陆知夏、顾书宁','周明远']);
  const declined=preview(ctx,rows,{sharedAssistants:true});
  assert.ok(declined.errors.length);
  assert.equal(declined.students.length,0);
  const modern=planRoster(sheet(rows),{...ctx.state,features:{multiAssistant:true}},undefined,{sharedAssistants:true});
  assert.deepEqual(modern.errors,[]);
  assert.equal(modern.students.filter(s=>s.secondaryAssistantKey).length,40);
  await assert.rejects(commitRoster(ctx,modern),/共带|联席|升级/);
  assert.deepEqual(writes(ctx),[]);
  const handoverKeys=Object.fromEntries(declined.handovers.map(pair=>[pair.key,pair.choices.find(c=>c.name==='顾书宁').key]));
  const one=preview(ctx,rows,{handoverKeys});
  assert.deepEqual(one.errors,[]);
  const saved=await commitRoster(ctx,one);
  assert.deepEqual(saved.errors,[]);
  assert.deepEqual([saved.newTeachers,saved.newClasses,saved.created],[0,40,40]);
  const added=ctx.state.students.filter(s=>/^L\d+$/.test(s.code));
  assert.equal(added.length,40);
  assert.ok(added.every(s=>s.assistantId==='gu'&&!s.secondaryAssistantId));
});

test('共带学生回执缺第二位联席时先停下，刷新再导只补两位老师的分工',async t=>{
  const {ctx}=await fixture(t);
  const rows=[['示例学员','S01','回执示例班','陆知夏、顾书宁','周明远']];
  function withDuties(){
    const options={sharedAssistants:true};
    const {classes,teachers}=preview(ctx,rows,options);
    const key=id=>teachers.find(t=>t.id===id).key;
    const duty={[key('lu')]:'follow',[key('gu')]:'qa'};
    return preview(ctx,rows,{...options,followKinds:{[classes[0].key]:duty}});
  }
  const normal=ctx.api;
  ctx.api=async(...args)=>{
    const receipt=await normal(...args);
    if(args[0]==='/api/students/batch')delete receipt.students[0].secondaryAssistantId;
    return receipt;
  };
  const first=await commitRoster(ctx,withDuties());
  assert.match(first.errors.join(),/学生导入回执/);
  assert.deepEqual(writes(ctx),['/api/backups','/api/classes','/api/students/batch']);
  const row=ctx.state.students.find(s=>s.code==='S01');
  assert.deepEqual([row.assistantId,row.secondaryAssistantId],['lu','gu']);
  ctx.api=normal;
  const retry=withDuties();
  assert.deepEqual(retry.errors,[]);
  assert.equal(retry.summary.skipped,1);
  const saved=await commitRoster(ctx,retry);
  assert.deepEqual(saved.errors,[]);
  assert.deepEqual([saved.newTeachers,saved.newClasses,saved.created,saved.savedDuties],[0,0,0,2]);
  assert.deepEqual(writes(ctx).slice(3),['/api/backups','/api/class-duties']);
  assert.deepEqual(ctx.state.students.filter(s=>s.code==='S01'),[row]);
  const duties=ctx.state.classDuties.filter(d=>d.classId===row.classId);
  assert.deepEqual(Object.fromEntries(duties.map(d=>[d.assistantId,d.kind])),{lu:'follow',gu:'qa'});
});
