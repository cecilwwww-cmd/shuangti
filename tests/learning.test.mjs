import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateRawSync} from 'node:zlib';
import {unpackZip, collectImages, fromDrop, fromInput, imageMime} from '../public/learning/files.js';
import {matchStudent, detectLesson, errorGroups, partsOf, verdictOf, isWrong, statusOf, monday, passSummary,
  assessmentProgress, assessmentRows} from '../public/learning/model.js';
import {draftOf, createRecord} from '../public/learning/io.js';
import {richText, answerList, bodyOf} from '../public/learning/ui.js';
import {weekOf} from '../public/learning/assessment.js';
import {types,searchRecord} from '../public/learning/model.js';
import {syllabus,topicLinks,lessonIndex} from '../public/learning/syllabus.js';

const students=[
  {id:'one',name:'小禾',code:'A101',classId:'class-a',aliases:['禾禾'],active:true},
  {id:'two',name:'沐川',code:'A102',classId:'class-a',aliases:[],active:true},
  {id:'three',name:'天青',code:'B205',classId:'class-b',active:true},
  {id:'old',name:'已移出',code:'A087',classId:'class-a',active:false}
];
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
function zip(entries,name='第16讲 课中2.zip') {
  const locals=[], directory=[];
  let off=0;
  for (const [p,data=pixel,mode=8,badCrc=false,size=data.length] of entries) {
    const path=Buffer.from(p), packed=mode===8?deflateRawSync(data):data;
    const entry=Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50,0); entry.writeUInt16LE(20,4);
    entry.writeUInt16LE(Buffer.isBuffer(p)?0:2048,6);
    entry.writeUInt16LE(mode,8);entry.writeUInt32LE(badCrc?1:crc32(data),14);
    entry.writeUInt32LE(packed.length,18);entry.writeUInt32LE(size,22);entry.writeUInt16LE(path.length,26);
    const meta=Buffer.alloc(46);meta.writeUInt32LE(0x02014b50);entry.copy(meta,6,4,30);meta.writeUInt32LE(off,42);
    directory.push(meta,path);locals.push(entry,path,packed);
    off+=30+path.length+packed.length;
  }
  const end=Buffer.alloc(22);const index=Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(index.length,12);end.writeUInt32LE(off,16);
  return new File([...locals,index,end],name,{type:'application/zip'});
}

test('ClassIn 原文件名兼容，出现多余姓名或冲突学号时只预览',()=>{
  for(const file of ['ClassIn小禾.PNG','H小禾_20261225.png','小禾A101.png','小禾_A101_Q04.png','第16讲_课中2_小禾_原图.png']) {
    assert.equal(matchStudent(file,students).student?.id,'one',file);
  }
  for(const file of ['A101_予安.png','小禾_予安.png','小禾_沐川_A101.png','小禾_A101_A999.png']) {
    assert.equal(matchStudent(file,students).student,undefined,file);
  }
  assert.equal(detectLesson('第12讲/第14讲/小禾_Q04.png').lesson,'14');
  assert.equal(detectLesson('小禾_Q04.png').question,'4');
  assert.equal(detectLesson('16课中2/小禾.png').lesson,'16');
  assert.equal(detectLesson('第16讲 课中1/小禾.png',{assessment:true}).stage,'期末测评');
});
test('ClassIn 只将完整姓名、别名和编号用于匹配',()=>{
  assert.equal(matchStudent('第16讲/1_小禾.png',students).student.id,'one');
  assert.equal(matchStudent('第16讲/沐川（回放）.jpg',students).student.id,'two');
  assert.equal(matchStudent('A101_小禾.png',students).via,'编号');
  assert.equal(matchStudent('禾禾.png',students).via,'别名');
  for(const p of ['A101_沐川.jpg','小禾苗.png','3_予安.png','A087.png','A316_小禾.png','小禾_沐川.png','A101_A102.png']) {
    assert.equal(matchStudent(p,students).student,undefined,p);
  }
  assert.equal(matchStudent('小禾.png',students,'class-b').student,undefined);
  assert.equal(matchStudent('B班/小禾.png',students,'class-a',[{id:'class-b',name:'B班'}]).student,undefined);
});
test('ClassIn 保留序号和日期，未知短学号不能按姓名自动归档',()=>{
  const roster=[{...students[0],code:'001'}];
  for(const file of ['1_小禾.png','12_小禾.png','H小禾_20261225.png','小禾_20261225183542.png',
    'H小禾_20261225_181045.png','小禾_Q04.png']) {
    assert.equal(matchStudent(file,roster).student?.id,'one',file);
  }
  assert.equal(matchStudent('001_小禾.png',roster).via,'编号');
  for(const file of ['002_小禾.png','小禾_002.png','００２_禾禾.png','123_小禾.png','A9_小禾.png','小禾_001_002.png']) {
    assert.equal(matchStudent(file,roster).student,undefined,file);
  }
  assert.equal(matchStudent('002_小禾.png',students).student,undefined);
  const mixed=[...students,{...students[1],id:'new',code:'17'}];
  assert.equal(matchStudent('18_小禾.png',mixed,'class-a').student,undefined);
  assert.equal(matchStudent('18_天青.png',mixed,'class-b').student?.id,'three');
  assert.equal(matchStudent('18_天青.png',mixed).student?.id,'three');
  assert.equal(matchStudent('A-001_小禾.png',[{...students[0],code:'A-001'}]).via,'编号');
  assert.equal(matchStudent('A-12_小禾.png',[{...students[0],code:'A-11'}]).student,undefined);
});
test('同名、同别名与跨老师冲突不能靠当前名单猜',()=>{
  const overlap=[...students,{...students[0],id:'other',classId:'class-b',code:'B206'}];
  assert.equal(matchStudent('小禾.png',overlap).student,undefined);
  assert.equal(matchStudent('禾禾.jpg',overlap).student,undefined);
  assert.equal(matchStudent('A101_小禾.jpg',overlap).student.id,'one');
  const hidden=[{...students[0],nameAmbiguous:true,ambiguousNames:['禾禾']}];
  assert.equal(matchStudent('小禾.png',hidden).student,undefined);
  assert.equal(matchStudent('禾禾.png',hidden).student,undefined);
  assert.equal(matchStudent('A101_小禾.png',hidden).student.id,'one');
});
test('讲次、环节、题号及期末关卡可从 ClassIn 路径读取，手工设置优先',()=>{
  assert.deepEqual(detectLesson('第十六讲 课中二/第4题/1_小禾.png'),{type:'board',lesson:'16',stage:'课中2',question:'4'});
  assert.deepEqual(detectLesson('第16讲 课前测/小禾.png',{stage:'出门测',lesson:'17'}),{type:'board',lesson:'17',stage:'出门测',question:''});
  assert.equal(detectLesson('期末测评/周末2/2_沐川.jpg').stage,'周末二');
  assert.equal(detectLesson('期末测评/周末2/2_沐川.jpg').type,'assessment');
  assert.equal(detectLesson('第16讲/小禾.jpg',{assessment:true}).type,'assessment');
});
test('文件夹与 ZIP 同内容、同路径得到同样的学生/讲次，略过 macOS 元文件',async()=>{
  const entries=[['1_小禾.png'],['2_沐川.png',pixel,0],['3_予安.png'],['__MACOSX/._1_小禾.png'],['.DS_Store'],['说明.txt']];
  const batch=await collectImages(fromInput([zip(entries)]));
  const folder=await collectImages(entries.slice(0,3).map(([name])=>({file:new File([pixel],name),path:'第16讲 课中2/'+name})));
  assert.deepEqual(batch.map(r=>r.path),folder.map(r=>r.path));
  assert.deepEqual(batch.map(r=>matchStudent(r.path,students).student?.id),['one','two',undefined]);
  for(const r of batch) {
    assert.equal(r.file.type,'image/png');
    assert.deepEqual(Buffer.from(await r.file.arrayBuffer()),pixel);
    assert.equal(detectLesson(r.path).lesson,'16');
  }
});
test('传统 Windows 编码的中文文件名可读',async()=>{
  const legacy=Buffer.from([0xd0,0xa1,0xba,0xcc,46,112,110,103]); // 小禾.png
  assert.equal((await unpackZip(zip([[legacy]])))[0].path,'小禾.png');
});
test('损坏和超限 ZIP 不解压，不发送、不落盘',async()=>{
  await assert.rejects(unpackZip(new File(['oops'],'x.zip')),/ZIP/);
  await assert.rejects(unpackZip(zip([['../1_小禾.png']])),/路径/);
  await assert.rejects(unpackZip(zip([['x.png',pixel,8,true]])),/校验/);
  await assert.rejects(unpackZip(zip([['x.png',pixel,8,false,1]])),/异常/);
  await assert.rejects(unpackZip(zip([['x.png',pixel,8,false,12000000]])),/10 MB/);
  await assert.rejects(unpackZip(zip([['x.png']]),20),/分批/);
  await assert.rejects(imageMime(new Blob(['<svg></svg>'])),/JPG/);
});
test('多页目录句柄完整读取，文件列表不会在下一帧丢失',async()=>{
  let reads=0;
  const file=new File([pixel],'1_小禾.png');
  const item={isFile:true,name:file.name,file:done=>done(file)};
  const root={isDirectory:true,name:'第16讲',createReader:()=>({readEntries(done){reads++;done(reads<3?[item]:[]);}})};
  const entries=await fromDrop({items:[{kind:'file',webkitGetAsEntry:()=>root}]});
  assert.equal(entries.length,2);assert.equal(reads,3);assert.equal(entries[1].path,'第16讲/1_小禾.png');
});
test('未作答归错题，原图模糊或缺失不归为未作答，保留原作答',()=>{
  const r={id:'z',type:'board',extra:{parts:[
    {no:'第1问',answer:'向上',response:'无',status:'未作答'},
    {no:'第2问',answer:'B',response:'A',status:'错误'},
    {no:'第3问',response:'字迹模糊',status:'未作答'},
    {no:'第4问',response:'D',status:'正确'}
  ]}};
  assert.equal(verdictOf(r),'部分正确');
  assert.equal(partsOf(r)[2].status,'未判');assert.equal(statusOf({status:'未作答',response:'2'}),'未判');
  assert(isWrong(r));assert(!isWrong({extra:{}}));
  assert.equal(errorGroups([r]).length,1);
  const html=answerList(r,true);
  assert.match(html,/第1问/);assert.match(html,/第2问/);assert.match(html,/>无</);assert.doesNotMatch(html,/第3问|第4问/);
});
test('只读记录逐项展示已保存的解题观察、未作答说明、笔记与作业，不展开无关元数据',()=>{
  const r={type:'note',body:'课堂回顾',extra:{
    notes:'补记 <img src=x>',note:'课堂回顾',legacySourceId:'来源编号不展示',
    dimensions:{概念理解:'正确',过程建模:'部分正确',方向符号:'未判',其他:'未知'},
    parts:[{answer:'方向向上',response:'无',status:'未作答',reason:'学生请假，已通知补做'}]
  }};
  const html=bodyOf(r);
  for(const text of ['概念理解 · 正确','过程建模 · 部分正确','方向符号 · 待验证','学生请假，已通知补做','补记 &lt;img']) {
    assert.ok(html.includes(text),text);
  }
  assert.equal(html.match(/课堂回顾/g).length,1);
  assert.doesNotMatch(html,/<img|未知|来源编号不展示|<input|<select/);
  assert.equal(types.note,'教学笔记');assert.equal(types.homework,'课后作业');
  assert.ok(searchRecord(r,'补记'));
});
test('封存期个人档案四周过关仅以本人的最后一周为准，其他学生的记录不改变周次',()=>{
  const own={type:'assessment',stage:'三关',date:'2026-12-14',studentId:'s'};
  const other={...own,studentId:'t',date:'2026-12-28'};
  const ui={state:{term:{archived:true}},params:{},records:[other,own],byStudent:new Map([['s',[own]]])};
  assert.equal(weekOf(ui,{id:'s'}),own.date);
  assert.equal(weekOf(ui),other.date);
  ui.params.week='2026-12-24';
  assert.equal(weekOf(ui,{id:'s'}),'2026-12-21');
});
test('物理讲次和跨年级讲义页码独立定位',()=>{
  assert.equal(lessonIndex({lesson:'第 16 讲'}),16);
  assert.equal(syllabus.高二.at(-1)[1][1][1],'单棒模型 2');
  const links=topicLinks({lesson:'16',extra:{topics:['静摩擦力','相对运动趋势']}});
  assert.equal(links.length,1);assert.equal(links[0].grade,'高一');
  assert.equal(links[0].number,6);assert.equal(links[0].page,'91');
});
test('跨年周次按本地周一记，周末补过有效，加测不顶替',()=>{
  assert.equal(monday('2027-01-03'),'2026-12-28');
  assert.deepEqual(passSummary(['合格','不合格','合格','','合格','','']),{rounds:['合格','合格','合格'],passed:3,recorded:true});
  assert.equal(passSummary(['合格','不合格','合格','','','','合格']).passed,2);
});
test('只登记加测时三关仍未登记，保留单独的加测结果',()=>{
  const week='2026-12-28';
  for(const result of ['合格','不合格']) {
    const gates=['','','','','','',result];
    const r={type:'assessment',stage:'三关',studentId:'one',date:week,extra:{gates}};
    assert.deepEqual(passSummary(gates),{rounds:['','',''],passed:0,recorded:false});
    assert.equal(assessmentProgress(r),'未登记');
    const [row]=assessmentRows([students[0]],[r],week);
    assert.equal(row.outcome,'未登记');
    assert.equal(row.gates[6],result);
    gates[5]='不合格';
    assert.equal(assessmentRows([students[0]],[r],week)[0].outcome,'未过三关');
  }
});
test('公式降级仍可读，不把学生输入当 HTML',()=>{
  const str=richText('倾角 $\\theta$，$F=B^2L^2v/R$ <img src=x>');
  assert.match(str,/θ/);assert.match(str,/<sup>2<\/sup>/);
  assert.match(str,/&lt;img/);assert.doesNotMatch(str,/<img/);
});
test('AI 只可提供教学内容，不改学生、图片、原作者或测评',()=>{
  const base={title:'电场',body:'',extra:{relatedId:'ref',gates:['合格']}};
  const draft=draftOf(base,{title:'电场力',studentId:'bad',fileId:'bad',extra:{response:'A',gates:['不合格'],relatedId:'other',status:'错误'}});
  assert.equal(draft.studentId,undefined);assert.equal(draft.fileId,undefined);
  assert.equal(draft.extra.relatedId,'ref');assert.equal(draft.extra.gates[0],'合格');
  assert.equal(draft.extra.status,'错误');
});
test('未开启、已重复、归档失败均不调用分析，分析失败仍保留原图记录',async()=>{
  const student={id:'A1',active:true,assistantId:'me',epoch:4};
  let calls=0;
  const ui={signal:new AbortController().signal,me:{id:'me'},termId:'one',writable:true,aiEnabled:true,
    api:async()=>({record:{id:'ok'}}),analyze:async()=>{calls++;throw Error('未连接');}};
  await createRecord(ui,student,{});assert.equal(calls,0);
  const first=await createRecord(ui,student,{},{analyze:true});assert.equal(first.record.id,'ok');assert(first.aiError);assert.equal(calls,1);
  ui.api=async()=>({record:{id:'ok'},duplicate:true});
  await createRecord(ui,student,{},{analyze:true});assert.equal(calls,1);
  ui.api=async()=>{throw Error('保存失败');};
  await assert.rejects(createRecord(ui,student,{},{analyze:true}),/保存失败/);assert.equal(calls,1);
  ui.writable=false;
  await assert.rejects(createRecord(ui,student,{}),/可编辑/);
});
