'use strict';

const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { now, id, ensure } = require('./fields.cjs');
const { SCHEMA, RELEASE, location, protectUpgrade, listBackups, snapshot, dailyBackup, restore } = require('./backup.cjs');
const { issueInvite } = require('./auth.cjs');

const sql = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','lead','assistant')), passwordHash TEXT,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL
) STRICT;
-- Preserve the deployed users table, all existing IDs and foreign keys. Only a
-- newly provisioned assistant with a leaders row gets the distinct leader role.
CREATE TABLE IF NOT EXISTS leaders (
  userId TEXT PRIMARY KEY REFERENCES users
) STRICT;
CREATE TEMP VIEW account_users AS
  SELECT u.id,u.username,u.name,
    CASE WHEN u.role='assistant' AND l.userId IS NOT NULL THEN 'leader' ELSE u.role END AS role,
    u.passwordHash,u.active,u.createdAt
  FROM users u LEFT JOIN leaders l ON l.userId=u.id;
CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users, expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS session_owner ON sessions(userId);
CREATE TABLE IF NOT EXISTS invites (
  userId TEXT PRIMARY KEY REFERENCES users, digest TEXT NOT NULL, expires INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS terms (
  id TEXT PRIMARY KEY, year INTEGER NOT NULL, season TEXT NOT NULL CHECK(season IN ('春','暑','秋','寒')),
  phase TEXT NOT NULL, subject TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL,
  UNIQUE(year,season,phase,subject)
) STRICT;
CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, name TEXT NOT NULL,
  leadId TEXT REFERENCES users, UNIQUE(termId,name), UNIQUE(id,termId)
) STRICT;
-- Keep the original classes row and roster unchanged. Only an explicit
-- administrator assignment adds the second teacher for that one class.
CREATE TABLE IF NOT EXISTS class_secondary_leads (
  classId TEXT PRIMARY KEY, termId TEXT NOT NULL, secondaryLeadId TEXT NOT NULL REFERENCES users,
  FOREIGN KEY(classId,termId) REFERENCES classes(id,termId)
) STRICT;
CREATE TEMP VIEW teaching_classes AS
  SELECT c.*, s.secondaryLeadId FROM classes c
  LEFT JOIN class_secondary_leads s ON s.classId=c.id AND s.termId=c.termId;
-- Use one row per teacher only where matching a teacher ID. Never use this
-- projection to count students, classes or records.
CREATE TEMP VIEW class_leads AS
  SELECT id AS classId,termId,leadId FROM classes WHERE leadId IS NOT NULL
  UNION ALL SELECT classId,termId,secondaryLeadId FROM class_secondary_leads;
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, code TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', classId TEXT NOT NULL, assistantId TEXT REFERENCES users,
  active INTEGER NOT NULL DEFAULT 1, epoch INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL,
  UNIQUE(termId,code), UNIQUE(id,termId), FOREIGN KEY(classId,termId) REFERENCES classes(id,termId)
) STRICT;
CREATE INDEX IF NOT EXISTS roster ON students(termId,assistantId,classId);
-- A second assistant is authorized for one student, never an entire class.
CREATE TABLE IF NOT EXISTS student_secondary_assistants (
  studentId TEXT PRIMARY KEY, termId TEXT NOT NULL, secondaryAssistantId TEXT NOT NULL REFERENCES users,
  FOREIGN KEY(studentId,termId) REFERENCES students(id,termId)
) STRICT;
CREATE INDEX IF NOT EXISTS secondary_roster ON student_secondary_assistants(termId,secondaryAssistantId);
CREATE TEMP VIEW teaching_students AS
  SELECT s.*, a.secondaryAssistantId FROM students s
  LEFT JOIN student_secondary_assistants a ON a.studentId=s.id AND a.termId=s.termId;
-- Use this relation only for membership tests, never to count class enrolment.
CREATE TEMP VIEW student_assignees AS
  SELECT id,termId,classId,assistantId,active FROM students WHERE assistantId IS NOT NULL
  UNION ALL SELECT s.id,s.termId,s.classId,a.secondaryAssistantId,s.active FROM students s
    JOIN student_secondary_assistants a ON a.studentId=s.id AND a.termId=s.termId;
-- A teacher can follow one class and answer questions only in another.
-- The absence of an explicit duty says nothing about the size of the roster.
CREATE TABLE IF NOT EXISTS class_duties (
  termId TEXT NOT NULL, classId TEXT NOT NULL, assistantId TEXT NOT NULL REFERENCES users,
  kind TEXT NOT NULL CHECK(kind IN ('follow','qa','review')),
  PRIMARY KEY(termId,classId,assistantId), FOREIGN KEY(classId,termId) REFERENCES classes(id,termId)
) STRICT;
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, digest TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS file_digest ON files(digest);
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL, studentId TEXT NOT NULL,
  type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, date TEXT NOT NULL,
  lesson TEXT NOT NULL, stage TEXT NOT NULL, question TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '{}',
  fileId TEXT UNIQUE REFERENCES files, dedup TEXT UNIQUE, version INTEGER NOT NULL DEFAULT 1,
  authorId TEXT NOT NULL REFERENCES users, createdAt TEXT NOT NULL, editorId TEXT REFERENCES users, updatedAt TEXT,
  FOREIGN KEY(studentId,termId) REFERENCES students(id,termId)
) STRICT;
CREATE INDEX IF NOT EXISTS record_student ON records(termId,studentId,date);
CREATE INDEX IF NOT EXISTS record_latest ON records(termId,date DESC,createdAt DESC,studentId);
-- Existing installations may already have duplicate legacy IDs. Keep them
-- intact and reject an ambiguous import instead of failing the migration.
CREATE INDEX IF NOT EXISTS legacy_source ON records(json_extract(extra,'$.legacySourceId'))
  WHERE json_extract(extra,'$.legacySourceId') IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS weekly ON records(studentId,date) WHERE type='assessment' AND stage='三关';
CREATE TABLE IF NOT EXISTS revisions (
  recordId TEXT NOT NULL REFERENCES records, version INTEGER NOT NULL, editorId TEXT NOT NULL REFERENCES users,
  title TEXT NOT NULL, body TEXT NOT NULL, extra TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(recordId,version)
) STRICT;
CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, ownerId TEXT NOT NULL REFERENCES users,
  text TEXT NOT NULL, due TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS todo_owner ON todos(termId,ownerId);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, title TEXT NOT NULL, body TEXT NOT NULL,
  due TEXT NOT NULL, fromId TEXT NOT NULL REFERENCES users, toId TEXT NOT NULL REFERENCES users,
  studentId TEXT, recordId TEXT REFERENCES records, done INTEGER NOT NULL DEFAULT 0, feedback TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL, completedAt TEXT, FOREIGN KEY(studentId,termId) REFERENCES students(id,termId)
) STRICT;
CREATE INDEX IF NOT EXISTS task_scope ON tasks(termId,toId,fromId);
CREATE INDEX IF NOT EXISTS task_pending_student ON tasks(studentId) WHERE done=0 AND studentId IS NOT NULL;
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, title TEXT NOT NULL, body TEXT NOT NULL,
  fromId TEXT NOT NULL REFERENCES users, toId TEXT NOT NULL REFERENCES users, read INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS inbox ON messages(termId,toId,fromId);
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, title TEXT NOT NULL,
  url TEXT NOT NULL, kind TEXT NOT NULL, fromId TEXT NOT NULL REFERENCES users,
  toIds TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS links_scope ON links(termId,fromId);
CREATE TABLE IF NOT EXISTS audit (
  version INTEGER PRIMARY KEY AUTOINCREMENT, actorId TEXT NOT NULL REFERENCES users, action TEXT NOT NULL,
  targetId TEXT NOT NULL, termId TEXT, detail TEXT NOT NULL, createdAt TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS audits ON audit(termId,version);
CREATE INDEX IF NOT EXISTS handoff_match ON audit(json_extract(detail,'$.legacySourceId'))
  WHERE action='record.handoff.match';
CREATE TABLE IF NOT EXISTS feeds (
  userId TEXT PRIMARY KEY REFERENCES users, version INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS requests (
  userId TEXT NOT NULL REFERENCES users, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  result TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(userId,key)
) STRICT;
CREATE INDEX IF NOT EXISTS request_ttl ON requests(expires);
`;

function open(dataDir, demo) {
  const loc = location(dataDir, demo);
  fs.mkdirSync(loc.folder, { recursive: true, mode: 0o700 });
  // Lost main files must not look like a first launch or create a new admin
  // account over an old service's sidecars and recovery points.
  if (!fs.existsSync(loc.file) || fs.statSync(loc.file).size === 0) {
    const leftovers = ['-wal','-shm','-journal'].some(suffix => fs.existsSync(loc.file+suffix));
    ensure(!leftovers && !listBackups(loc).length, '主库缺失但有历史资料，请先核对目录或将快照还原到空目录');
  }
  const raw = new DatabaseSync(loc.file);
  // Queries are composed only of application constants. Bind all input as parameters.
  const statements = new Map();
  function statement(query) {
    if (!statements.has(query)) {
      if (statements.size >= 256) statements.delete(statements.keys().next().value);
      statements.set(query,raw.prepare(query));
    }
    return statements.get(query);
  }
  const db = {
    ...loc, raw, demo,
    get: (query, ...args) => statement(query).get(...args),
    all: (query, ...args) => statement(query).all(...args),
    run: (query, ...args) => statement(query).run(...args),
    meta(key) { return this.get('SELECT value FROM meta WHERE key=?', key)?.value; },
    version() { return this.get('SELECT coalesce(max(version),0) AS v FROM audit').v; },
    revision(userId) {
      return Math.max(Number(this.meta('everyone')), this.get('SELECT version FROM feeds WHERE userId=?',userId)?.version || 0);
    },
    audit(actorId, action, targetId, termId = null, detail = {}, recipients = null) {
      const audit = this.run('INSERT INTO audit(actorId,action,targetId,termId,detail,createdAt) VALUES(?,?,?,?,?,?)',
        actorId, action, targetId, termId, JSON.stringify(detail), now());
      const v = Number(audit.lastInsertRowid);
      // Roster / term changes can alter another teacher's name collision list.
      // Personal reminders, private links and individual images need no global reload.
      const personal = action.startsWith('private.');
      if (!personal && recipients === null) {
        this.run("UPDATE meta SET value=? WHERE key='everyone'",String(v));
      } else {
        const audience = new Set([actorId, ...(recipients || [])]);
        if (!personal) for (const u of this.all("SELECT id FROM users WHERE role='admin'")) audience.add(u.id);
        for (const uid of audience) {
          if (uid) this.run('INSERT OR REPLACE INTO feeds(userId,version) VALUES (?,?)',uid,v);
        }
      }
    },
    transaction(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        if (result?.then) throw new Error('事务函数必须同步执行');
        raw.exec('COMMIT');
        return result;
      } catch (e) {
        if (raw.isTransaction) raw.exec('ROLLBACK');
        throw e;
      }
    }
  };
  try {
    raw.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000; PRAGMA synchronous=FULL;');
    db.transaction(() => {
      // Hold the writer lock from version detection through the migration commit.
      protectUpgrade(db);
      raw.exec(sql);
      const mode = demo ? 'demo' : 'production';
      db.run("INSERT OR IGNORE INTO meta VALUES ('mode',?)", mode);
      db.run("INSERT OR IGNORE INTO meta VALUES ('instance',?)", id());
      db.run("INSERT OR IGNORE INTO meta VALUES ('everyone',?)", String(db.version()));
      ensure(db.meta('mode') === mode, '正式库与演示库不能混用');
      if (db.meta('release') !== RELEASE || db.get('PRAGMA user_version').user_version !== SCHEMA) {
        db.run("INSERT INTO meta VALUES('release',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", RELEASE);
        raw.exec('PRAGMA user_version=' + SCHEMA);
      }
    });
    raw.exec('PRAGMA journal_mode=WAL');
    return db;
  } catch (e) { raw.close(); throw e; }
}

function adminInvite(db, force = false, refreshUnclaimed = false) {
  ensure(!db.demo, '仅正式环境需要管理员邀请');
  return db.transaction(() => {
    let user = db.get("SELECT * FROM users WHERE role='admin'");
    const renewal = !!user && !force;
    if (renewal) {
      if (!refreshUnclaimed || !user.active || user.passwordHash !== null) return null;
      // A deliberate password reset also leaves a NULL hash. Renew only an initial,
      // never-claimed bootstrap. Unrecognised / imported account history fails closed.
      if (!db.get("SELECT 1 FROM audit WHERE targetId=? AND action='admin.init'",user.id) ||
          db.get("SELECT 1 FROM audit WHERE targetId=? AND action IN ('activate','password','admin.reset')",user.id)) {
        return null;
      }
    }
    if (!user) {
      const key = id();
      db.run("INSERT INTO users(id,username,name,role,createdAt) VALUES (?,'admin','管理员','admin',?)", key, now());
      user = db.get('SELECT * FROM users WHERE id=?', key);
    }
    const { code, expiresAt } = issueInvite(db, user);
    db.audit(user.id, force ? 'admin.reset' : renewal ? 'admin.refresh' : 'admin.init', user.id);
    return { username: user.username, code, expiresAt };
  });
}

module.exports = { open, adminInvite, listBackups, snapshot, dailyBackup, restore };
