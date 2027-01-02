import test from 'node:test';
import assert from 'node:assert/strict';
import {classLeadIds,sharedLeadLabels,teachingClasses,studentAssistantIds,isStudentAssistant} from '../public/class-leads.js';
import {createRecord,updateRecord} from '../public/learning/io.js';

// Keep the actual table, class filter and assignment rendering. Only the DOM
// is synthetic. Include out-of-scope records to exercise the UI's guardrails.
function node(){
  const children=new Map();
  return {value:'',dataset:{},options:[],addEventListener(){},removeEventListener(){},remove(){},
    append(child){this.child=child;},replaceChildren(child){this.child=child;},
    querySelectorAll:()=>[],querySelector(selector){
      if(!children.has(selector))children.set(selector,node());
      return children.get(selector);
    }};
}
globalThis.document={body:{dataset:{}},createElement:node};
globalThis.location={search:''};
globalThis.window={};
const {renderLearning}=await import('../public/learning/index.js');
const {renderAssignment}=await import('../public/assignment.js');
const {renderLead}=await import('../public/lead.js');
const {shell}=await import('../public/shell.js');
const {teachingScope}=await import('../public/sharing.js');
const {inScope,relevant}=await import('../public/base.js');
function fixture(id='second'){
  const users=[{id:'first',role:'lead',name:'甲<老师>'},{id:'second',role:'lead',name:'乙老师'},
    {id:'helper',role:'assistant',name:'联席甲'},{id:'group',role:'leader',name:'组长甲'}];
  const classes=[{id:'shared',termId:'t',name:'共同班',leadId:'first',secondaryLeadId:'second'},
    {id:'other',name:'其他班',leadId:'outsider'},
    {id:'past',termId:'earlier',name:'历史班',leadId:'first',secondaryLeadId:'second'}];
  const students=classes.map((room,i)=>({id:'s'+i,classId:room.id,name:'学生'+i,code:'X'+i,assistantId:'helper'}));
  const records=students.map((person,i)=>({id:'r'+i,studentId:person.id,type:'board',title:'作答'+i,date:'2026-11-05'}));
  const state={features:{multiLead:true},me:users.find(u=>u.id===id),term:{id:'t'},users,classes,students,records,
    tasks:[],messages:[],links:[]};
  return {role:state.me.role,view:'classes',classId:'',state,config:{},settings:{},params:{},
    canSend:true,icon:()=>'',notifyTask:()=>{}};
}
function learning(ctx,view,params={}){
  const mount=node(),dispose=renderLearning({...ctx,view,params},mount);
  const page=mount.child.child;
  dispose();
  return page;
}
test('仅新版服务授权共同主讲，缺省、重复和空值不产生第二位老师',()=>{
  const {state}=fixture(),room=state.classes[0];
  assert.deepEqual(classLeadIds(state,room),['first','second']);
  for(const secondaryLeadId of [null,undefined,'','first']){
    assert.deepEqual(classLeadIds(state,{...room,secondaryLeadId}),['first']);
  }
  delete state.features;
  assert.deepEqual(classLeadIds(state,room),['first']);
  assert.deepEqual(teachingClasses(state),[]);
  assert.equal(sharedLeadLabels(state).size,0);
  state.classes=[{id:'old',name:'历史兼容班'}];
  assert.deepEqual(teachingClasses(state),state.classes);
});
for(const who of ['first','second'])test(who+' · 班级和学生各出现一次，显示两位主讲，原题只读，封存后不再派任务',()=>{
  const ctx=fixture(who),page={};
  const picker=shell(ctx);
  assert.equal(picker.match(/option value="shared"/g)?.length,1);
  assert.doesNotMatch(picker,/其他班|历史班/);
  renderLead(ctx,page);
  assert.match(page.innerHTML,/共同主讲 甲&lt;老师&gt;.*乙老师/);
  assert.doesNotMatch(page.innerHTML,/甲<老师>|其他班|历史班|学生1|学生2/);
  assert.equal(page.innerHTML.match(/data-profile="s0"/g)?.length,1);
  assert.match(page.innerHTML,/学生档案只读/);
  const list=learning(ctx,'students');
  const table=list.querySelector('[data-students]').innerHTML;
  assert.match(table,/共同主讲 甲&lt;老师&gt;.*乙老师/);
  assert.match(table,/作答0/);
  assert.match(table,/data-la="task"/);
  assert.doesNotMatch(table,/学生1|学生2|作答1|作答2|data-la="(?:edit|ask|collect|legacy)"/);
  assert.doesNotMatch(list.innerHTML,/导入旧档案/);
  assert.match(learning(ctx,'student',{id:'s1'}).innerHTML,/当前范围内找不到/);
  ctx.state.term.archived=true;
  const archived=learning(ctx,'student',{id:'s0',tab:'boards'});
  assert.match(archived.innerHTML,/共同主讲 甲&lt;老师&gt;.*乙老师/);
  assert.doesNotMatch(archived.innerHTML,/data-la="(?:task|edit|ask|collect)"/);
});
test('联席可联系已获准的两位主讲，停用或不可联系后不会由共同主讲标签恢复权限',()=>{
  const ctx=fixture('helper'),{state}=ctx;
  state.classes=state.classes.slice(0,1);
  state.users.find(u=>u.id==='group').canContact=false;
  const ids=()=>teachingScope(ctx).people.map(u=>u.id);
  assert.deepEqual(ids(),['first','second']);
  state.users[0].canContact=false;
  state.users[1].active=false;
  assert.deepEqual(ids(),[]);
});
test('组长分配名单中两位共同主讲仅作说明，不能受让学生或授权组长查档',()=>{
  const ctx=fixture('group'),{state}=ctx;
  state.assignment={classes:state.classes.slice(0,1),students:state.students.slice(0,1),users:state.users};
  state.students=[];state.classes=[];state.records=[];
  const page=node(),dispose=renderAssignment(ctx,page);
  assert.match(page.innerHTML,/共同主讲 甲&lt;老师&gt;、乙老师/);
  assert.equal(page.innerHTML.match(/option value="shared"/g)?.length,1);
  const results=page.querySelector('[data-as-results]');
  assert.match(results.innerHTML,/共同主讲 甲&lt;老师&gt;、乙老师/);
  assert.doesNotMatch(results.innerHTML,/data-as-(?:card|assign)="(?:first|second)"/);
  page.querySelector('#as-search').oninput();
  assert.match(results.innerHTML,/共同主讲 甲&lt;老师&gt;、乙老师/);
  assert.doesNotMatch(results.innerHTML,/data-profile|data-nav="student"/);
  dispose();
  assert.match(learning(ctx,'student',{id:'s0'}).innerHTML,/当前范围内找不到/);
});

function coAssigned(who='group'){
  const ctx=fixture(who),s=ctx.state;
  s.features.multiAssistant=true;
  Object.assign(s.students[0],{secondaryAssistantId:'group',active:true,epoch:3});
  s.students[1].assistantId=s.students[2].assistantId='outsider';
  return ctx;
}
test('共带只识别已启用的第二负责人，空值或重复值不重复计数',()=>{
  const {state}=coAssigned(),student=state.students[0];
  assert.deepEqual(studentAssistantIds(state,student),['helper','group']);
  for(const secondaryAssistantId of [undefined,null,'','helper'])
    assert.deepEqual(studentAssistantIds(state,{...student,secondaryAssistantId}),['helper']);
  delete state.features.multiAssistant;
  assert.deepEqual(studentAssistantIds(state,student),['helper']);
  assert.equal(isStudentAssistant(state,student,'group'),false);
  assert.equal(isStudentAssistant(state,student,''),false);
});
for(const who of ['helper','group'])test(who+' · 共带老师共享同一份档案，单人统计一次，可新增和修订，转交后旧页面不能保存',async()=>{
  const ctx=coAssigned(who),{state}=ctx;
  const person=state.students[0],record=state.records[0];
  assert.deepEqual(relevant(state).map(s=>s.id),['s0']);
  assert.deepEqual(inScope(state).map(r=>r.id),['r0']);
  const list=learning(ctx,'students').querySelector('[data-students]').innerHTML;
  assert.equal(list.match(/data-student="s0"/g)?.length,1);
  assert.doesNotMatch(list,/学生1|学生2|作答1|作答2/);
  assert.match(list,/共带 联席甲.*组长甲/);
  const profile=learning(ctx,'student',{id:'s0',tab:'boards'});
  assert.match(profile.innerHTML,/共带 联席甲.*组长甲/);
  assert.match(profile.querySelector('[data-tab-body]').innerHTML,/data-la="edit"/);
  const posts=[];
  const ui={state,me:state.me,termId:'t',writable:true,signal:new AbortController().signal,
    api:async(path,body,method)=>{posts.push({path,body,method});return {record};}};
  await createRecord(ui,person,{title:'练习'});
  await updateRecord(ui,person,record,{body:'已讲评'});
  assert.equal(posts[0].body.studentId,'s0');
  assert.equal(posts[1].path,'/api/records/r0');
  assert.deepEqual(posts.map(p=>p.method),['POST','PATCH']);
  state.students[0]={...person,assistantId:'other',secondaryAssistantId:null,epoch:4};
  await assert.rejects(updateRecord(ui,person,record,{body:'过期编辑'}),/不在当前可编辑/);
  assert.equal(posts.length,2);
  assert.match(learning(ctx,'student',{id:'s0'}).innerHTML,/当前范围内找不到/);
});
test('主讲按共带两人任意一位筛选都能看到同一名学生，均不可写，取消联系后隐藏跟进入口',()=>{
  const ctx=coAssigned('second');
  for(const assistantId of ['helper','group']){
    const html=learning(ctx,'students',{assistantId}).querySelector('[data-students]').innerHTML;
    assert.equal(html.match(/data-student="s0"/g)?.length,1);
    assert.match(html,/共带 联席甲、组长甲/);
    assert.doesNotMatch(html,/data-la="ask"/);
    assert.match(html,/data-la="task"/);
  }
  for(const u of ctx.state.users)u.canContact=false;
  const list=learning(ctx,'students').querySelector('[data-students]').innerHTML;
  assert.doesNotMatch(list,/data-la="task"/);
  const panel=learning(ctx,'student',{id:'s0',tab:'boards'});
  assert.doesNotMatch(panel.querySelector('[data-tab-body]').innerHTML,/data-la="(?:edit|task)"/);
});
