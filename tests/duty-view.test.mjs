import test from 'node:test';
import assert from 'node:assert/strict';
import {classDutyIndex,classDutiesView,dutyLabel,dutyTag} from '../public/duty-view.js';

const mark=(classId,assistantId,kind)=>({classId,assistantId,kind});
const pupils=(classId,assistantId,n)=>Array.from({length:n},(_,i)=>({
  id:[classId,assistantId,i].join('-'),classId,assistantId,active:true
}));
function state(role='lead'){
  const users=['a','b','c'].map(id=>({id,role:id==='c'?'leader':'assistant',name:id==='c'?'丙':'同名',active:true}));
  const classes=['one','two'].map(id=>({id,name:id,leadId:'teacher',termId:'open'}));
  const students=[...pupils('one','a',10),...pupils('one','b',9),...pupils('one','c',1),
    ...pupils('two','a',1),...pupils('two','c',7)];
  return {me:{role,id:'teacher'},term:{id:'open'},classes,users,students,records:[],tasks:[]};
}

test('旧服务没有标记时按本班全部在读学生推断，同名老师分开，另一班不串标记',()=>{
  const s=state(),before=structuredClone(s);
  const one=classDutiesView(s,'one'),two=classDutiesView(s,'two');
  assert.deepEqual(one.map(dutyLabel),['跟课建议','跟课建议','仅答疑建议']);
  assert.deepEqual(two.map(dutyLabel),['仅答疑建议','跟课建议']);
  assert.deepEqual(one[0],{assistantId:'a',name:'同名',count:10,kind:'follow',explicit:false});
  assert.deepEqual(two[0],{...one[0],count:1,kind:'qa'});
  assert.deepEqual(s,before);
  s.students=[...pupils('one','a',3),...pupils('one',null,20)];
  assert.deepEqual(classDutiesView(s,'one').map(dutyLabel),['待核对']);
});

test('明确分工优先于人数，已标记待核对也不推断，跨班可指定不同分工',()=>{
  const s=state('admin');
  s.classDuties=[mark('one','a','qa'),mark('one','b','review'),mark('one','c','follow'),mark('two','a','follow')];
  const rows=classDutiesView(s,'one');
  assert.deepEqual(rows.map(dutyLabel),['仅答疑','待核对','跟课']);
  assert.ok(rows.every(r=>r.explicit&&!dutyTag(r).includes('建议')));
  assert.equal(dutyLabel(classDutyIndex(s).get('two').get('a')),'跟课');
  s.term.archived=true;
  assert.deepEqual(classDutiesView(s,'one'),rows);
});

test('忽略停用、退出、转交、其他学期和越权分工，冲突或破损的标记只提示核对',()=>{
  const s=state();
  s.users[1].active=false;
  s.users.push({id:'lead',role:'lead',name:'主讲'});
  s.students.push(...pupils('one','lead',3),...pupils('one','unknown',2),null,
    {classId:'one',assistantId:'a',termId:'other'},{classId:'one',assistantId:'a',active:false});
  s.classDuties=[null,mark('one','b','follow'),mark('one','a','qa'),mark('one','a','follow'),
    mark('one','c','invalid'),{...mark('two','a','follow'),termId:'other'}];
  assert.deepEqual(classDutiesView(s,'one').map(r=>[r.count,r.kind,r.explicit]),[[10,'review',false],[1,'review',false]]);
  assert.equal(dutyLabel(classDutiesView(s,'two')[0]),'仅答疑建议');
  s.students=s.students.filter(p=>p?.assistantId!=='a');
  assert.ok(!classDutyIndex(s).get('one').has('a'));
  s.classes[0].leadId='different';
  assert.deepEqual(classDutiesView(s,'one'),[]);
  for(const broken of [null,{},state('assistant'),{...s,term:null},{...s,classes:null},{...s,users:null}]){
    assert.deepEqual(classDutiesView(broken,'one'),[]);
  }
});

test('组长只能按完整分配名单推断，不回退到个人教学名单，封存后不展示跨班名单',()=>{
  const s=state('leader'),{classes,users,students}=s;
  s.assignment={classes,users,students};
  s.students=pupils('one','a',1);
  s.users=[];
  s.classDuties=[mark('one','c','follow')];
  const rows=classDutiesView(s,'one');
  assert.deepEqual(rows.map(r=>r.count),[10,9,1]);
  assert.deepEqual(rows.map(dutyLabel),['跟课建议','跟课建议','跟课']);
  assert.equal(s.students.length,1);
  assert.deepEqual(classDutiesView({...s,assignment:undefined},'one'),[]);
  assert.deepEqual(classDutiesView({...s,term:{...s.term,archived:true}},'one'),[]);
});

test('双主讲功能启用后第二位主讲可查看本班分工，其他班的分工不可见',()=>{
  const s=state();
  s.me.id='second';
  s.classes[0].secondaryLeadId=s.me.id;
  assert.deepEqual(classDutiesView(s,'one'),[]);
  s.features={multiLead:true};
  assert.equal(classDutiesView(s,'one').length,3);
  assert.deepEqual(classDutiesView(s,'two'),[]);
});

test('主讲看板及班级明细按班显示标签，不把仅答疑计作跟课，不给停用老师增加联系入口',async()=>{
  globalThis.document={body:{dataset:{}}};globalThis.location={search:''};globalThis.window={};
  const {renderLead}=await import('../public/lead.js');
  const s=state();
  s.users[1].active=false;
  s.users[2].canContact=false;
  s.classDuties=[mark('one','a','qa'),mark('two','a','follow')];
  const ctx={state:s,view:'home',role:'lead',canSend:true,classId:'',params:{}},page={};
  renderLead(ctx,page);
  assert.match(page.innerHTML,/2 位负责老师/);
  assert.match(page.innerHTML,/账号已停用 · 9 人待转交/);
  assert.match(page.innerHTML,/data-people="a" data-class="one"[^]*?>仅答疑<\/small>/);
  assert.match(page.innerHTML,/data-people="a" data-class="two"[^]*?>跟课<\/small>/);
  assert.doesNotMatch(page.innerHTML,/data-(?:task|message)-to="[bc]"/);
  ctx.view='classes';ctx.classId='one';
  renderLead(ctx,page);
  assert.match(page.innerHTML,/>仅答疑<\/small>/);
  assert.doesNotMatch(page.innerHTML,/>跟课<\/small>/);
});

test('组长搜到单个学生时保留全班推断，名单缺失时没有操作入口',async()=>{
  globalThis.document={body:{dataset:{}}};globalThis.location={search:''};globalThis.window={};
  const {renderAssignment}=await import('../public/assignment.js');
  const s=state('leader');
  const ctx={state:s,role:'leader',settings:{},canSend:true};
  const nodes=new Map();
  function node(selector){
    if(!nodes.has(selector))nodes.set(selector,{
      dataset:{},options:[],addEventListener(){},removeEventListener(){},
      querySelector:node,querySelectorAll:()=>[]
    });
    return nodes.get(selector);
  }
  const page=node('page');
  renderAssignment(ctx,page);
  assert.match(page.innerHTML,/分配名单暂不可用/);
  assert.doesNotMatch(page.innerHTML,/data-as-(?:assign|transfer)/);
  s.assignment={users:s.users,classes:s.classes,students:s.students.map(p=>({...p,code:p.id,name:p.id}))};
  s.students=[];s.records=[];
  const dispose=renderAssignment(ctx,page);
  const result=node('[data-as-results]'),search=node('#as-search');
  assert.match(result.innerHTML,/data-as-group="one"/);
  search.value='one-c-0';search.oninput();
  assert.equal(result.innerHTML.match(/data-as-student=/g)?.length,1);
  assert.match(result.innerHTML,/>仅答疑建议<\/small>/);
  assert.doesNotMatch(result.innerHTML,/data-profile|data-nav="student"/);
  dispose();
});

test('九名学生共带按人只计一次，双方各记一人，转班分工分别认定',async()=>{
  const s=state();
  s.features={multiAssistant:true};
  s.students=[...pupils('one','a',9),...pupils('two','a',1)];
  for(const p of s.students)p.secondaryAssistantId='b';
  s.classDuties=[mark('one','b','qa'),mark('two','b','follow')];
  const rows=classDutiesView(s,'one');
  assert.deepEqual(rows.map(r=>[r.assistantId,r.count,dutyLabel(r)]),[['a',9,'跟课建议'],['b',9,'仅答疑']]);
  assert.equal(dutyLabel(classDutyIndex(s).get('two').get('b')),'跟课');
  globalThis.document={body:{dataset:{}}};globalThis.location={search:''};globalThis.window={};
  const {renderLead}=await import('../public/lead.js');
  const ctx={state:s,view:'home',role:'lead',canSend:true,classId:'one',params:{}},page={};
  renderLead(ctx,page);
  assert.match(page.innerHTML,/9 位学生，2 位负责老师/);
  assert.equal(page.innerHTML.match(/负责 9 位学生/g)?.length,2);
  ctx.view='classes';renderLead(ctx,page);
  assert.equal(page.innerHTML.match(/data-profile="one-a-0"/g)?.length,2);
  assert.equal(page.innerHTML.match(/>与同名（[ab]）共带</g)?.length,18);
  s.students[0].secondaryAssistantId='a';
  assert.deepEqual(classDutiesView(s,'one').map(r=>r.count),[9,8]);
  s.features={};
  assert.deepEqual(classDutiesView(s,'one').map(r=>r.count),[9]);
});

test('转交默认保留共带，接收老师本来已共带时交换顺序，明确选择后才移除',async()=>{
  globalThis.document={body:{dataset:{}}};globalThis.location={search:''};globalThis.window={};
  const {planTransfers}=await import('../public/assignment.js');
  const chosen=[{assistantId:'a',secondaryAssistantId:'b'},{assistantId:'b',secondaryAssistantId:'a'},{assistantId:'b'}];
  const plan=(id,mode,multi=true)=>planTransfers(chosen,id,mode,multi).map(row=>[row.partner,row.changed]);
  assert.deepEqual(plan('a',':keep'),[['b',false],['b',true],[null,true]]);
  assert.deepEqual(plan('c',':keep'),[['b',true],['a',true],[null,true]]);
  assert.deepEqual(plan('b',':single'),[[null,true],[null,true],[null,false]]);
  assert.deepEqual(plan(null,':keep'),[[null,true],[null,true],[null,true]]);
  assert.deepEqual(plan('a','c'),[['c',true],['c',true],['c',true]]);
  assert.deepEqual(plan('b',':keep',false),[[null,true],[null,false],[null,false]]);
  assert.equal(chosen[0].secondaryAssistantId,'b');
});
