import test from 'node:test';
import assert from 'node:assert/strict';
import {attendanceWeeks, matchesAttendance, studentAttendance} from '../public/learning/attendance.js';

const student={id:'s1',name:'示例甲'}, week='2026-12-28';
const example={
  id:'example',type:'assessment',stage:'三关',studentId:'s1',date:week,
  extra:{week:'第一周',weekStart:week,origin:'旧档案',
    gateDates:['2026-12-29','2026-12-30','2026-12-31','2027-01-02','2027-01-02','2027-01-03','2027-01-04'],
    gateTimes:['20:00–20:30','','','11:00–11:30','15:00–15:30','',''],
    attendance:['到场','未参加','到场','待核','未标记','待核','到场'],
    gateReview:['合格','未标记','不合格','待核','未标记','待核','待核'],
    originalMarks:['✓（合格）','×','✓（未合格）','✓ ×','—','✓ ×','✓ · 到场'],
    gates:['合格','','不合格','','','','']
  }
};
const follow={id:'f1',type:'family',stage:'沟通与后续',studentId:'s1',date:'2027-01-05',body:'提醒补交。',
  extra:{week:'第一周',weekStart:week}};

test('七场出勤、成绩、加测和跨年原排期各自保留，空格不能推算缺席或不合格',()=>{
  const [data]=attendanceWeeks([student],[example]);
  const row=data.people.get(student.id);
  assert.equal(row.sessions.length,7);
  assert.deepEqual(row.sessions.map(c=>c.attendance),example.extra.attendance);
  assert.deepEqual(row.sessions.map(c=>c.review),example.extra.gateReview);
  assert.deepEqual(row.sessions.map(c=>c.raw),example.extra.originalMarks);
  assert.deepEqual(row.sessions.map(c=>c.date),example.extra.gateDates);
  assert.deepEqual(row.sessions.map(c=>c.time),example.extra.gateTimes);
  assert.equal(matchesAttendance(row,1,'未参加'),true);
  assert.equal(matchesAttendance(row,1,'不合格'),false);
  assert.equal(matchesAttendance(row,4,'未参加'),false);
  assert.equal(matchesAttendance(row,4,'未标记'),true);
  assert.equal(matchesAttendance(row,6,'待核'),true);
  assert.equal(matchesAttendance(row,6,'到场'),true);
  assert.equal(matchesAttendance(row,-1,'不合格'),true);
  assert.equal(matchesAttendance({},-1,'未标记'),false);
  assert.equal(matchesAttendance({},-1,'无出勤记录'),true);
});

test('跟进按本人和原周一关联，隔离重名周次、别班记录及无关的家校记录',()=>{
  const otherWeek={...example,id:'second',date:'2027-01-04'};
  const weeks=attendanceWeeks([student],[
    {...follow,studentId:'s2'},follow,example,otherWeek,
    {...example,studentId:'s3',date:'2027-01-11'},
    {...follow,id:'f2',stage:'日常联系'},
    {...example,id:'ordinary',date:'2027-01-18',extra:{gates:example.extra.gates}}
  ]);
  assert.deepEqual(weeks.map(w=>w.start),['2027-01-04',week]);
  assert.deepEqual([...weeks[1].people.keys()],['s1']);
  assert.deepEqual(weeks[1].people.get('s1').followups,[follow]);
  assert.equal(matchesAttendance(weeks[0].people.get('s1'),-1,'有跟进'),false);
  assert.equal(matchesAttendance(weeks[1].people.get('s1'),-1,'有跟进'),true);
  const [followOnly]=attendanceWeeks([student],[follow]);
  assert.equal(matchesAttendance(followOnly.people.get('s1'),0,'无出勤记录'),true);
});

test('原表状态不随重新登记覆盖，缺失的日期不猜测，展示内容按文本转义',()=>{
  const sample={...example,extra:{...example.extra,gateReview:['待核','合格'],attendance:['出席不明'],
    gateDates:['2027-02-29','伪造'],gateTimes:['<script>'],originalMarks:['"><img src=x>']}};
  const [data]=attendanceWeeks([student],[sample]);
  const row=data.people.get('s1');
  assert.equal(row.sessions[0].review,'待核');
  assert.equal(row.sessions[0].attendance,'待核');
  assert.equal(row.sessions[1].attendance,'未标记');
  assert.equal(row.sessions[0].date,'');
  assert.equal(row.sessions[1].date,'');
  const ui={byStudent:new Map([['s1',[sample,{...follow,body:'<img src=x>'}]]])};
  const html=studentAttendance(ui,student);
  assert.match(html,/出勤与跟进/);
  assert.match(html,/&lt;img/);
  assert.doesNotMatch(html,/<img|<script>/);
  assert.equal(studentAttendance(ui,{id:'s2'}),'');
});
