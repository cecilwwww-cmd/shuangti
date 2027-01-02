'use strict';
// Runs as the existing service user. Only "migrate" opens the new copy for writing.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { basename, dirname, join } = require('node:path');
const { deepEqual, equal, ok } = require('node:assert/strict');
const { open, listBackups } = require('./server/db.cjs');
const { location, RELEASE, SCHEMA } = require('./server/backup.cjs');
const { state } = require('./server/scope.cjs');
const OLD = '2.1.0', NEW = '2.2.0';
const tables = ['meta','users','leaders','sessions','invites','terms','classes','students','files',
  'records','revisions','todos','tasks','messages','links','audit','feeds','requests','sqlite_sequence'];
const privateTables = new Set(['sessions','invites','requests']);
const isOld = name => /^(data-1|data-v2\.1\.0-[a-f0-9]{16})$/.test(name);
const isNew = name => /^data-v2\.2\.0-[a-f0-9]{16}$/.test(name);
const file = dir => join(dir,'production','shuangti.sqlite');

function verify(raw, release, recovery = false) {
  raw.exec('PRAGMA trusted_schema=OFF');
  const val = key => raw.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;
  equal(val('release'), release);
  equal(val('mode'), 'production');
  const instance = val('instance');
  ok(instance && typeof instance === 'string');
  equal(raw.prepare('PRAGMA user_version').get().user_version, 2);
  equal(raw.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  ok(!raw.prepare('PRAGMA foreign_key_check').get());
  ok(raw.prepare("SELECT 1 FROM users WHERE role='admin' AND active=1 AND length(passwordHash)>0").get());
  const names = raw.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_stat%'")
    .all().map(row => row.name);
  const expected = release === NEW ? [...tables, 'class_duties', 'class_secondary_leads', 'student_secondary_assistants'] : [...tables];
  deepEqual(names.sort(), [...expected].sort());
  ok(!raw.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get());

  // A live rollback must also preserve sessions, invitations and retry state.
  // The portable snapshot intentionally scrubs those and changes the instance ID.
  const live = createHash('sha256'), records = createHash('sha256');
  for (const table of expected) {
    const personal = privateTables.has(table);
    if (personal && recovery) ok(!raw.prepare('SELECT 1 FROM ' + table).get());
    for (const row of raw.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').iterate()) {
      if (table === 'meta' && row.key === 'release') continue;
      if (table === 'files') row.data = createHash('sha256').update(row.data).digest('hex');
      const line = table + ':' + JSON.stringify(row) + '\n';
      live.update(line);
      if (!personal && !(table === 'meta' && row.key === 'instance')) records.update(line);
    }
  }
  return { hash:live.digest('hex'), records:records.digest('hex'), instance };
}

function inspect(filename, version, recovery = false) {
  const raw = new DatabaseSync(filename,{readOnly:true});
  try {
    raw.exec('PRAGMA query_only=ON; BEGIN');
    return verify(raw,version,recovery);
  } finally { raw.close(); }
}

function migrate(dir) {
  const before = inspect(file(dir),OLD);
  const names = new Set(listBackups(location(dir,false)).map(b => b.name));
  const db = open(dir,false);
  try {
    deepEqual(verify(db.raw,NEW),before);
    const recovery = listBackups(db).filter(b => b.name.startsWith('upgrade-') && !names.has(b.name));
    equal(recovery.length,1);
    const copy = inspect(join(db.backups,recovery[0].name),OLD,true);
    equal(copy.records,before.records);
    ok(copy.instance !== before.instance);
    const admin = db.get("SELECT * FROM account_users WHERE role='admin' AND active=1 LIMIT 1");
    const home = state(db,admin,null,{compact:true});
    deepEqual(home.classDuties,[]);
    equal(home.features.multiLead,true);
    equal(home.features.multiAssistant,true);
    equal(home.features.institutionalHandoff,true);
    ok(home.students.every(s => !s.secondaryAssistantId));
    ok(home.classes.every(c => !c.secondaryLeadId));
    equal(db.get('SELECT count(*) AS n FROM account_users').n,db.get('SELECT count(*) AS n FROM users').n);
    return before.hash;
  } finally { db.raw.close(); }
}

try {
  const [mode,dir,original] = process.argv.slice(2);
  equal(SCHEMA,2);
  equal(RELEASE,NEW);
  ok(isOld(original) && ['migrate','verify','original','resume'].includes(mode));
  ok(mode === 'original' ? basename(dir) === original : isNew(basename(dir)));
  if (mode === 'migrate') {
    process.stdout.write(migrate(dir));
  } else {
    const current = inspect(file(dir),mode === 'original' ? OLD : NEW);
    if (mode === 'resume') {
      const old = inspect(file(join(dirname(dir),original)),OLD);
      equal(current.instance,old.instance);
    }
    process.stdout.write(current.hash);
  }
} catch {
  // No production identifiers, archive bodies, credentials or digests in logs.
  process.exitCode = 1;
}
