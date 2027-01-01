'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { now, id, ensure, unchanged } = require('./fields.cjs');
const { issueInvite } = require('./auth.cjs');

const SCHEMA = 1;
const sql = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','lead','assistant')), passwordHash TEXT,
  active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL
) STRICT;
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
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY, termId TEXT NOT NULL REFERENCES terms, code TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', classId TEXT NOT NULL, assistantId TEXT REFERENCES users,
  active INTEGER NOT NULL DEFAULT 1, epoch INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL,
  UNIQUE(termId,code), UNIQUE(id,termId), FOREIGN KEY(classId,termId) REFERENCES classes(id,termId)
) STRICT;
CREATE INDEX IF NOT EXISTS roster ON students(termId,assistantId,classId);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, digest TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL
) STRICT;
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
CREATE TABLE IF NOT EXISTS feeds (
  userId TEXT PRIMARY KEY REFERENCES users, version INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS requests (
  userId TEXT NOT NULL REFERENCES users, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  result TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(userId,key)
) STRICT;
CREATE INDEX IF NOT EXISTS request_ttl ON requests(expires);
`;

function location(dataDir, demo) {
  const folder = path.resolve(dataDir, demo ? 'demo' : 'production');
  return { folder, file: path.join(folder, 'shuangti.sqlite'), backups: path.join(folder, 'backups') };
}

function open(dataDir, demo) {
  const loc = location(dataDir, demo);
  fs.mkdirSync(loc.folder, { recursive: true, mode: 0o700 });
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
        raw.exec('ROLLBACK');
        throw e;
      }
    }
  };
  try {
    const version = db.get('PRAGMA user_version').user_version;
    ensure(version === 0 || version === SCHEMA, '数据库版本不兼容，请先升级服务');
    raw.exec(`PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;
      PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;`);
    db.transaction(() => {
      raw.exec(sql);
      const mode = demo ? 'demo' : 'production';
      db.run("INSERT OR IGNORE INTO meta VALUES ('mode',?)", mode);
      db.run("INSERT OR IGNORE INTO meta VALUES ('instance',?)", id());
      db.run("INSERT OR IGNORE INTO meta VALUES ('everyone',?)", String(db.version()));
      ensure(db.meta('mode') === mode, '正式库与演示库不能混用');
      raw.exec('PRAGMA user_version=' + SCHEMA);
    });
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

function validateCopy(raw, demo) {
  raw.exec('PRAGMA trusted_schema=OFF');
  ensure(raw.prepare('PRAGMA user_version').get().user_version === SCHEMA, '快照版本不支持');
  const meta = raw.prepare("SELECT value FROM meta WHERE key='mode'").get();
  ensure(meta?.value === (demo ? 'demo' : 'production'), '正式快照与演示快照不能混用');
  ensure(raw.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
    !raw.prepare('PRAGMA foreign_key_check').get(), '快照数据校验失败');
}

function scrubCopy(file, demo) {
  const raw = new DatabaseSync(file);
  try {
    validateCopy(raw, demo);
    // A restored database must not revive old sessions, pending invitations or replay caches.
    raw.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions; DELETE FROM invites; DELETE FROM requests;');
    raw.prepare("UPDATE meta SET value=? WHERE key='instance'").run(id());
  } finally { raw.close(); }
}

const format = /^(auto|manual)-\d{17}-[a-zA-Z0-9_-]{20}\.sqlite$/;
function listBackups(db) {
  if (!fs.existsSync(db.backups)) return [];
  return fs.readdirSync(db.backups, { withFileTypes: true })
    .filter(f => f.isFile() && format.test(f.name)).map(({ name }) => {
      const stat = fs.statSync(path.join(db.backups, name));
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
    }).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

function snapshot(db, auto = false) {
  unchanged(!db.pending, '正在生成快照，请稍候');
  const name = (auto ? 'auto-' : 'manual-') + now().replace(/\D/g,'') + '-' + id() + '.sqlite';
  const file = path.join(db.backups, name);
  fs.mkdirSync(db.backups, { recursive: true, mode: 0o700 });
  db.pending = backup(db.raw, file + '.part', { rate: 128 }).then(() => {
    scrubCopy(file + '.part', db.demo);
    fs.renameSync(file + '.part', file);
    const all = listBackups(db);
    if (auto) {
      // Rotate only files generated here. Manual recovery points are kept.
      for (const row of all.filter(b => b.name.startsWith('auto-')).slice(14)) {
        fs.unlinkSync(path.join(db.backups, row.name));
      }
    }
    return all.find(b => b.name === name);
  }).finally(() => { db.pending = null; });
  return db.pending;
}

function dailyBackup(db) {
  if (db.demo || db.pending) return;
  if (listBackups(db).some(b => b.name.startsWith('auto-') && b.createdAt.slice(0,10) === now().slice(0,10))) return;
  return snapshot(db, true);
}

function restore(source, dataDir, demo = false) {
  const target = location(dataDir, demo);
  ensure(!fs.existsSync(target.folder) || fs.readdirSync(target.folder).length === 0,
    '只能还原到空白数据目录，原库未动。请换一个 --data-dir。');
  const original = new DatabaseSync(path.resolve(source), { readOnly: true });
  try { validateCopy(original, demo); } finally { original.close(); }
  fs.mkdirSync(target.folder, { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, target.file + '.part', fs.constants.COPYFILE_EXCL);
  scrubCopy(target.file + '.part', demo);
  fs.renameSync(target.file + '.part', target.file);
  return target.file;
}

module.exports = { open, adminInvite, listBackups, snapshot, dailyBackup, restore };
