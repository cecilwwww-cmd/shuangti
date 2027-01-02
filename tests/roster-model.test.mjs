import test from 'node:test';
import assert from 'node:assert/strict';
import {ROSTER_FIELDS, inspectSheet, detectSheets, planRoster} from '../public/admin/roster-model.js';
import {inferFollow} from '../public/follow.js';

const roster=['学生姓名','学号','班级','联席老师','主讲老师','跟课'];
const sheet=(rows,name='学生名单')=>({name,rows});
const preview=(rows,state={},options={})=>planRoster([sheet([roster,...rows])],state,undefined,options);
const staff=(name,id,role='assistant',active=true)=>({name,id,role,username:id+'.teacher',active});
const oldState=()=>({
  term:{id:'term'},users:[staff('甲师','a'),staff('乙师','b','leader'),staff('主师','l','lead')],
  classes:[{id:'c',name:'甲班',leadId:'l'}],
  students:[{id:'one',name:'小禾',code:'001',classId:'c',assistantId:'a',active:true,aliases:['禾苗']}]
});
const error=plan=>plan.errors.join('\n');

test('工作簿优先识别学生明细，只选一份名单，保留原行号与时间',()=>{
  const sheets=[
    sheet([['学生','联席','班级','年级','主讲','课次','是否主联席'],['小禾','甲师','高一A班','高一','主师','周六 09:00','是']],'联席人次'),
    sheet([[],['打星星榜'],['序号','学生','年级','班级','主讲','课次','教务','联席（全部）','来源子表'],
      ['1','小禾','高一','高一A班','主师','周六 09:00','不应导入','甲师','1'],['合计','1人']],'学生明细'),
    sheet([roster,['小树','B03','乙班','乙师','主师']],'未计入记录'),
  ];
  const configs=detectSheets(sheets);
  assert.deepEqual(configs.map(c=>c.enabled),[false,true,false]);
  assert.equal(configs[1].header,2);
  assert.equal(configs[1].mapping.code,-1);
  const plan=planRoster(sheets);
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.rows[0].line,4);
  assert.equal(plan.classes[0].name,'高一A班 周六 09:00');
  assert.equal(plan.teachers.length,2);
  assert.deepEqual(plan.classes[0].staff.map(a=>[a.kind,a.explicit]),[['review',false]]);
  assert.equal(plan.summary.generated,1);
  assert.match(plan.students[0].code,/^ST-[A-Z0-9]{14}$/);
  assert.equal(JSON.stringify(plan).includes('不应导入'),false);
});

test('表头可重选和手动映射，班主任不作为联席，重复列要求人工核对',()=>{
  assert.ok(ROSTER_FIELDS.some(([key])=>key==='assistantUsername'));
  const rows=[['标题'],['名册','班名','班主任','联席','联席'],['一一','物理A','甲师','乙师','丙师']];
  const {mapping,header}=inspectSheet(rows,1);
  assert.equal(mapping.assistant,-1);
  assert.equal(header,1);
  assert.equal(inspectSheet([['姓名','班主任','班级']]).mapping.assistant,-1);
  const sheets=[sheet(rows)],config={mapping,header,enabled:true};
  assert.match(error(planRoster(sheets,{},[config])),/请指定/);
  mapping.name=0;mapping.assistant=4;
  const plan=planRoster(sheets,{},[config]);
  assert.equal(plan.students.length,1);
  assert.deepEqual(plan.teachers.map(t=>t.name),['丙师']);
  mapping.code=4;
  assert.match(error(planRoster(sheets,{},[config])),/同一列/);
});

test('多工作表拼合，班型和层级按年级组装，课次数字不拆班',()=>{
  const sheets=[
    sheet([['学生','联席','年级','层级','班型','时间','学号'],['甲','师甲','高一','A','强化班','周六 9:00','００１']],'一'),
    sheet([['学员姓名','联席教师','年级','班级名','课次','学员号'],['乙','师乙','高二','高二进阶班','第10讲','002']],'二')];
  const plan=planRoster(sheets,{},detectSheets(sheets).map(c=>({...c,enabled:true})));
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.classes.map(c=>c.name),['高一 A 强化班 周六 9:00','高二进阶班']);
  assert.deepEqual(plan.students.map(r=>r.code),['001','002']);
  assert.equal(plan.summary.classes,2);
  assert.equal(plan.summary.teachers,2);
});

test('原样复用账号、组长、班级，旧生重导不改别名或分工',()=>{
  const state=oldState(),copy=structuredClone(state);
  const plan=preview([['小禾','００１','甲班','A.TEACHER','主师'],['新生','002','甲班','b.teacher','主师']],state);
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.rows.map(r=>r.status),['skip','new']);
  assert.equal(plan.summary.classes,0);
  assert.equal(plan.summary.teachers,0);
  assert.equal(plan.classes[0].id,'c');
  assert.equal(plan.teachers.find(t=>t.key===plan.students[0].assistantKey).role,'leader');
  assert.deepEqual(state,copy);
  const only=preview([['新生','002','甲班','乙师']],state);
  assert.equal(only.teachers.find(t=>t.id==='a').existingOnly,true);
  assert.equal(only.teachers.find(t=>t.id==='l').existingOnly,true);
});

test('已退出、原联席不同、转班和学号姓名冲突均不写入',()=>{
  for(const [name,group,assistant,pattern] of [
    ['小禾','乙班','甲师',/原班级/],['小禾','甲班','乙师',/负责联席/],['假名','甲班','甲师',/学号与原档案/]
  ]){
    const plan=preview([[name,'001',group,assistant,'主师']],oldState());
    assert.equal(plan.students.length,0);
    assert.match(error(plan),pattern);
  }
  const state=oldState();
  state.students[0].active=false;
  assert.match(error(preview([['小禾','001','甲班','甲师']],state)),/已退出/);
  assert.match(error(preview([['新生','002','甲班','甲师','另师']],state)),/原班主讲/);
  state.term.archived=true;
  assert.match(error(preview([['新生','002','甲班','甲师']],state)),/封存/);
});

test('代号确定可重放，不用姓名合并两位学生或自动转班',()=>{
  const state=oldState();
  const raw=['小星','','甲班','甲师'];
  const initial=preview([raw],state);
  const code=initial.students[0].code;
  assert.equal(preview([['小月','','甲班','乙师'],raw],state).students[1].code,code);
  state.students.push({id:'two',code,name:'小星',classId:'c',assistantId:'a',active:true});
  const repeat=preview([raw],state);
  assert.deepEqual(repeat.errors,[]);
  assert.equal(repeat.summary.skipped,1);
  assert.match(error(preview([['小星','','乙班','甲师']],state)),/同名/);
  assert.match(error(preview([['小禾','','甲班','甲师']],state)),/同名/);
  assert.match(error(preview([['小星','003','甲班','甲师']],state)),/同名/);
  assert.equal(preview([raw,raw]).summary.excluded,2);
  assert.equal(preview([raw,['小星','007','乙班','乙师']]).summary.excluded,2);
  assert.equal(preview([['同名','005','甲班','甲师'],['同名','006','甲班','乙师']]).summary.students,2);
});

test('同号同内容只保留一条，同号异生或不同归属整组待核',()=>{
  const raw=['星星','A-01','甲班','甲师'];
  const exact=preview([raw,raw]);
  assert.deepEqual(exact.errors,[]);
  assert.equal(exact.summary.students,1);
  assert.equal(exact.summary.skipped,1);
  const clash=preview([raw,['星星','ａ-01','甲班','乙师']]);
  assert.equal(clash.summary.excluded,2);
  assert.equal(clash.students.length,0);
});

test('重名老师必须指定可用且身份匹配的账号，新建账号名可调整',()=>{
  const state=oldState();
  state.users.push(staff('甲师','a2'),staff('停用','inactive','assistant',false));
  const rows=[['小树','002','甲班','甲师']];
  const plan=preview(rows,state);
  assert.match(error(plan),/重名/);
  const key=plan.teachers.find(t=>t.error).key;
  const choose=id=>preview(rows,state,{teacherIds:{[key]:id}});
  assert.match(error(choose('inactive')),/停用/);
  assert.match(error(choose('l')),/身份/);
  const fixed=choose('a2');
  assert.deepEqual(fixed.errors,[]);
  assert.equal(fixed.teachers.find(t=>t.key===fixed.students[0].assistantKey).id,'a2');
  const fresh=[['小树','002','甲班','新师']];
  const tk=preview(fresh,state).teachers.find(t=>t.create).key;
  const rename=username=>preview(fresh,state,{usernames:{[tk]:username}});
  assert.match(error(rename('A.teacher')),/占用/);
  assert.match(error(rename('含空 格')),/账号限/);
  assert.equal(rename('My.Teacher').teachers.find(t=>t.create).username,'my.teacher');
});

test('联席账号可独立识别，不让账号列和姓名列静默互相覆盖',()=>{
  const table=values=>planRoster([sheet([['学员姓名','班级','联席账号','联席姓名','主讲账号'],values])],oldState());
  const good=table(['小树','甲班','b.teacher','','l.teacher']);
  assert.deepEqual(good.errors,[]);
  assert.equal(good.teachers.find(t=>t.key===good.students[0].assistantKey).id,'b');
  assert.match(error(table(['小树','甲班','a.teacher','不一致','l.teacher'])),/不一致/);
  assert.match(error(table(['小树','甲班','错账号','甲师','l.teacher'])),/同名/);
  assert.match(error(table(['小树','甲班','a.teacher','甲师、乙师','l.teacher'])),/数量不一致/);
});

test('多主讲按班手选，多联席按人手选，不据排课主联席擅改学生归属',()=>{
  const sheets=[
    sheet([roster,['一一','1','甲班','甲师,乙师','主甲,主乙'],['二二','2','甲班','丙师','主甲']],'学生明细'),
    sheet([['班级','学生','联席','是否主联席'],['甲班','一一','乙师','是'],['甲班','一一','甲师','否']],'联席人次')
  ];
  const first=planRoster(sheets);
  assert.match(error(first),/多位主讲/);
  assert.match(error(first),/多位联席/);
  const c=first.classes[0], r=first.rows[0];
  const options={leadKeys:{[c.key]:c.leadChoices[1].key},assistantKeys:{[r.key]:r.assistantChoices[0].key}};
  const next=planRoster(sheets,{},undefined,options);
  assert.deepEqual(next.errors,[]);
  assert.equal(next.summary.students,2);
  assert.equal(next.students[0].assistantKey,r.assistantChoices[0].key);
  assert.equal(next.classes[0].leadKey,c.leadChoices[1].key);
  assert.deepEqual(next.teachers.map(t=>t.name).sort(),['甲师','丙师','主乙'].sort());
});

test('只导入已核对行，排除未选班级、无效学生和仅供其使用的老师',()=>{
  const rows=[['甲','1','甲班','甲师','主师'],['乙','2','乙班','乙师、丙师','新主讲'],
    ['丙','3','甲班','丙师','主师'],['无联席','4','甲班','','主师']];
  const partial=preview(rows,{},{readyOnly:true});
  assert.deepEqual(partial.errors,[]);
  assert.deepEqual(partial.rows.map(r=>r.status),['new','error','new','error']);
  assert.equal(partial.summary.excluded,2);
  assert.equal(partial.classOptions.length,2);
  assert.deepEqual(partial.classes.map(c=>c.name),['甲班']);
  assert.deepEqual(partial.teachers.map(t=>t.name).sort(),['甲师','丙师','主师'].sort());
  const selected=preview(rows,{},{classKeys:[partial.classes[0].key]});
  assert.equal(selected.rows.length,3);
  assert.equal(selected.summary.excluded,1);
  assert.equal(selected.classOptions.length,2);
  assert.match(error(preview(rows,{},{classKeys:[]})),/没有可预览/);
});

test('按班级人数建议跟课，多人共同跟课，不将少量答疑学生交给主联席',()=>{
  assert.deepEqual([10,9,1].map(n=>inferFollow(n,20,10,3)),['follow','follow','qa']);
  assert.equal(inferFollow(1,1,1,1),'review');
  assert.equal(inferFollow(2,4,2,2),'review');
  assert.equal(inferFollow(2,8,6,2),'qa');
  assert.equal(inferFollow(3,50,30,6),'review');
  const rows=Array.from({length:20},(_,i)=>['学生'+i,String(i),'甲班',i<10?'甲师':i<19?'乙师':'丙师','主师']);
  const plan=preview(rows);
  const group=plan.classes[0];
  assert.deepEqual(group.staff.map(t=>t.kind),['follow','follow','qa']);
  assert.deepEqual(group.followKeys,group.staff.slice(0,2).map(s=>s.key));
  assert.equal(plan.students[19].assistantKey,group.staff[2].key);
  rows[19][5]='是';rows[0][5]='否';
  const forced=preview(rows);
  assert.deepEqual(forced.classes[0].staff.map(t=>t.kind),['qa','follow','follow']);
  assert.deepEqual(forced.students,plan.students);
});

test('明确跟课、保留历史分工和手工调整优先于人数建议，矛盾时待核',()=>{
  const rows=[['小树','2','甲班','甲师','主师','是'],['小松','3','甲班','甲师','主师','否']];
  const plan=preview(rows,oldState());
  assert.match(error(plan),/跟课分工存在冲突/);
  const c=plan.classes[0];
  const manual=preview(rows,oldState(),{followKinds:{[c.key]:{[c.staff[0].key]:'review'}}});
  assert.deepEqual(manual.errors,[]);
  assert.equal(manual.classes[0].staff[0].kind,'review');
  const state=oldState();
  state.classDuties=[{classId:'c',assistantId:'a',kind:'qa'}];
  assert.match(error(preview([rows[0]],state)),/冲突/);
  const prior=preview(rows.map(r=>r.slice(0,5)),state);
  assert.equal(prior.classes[0].staff[0].kind,'qa');
  assert.equal(prior.classes[0].staff[0].count,3);
});

test('排课列“不跟课”不能变成跟课，班级表多余老师不给学生分配账号',()=>{
  const main=sheet([roster,['甲','1','甲班','甲师'],['乙','2','甲班','甲师'],['丙','3','甲班','甲师']]);
  const extra=value=>sheet([['班级','主联席（排课）'],['甲班',value]],'班级汇总');
  const no=planRoster([main,extra('不跟课')]);
  assert.equal(no.classes[0].staff[0].kind,'review');
  assert.equal(no.classes[0].followKeys.length,0);
  const missing=planRoster([main,extra('无学生老师')]);
  assert.equal(missing.teachers.length,1);
  assert.match(missing.warnings.join(),/排课主联席/);
  const invalid=preview([['甲','1','甲班','甲师','主师','未知的标记']]);
  assert.match(error(invalid),/跟课列/);
});

test('学生别名去重，错误单元格、不完整班级或超长字段保留行号',()=>{
  const headers=[...roster,'ClassIn 昵称'];
  const plan=planRoster([sheet([headers,['甲','a','甲班','甲师','主师','','阿甲、星星、阿甲'],
    ['乙','#REF!','甲班','甲师'],['丙','3','','乙师'],['丁','4','乙班','乙师','主师','','x'.repeat(61)]])]);
  assert.deepEqual(plan.students[0].aliases,['阿甲','星星']);
  assert.equal(plan.summary.excluded,3);
  assert.match(error(plan),/第 3 行/);
  assert.match(error(plan),/第 4 行/);
  assert.match(error(plan),/第 5 行/);
});

// Entirely invented rows. Mirror the report structure, including the unrelated
// teacher views and excluded records which must never become an extra roster.
const details=['序号','学生','年级','班级','主讲','课次','教务','联席（全部）','来源子表'];
const summary=['序号','班级','年级','主讲','教务','课次','主联席（排课）','联席（全部）','学生数','备注'];
const other=['序号','联席','学生','年级','班级','主讲','教务','课次','是否主联席'];
const schedule='周六 09:00–11:00';
const row=(n,teacher,group='启明班',lead='主师',name='星星'+n)=>
  [String(n),name,'高一',group,lead,schedule,'测试教务',teacher,'子表虚构'];
const course=(teacher,group='启明班',grade='高一',time=schedule)=>
  ['1',group,grade,'汇总中的另一主讲','教务',time,teacher,'甲师、乙师','100','备注无关'];
const reportSheet=(name,rows)=>({name,rows});
function report(rows,courses=[]){
  const copy=[other,['1','错误老师','排除学生','高一','启明班','其他主讲','教务',schedule,'是']];
  return [
    reportSheet('主讲汇总',copy),reportSheet('联席汇总',copy),reportSheet('教务汇总',copy),
    reportSheet('班级汇总',[summary,...courses]),reportSheet('学生明细',[details,...rows]),
    reportSheet('主讲老师-学生',copy),reportSheet('教务-学生',copy),
    reportSheet('联席-学生',[other,['1','乙师','星星1','高一','启明班','主师','教务',schedule,'否'],
      ['2','甲师','星星2','高一','启明班','主师','教务',schedule,'是']]),
    reportSheet('数据说明',copy),reportSheet('未计入记录',copy)
  ];
}
const run=(sheets,options)=>planRoster(sheets,{},undefined,options);
const named=(plan,key)=>plan.teachers.find(t=>t.key===key)?.name;

test('26Q 只导入学生明细，保留姓名数字，主联席按同年级同班同时段排课',()=>{
  const source=report([row(1,'乙师'),row(2,'甲师'),row(3,'乙师'),row(4,'乙师'),row(5,'乙师'),
    row(6,'乙师','启明班','主师','云朵0007')],
    [course('甲师'),course('另师','启明班','高二'),course('迟师','启明班','高一','周日 19:00')]);
  const config=detectSheets(source);
  assert.deepEqual(config.filter(c=>c.enabled).map(c=>c.name),['学生明细']);
  const plan=run(source);
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.students,6);
  assert.equal(plan.summary.generated,6);
  assert.equal(plan.summary.teachers,3);
  assert.equal(plan.students[5].name,'云朵0007');
  assert.deepEqual(plan.classes[0].meta,{grade:'高一',className:'启明班',time:schedule,scheduled:'甲师',scheduledLead:'汇总中的另一主讲',leadDifferences:6});
  assert.deepEqual(plan.classes[0].staff.map(p=>[named(plan,p.key),p.count,p.kind,p.explicit]),[
    ['乙师',5,'follow',false],['甲师',1,'follow',true]
  ]);
  assert.equal(named(plan,plan.students[1].assistantKey),'甲师');
  assert.doesNotMatch(JSON.stringify(plan),/错误老师|排除学生|测试教务|迟师|子表虚构/);
});

test('26Q 排课留空时不偷读老师人次或未计入记录，空明细也不能替换成其他表',()=>{
  const source=report([row(1,'乙师'),row(2,'甲师'),row(3,'乙师'),row(4,'乙师'),row(5,'乙师')]);
  const plan=run(source);
  assert.deepEqual(plan.classes[0].staff.map(t=>[t.kind,t.explicit]),[['follow',false],['qa',false]]);
  const empty=report([]);
  assert.equal(run(empty).summary.students,0);
  assert.ok(run(empty).errors.length>0);
  assert.equal(detectSheets(empty).findIndex(c=>c.enabled),4);
});

test('26Q 多人交接按同班同一联席组合批量选，个人手选优先，不能跨班或组合',()=>{
  const source=report([
    row(1,'甲师,乙师'),row(2,'乙师，甲师'),row(3,'乙师、甲师'),
    row(4,'甲师,丙师'),row(5,'甲师,乙师','探索班'),row(6,'甲师'),
  ],[course('甲师')]);
  const first=run(source);
  assert.equal(first.summary.excluded,5);
  assert.equal(first.handovers.length,3);
  const [both,another,differentClass]=first.handovers;
  assert.equal(both.count,3);
  assert.equal(another.count,1);
  assert.equal(differentClass.count,1);
  assert.equal(first.rows[0].handoverKey,first.rows[2].handoverKey);
  assert.notEqual(first.rows[0].handoverKey,first.rows[4].handoverKey);
  assert.ok(both.choices.every(c=>c.username));
  const [left,right]=both.choices;
  const choices={handoverKeys:{[both.key]:left.key},assistantKeys:{[first.rows[1].key]:right.key},readyOnly:true};
  const next=run(source,choices);
  assert.deepEqual(next.errors,[]);
  assert.equal(next.handovers.length,3);
  assert.equal(next.summary.excluded,2);
  assert.deepEqual(next.students.map(s=>named(next,s.assistantKey)),['甲师','乙师','甲师','甲师']);
  assert.equal(next.classes.length,1);
  assert.equal(next.teachers.some(t=>t.name==='丙师'),false);
  choices.handoverKeys[both.key]=right.key;
  choices.assistantKeys[first.rows[0].key]=left.key;
  const revised=run(source,choices);
  assert.deepEqual(revised.students.map(s=>named(revised,s.assistantKey)),['甲师','乙师','乙师','甲师']);
});

test('26Q 多主讲和空联席不可静默录入，保留能处理的其他班级',()=>{
  const source=report([row(1,'甲师','合讲班','主甲,主乙'),row(2,'','排课班'),row(3,'待分配','排课班'),row(4,'乙师')]);
  const check=run(source);
  assert.match(check.errors.join(' '),/多位主讲/);
  assert.match(check.errors.join(' '),/缺少负责联席/);
  assert.equal(check.summary.excluded,3);
  const plan=run(source,{readyOnly:true});
  assert.equal(plan.summary.students,1);
  assert.equal(plan.classes.length,1);
  assert.deepEqual(plan.teachers.map(t=>t.name).sort(),['乙师','主师'].sort());
  assert.deepEqual(plan.rows.map(r=>r.line),[2,3,4,5]);
});

test('26Q 同一时段多条冲突排课保守待核，不把不跟课识别为正式跟课',()=>{
  const rows=[1,2,3,4,5].map(n=>row(n,n===1?'乙师':'甲师'));
  for(const schedules of [[course('甲师'),course('乙师')],[course('不跟课')]]){
    const plan=run(report(rows,schedules));
    assert.deepEqual(plan.classes[0].followKeys,[]);
    assert.ok(plan.classes[0].staff.every(t=>t.kind==='review'));
  }
});

test('账号无歧义才允许为同名老师创建多个登录身份',()=>{
  const sheets=[reportSheet('名单',[['班级','学生','联席','主讲','联席账号','主讲账号'],['甲班','学生1','同名','同名']])];
  const ambiguous=run(sheets);
  assert.match(ambiguous.errors.join(' '),/同名老师/);
  assert.equal(ambiguous.summary.students,0);
  sheets[0].rows[1].push('helper.a','lead.a');
  const fixed=run(sheets);
  assert.deepEqual(fixed.errors,[]);
  assert.equal(fixed.summary.teachers,2);
});


test('双主讲必须明确确认，批量确认不为三个候选人或单主讲班自动增人',()=>{
  const source=report([row(1,'甲师','甲班','主甲,主乙'),row(2,'乙师','乙班','主甲'),
    row(3,'乙师','丙班','主丙,主丁'),row(4,'丙师','丁班','主甲,主乙,主丙')]);
  const state={features:{multiLead:true}};
  const start=planRoster(source,state,undefined,{readyOnly:true});
  assert.equal(start.leadGroups.length,3);
  assert.deepEqual(start.classes.map(c=>c.meta.className),['乙班']);
  const key=start.leadGroups[0].key;
  const once=planRoster(source,state,undefined,{readyOnly:true,jointLeads:{[key]:true}});
  assert.deepEqual(once.classes.map(c=>c.meta.className),['甲班','乙班']);
  assert.equal(named(once,once.classes[0].leadKey),'主甲');
  assert.equal(named(once,once.classes[0].secondaryLeadKey),'主乙');
  assert.equal(once.classes[1].secondaryLeadKey,'');
  const batch=planRoster(source,state,undefined,{readyOnly:true,jointLeads:true});
  assert.equal(batch.summary.students,3);
  assert.equal(batch.summary.excluded,1);
  assert.equal(batch.classes.filter(c=>c.secondaryLeadKey).length,2);
  assert.deepEqual(batch.teachers.filter(t=>t.role==='lead').map(t=>t.name).sort(),['主甲','主乙','主丙','主丁'].sort());
  assert.deepEqual(batch.errors,[]);
});

test('双主讲权限校验，新旧服务分开，单选保留原流程',()=>{
  const source=report([row(1,'甲师','甲班','主甲,主乙')]);
  const supported={features:{multiLead:true}};
  const first=planRoster(source,supported), group=first.leadGroups[0];
  assert.match(error(first),/确认共同授课/);
  assert.equal(first.students.length,0);
  const legacy=planRoster(source,{},undefined,{jointLeads:{[group.key]:true}});
  assert.match(error(legacy),/升级机构服务/);
  assert.equal(legacy.students.length,0);
  const oldSingle=run(source,{leadKeys:{[group.key]:group.choices[1].key}});
  assert.deepEqual(oldSingle.errors,[]);
  assert.equal(named(oldSingle,oldSingle.classes[0].leadKey),'主乙');
  assert.equal(oldSingle.classes[0].secondaryLeadKey,'');
  assert.match(oldSingle.warnings.join(' '),/升级/);
  const clash=planRoster(source,supported,undefined,{
    leadKeys:{[group.key]:group.choices[1].key},jointLeads:{[group.key]:true}});
  assert.equal(clash.students.length,0);
  assert.match(error(clash),/两位不同的主讲/);
});

test('原双主讲班级保留两人及顺序，不增删、更换主讲或擅自扩大档案权限',()=>{
  const state=oldState();
  state.features={multiLead:true};
  state.users.push(staff('副师','co','lead'));
  state.classes[0].secondaryLeadId='co';
  for(const value of ['副师,主师','主师,副师','']){
    const plan=preview([['新生','002','甲班','乙师',value]],state);
    assert.deepEqual(plan.errors,[]);
    const c=plan.classes[0];
    assert.equal(c.jointExisting,true);
    assert.equal(named(plan,c.leadKey),'主师');
    assert.equal(named(plan,c.secondaryLeadKey),'副师');
    assert.equal(plan.summary.teachers,0);
    assert.equal(plan.summary.students,1);
  }
  for(const value of ['主师','副师','主师,另师','另师,副师']){
    const blocked=preview([['新生','002','甲班','乙师',value]],state,{jointLeads:true});
    assert.equal(blocked.summary.students,0);
    assert.match(error(blocked),/原班主讲/);
  }
  delete state.classes[0].secondaryLeadId;
  const added=preview([['新生','002','甲班','乙师','主师,副师']],state,{jointLeads:true});
  assert.equal(added.summary.students,0);
  assert.match(error(added),/原班主讲/);
});

test('同名双主讲可用并列账号区分，次主讲停用时不创建班级或学生',()=>{
  const source=[reportSheet('名单',[
    ['学生','班级','主讲','主讲账号','联席'],['小苗','预备班','同名,同名','one.teacher,two.teacher','联席甲']])];
  const state={features:{multiLead:true},users:[staff('同名','one','lead'),staff('同名','two','lead')]};
  const plan=planRoster(source,state,undefined,{jointLeads:true});
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.leadGroups[0].choices.map(t=>t.username),['one.teacher','two.teacher']);
  assert.notEqual(plan.classes[0].leadKey,plan.classes[0].secondaryLeadKey);
  state.users[1].active=false;
  const invalid=planRoster(source,state,undefined,{jointLeads:true});
  assert.match(error(invalid),/停用/);
  assert.equal(invalid.summary.students,0);
  const remaining=planRoster(source,state,undefined,{jointLeads:true,readyOnly:true});
  assert.deepEqual(remaining.classes,[]);
  assert.deepEqual(remaining.teachers,[]);
});

test('纯分隔符不会生成无归属的学生，排除的异常行不能改变其他人分工',()=>{
  const plan=preview([['空联席','X1','测试班','，、,','主师'],['新生','X2','测试班','乙师','主师'],
    ['错误跟课','X3','测试班','甲师','主师','乙师,错误名字']],{},{readyOnly:true});
  assert.equal(plan.summary.excluded,2);
  assert.equal(plan.students.length,1);
  assert.ok(plan.students[0].assistantKey);
  assert.deepEqual(plan.classes[0].staff.map(t=>t.kind),['review']);
});


test('数字年级、班型和课程编号中的数字不互相吞掉，周次计数不拆班',()=>{
  const source=[sheet([['学生','联席','年级','层级','班级','课次'],
    ['日月1','甲师','1','A','20271AB物理班','周六 10:00'],
    ['日月2','乙师','0','A','20271AB物理班','周六 10:00'],
    ['日月3','丙师','高三','S','高三S班','第1周第2讲'],
    ['日月4','丙师','高三','S','高三S班','第8周第9讲']])];
  const plan=planRoster(source);
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.classes.map(c=>c.name),['1 A 20271AB物理班 周六 10:00','0 A 20271AB物理班 周六 10:00','高三S班']);
  assert.equal(new Set(plan.students.map(s=>s.classKey)).size,3);
});

test('双层表头识别学生与教师的姓名和账号，重复的可选学号列提醒人工选择',()=>{
  const source=sheet([['学生','学生','班级','主讲','主讲','联席','联席'],
    ['姓名','学号','班级','姓名','登录账号','姓名','登录账号'],
    ['小树','002','甲班','主师','l.teacher','甲师','a.teacher']]);
  const config=detectSheets([source])[0];
  assert.equal(config.header,1);
  assert.deepEqual([config.mapping.name,config.mapping.code,config.mapping.lead,config.mapping.leadUsername,
    config.mapping.assistant,config.mapping.assistantUsername],[0,1,3,4,5,6]);
  const plan=planRoster([source],oldState());
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.teachers,0);
  const duplicate=[sheet([['学生','班级','联席','学号','学号'],['小云','甲班','甲师','001','002']])];
  assert.match(planRoster(duplicate).warnings.join(' '),/多列「学号」/);
  const mapped=detectSheets(duplicate);
  mapped[0].mapping.code=4;
  const fixed=planRoster(duplicate,{},mapped);
  assert.equal(fixed.students[0].code,'002');
  assert.equal(fixed.summary.generated,0);
});


test('26Q 混合交接与共带，班级人数只算一次，学生姓名数字原样保留',()=>{
  const rows=Array.from({length:26},(_,i)=>row(i+1,i%2?'交接老师,接任老师':'接任老师，交接老师',
    '启明班','主师','样例学生'+String(i+1).padStart(4,'0')));
  const sheets=report(rows,[course('交接老师')]),state={features:{multiAssistant:true}};
  const first=planRoster(sheets,state);
  const group=first.handovers[0];
  assert.equal(group.count,26);
  assert.equal(group.existingCount,0);
  assert.equal(first.summary.excluded,26);
  const receiving=group.choices.find(t=>t.name==='接任老师');
  const options={handoverKeys:{[group.key]:receiving.key},
    sharedRows:Object.fromEntries(first.rows.slice(17).map(r=>[r.key,true]))};
  const plan=planRoster(sheets,state,undefined,options);
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.shared,9);
  assert.equal(plan.summary.students,26);
  assert.equal(plan.classes[0].studentCount,26);
  assert.equal(plan.students[0].name,'样例学生0001');
  assert.equal(plan.students[25].name,'样例学生0026');
  assert.ok(plan.students.slice(0,17).every(s=>s.assistantKey===receiving.key&&!s.secondaryAssistantKey));
  assert.ok(plan.students.slice(17).every(s=>s.assistantKey && s.secondaryAssistantKey &&
    s.assistantKey!==s.secondaryAssistantKey));
  const staff=plan.classes[0].staff;
  assert.equal(staff.find(t=>t.key===receiving.key).count,26);
  const co=staff.find(t=>t.key!==receiving.key);
  assert.deepEqual([co.count,co.kind,co.explicit],[9,'follow',true]);
});

test('同班组合共带不影响其他班，个人交接优先于全批或个人共带',()=>{
  const sheets=report([row(1,'甲师,乙师'),row(2,'乙师,甲师'),row(3,'乙师,甲师','乙班'),row(4,'丙师')]);
  const state={features:{multiAssistant:true}};
  const first=planRoster(sheets,state), [a,b]=first.handovers;
  const scoped=planRoster(sheets,state,undefined,{sharedAssistants:{[a.key]:true},readyOnly:true});
  assert.equal(scoped.summary.shared,2);
  assert.equal(scoped.summary.excluded,1);
  assert.equal(scoped.summary.students,3);
  assert.equal(scoped.classes.length,1);
  const options={sharedAssistants:true,handoverKeys:{[b.key]:b.choices[0].key},
    sharedRows:{[first.rows[0].key]:true},assistantKeys:{[first.rows[0].key]:a.choices[1].key}};
  const mixed=planRoster(sheets,state,undefined,options);
  assert.deepEqual(mixed.errors,[]);
  assert.equal(mixed.summary.shared,1);
  assert.equal(mixed.students[0].assistantKey,a.choices[1].key);
  assert.equal(mixed.students[0].secondaryAssistantKey,'');
  assert.equal(mixed.students[2].assistantKey,b.choices[0].key);
  assert.equal(mixed.students[2].secondaryAssistantKey,'');
});

test('已有共带档案按账号集合复用，顺序相反不重复，不允许悄悄增删或换人',()=>{
  const state=oldState();
  state.features={multiAssistant:true};
  state.students[0].secondaryAssistantId='b';
  const rows=[['小禾','001','甲班','乙师,甲师'],['小树','002','甲班','甲师,乙师']];
  const before=structuredClone(state);
  const first=preview(rows,state);
  assert.equal(first.handovers[0].existingCount,1);
  assert.equal(first.rows[0].sharedExisting,true);
  assert.equal(first.rows[0].status,'skip');
  assert.equal(first.rows[1].status,'error');
  const plan=preview(rows,state,{sharedAssistants:true});
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.skipped,1);
  assert.equal(plan.summary.shared,1);
  assert.equal(plan.classes[0].studentCount,2);
  assert.deepEqual(plan.classes[0].staff.map(t=>t.count),[2,2]);
  assert.equal(plan.teachers.find(t=>t.key===plan.rows[0].assistantKey).id,'a');
  assert.equal(plan.teachers.find(t=>t.key===plan.rows[0].secondaryAssistantKey).id,'b');
  for(const assignment of ['甲师','乙师','甲师,丙师','乙师,丙师']){
    const changed=preview([['小禾','001','甲班',assignment]],state,{sharedAssistants:true});
    assert.match(error(changed),/负责联席不同/);
    assert.equal(changed.summary.students,0);
  }
  const handover=preview(rows,state,{handoverKeys:{[first.handovers[0].key]:first.handovers[0].choices[0].key}});
  assert.equal(handover.rows[0].status,'error');
  assert.deepEqual(state,before);
  delete state.students[0].secondaryAssistantId;
  assert.match(error(preview([rows[0]],state,{sharedAssistants:true})),/负责联席不同/);
});

test('旧服务不降级共带，三人或停用账号需核对，仅导入已核对时隔离无效行',()=>{
  const rows=[['甲','A1','甲班','甲师,乙师'],['乙','A2','甲班','甲师,乙师,丙师'],['丙','A3','甲班','甲师']];
  assert.match(error(preview(rows,oldState(),{sharedAssistants:true})),/共带需要升级/);
  const old=preview(rows,oldState(),{sharedAssistants:true,readyOnly:true});
  assert.deepEqual(old.students.map(s=>s.code),['A3']);
  assert.equal(old.summary.excluded,2);
  assert.equal(old.summary.shared,0);
  const state=oldState();
  state.features={multiAssistant:true};
  state.users.find(u=>u.id==='b').active=false;
  const disabled=preview(rows,state,{sharedAssistants:true});
  assert.match(error(disabled),/停用/);
  assert.equal(disabled.summary.excluded,2);
  assert.equal(disabled.summary.shared,0);
});

test('双联席的重复学号按两位账号集合核对，两人的顺序不影响去重',()=>{
  const state={features:{multiAssistant:true}},options={sharedAssistants:true};
  const pair=['一一','001','甲班','甲师,乙师'];
  const same=preview([pair,['一一','001','甲班','乙师,甲师']],state,options);
  assert.deepEqual(same.errors,[]);
  assert.equal(same.summary.students,1);
  assert.equal(same.summary.skipped,1);
  assert.equal(same.classes[0].studentCount,1);
  assert.deepEqual(same.classes[0].staff.map(t=>t.count),[1,1]);
  const other=preview([pair,['一一','001','甲班','甲师,另一师']],state,options);
  assert.equal(other.summary.excluded,2);
  assert.equal(other.students.length,0);
});

test('共带时联席人数可超过班级学生数，仍按独立学生人数给出跟课建议',()=>{
  const rows=['甲师,一师','甲师,二师','甲师,三师','四师,五师','六师,七师'].map((teachers,i)=>
    ['学员'+i,'ID'+i,'共享班',teachers,'主师']);
  const plan=preview(rows,{features:{multiAssistant:true}},{sharedAssistants:true});
  const group=plan.classes[0];
  assert.equal(group.staff.length,8);
  assert.equal(group.studentCount,5);
  assert.equal(group.staff.reduce((n,t)=>n+t.count,0),10);
  assert.deepEqual(group.staff.map(t=>t.kind),['follow',...Array(7).fill('qa')]);
});


test('同一教师以姓名和账号重复列出时，双主讲或共带均不得默认为一人',()=>{
  const state=oldState();
  state.features={multiAssistant:true,multiLead:true};
  const plan=preview([['小云','002','甲班','甲师,a.teacher','主师,l.teacher']],state,
    {sharedAssistants:true,jointLeads:true});
  assert.match(error(plan),/联席名单中多项指向同一账号/);
  assert.match(error(plan),/主讲名单中多项指向同一账号/);
  assert.equal(plan.students.length,0);
});

test('编码班名原样保留，少数明细多出的主讲不会取得全班权限',()=>{
  const code='2026Q-WL-高二物理985层六B示例',time='每周六 18:30–20:30';
  const rows=Array.from({length:54},(_,i)=>{
    const data=row(i+1,'甲师',code,i<2?'常任甲,临时乙':'常任甲');
    data[2]='高二';data[5]=time;
    return data;
  });
  const slot=course('甲师',code,'高二',time);
  slot[3]='常任甲';
  const wrongGrade=course('甲师',code,'高一',time),wrongTime=course('甲师',code,'高二','周日 08:00');
  const source=report(rows,[slot,wrongGrade,wrongTime]);
  const state={features:{multiLead:true},users:[staff('常任甲','first','lead'),staff('临时乙','second','lead')],
    classes:[{id:'class',name:code,leadId:'first'}]};
  const plan=planRoster(source,state,undefined,{jointLeads:true});
  assert.deepEqual(plan.errors,[]);
  assert.equal(plan.summary.students,54);
  assert.equal(plan.summary.classes,0);
  assert.equal(plan.classes[0].name,code);
  assert.ok(plan.rows.every(r=>r.className===code));
  assert.equal(plan.classes[0].meta.time,time);
  assert.equal(plan.classes[0].meta.scheduledLead,'常任甲');
  assert.equal(plan.classes[0].meta.leadDifferences,2);
  assert.equal(plan.leadGroups.length,0);
  assert.equal(plan.classes[0].secondaryLeadKey,'');
  assert.deepEqual(plan.teachers.filter(t=>t.role==='lead').map(t=>t.id),['first']);
  assert.match(plan.warnings.join(' '),/2 行主讲与排课不同.*以班级汇总/);
  assert.equal(plan.rows.filter(r=>r.message.includes('临时乙')).length,2);
});

test('八个班的明细出现双主讲时，只对班级汇总排出的六个双主讲班请求确认',()=>{
  const lines=[],courses=[];
  for(let n=1;n<=8;n++){
    const name='2026Q-WL-高一物理强化层'+n+'班';
    const slot=course('联席甲',name);slot[3]=n<=6?'常任甲,常任乙':'常任甲';
    courses.push(slot);
    for(let i=0;i<5;i++){
      const lead=n<=6 ? n===6 && i===0?'常任甲':'常任乙,常任甲' : i===0?'常任甲,客座丙':'常任甲';
      lines.push(row(n*100+i,'联席甲',name,lead));
    }
  }
  const sheets=report(lines,courses),state={features:{multiLead:true}};
  const first=planRoster(sheets,state);
  assert.equal(first.leadGroups.length,6);
  assert.equal(first.classes.filter(c=>c.meta.leadDifferences>0).length,3);
  assert.equal(first.summary.excluded,30);
  const next=planRoster(sheets,state,undefined,{jointLeads:true});
  assert.deepEqual(next.errors,[]);
  assert.equal(next.classes.filter(c=>c.secondaryLeadKey).length,6);
  assert.equal(next.summary.students,40);
  assert.equal(next.teachers.some(t=>t.name==='客座丙'),false);
});

test('班级汇总没有唯一对应排课时，不能把其他课次或汇总主讲套给学生',()=>{
  const lines=[row(1,'甲师','启明班','主甲,主乙')];
  for(const schedules of [[course('甲师'),course('甲师')],[course('甲师','启明班','高一','周五 09:00')]]){
    const plan=planRoster(report(lines,schedules),{features:{multiLead:true}});
    assert.equal(plan.classes[0].meta.scheduledLead,'');
    assert.equal(plan.leadGroups.length,1);
    assert.match(error(plan),/共同授课/);
  }
  const other=report(lines,[course('甲师')]);
  other[4].name='普通名单';
  const configs=detectSheets(other).map((c,i)=>({...c,enabled:i===4}));
  const plan=planRoster(other,{features:{multiLead:true}},configs);
  assert.equal(plan.classes[0].meta.scheduledLead,'');
  assert.equal(plan.classes[0].name,'高一 启明班 '+schedule);
});

test('兼任主讲与联席可分别指定账号，三位老师六个身份复导时按角色复用',()=>{
  const rows=['老师甲','老师乙','老师丙'].map((name,i)=>['学生'+i,'A'+i,'班'+i,name,name]);
  const first=preview(rows);
  assert.equal(first.teachers.length,6);
  assert.ok(first.teachers.every(t=>t.create && t.error));
  const usernames=Object.fromEntries(first.teachers.map((t,i)=>[t.key,t.role+'.'+i]));
  const next=preview(rows,{},{usernames});
  assert.deepEqual(next.errors,[]);
  assert.equal(next.summary.teachers,6);
  assert.equal(next.summary.students,3);
  const users=next.teachers.map((t,i)=>({...t,id:'u'+i,active:true}));
  const personId=key=>users.find(t=>t.key===key).id;
  const classes=next.classes.map((c,i)=>({...c,id:'c'+i,leadId:personId(c.leadKey)}));
  const students=next.students.map(s=>({...s,classId:classes.find(c=>c.key===s.classKey).id,
    assistantId:personId(s.assistantKey),active:true}));
  const repeat=preview(rows,{users,classes,students});
  assert.deepEqual(repeat.errors,[]);
  assert.equal(repeat.summary.skipped,3);
  assert.equal(repeat.summary.teachers,0);
  users.push(staff('老师甲','extra'));
  assert.match(error(preview(rows,{users,classes,students})),/重名/);
});

test('原来只有主讲账号，补开同名联席需要独立登录名，不能直接套用主讲账号',()=>{
  const state=oldState(),rows=[['学生2','002','甲班','主师','主师']];
  const plan=preview(rows,state);
  const create=plan.teachers.find(t=>t.role==='assistant'&&t.create);
  assert.ok(create?.error);
  const fixed=preview(rows,state,{usernames:{[create.key]:'another.teacher'}});
  assert.deepEqual(fixed.errors,[]);
  assert.equal(fixed.summary.teachers,1);
  assert.match(error(preview(rows,state,{usernames:{[create.key]:'l.teacher'}})),/占用/);
  assert.match(error(preview([['学生2','002','甲班','l.teacher','主师']],state)),/身份/);
});


test('届别前缀属于编码班名，按原文保留，缺责任联席仍单独待核',()=>{
  const codes=['2026Q-WL-【26届】高一物理强化班日B示例','2026Q-WL-[27届]高一物理实验班六A示例',
    '2026Q-WL-（新学期）【26届】高一物理基础班日A示例'];
  const lines=codes.map((code,i)=>row(i+1,'联席甲',code,'常任甲'));
  lines.push(row(4,'',codes[0],'临时乙'));
  const courses=codes.map(code=>{const slot=course('联席甲',code);slot[3]='常任甲';return slot;});
  const plan=run(report(lines,courses),{readyOnly:true});
  assert.deepEqual(plan.classes.map(c=>c.name),codes);
  assert.deepEqual(plan.classOptions.map(c=>c.name),codes);
  assert.deepEqual(plan.rows.map(r=>r.status),['new','new','new','error']);
  assert.equal(plan.summary.excluded,1);
  assert.equal(plan.summary.students,3);
  assert.equal(plan.classes[0].studentCount,1);
  assert.match(plan.rows[3].message,/缺少负责联席/);
  assert.match(plan.rows[3].message,/临时乙/);
  assert.equal(plan.teachers.some(t=>t.name==='临时乙'),false);
});

test('去尾号后重导原表，跨班、交接、已退出都不能生成第二份档案',()=>{
  const state=oldState();
  const initial=preview([['例童','','甲班','甲师']],state);
  state.students.push({id:'renamed',name:'例童',code:initial.students[0].code,classId:'c',assistantId:'a',
    active:true,aliases:[]});
  const raw=preview([['例童','','甲班','甲师']],state);
  assert.equal(raw.summary.skipped,1);
  for(const [value,group,assistant] of [['例童1234','甲班','甲师'],['例童１２３４','乙班','乙师'],['例童 1234','甲班','乙师']]){
    const source=[[value,'',group,assistant]];
    const plan=preview(source,state);
    assert.match(error(plan),/末尾数字/);
    assert.equal(plan.rows[0].name,value);
    assert.equal(plan.students.length,0);
    const ready=preview(source,state,{readyOnly:true});
    assert.equal(ready.summary.excluded,1);
    assert.deepEqual(ready.students,[]);
    assert.deepEqual(ready.teachers,[]);
    assert.deepEqual(ready.classes,[]);
  }
  state.students.at(-1).active=false;
  assert.match(error(preview([['例童1234','','乙班','另师']],state)),/末尾数字/);
});

test('已有带号姓名与新裸名反向核对，只看姓名完整的一侧，不以主干或尾号合并',()=>{
  const state=oldState();
  state.students[0].name='例童1234';
  const rows=[['例童','','新班','乙师'],['例童5678','','新班','乙师'],['另童1234','','新班','乙师'],
    ['例童12345678','','新班','乙师'],['1234','','新班','乙师']];
  const plan=preview(rows,state,{readyOnly:true});
  assert.deepEqual(plan.rows.map(r=>r.status),['error','new','new','new','new']);
  assert.match(plan.rows[0].message,/末尾数字/);
  assert.deepEqual(plan.students.map(s=>s.name),['例童5678','另童1234','例童12345678','1234']);
  assert.equal(new Set(plan.students.map(s=>s.code)).size,4);
  assert.equal(plan.classes[0].studentCount,4);
  assert.equal(plan.summary.excluded,1);
});

test('姓名与已有别名精确相同、传入别名与原姓名或别名相同时只待核，不自动归并',()=>{
  const state=oldState(),old=state.students[0];
  old.aliases=['原始称呼0031','ClassIn.Z'];
  const before=structuredClone(state);
  const source=sheet([[...roster,'别名'],
    ['原始称呼００３１','','乙班','乙师'],
    ['其他姓名','','乙班','乙师','','','小禾'],
    ['其他姓名甲','','乙班','乙师','','','其他别名、classin.z'],
    ['原始称呼0042','','乙班','乙师'],
    ['称呼0031','','乙班','乙师'],
    ['小禾','001','甲班','甲师','主师','','原始称呼0031']]);
  const checked=planRoster([source],state,undefined,{readyOnly:true});
  assert.deepEqual(checked.rows.map(r=>r.status),['error','error','error','new','new','skip']);
  for(const row of checked.rows.slice(0,3))assert.match(row.message,/别名/);
  assert.deepEqual(checked.students.map(r=>r.name),['原始称呼0042','称呼0031']);
  assert.deepEqual(state,before);
});

test('尾号与别名核对限定本学期，首次导入同批完整姓名不擅自删号',()=>{
  const state=oldState();
  state.students[0].termId='prior';
  state.students[0].aliases=['星苗5678'];
  const plan=preview([['小禾1234','','甲班','甲师'],['星苗5678','','甲班','甲师'],
    ['星苗1234','','甲班','甲师'],['星苗','','甲班','甲师']],state);
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.students.map(s=>s.name),['小禾1234','星苗5678','星苗1234','星苗']);
  assert.equal(new Set(plan.students.map(s=>s.code)).size,4);
});
