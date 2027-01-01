'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { open, restore, snapshot, listBackups } = require('../server/db.cjs');
const { RELEASE, SCHEMA } = require('../server/backup.cjs');
const { seed } = require('../server/demo.cjs');

function temp(t, cleanup) {
  const dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-check-升级 '));
  t.after(() => {
    cleanup?.();
    assert.equal(path.dirname(path.resolve(dir.path)),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir.path),/^st-check-升级 [\w-]+$/);
    dir.remove();
  });
  return dir.path;
}

function records(raw) {
  const tables = ['terms','classes','users','students','records','revisions','files','tasks','todos',
    'messages','links','audit','feeds'];
  return Object.fromEntries(tables.map(table =>
    [table,raw.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]));
}

async function previous(t, demo) {
  let old;
  const dir = temp(t, () => { if (old?.raw.isOpen) old.raw.close(); });
  old = open(dir,demo);
  // The previous schema has all of the same business tables, but no release marker.
  // Keep the WAL open, including pending committed changes, during the simulated upgrade.
  old.raw.exec('PRAGMA wal_autocheckpoint=0');
  if (demo) await seed(old);
  else old.raw.exec(`
    INSERT INTO users VALUES('a','assistant','虚构联席','assistant',NULL,1,'2026-11-01');
    INSERT INTO users VALUES('b','lead','虚构主讲','lead',NULL,1,'2026-11-01');
    INSERT INTO terms VALUES('t',2026,'秋','','高中物理',0,'2026-11-01');
    INSERT INTO classes VALUES('c','t','示例班','b');
    INSERT INTO students(id,termId,code,name,classId,assistantId,createdAt)
      VALUES('s','t','S101','虚构学生','c','a','2026-11-01');
    INSERT INTO files VALUES('original','example','image/png',x'89504E470D0A1A0A00FF');
    INSERT INTO records(id,termId,studentId,type,title,body,date,lesson,stage,question,fileId,authorId,createdAt)
      VALUES('board','t','s','board','小黑板','示例讲评','2026-11-02','1','课中','2','original','a','2026-11-02'),
            ('qa','t','s','qa','答疑','课堂提问','2026-11-02','1','课后','3',NULL,'a','2026-11-02');
    INSERT INTO revisions VALUES('board',1,'a','原始标题','原始讲评','{}','2026-11-02');
    INSERT INTO tasks(id,termId,title,body,due,fromId,toId,studentId,recordId,createdAt)
      VALUES('job','t','跟进','确认订正','2026-11-03','b','a','s','board','2026-11-02');
    INSERT INTO todos VALUES('todo','t','a','整理反馈','2026-11-03',0,'2026-11-02');
    INSERT INTO messages(id,termId,title,body,fromId,toId,createdAt)
      VALUES('m','t','通知','课前准备','b','a','2026-11-02');
    INSERT INTO links VALUES('l','t','示例资料','https://example.org/','web','b','[]',1,'2026-11-02');
    INSERT INTO sessions VALUES('example','a',1234);
    INSERT INTO invites VALUES('b','example',1234);
    INSERT INTO requests VALUES('a','unit-test-only','example','{}',1234);
  `);
  old.raw.exec("DELETE FROM meta WHERE key='release'; PRAGMA user_version=1");
  assert.ok(fs.statSync(old.file+'-wal').size > 0);
  return { dir, old, expected:records(old.raw) };
}

test('部署和插件共用同一个发布版本，旧部署没有 package.json 也能识别', t => {
  assert.equal(RELEASE, require('../package.json').version);
  assert.equal(RELEASE, require('../plugin/manifest.json').version);
  const dir = temp(t);
  for (const part of ['server','public']) fs.mkdirSync(path.join(dir,part));
  for (const file of ['server/backup.cjs','server/fields.cjs','public/base.js']) {
    fs.copyFileSync(path.resolve(__dirname,'..',file),path.join(dir,file));
  }
  assert.equal(require(path.join(dir,'server','backup.cjs')).RELEASE, RELEASE);
});

for (const demo of [false,true]) {
  test((demo ? '教师体验' : '正式服务')+'旧库首次升级只生成一份升级前快照，原图、往期档案和协作记录保持一致', async t => {
    const {dir,old,expected} = await previous(t,demo);
    const instance = old.meta('instance');
    const first = open(dir,demo);
    const [item] = listBackups(first);
    try {
      assert.match(item.name,/^upgrade-/);
      assert.equal(first.meta('release'), RELEASE);
      assert.equal(first.get('PRAGMA user_version').user_version, SCHEMA);
      assert.equal(first.meta('instance'),instance);
      assert.deepEqual(records(first.raw),expected);
      if (!demo) for (const table of ['sessions','invites','requests']) {
        assert.equal(first.get('SELECT count(*) AS n FROM '+table).n,1);
      }
    } finally { first.raw.close(); old.raw.close(); }

    const file = path.join(old.backups,item.name);
    const before = new DatabaseSync(file,{readOnly:true});
    try {
      assert.equal(before.prepare('PRAGMA user_version').get().user_version,1);
      assert.equal(before.prepare("SELECT value FROM meta WHERE key='release'").get(),undefined);
      assert.deepEqual(records(before),expected);
      for (const table of ['sessions','invites','requests']) {
        assert.equal(before.prepare('SELECT count(*) AS n FROM '+table).get().n,0);
      }
    } finally { before.close(); }

    const next = open(dir,demo);
    try {
      assert.deepEqual(listBackups(next),[item]);
      if (demo) await seed(next);
      assert.deepEqual(records(next.raw),expected);
      if (!demo) {
        await snapshot(next);
        for (let n=0;n<15;n++) await snapshot(next,true);
        assert.equal(listBackups(next).length,16);
        assert.ok(fs.existsSync(file));
      }
    } finally { next.raw.close(); }

    const recover = path.join(dir,'recovery');
    restore(file,recover,demo);
    const copy = open(recover,demo);
    try {
      assert.notEqual(copy.meta('instance'),instance);
      assert.deepEqual(records(copy.raw),expected);
    } finally { copy.raw.close(); }
  });
}

test('备份目录不可用时升级中止，原库原样可读，恢复目录后可以重试', async t => {
  const {dir,old,expected} = await previous(t,false);
  fs.writeFileSync(old.backups,'occupied');
  assert.throws(() => open(dir,false),/升级前快照未完成/);
  assert.equal(old.get('PRAGMA user_version').user_version,1);
  assert.equal(old.meta('release'),undefined);
  assert.deepEqual(records(old.raw),expected);
  assert.equal(fs.readFileSync(old.backups,'utf8'),'occupied');
  fs.unlinkSync(old.backups);
  const after = open(dir,false);
  try { assert.deepEqual(records(after.raw),expected); } finally { after.raw.close(); }
});

test('迁移中断回滚版本和业务数据，同时留下可用的升级前快照', async t => {
  const {dir,old,expected} = await previous(t,false);
  old.raw.exec(`CREATE TRIGGER reject_release BEFORE INSERT ON meta
    WHEN NEW.key='release' BEGIN SELECT RAISE(ABORT,'test interrupted'); END;`);
  assert.throws(() => open(dir,false),/test interrupted/);
  assert.equal(old.get('PRAGMA user_version').user_version,1);
  assert.equal(old.meta('release'),undefined);
  assert.deepEqual(records(old.raw),expected);
  const [item] = listBackups(old);
  assert.match(item.name,/^upgrade-/);
  const before = new DatabaseSync(path.join(old.backups,item.name),{readOnly:true});
  try { assert.deepEqual(records(before),expected); } finally { before.close(); }
});

test('相同结构的新功能也备份一次，拒绝高版本、错库和未知版本', async t => {
  const dir = temp(t);
  const old = open(dir,false);
  try {
    old.run("UPDATE meta SET value='2.1.0-beta.1' WHERE key='release'");
    const next = open(dir,false);
    try { assert.equal(listBackups(next).length,1); } finally { next.raw.close(); }
    old.run("UPDATE meta SET value='999.0.0' WHERE key='release'");
    assert.throws(() => open(dir,false),/更高版本/);
    assert.equal(old.meta('release'),'999.0.0');
    old.run("UPDATE meta SET value='demo' WHERE key='mode'");
    assert.throws(() => open(dir,false),/不能混用/);
    old.raw.exec('PRAGMA user_version=999');
    assert.throws(() => open(dir,false),/不兼容/);
    old.raw.exec('PRAGMA user_version=0');
    assert.throws(() => open(dir,false),/没有版本号/);
    assert.equal(listBackups(old).length,1);
  } finally { old.raw.close(); }
});

test('只留下旧快照时拒绝建空库，原有资料仍可在新目录恢复', async t => {
  const dir = temp(t);
  const old = open(dir,false);
  let item;
  try {
    old.run("INSERT INTO terms VALUES('original',2026,'秋','','高中物理',0,'2026-11-01')");
    item = await snapshot(old);
  } finally { old.raw.close(); }
  fs.renameSync(old.file,path.join(dir,'detached.sqlite'));
  assert.throws(() => open(dir,false),/主库缺失/);
  assert.ok(!fs.existsSync(old.file));
  const target = path.join(dir,'separate');
  restore(path.join(old.backups,item.name),target);
  const copy = open(target,false);
  try { assert.equal(copy.get('SELECT id FROM terms').id,'original'); } finally { copy.raw.close(); }
});
