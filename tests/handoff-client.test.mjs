
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {start} from '../server/index.cjs';
import {readLegacyFolder,planLegacy,submitLegacy} from '../public/learning/legacy.js';

globalThis.document={body:{dataset:{surface:'admin'}}};
globalThis.location={origin:'http://127.0.0.1:4317',search:''};
const {readHandoffFolder,previewHandoff,commitHandoff}=await import('../public/admin/handoff.js');
const {readSetupFolder}=await import('../public/admin/legacy-setup.js');
const approved={confirmed:true};
const term={year:2026,season:'秋',subject:'高中物理',phase:'正式'};
const config={app:'shuangti',demo:true};
const pathOf='/api/records/handoff';
const source=(index,extra={})=>({sourceId:'origin-'+index,title:'讲评 '+index,date:'2026-09-07',type:'qa',...extra});
const old=(n=1)=>({name:'小舟',code:'X032',className:'高一示例班',targetUsername:'new.teacher',
  records:Array.from({length:n},(_,i)=>source(i))});
const sample=(override={})=>({format:'shuangti-legacy-v1',institutionalHandoff:true,ownerName:'原组长',
  ownerUsername:'owner',term,students:[old()],...override});
const folder=pack=>[new File([JSON.stringify(pack)],'manifest.json')];
const read=override=>readHandoffFolder(folder(sample(override)));
const user=(username,name,role)=>({id:username,username,name,role,active:true});
test('常规学期可用对应季节名作期次，仍严格匹配课程，不会跨期交接',async()=>{
  const fall={...term,phase:'秋季'};
  const pack=await read({term:fall});
  const {ctx,state}=fixture();
  await assert.rejects(previewHandoff(ctx,pack),/正式学期/);
  Object.assign(state.term,fall);
  Object.assign(state.terms[0],fall);
  Object.assign(ctx.state.term,fall);
  Object.assign(ctx.state.terms[0],fall);
  assert.equal((await previewHandoff(ctx,pack)).items[0].status,'ready');
  await assert.rejects(read({term:{...term,phase:'春季'}}),/正式期次/);
});
function fixture() {
  const me=user('admin','管理员','admin'),room={id:'a',termId:'t',name:old().className,leadId:'lead'};
  const state={me,features:{multiAssistant:true,multiLead:true,institutionalHandoff:true},
    term:{...term,id:'t'},terms:[{...term,id:'t'}],classes:[room],records:[],
    users:[me,user('owner','原组长','leader'),user('lead','主讲','lead'),
      user('new.teacher','新老师','assistant'),user('other','另一位','assistant')],
    students:[{id:'p',termId:'t',classId:'a',name:old().name,code:old().code,assistantId:'new.teacher',active:true,epoch:1}]};
  const calls=[];
  const ctx={state:structuredClone(state),config,role:'admin',async api(route,body,method,headers) {
    calls.push({route,body,method,headers});
    if(route==='/api/config')return ctx.liveConfig||config;
    if(route.startsWith('/api/state?'))return structuredClone(state);
    if(route==='/api/backups')return ctx.backup?.() || {backup:{name:'demo-only'}};
    assert.equal(route,pathOf);
    if(ctx.fail)ctx.fail(body);
    const record=value=>({record:{...value,id:'saved',fileId:value.image?'demo-image':null,termId:body.termId},duplicate:false});
    return body.records?{results:body.records.map(record)}:record(body);
  }};
  return {ctx,state,calls,writes:()=>calls.filter(c=>c.body)};
}

test('个人迁移、私有建班和机构交接三个入口禁止混用，交接包必填完整身份',async()=>{
  for(const flags of [{privateOnly:true},{institutionalHandoff:false},{ownerUsername:''},{ownerName:''},
    {term:{...term,phase:'同步实验'}},{students:[old(),old()]},...['targetUsername','className','code','name']
      .map(key=>({students:[{...old(),[key]:''}]}))])await assert.rejects(read(flags));
  await assert.rejects(readSetupFolder(folder(sample())),/机构交接/);
  await assert.rejects(readLegacyFolder(folder(sample())),/机构交接/);
  assert.throws(()=>planLegacy(sample(),{}),/机构交接/);
});

test('普通旧档案支持第二联席，个人资料不得交到共带的班级或非本人档案',async()=>{
  const {state}=fixture(),s=state.students[0];s.secondaryAssistantId='owner';
  state.me=state.users.find(u=>u.id==='owner');
  const normal=await readLegacyFolder(folder(sample({institutionalHandoff:false})));
  const plan=planLegacy(normal,state);
  assert.equal(plan.items[0].status,'ready');
  let saved=0;
  await submitLegacy({state,me:state.me,termId:'t',writable:true,signal:new AbortController().signal,
    api:async(url,body)=>{
      if(!body)return state;
      assert.equal(url,'/api/records');saved++;return {record:{...body,id:'r'}};
    }},plan,approved);
  assert.equal(saved,1);
  state.classes[0].leadId=null;
  assert.equal(planLegacy({...normal,privateOnly:true},state).items[0].status,'skipped');
  state.features.multiAssistant=false;
  assert.equal(planLegacy(normal,state).items[0].status,'skipped');
});

test('仅管理员、已开放正式学期、已启用功能、原作者与机构匹配才能预览',async()=>{
  const pack=await read();
  for(const modify of [
    ({ctx})=>ctx.state.me.role='leader',({ctx})=>ctx.role='assistant',
    ({ctx})=>ctx.state.features.institutionalHandoff=false,({state})=>state.features.institutionalHandoff=false,
    ({state})=>state.term.archived=true,({ctx})=>ctx.state.terms[0].phase='实验',
    ({state})=>state.users[1].role='assistant',({state})=>state.users[1].active=false,
    ({state})=>state.users[1].name='另一组长',({state})=>state.me.id='switched',
    ({ctx})=>ctx.liveConfig={...config,demo:false,accounts:[]}
  ]) {
    const f=fixture();modify(f);
    await assert.rejects(previewHandoff(f.ctx,pack));
    assert.deepEqual(f.writes(),[]);
  }
});

test('姓名、学号、班级、现任、在读状态均精确核对，第二联席须由服务端声明',async()=>{
  for(const row of [{name:'小舟1234'},{code:'x032'},{className:'另一班'},{targetUsername:'other'}]) {
    const {ctx,writes}=fixture(),plan=await previewHandoff(ctx,await read({students:[{...old(),...row}]}));
    assert.ok(plan.groups[0].error);
    await assert.rejects(commitHandoff(ctx,plan,approved));
    assert.deepEqual(writes(),[]);
  }
  const {ctx,state}=fixture(),pack=await read();
  state.students[0].active=false;
  assert.ok((await previewHandoff(ctx,pack)).groups[0].error);
  Object.assign(state.students[0],{active:true,assistantId:'other',secondaryAssistantId:'new.teacher'});
  assert.equal((await previewHandoff(ctx,pack)).items[0].status,'ready');
  state.features.multiAssistant=false;
  assert.ok((await previewHandoff(ctx,pack)).groups[0].error);
});

test('先确认和备份，备份前后重新核对分工，机构变动后绝不继续写记录',async()=>{
  for(const mode of ['unconfirmed','school','backup','transfer','lead']) {
    const {ctx,state,writes}=fixture(),plan=await previewHandoff(ctx,await read());
    if(mode==='school')ctx.liveConfig={...config,demo:false,accounts:[]};
    if(mode==='backup')ctx.backup=()=>{throw new Error('备份失败');};
    if(mode==='transfer')ctx.backup=()=>{state.students[0].epoch++;};
    if(mode==='lead')ctx.backup=()=>{state.classes[0].leadId=null;};
    await assert.rejects(commitHandoff(ctx,plan,mode==='unconfirmed'?{}:approved));
    assert.deepEqual(writes().map(c=>c.route),['backup','transfer','lead'].includes(mode)?['/api/backups']:[]);
  }
});

test('交接 1201 条文本最多 40 条一批，全程只取一次完整档案和两次精简名单',async()=>{
  const {ctx,calls,writes}=fixture(),pack=await read({students:[old(1201)]});
  const plan=await previewHandoff(ctx,pack);
  const progress=[];
  assert.equal(await commitHandoff(ctx,plan,{confirmed:true,progress:x=>progress.push(x.done)}),'');
  assert.equal(progress.at(-1),1201);assert.ok(plan.items.every(i=>i.status==='saved'));
  const all=writes(),batches=all.slice(1);
  assert.equal(all[0].route,'/api/backups');
  assert.equal(batches.length,31);
  assert.ok(batches.slice(0,-1).every(req=>req.body.records.length===40));
  assert.equal(batches.at(-1).body.extra.legacySourceId,'origin-1200');
  for(const req of batches) {
    assert.equal(req.method,'POST');assert.equal(req.route,pathOf);
    assert.deepEqual(req.body.term,term);assert.equal(req.body.termId,'t');
    assert.match(req.headers['Idempotency-Key'],/^handoff\.[a-f0-9]{64}$/);
    assert.ok(Buffer.byteLength(JSON.stringify(req.body))<=5*1024*1024);
  }
  assert.equal(calls.filter(c=>c.route.startsWith('/api/state?') && !c.route.includes('compact=1')).length,1);
  assert.equal(calls.filter(c=>c.route.includes('compact=1')).length,2);
});

test('按编码后大小分包，超 5 MiB 的单张原图独立提交',async t=>{
  const original=globalThis.FileReader;
  globalThis.FileReader=class {
    async readAsDataURL(blob) {
      this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  };
  t.after(()=>{if(original)globalThis.FileReader=original;else delete globalThis.FileReader;});
  const {ctx,writes}=fixture();
  const images=[2,2,4,1].map((size,i)=>{
    const image=new File([Buffer.from([0xff,0xd8,0xff]),Buffer.alloc(size*1024*1024)],i+'.jpg');
    Object.defineProperty(image,'webkitRelativePath',{value:'包/images/'+i+'.jpg'});
    return image;
  });
  const pack=sample({students:[{...old(),records:images.map((_,i)=>source(i,{type:'board',image:'images/'+i+'.jpg'}))}]});
  const [manifest]=folder(pack);
  Object.defineProperty(manifest,'webkitRelativePath',{value:'包/manifest.json'});
  const data=await readHandoffFolder([manifest,...images]);
  const plan=await previewHandoff(ctx,data);
  await commitHandoff(ctx,plan,approved);
  const batches=writes().slice(1);
  assert.equal(batches.length,4);assert.ok(batches.every(r=>!r.body.records && r.body.image));
  assert.ok(Buffer.byteLength(JSON.stringify(batches[2].body))>5*1024*1024);
});

test('仅服务明确标出的冲突可跳过重试，普通归属变更立即停止',async()=>{
  const {ctx,writes}=fixture(),plan=await previewHandoff(ctx,await read({students:[old(3)]}));
  ctx.fail=body=>{
    if(body.records.length===3)throw Object.assign(new Error('第 2 条，同图原作者冲突'),{status:409,code:'handoff_conflict'});
  };
  await commitHandoff(ctx,plan,approved);
  assert.deepEqual(plan.items.map(r=>r.status),['saved','blocked','saved']);
  assert.deepEqual(writes().at(-1).body.records.map(r=>r.extra.legacySourceId),['origin-0','origin-2']);
  const next=await previewHandoff(ctx,await read({students:[old(41)]}));
  ctx.fail=()=>{throw Object.assign(new Error('第 1 条，归属已变更'),{status:409,code:'conflict'});};
  assert.match(await commitHandoff(ctx,next,approved),/停止/);
  assert.ok(next.items.every(r=>r.status==='ready'));
});

test('真实本机机构模拟响应丢失，重新选包仅补写剩余记录，原组长不获得已转出档案权限',async t=>{
  const parent=realpathSync(tmpdir()),temp=mkdtempDisposableSync(path.join(parent,'shuangti-handoff-client-'));
  const server=await start({host:'127.0.0.1',port:0,publicURL:'',demo:true,dataDir:temp.path});
  t.after(async()=>{
    await server.close();
    assert.equal(path.dirname(realpathSync(temp.path)),parent);
    assert.match(path.basename(temp.path),/^shuangti-handoff-client-[\w-]+$/);
    temp.remove();
  });
  const cfg=await (await fetch(server.url+'/api/config')).json();
  async function client(username) {
    const account=cfg.accounts.find(a=>a.username===username);
    const headers={'X-Role':account.role,'Content-Type':'application/json'};
    const api=async(route,body,method=body?'POST':'GET',extra={})=>{
      const response=await fetch(server.url+route,{method,headers:{...headers,...extra},body:JSON.stringify(body)});
      if(response.headers.has('set-cookie'))headers.cookie=response.headers.get('set-cookie').split(';')[0];
      const data=await response.json();
      assert.equal(response.status,200,route+' '+(data.error || ''));
      return data;
    };
    await api('/api/login',account);
    return api;
  }
  const admin=await client('admin'),owner=cfg.accounts.find(a=>a.role==='leader');
  const {term:{id:termId}}=await admin('/api/terms',term);
  const {class:room}=await admin('/api/classes',{termId,name:old().className,leadId:'zhou'});
  const {student}=await admin('/api/students',{termId,name:old().name,code:old().code,classId:room.id,assistantId:'lu'});
  const adminState=await admin('/api/state?termId=autumn&compact=1'),requests=[];
  let lost=true;
  const ctx={role:'admin',config:cfg,state:adminState,async api(...args) {
    requests.push(args[0]);
    const result=await admin(...args);
    if(args[0]===pathOf && lost){lost=false;throw Object.assign(new Error('模拟断线'),{status:0,network:true});}
    return result;
  }};
  const files=folder(sample({ownerUsername:owner.username,ownerName:owner.name,students:[{...old(41),targetUsername:'lu'}]}));
  const preview=async()=>previewHandoff(ctx,await readHandoffFolder(files));
  const initial=await preview();
  assert.match(await commitHandoff(ctx,initial,approved),/模拟断线/);
  assert.equal(initial.items.filter(i=>i.status==='unknown').length,40);
  const retry=await preview();
  assert.equal(retry.items.filter(i=>i.status==='duplicate').length,40);
  assert.equal(await commitHandoff(ctx,retry,approved),'');
  assert.ok((await preview()).items.every(i=>i.status==='duplicate'));
  assert.equal(requests.filter(r=>r===pathOf).length,2);
  const current='/api/state?termId='+termId;
  const {records,students}=await admin(current);
  assert.equal(records.length,41);assert.ok(records.every(r=>r.authorId===owner.username && r.studentId===student.id));
  assert.equal(students[0].epoch,student.epoch);assert.equal(students[0].assistantId,'lu');
  for(const [name,n] of [[owner.username,0],['zhou',41],['lu',41]]) {
    const api=await client(name);
    assert.equal((await api(current)).records.length,n);
  }
});
