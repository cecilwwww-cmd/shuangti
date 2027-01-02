
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {start} from '../server/index.cjs';
import {planLegacy,readLegacyFolder} from '../public/learning/legacy.js';

globalThis.document={body:{dataset:{surface:'admin'}}};
globalThis.location={origin:'http://127.0.0.1:4317',search:''};
const {readSetupFolder,previewLegacySetup,commitLegacySetup}=await import('../public/admin/legacy-setup.js');
const approved={confirmed:true};
const term={year:2026,season:'秋',subject:'高中物理',phase:'正式'};
const student={name:'星禾',className:'高二晨光',legacyStudentId:'student-'+'a'.repeat(24),records:[
  {type:'note',title:'课堂笔记',body:'这段内容只在教师端处理',date:'2026-10-05',sourceId:'sample-note'}]};
const data=(overrides={})=>({format:'shuangti-legacy-v1',privateOnly:true,term,students:[student],...overrides});
function folder(source) {
  const manifest=new File([JSON.stringify(source)],'manifest.json');
  Object.defineProperty(manifest,'webkitRelativePath',{value:'包/manifest.json'});
  return [manifest];
}
const read=overrides=>readSetupFolder(folder(data(overrides)));
const config={app:'shuangti',demo:true};
const admin={id:'admin',name:'示例管理员',username:'admin',role:'admin',active:true};
const leader={id:'leader',username:'group',name:'示例组长',role:'leader',active:true,activated:true};
const room={id:'a',name:student.className,termId:'t',leadId:null};
const person={id:'p',termId:'t',classId:'a',name:student.name,code:'A005',assistantId:'leader',active:true,epoch:1};
const school=()=>({me:admin,users:[admin,leader],term:{...term,id:'t'},terms:[{...term,id:'t'}],classes:[room],students:[]});
function mock(state=school()) {
  const requests=[],ctx={config,role:'admin',state:structuredClone(state),
    async api(route,body){
      if(route==='/api/config')return ctx.online || config;
      if(route.startsWith('/api/state?'))return structuredClone(state);
      requests.push([route,body]);
      if(route==='/api/backups')return ctx.backup?.() || {backup:{name:'mock-backup'}};
      throw new Error('不应发出写操作 '+route);
    }};
  return {ctx,requests,state};
}

test('旧档案主控只取得名单和稳定学号，仅允许正式期次',async()=>{
  const pack=await read({term:{...term,phase:''}});
  assert.deepEqual(pack.term,term);
  assert.equal(pack.students[0].code,'LG-'+'A'.repeat(24));
  assert.ok(!JSON.stringify(pack).includes('只在教师端处理'));
  const general={students:[{...student,legacyStudentId:''}]};
  assert.deepEqual(await read(general),await read(general));
  await assert.rejects(read({term:{...term,phase:'实验'}}),/正式/);
  await assert.rejects(read({term:null}),/年份/);
  await assert.rejects(read({students:[{...student,className:''}]}),/班名/);
});

test('组长预选只认启用且符合包内账号与姓名的人，不能把资料交给同名联席',async()=>{
  const {ctx,state,requests}=mock();
  const pack=await read();
  state.users.push({...leader,id:'assistant',role:'assistant'},{...leader,id:'old',active:false});
  assert.equal((await previewLegacySetup(ctx,pack)).leader.id,leader.id);
  state.users.push({...leader,id:'other',username:'other',name:'另一组长'});
  const select=await previewLegacySetup(ctx,pack);
  assert.equal(select.leader,null);
  await assert.rejects(commitLegacySetup(ctx,select,approved),/确认/);
  assert.equal((await previewLegacySetup(ctx,pack,{chosen:'other'})).leader.id,'other');
  const locked=await read({ownerName:leader.name,ownerUsername:'GROUP'});
  assert.equal((await previewLegacySetup(ctx,locked)).leader.id,leader.id);
  await assert.rejects(previewLegacySetup(ctx,locked,{chosen:'other'}),/变动/);
  await assert.rejects(previewLegacySetup(ctx,await read({ownerName:'不存在'})),/找不到/);
  ctx.role='leader';
  await assert.rejects(previewLegacySetup(ctx,pack),/管理员/);
  assert.deepEqual(requests,[]);
});

test('主讲、混用班级、已退出、同名和学号冲突均不能覆盖；同班同名唯一时沿用原学号',async()=>{
  const pack=await read(),explicit=await read({students:[{...student,code:'B602'}]});
  for(const modify of [
    s=>s.classes=[{...room,leadId:'lead'}],
    s=>s.classes=[{...room,secondaryLeadId:'another'}],
    s=>s.students=[{...person,name:'他人',assistantId:'other'}],
    s=>s.students=[{...person,active:false}],
    s=>s.students=[person,{...person,id:'p2',code:'A002'}],
    s=>s.students=[{...person,classId:'b',code:pack.students[0].code}],
    s=>s.classes=[{...room,name:'高二 晨光'}]
  ]) {
    const {ctx,state,requests}=mock();
    modify(state);
    const plan=await previewLegacySetup(ctx,pack);
    assert.ok(plan.errors.length);
    await assert.rejects(commitLegacySetup(ctx,plan,approved));
    assert.deepEqual(requests,[]);
  }
  const {ctx,state,requests}=mock();state.students=[person];
  assert.ok((await previewLegacySetup(ctx,explicit)).errors.length);
  const plan=await previewLegacySetup(ctx,pack);
  assert.equal(plan.rows[0].code,'A005');
  assert.equal((await commitLegacySetup(ctx,plan,approved)).created,0);
  assert.deepEqual(requests,[]);
  assert.ok((await previewLegacySetup(ctx,await read({students:[student,student]}))).errors.length);
  state.terms[0].archived=true;
  await assert.rejects(previewLegacySetup(ctx,pack),/封存/);
});

test('先确认和备份，再核对最新机构、管理员、主讲与分工，发生变化立即停止',async()=>{
  const pack=await read();
  for(const mode of ['no-consent','provider','admin','backup','lead','group']) {
    const {ctx,state,requests}=mock();
    const preview=await previewLegacySetup(ctx,pack);
    if(mode==='provider')ctx.online={...config,demo:false,accounts:[]};
    if(mode==='admin')state.me={...admin,id:'swapped'};
    if(mode==='backup')ctx.backup=()=>{throw new Error('快照失败');};
    if(mode==='lead')ctx.backup=()=>{state.classes=[{...room,leadId:'new-lead'}];};
    if(mode==='group')ctx.backup=()=>{state.users=[admin,{...leader,active:false}];};
    await assert.rejects(commitLegacySetup(ctx,preview,mode==='no-consent'?{}:approved));
    assert.deepEqual(requests.map(([url])=>url),['lead','group','backup'].includes(mode)?['/api/backups']:[]);
  }
});

test('私人迁移包仅允许指定的组长、正式课程、无主讲班级；普通包仍支持联席',async()=>{
  const s={...school(),me:leader,students:[person],records:[]};
  const pack=await readLegacyFolder(folder(data({ownerName:leader.name,ownerUsername:leader.username})));
  assert.equal(planLegacy(pack,s).items[0].status,'ready');
  assert.throws(()=>planLegacy(pack,{...s,me:{...leader,name:'其他'}}),/姓名/);
  assert.throws(()=>planLegacy(pack,{...s,term:{...s.term,phase:'实验'}}),/正式/);
  assert.throws(()=>planLegacy(pack,{...s,me:{...leader,role:'assistant'}}),/组长/);
  assert.equal(planLegacy(pack,{...s,classes:[{...room,leadId:'lead'}]}).items[0].status,'skipped');
  assert.equal(planLegacy(pack,{...s,classes:[{...room,secondaryLeadId:'lead'}]}).items[0].status,'skipped');
  const normal={...pack,privateOnly:false};
  assert.equal(planLegacy(normal,{...s,me:{...leader,role:'assistant'}}).items[0].status,'ready');
});

test('独立本机空库创建正式学期，断线后重入复用班级，名单可直接在组长端预览',async t=>{
  const parent=realpathSync(tmpdir()),temp=mkdtempDisposableSync(path.join(parent,'shuangti-legacy-setup-'));
  const server=await start({host:'127.0.0.1',port:0,publicURL:'',demo:false,dataDir:temp.path});
  t.after(async()=>{
    await server.close();
    assert.equal(path.dirname(realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-legacy-setup-[\w-]+$/);
    temp.remove();
  });
  globalThis.location.origin=server.url;
  async function client(role,signup) {
    const headers={'X-Role':role,'Content-Type':'application/json'};
    const api=async(route,body,method=body?'POST':'GET')=>{
      const response=await fetch(server.url+route,{method,headers,body:JSON.stringify(body)});
      if(response.headers.has('set-cookie'))headers.cookie=response.headers.get('set-cookie').split(';')[0];
      const value=await response.json();
      assert.equal(response.status,200,route+' '+(value.error || ''));
      return value;
    };
    await api('/api/activate',{role,username:signup.username,code:signup.code,password:randomUUID()});
    return api;
  }
  const api=await client('admin',server.initialInvite);
  const {user,code}=await api('/api/users',{username:'one.group',name:'样例组长',role:'leader'});
  const group=await client('leader',{username:user.username,code});
  const attempts=[];
  let drop=true;
  const ctx={role:'admin',config:await api('/api/config'),state:await api('/api/state'),async api(route,body,...args){
    const value=await api(route,body,...args);
    if(body)attempts.push([route,body]);
    if(route==='/api/classes' && drop){drop=false;throw new Error('模拟断线');}
    return value;
  }};
  assert.equal(ctx.state.term,null);
  const source=data({ownerUsername:user.username,students:[student,{...student,name:'青芒',className:'高一青云',
    code:'Y011',legacyStudentId:'',records:[{...student.records[0],sourceId:'another'}]}]});
  const pack=await readSetupFolder(folder(source));
  const plan=await previewLegacySetup(ctx,pack);
  assert.equal(plan.term.id,'');
  assert.deepEqual(attempts,[]);
  await assert.rejects(commitLegacySetup(ctx,plan,approved),/模拟断线/);
  assert.deepEqual(attempts.map(([r])=>r),['/api/backups','/api/terms','/api/classes']);
  const experiment=await api('/api/terms',{...term,phase:'实验'});
  ctx.state=await api('/api/state?termId='+experiment.term.id);
  const retry=await previewLegacySetup(ctx,pack);
  const result=await commitLegacySetup(ctx,retry,approved);
  assert.deepEqual(result,{created:2,classes:1,reused:0,backup:true});
  const scope=await group('/api/state?termId='+retry.term.id);
  assert.equal(scope.term.phase,'正式');
  assert.equal(scope.classes.length,2);assert.ok(scope.classes.every(r=>!r.leadId));
  assert.ok(scope.students.every(r=>r.active && r.assistantId===user.id));
  assert.equal(scope.records.length,0);
  assert.ok(!JSON.stringify(attempts).includes('只在教师端处理'));
  assert.ok(planLegacy(await readLegacyFolder(folder(source)),scope).items.every(i=>i.status==='ready'));
  const count=attempts.length;
  const again=await commitLegacySetup(ctx,await previewLegacySetup(ctx,pack),approved);
  assert.equal(again.created,0);assert.equal(again.reused,2);
  assert.equal(attempts.length,count);
  assert.equal(ctx.state.term.id,experiment.term.id);
  const untouched=await api('/api/state?termId='+experiment.term.id);
  assert.equal(untouched.classes.length,0);assert.equal(untouched.students.length,0);
});
