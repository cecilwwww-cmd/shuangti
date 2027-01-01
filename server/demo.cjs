'use strict';

// This module is loaded only for a separate, loopback-only demonstration database.
// All characters, account names, classroom images and events are invented.
const { id, now, hash } = require('./fields.cjs');
const { passwordHash, addUser } = require('./auth.cjs');

const accounts = [
  ['lu', '陆知夏', 'assistant'],
  ['gu', '顾书宁', 'assistant'],
  ['zhou', '周明远', 'lead'],
  ['admin', '林老师', 'admin'],
  ['lin', '林知行', 'leader']
].map(([username,name,role]) => ({username,name,role,password:'Demo-Winter42'}));

function board(down) {
  // Only these fixed demo assets are SVG. Uploads never accept user-supplied SVG.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="490" viewBox="0 0 960 490">
  <rect width="960" height="490" fill="#20262c"/>
  <g font-family="Microsoft YaHei,PingFang SC,sans-serif">
    <text x="58" y="66" fill="#69e0d0" font-size="27">第 16 讲　·　课中 2</text>
    <text x="891" y="66" text-anchor="end" fill="#aabbca" font-size="20">示例作答</text>
    <rect x="58" y="97" width="844" height="325" rx="7" fill="#f7f8f7"/>
    <text x="92" y="151" fill="#233442" font-size="25">4. 物块静止在粗糙斜面上，请判断静摩擦力的方向。</text>
    <path fill="#d5dce2" stroke="#425467" stroke-width="3" d="M145 360 H490 V206 Z"/>
    <g transform="translate(315 284) rotate(-24)">
      <rect x="-48" y="-68" width="96" height="66" rx="3" fill="#deedff" stroke="#344d6a" stroke-width="3"/>
      <g stroke="#2347cc" stroke-width="5" fill="none" transform="rotate(` + (down ? 180 : 0) + ` 0 -35)">
        <path d="M0 -35 H147 M128 -46 L147 -35 L128 -24"/>
      </g>
    </g>
    <text x="568" y="278" fill="#2347cc" font-size="33">沿斜面向` + (down?'下':'上') + `</text>
    <text x="568" y="330" fill="#687886" font-size="21">物块静止，速度为零。</text>
  </g></svg>`;
  return Buffer.from(svg);
}

async function seed(db) {
  if (!db.demo) throw new Error('演示资料只可写入演示库');
  if (db.meta('seeded') && db.meta('demoLeaderUsername')) return;
  const password = await passwordHash(accounts[0].password);
  db.transaction(() => {
    if (db.meta('seeded')) {
      if (db.meta('demoLeaderUsername')) return;
      // Never turn a previously created demo user into a fixed-password account.
      const leader = accounts.find(a => a.role === 'leader');
      let username = leader.username;
      for (let n = 2; db.get('SELECT 1 FROM users WHERE id=? OR username=?',username,username); n++) {
        username = leader.username + n;
      }
      addUser(db,{...leader,id:username,username,passwordHash:password});
      db.run("INSERT INTO meta VALUES('demoLeaderUsername',?)",username);
      db.audit('admin','demo.leader',username);
      return;
    }
    const today = new Date();
    const day = offset => new Date(+today + 28800000 + offset*86400000).toISOString().slice(0,10);
    const monday = day(-((new Date(day(0)).getUTCDay()+6)%7));
    for (const {username,name,role} of accounts) {
      addUser(db,{id:username,username,name,role,passwordHash:password});
      if (role === 'leader') db.run("INSERT INTO meta VALUES('demoLeaderUsername',?)",username);
    }
    db.run("INSERT INTO terms VALUES('autumn',2026,'秋','','高中物理',0,?)",now());
    db.run("INSERT INTO terms VALUES('spring',2026,'春','','高中物理',1,?)",now());
    for (const [key,term,name] of [
      ['class-a','autumn','高二物理 A 班'], ['class-b','autumn','高一物理 B 班'],
      ['class-old','spring','高一物理 A 班']
    ]) db.run("INSERT INTO classes VALUES(?,?,?,'zhou')",key,term,name);

    const seeds = [
      ['A101','小禾','lu'],['A102','沐川','lu'],['A103','予安','gu'],['A104','清远','gu'],
      ['A105','青禾','lu'],['A106','星野','lu'],['A107','晨舟','gu'],['A108','芷宁','lu'],
      ['B201','安澜','lu'],['B202','时雨','lu'],['B203','宜春','gu'],['B204','方苒','lu'],
      ['B205','清越','gu'],['B206','小满','lu'],['B207','南星','lu'],['B208','展言','gu']
    ];
    function addStudent(key, code, name, assistant, term, classroom) {
      db.run(`INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt)
        VALUES (?,?,?,?,?,?,?)`,key,term,code,name,classroom,assistant,now());
    }
    for (const [code,name,teacher] of seeds) {
      addStudent(code,code,name,teacher,'autumn',code.startsWith('A') ? 'class-a' : 'class-b');
    }
    for (const [code,name,teacher] of seeds.slice(0,4)) {
      addStudent('old-'+code,code,name,teacher,'spring','class-old');
    }

    function addRecord(student, author, date, type, title, copy, extra, opts = {}) {
      const term = student.startsWith('old-') ? 'spring' : 'autumn';
      const key = opts.key || id();
      let fileId = null;
      if (typeof opts.down === 'boolean') {
        fileId = id();
        const data = board(opts.down);
        db.run("INSERT INTO files VALUES(?,?,'image/svg+xml',?)",fileId,hash(data),data);
      }
      db.run(`INSERT INTO records
        (id,termId,studentId,type,title,body,date,lesson,stage,question,extra,fileId,authorId,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        key,term,student,type,title,copy,date,opts.lesson ?? '16',opts.stage ?? '课中2',
        opts.question ?? '4',JSON.stringify(extra),fileId,author,date+'T'+(opts.time || '08:00')+':00.000Z');
      return key;
    }
    const wrong = {
      dimensions:{'方向符号':'错误','过程建模':'正确','概念理解':'正确'},
      topics:['静摩擦力','相对运动趋势'],
      parts:[{response:'沿斜面向下',answer:'沿斜面向上',status:'错误',reason:'把下滑趋势当成了摩擦力的方向。'}]
    };
    const right = {
      dimensions:{'方向符号':'正确','过程建模':'正确','概念理解':'正确'},
      topics:['静摩擦力','相对运动趋势'],
      parts:[{response:'沿斜面向上',answer:'沿斜面向上',status:'正确'}]
    };
    for (const [index,[student,,assistant]] of seeds.entries()) {
      const down = [0,3,5,9,13].includes(index);
      addRecord(student,assistant,day(-1),'board','静摩擦力方向',
        down ? '先想一下，若没有摩擦力，物块会往哪里滑？' : '能根据相对运动趋势判断摩擦力方向。',
        down ? wrong : right,{key:'board-'+student,down});
      if (index % 3 !== 1) addRecord(student,assistant,monday,'assessment','本周三关','',
        {gates:['合格',index % 4 ? '合格' : '不合格',index % 2 ? '合格' : '','','','','']},
        {stage:'三关',lesson:'',question:''});
      if (index % 2 === 0) addRecord(student,assistant,day(-4),'qa','匀变速直线运动',
        '图像的斜率表示加速度，横轴上方表示速度为正。',
        {topics:['速度图像'],questionText:'图像在横轴上方就是加速吗？',hint:'先判断斜率的正负。'},
        {lesson:'15',question:'2',stage:'课后'});
    }
    addRecord('A101','lu',day(0),'qa','静摩擦力方向','去掉摩擦力，先看物块会往哪里滑。',{
      topics:['静摩擦力'], questionText:'物块没动，怎么判断摩擦力方向？',
      hint:'如果斜面完全光滑，物块会往哪边滑？',correction:'沿斜面向上。'
    },{time:'03:10'});
    addRecord('A101','lu',day(0),'correction','斜面上的静摩擦力','提示后改对，能区分运动趋势和受力。',right,{time:'03:25'});
    addRecord('old-A101','lu','2026-05-14','qa','平抛运动','水平方向匀速，竖直方向自由落体。',{
      topics:['平抛运动'],questionText:'平抛运动中水平方向的速度会变吗？'
    },{lesson:'8',question:'2',stage:'出门测'});
    addRecord('old-A103','gu','2026-05-14','qa','速度分解','先找水平、竖直分量。',{
      topics:['运动分解']
    },{lesson:'8',question:'3',stage:'出门测'});

    db.run(`INSERT INTO todos(id,termId,ownerId,text,due,createdAt)
      VALUES(?,'autumn','lu','整理第 16 讲的课堂反馈',?,?)`,id(),day(0),now());
    db.run(`INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,recordId,createdAt)
      VALUES(?,'autumn','跟进小禾第 4 题的订正','请确认她能否独立判断静摩擦力方向。',?,
      'zhou','lu','A101','board-A101',?)`,id(),day(1),now());
    db.run(`INSERT INTO messages(id,termId,title,body,fromId,toId,createdAt)
      VALUES(?,'autumn','第 16 讲课前提醒','请留意第 4 题的摩擦力判断，下课后一起看订正结果。','zhou','lu',?)`,
      id(),now());
    db.run(`INSERT INTO links(id,termId,title,url,kind,fromId,toIds,createdAt)
      VALUES(?,'autumn','飞书首页','https://www.feishu.cn/','feishu','admin','[]',?)`,id(),now());
    db.run(`INSERT INTO links(id,termId,title,url,kind,fromId,toIds,createdAt)
      VALUES(?,'autumn','ClassIn','https://www.classin.com/','web','admin','[]',?)`,id(),now());
    db.audit('admin','demo.seed','autumn','autumn');
    db.run("INSERT INTO meta VALUES('seeded','yes')");
  });
}

module.exports = { seed, accounts };
