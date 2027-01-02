'use strict';
// node --test tests/class-scope.cjs — no browser, service or student data required.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {registerHooks}=require('node:module');
const {pathToFileURL}=require('node:url');

// Use the real contact, roster and HTML helpers. Only dialogs and lesson labels
// are replaced so that we can submit forms directly to a recording API.
globalThis.document={body:{dataset:{},append(){}},createElement:()=>({remove(){}}),querySelector:()=>null};
globalThis.location={search:''};
globalThis.window=new EventTarget();
const base=pathToFileURL(require.resolve('../public/base.js')).href;
const asModule=source=>({url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true});
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='./base.js')return asModule(`
    export * from "${base}";
    export const modal=(...args)=>globalThis.dialog(...args),toast=text=>{globalThis.notice=text};
  `);
  if(specifier==='./learning/model.js')return asModule(`
    export const lessonOf=()=>'',questionOf=()=>'',qas=new Set(),types={},
      isWrong=()=>false,partsOf=()=>[],verdictOf=()=>'',topicsOf=()=>[],newestFirst=()=>0;
  `);
  const result=next(specifier,context);
  return result.url.endsWith('.js')?{...result,format:'module'}:result;
}});
const {teachingScope,sendMessage,sendTask,renderMessages,openTask}=require('../public/sharing.js');
const {renderLead}=require('../public/lead.js');
hooks.deregister();

let current;
globalThis.dialog=(title,html,{onSubmit}={})=>{
  const boxes=Array.from(html.matchAll(/name="recipient" value="([^"]+)" data-r="([^"]+)" (checked)?/g),
    ([,value,r,checked])=>({value,dataset:{r},checked:!!checked}));
  const groups=Array.from(html.matchAll(/data-set-group="([^"]+)"/g),([,setGroup])=>({dataset:{setGroup}}));
  const fields={toId:{value:html.match(/<option value="([^"]+)" selected/)?.[1]},studentId:{value:''}};
  const events=new EventTarget();
  current={html,dataset:{},elements:fields,groups,boxes,
    addEventListener:events.addEventListener.bind(events),
    dispatchEvent:events.dispatchEvent.bind(events),
    querySelector(name){return fields[name.match(/^\[name=(\w+)\]$/)?.[1]];},
    querySelectorAll(name){
      if(name==='[data-set-group]')return groups;
      if(name==='[name=recipient]:checked')return boxes.filter(b=>b.checked);
      if(name==='[name=recipient]')return boxes;
      throw new Error('Unexpected selector '+name);
    },
    submit(){return onSubmit({title:'练习',body:'练习内容'},this);}
  };
  return current;
};
function fixture(role='lead',classId='A'){
  current=null;globalThis.notice='';
  const assistant=id=>({id,role:'assistant',name:id});
  const pupil=(id,cls,teacher)=>({id,classId:cls,name:id,code:id,assistantId:teacher});
  const users=[assistant('b'),assistant('shared'),assistant('a'),{...assistant('off'),active:false},
    {...assistant('blocked'),canContact:false},{id:'other',role:'lead',name:'另一位主讲'}];
  const students=[pupil('b1','B','b'),pupil('b2','B','shared'),pupil('a1','A','a'),
    pupil('a2','A','shared'),{...pupil('left','A','b'),active:false},
    pupil('a3','A','off'),pupil('a4','A','blocked'),pupil('c1','C','')];
  return {role,classId,canSend:true,params:{},settings:{},sent:[],
    state:{me:{id:'me',role},term:{id:'term'},users,students,records:[],tasks:[],messages:[],
      classes:['A','B','C'].map(id=>({id,name:id+' 班'}))},
    async api(url,body){
      if(url.startsWith('/api/state?'))return this.state;
      this.sent.push({url,body});
      if(url==='/api/messages')return {messages:body.toIds.map(toId=>({fromId:this.state.me.id,toId,termId:body.termId}))};
    },async refresh(){},syncSoon(){}};
}
const ids=(ctx,role)=>teachingScope(ctx,role).people.map(u=>u.id);

function coTaught(primary){
  const ctx=fixture(),s=ctx.state;
  s.features={multiLead:true};
  Object.assign(s.classes[0],{leadId:primary?'me':'other',secondaryLeadId:primary?'other':'me'});
  Object.assign(s.classes[1],{leadId:'other'});
  s.users.push({id:'group',name:'值班组长',role:'leader'});
  return ctx;
}
for(const primary of [true,false])test((primary?'第一位':'第二位')+'主讲可向本班联席及组长派任务、发消息，无同班主讲和他班联席',async()=>{
  const ctx=coTaught(primary);
  for(const cls of ['A','']){
    ctx.classId=cls;
    assert.deepEqual(ids(ctx),['shared','a','group']);
    assert.deepEqual(ids(ctx,'assistant'),['shared','a','group']);
  }
  ctx.classId='B';assert.deepEqual(ids(ctx),[]);
  ctx.classId='A';sendTask(ctx);
  assert.match(current.elements.studentId.innerHTML,/value="a2"/);
  assert.doesNotMatch(current.elements.studentId.innerHTML,/value="b2"/);
  current.elements.studentId.value='a2';await current.submit();
  assert.equal(ctx.sent[0].body.toId,'shared');
  sendMessage(ctx);
  current.groups.find(g=>g.dataset.setGroup==='all').onclick();
  await current.submit();
  assert.deepEqual(ctx.sent[1].body.toIds,['shared','a','group']);
});
test('共同主讲被调离后，全部班级下已打开的关联任务也须重新核对',async()=>{
  const ctx=coTaught(false);
  ctx.classId='';
  sendTask(ctx,ctx.state.students[2]);
  current.elements.studentId.value='a1';
  ctx.state.classes[0].secondaryLeadId=null;
  await assert.rejects(current.submit(),/分工已更新/);
  assert.equal(ctx.sent.length,0);
});

function coAssigned(){
  const ctx=coTaught(false);
  ctx.state.features.multiAssistant=true;
  const person=ctx.state.students.find(s=>s.id==='a1');
  Object.assign(person,{secondaryAssistantId:'b',epoch:3});
  const record={id:'record-1',studentId:person.id,title:'第六题'};
  ctx.state.records=[record];
  return {ctx,person,record};
}
test('共带学生的原题固定学生，只列两位在岗负责人，主讲明确选择一人后才能发送',async()=>{
  const {ctx,person,record}=coAssigned();
  sendTask(ctx,person,record);
  const form=current,{toId,studentId}=form.elements;
  assert.equal(toId.disabled,false);
  assert.equal(studentId.disabled,true);
  assert.match(form.html,/两位老师共带/);
  assert.match(form.html,/value="a"/);
  assert.match(form.html,/value="b"/);
  assert.doesNotMatch(form.html,/value="(?:shared|group|other)"|data-multiple/);
  assert.match(studentId.innerHTML,/value="a1"/);
  assert.doesNotMatch(studentId.innerHTML,/不关联学生|value="b1"/);
  await assert.rejects(form.submit(),/请选择一位接收老师/);
  toId.value='group';await assert.rejects(form.submit(),/分工已更新/);
  assert.equal(ctx.sent.length,0);
  toId.value='b';toId.onchange();studentId.value='b1';
  await form.submit();
  const {body}=ctx.sent[0];
  assert.equal(body.toId,'b');assert.equal(body.toIds,undefined);
  assert.equal(body.studentId,'a1');assert.equal(body.recordId,'record-1');
});
test('主讲可向仅共带本班的另一位联席群发，普通任务只允许关联负责学生',async()=>{
  const {ctx,person}=coAssigned();
  assert.deepEqual(ids(ctx),['b','shared','a','group']);
  sendMessage(ctx);
  current.groups.find(g=>g.dataset.setGroup==='assistant').onclick();
  await current.submit();
  assert.deepEqual(ctx.sent[0].body.toIds,['b','shared','a']);
  sendTask(ctx,null,null,'b');
  assert.match(current.elements.studentId.innerHTML,/value="a1"/);
  assert.doesNotMatch(current.elements.studentId.innerHTML,/value="b1"/);
  current.elements.studentId.value=person.id;
  await current.submit();
  assert.equal(ctx.sent[1].body.toId,'b');
  assert.equal(ctx.sent[1].body.studentId,person.id);
  delete ctx.state.features.multiAssistant;
  assert.deepEqual(ids(ctx),['shared','a','group']);
});
test('主负责老师停用后仅显示共带老师，转交或撤销联系权限立即阻止关联任务',async()=>{
  const {ctx,person,record}=coAssigned();
  ctx.state.users.find(u=>u.id==='a').active=false;
  sendTask(ctx,person,record);
  assert.equal(current.elements.toId.value,'b');
  assert.equal(current.elements.toId.disabled,true);
  ctx.state.users.find(u=>u.id==='b').canContact=false;
  await assert.rejects(current.submit(),/分工已更新/);
  ctx.state.users.find(u=>u.id==='b').canContact=true;
  person.secondaryAssistantId=null;
  await assert.rejects(current.submit(),/分工已更新/);
  assert.equal(ctx.sent.length,0);
});

test('同班联席去重，排除已退出、停用和不可联系的分工',()=>{
  const ctx=fixture();
  ctx.state.students.push({...ctx.state.students[2],id:'a5'});
  assert.deepEqual(ids(ctx),['shared','a']);
  ctx.classId='B';assert.deepEqual(ids(ctx),['b','shared']);
  ctx.classId='';assert.deepEqual(ids(ctx,'assistant'),['b','shared','a']);
  assert.deepEqual(ids(fixture('assistant')),['b','shared','a','other']);
  assert.deepEqual(ids(fixture('admin')),['b','shared','a','other']);
});
test('本班全部联席和全选都只向本班发送',async()=>{
  for(const group of ['assistant','all']){
    const ctx=fixture();sendMessage(ctx);
    assert.equal(current.dataset.composeMessage,'true');
    assert.match(current.html,/「A 班」/);
    current.groups.find(g=>g.dataset.setGroup===group).onclick();
    await current.submit();
    assert.deepEqual(ctx.sent[0].body.toIds,['shared','a']);
  }
});
test('主讲选全部班级、管理员和联席群发保留原来的联系人范围',async()=>{
  for(const ctx of [fixture('lead',''),fixture('admin'),fixture('assistant')]){
    sendMessage(ctx);
    assert.doesNotMatch(current.html,/本班全部联席|仅列出/);
    current.groups.find(g=>g.dataset.setGroup==='all').onclick();
    await current.submit();
    assert.deepEqual(ctx.sent[0].body.toIds,['b','shared','a','other']);
  }
});
test('兼带两班的联席只能选择当前班的学生，切换联席同步更新名单',async()=>{
  const ctx=fixture();sendTask(ctx);
  assert.equal(current.dataset.composeTask,'true');
  assert.doesNotMatch(current.html,/<option value="b"/);
  const {toId,studentId}=current.elements;
  assert.equal(toId.value,'shared');
  assert.match(studentId.innerHTML,/value="a2"/);
  assert.doesNotMatch(studentId.innerHTML,/value="b2"/);
  toId.value='a';toId.onchange();
  assert.doesNotMatch(studentId.innerHTML,/value="a2"/);
  assert.match(studentId.innerHTML,/value="a1"/);
  studentId.value='a1';await current.submit();
  assert.equal(ctx.sent[0].body.studentId,'a1');
  assert.equal(ctx.sent[0].body.toId,'a');
});
test('发送前转交，已打开的表单不会继续发给原联席',async()=>{
  const ctx=fixture();
  sendTask(ctx,ctx.state.students[2]);const task=current;
  task.elements.studentId.value='a1';
  sendMessage(ctx,'a');const message=current;
  ctx.state.students[2].assistantId='shared';
  await assert.rejects(task.submit(),/分工已更新/);
  await assert.rejects(message.submit(),/分工已更新/);
  task.elements.toId.onchange();
  assert.doesNotMatch(task.elements.studentId.innerHTML,/value="a1"/);
  assert.equal(ctx.sent.length,0);
});
test('原联席仍在本班任教时，也不能将已转交的学生关联到旧分工',async()=>{
  const ctx=fixture();
  ctx.state.students.push({...ctx.state.students[2],id:'a5',code:'a5',name:'a5'});
  sendTask(ctx,null,null,'a');
  current.elements.studentId.value='a1';
  ctx.state.students[2].assistantId='shared';
  assert.ok(ids(ctx).includes('a'));
  await assert.rejects(current.submit(),/分工已更新/);
  assert.equal(ctx.sent.length,0);
  current.elements.toId.onchange();
  assert.doesNotMatch(current.elements.studentId.innerHTML,/value="a1"/);
  assert.match(current.elements.studentId.innerHTML,/value="a5"/);
  current.elements.studentId.value='a5';
  await current.submit();
  assert.equal(ctx.sent[0].body.studentId,'a5');
});
test('班级无人负责时不回退到其他班的接收人',()=>{
  const ctx=fixture('lead','C'),page={};
  renderLead(ctx,page);
  assert.doesNotMatch(page.innerHTML,/data-task-to|data-message-to/);
  assert.match(page.innerHTML,/本班还没有可联系的联席/);
  sendMessage(ctx);sendTask(ctx);
  assert.equal(current,null);assert.match(globalThis.notice,/当前班级/);
});
test('跨班来信仍可查阅，详情提示切换后再回复，任务详情保留任务编号',()=>{
  const ctx=fixture(),page={};
  ctx.state.messages=[{id:'m',fromId:'b',toId:'me',title:'B 班来信',read:true}];
  renderMessages(ctx,page);
  assert.match(page.innerHTML,/B 班来信/);
  page.onclick({target:{closest:s=>s==='[data-msg]'?{dataset:{msg:'m'}}:null}});
  assert.match(current.html,/全部班级/);assert.doesNotMatch(current.html,/data-reply/);
  openTask(ctx,{id:'task',fromId:'me',toId:'b'});
  assert.equal(current.dataset.taskId,'task');
  assert.equal(current.dataset.watch,'task');
  const fields={};current.querySelector=name=>fields[name]??={};
  ctx.state.tasks=[{id:'task',done:true,feedback:'组长已核对'}];
  current.dispatchEvent(new Event('st-live'));
  assert.equal(fields['[data-live-feedback]'].textContent,'组长已核对');
  assert.match(fields['[data-task-status]'].innerHTML,/已完成/);
});
