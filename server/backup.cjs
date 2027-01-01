'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { now, id, ensure, unchanged } = require('./fields.cjs');

// Schema 1 predates the release marker. A schema bump keeps the old binary
// from writing to an upgraded database, including after an application rollback.
const SCHEMA = 2;

function releaseVersion() {
  for (const name of ['manifest.json','package.json']) {
    const file = path.join(__dirname,'..',name);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file,'utf8')).version;
  }
  // Old deployments copied only server/, public/ and manual/. Read a constant
  // as text, without evaluating browser code or touching the database.
  const js = fs.readFileSync(path.join(__dirname,'..','public','base.js'),'utf8');
  return /^export\s+const\s+VERSION\s*=\s*['"]([^'"]+)['"]/m.exec(js)?.[1];
}

function parts(value) {
  const v = /^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/.exec(value);
  ensure(v && [v[1],v[2],v[3],v[5] || 0].every(n => Number.isSafeInteger(+n)), '版本信息无效，请核对工作台程序与数据库版本');
  return [+v[1],+v[2],+v[3],v[4] === 'beta' ? 1 : v[4] === 'rc' ? 2 : 3,+(v[5] || 0)];
}

const RELEASE = releaseVersion();
const current = parts(RELEASE);

function location(dataDir, demo) {
  const folder = path.resolve(dataDir, demo ? 'demo' : 'production');
  return { folder, file: path.join(folder, 'shuangti.sqlite'), backups: path.join(folder, 'backups') };
}

function needsUpgrade(raw, demo, copy) {
  const version = raw.prepare('PRAGMA user_version').get().user_version;
  if (!version && !copy) {
    ensure(!raw.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get(), '数据文件没有版本号，请先核对数据目录');
    return false;
  }
  ensure(version === 1 || version === SCHEMA, copy ? '快照版本不支持' : '数据库版本不兼容，请先升级服务');
  const meta = raw.prepare('SELECT value FROM meta WHERE key=?');
  ensure(meta.get('mode')?.value === (demo ? 'demo' : 'production'),
    copy ? '正式快照与演示快照不能混用' : '正式库与演示库不能混用');
  const saved = meta.get('release')?.value;
  if (version === 1 && saved === undefined) return true;
  const previous = parts(saved);
  const first = previous.findIndex((num,i) => current[i] !== num);
  ensure(first < 0 || previous[first] < current[first], '数据库来自更高版本，请升级工作台后再打开');
  return version < SCHEMA || first >= 0;
}

function validateCopy(raw, demo) {
  raw.exec('PRAGMA trusted_schema=OFF');
  needsUpgrade(raw, demo, true);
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

const format = /^(auto|manual|upgrade)-\d{17}-[a-zA-Z0-9_-]{20}\.sqlite$/;
function listBackups(db) {
  if (!fs.existsSync(db.backups)) return [];
  return fs.readdirSync(db.backups, { withFileTypes: true })
    .filter(f => f.isFile() && format.test(f.name)).map(({ name }) => {
      const stat = fs.statSync(path.join(db.backups, name));
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
    }).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

function destination(db, kind) {
  fs.mkdirSync(db.backups, { recursive:true, mode:0o700 });
  const name = kind + '-' + now().replace(/\D/g,'') + '-' + id() + '.sqlite';
  const file = path.join(db.backups, name);
  const part = file + '.part';
  fs.closeSync(fs.openSync(part, 'wx', 0o600));
  return { name, file, part };
}

function finalize({ part, file }, demo) {
  scrubCopy(part, demo);
  const fd = fs.openSync(part,'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(part, file);
  if (process.platform !== 'win32') {
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }
}

function protectUpgrade(db) {
  if (!needsUpgrade(db.raw, db.demo, false)) return;
  // Called inside BEGIN IMMEDIATE, before any DDL. A second, read-only
  // connection sees the latest committed WAL, including original board images.
  let out;
  try {
    out = destination(db,'upgrade');
    const reader = new DatabaseSync(db.file,{readOnly:true});
    try {
      reader.exec('PRAGMA trusted_schema=OFF');
      reader.prepare('VACUUM main INTO ?').run(out.part);
    } finally { reader.close(); }
    finalize(out, db.demo);
  } catch {
    if (out) try { fs.rmSync(out.part, {force:true}); } catch {}
    ensure(false,'升级前快照未完成，原库未升级。请检查备份目录、可用空间和数据完整性后重试。');
  }
}

function snapshot(db, auto = false) {
  unchanged(!db.pending, '正在生成快照，请稍候');
  const out = destination(db, auto ? 'auto' : 'manual');
  db.pending = backup(db.raw, out.part, { rate: 128 }).then(() => {
    finalize(out, db.demo);
    const all = listBackups(db);
    if (auto) {
      // Only rotate daily snapshots. Manual and pre-upgrade recovery points are retained.
      for (const row of all.filter(b => b.name.startsWith('auto-')).slice(14)) {
        fs.unlinkSync(path.join(db.backups, row.name));
      }
    }
    return all.find(b => b.name === out.name);
  }).finally(() => {
    db.pending = null;
    try { fs.rmSync(out.part,{force:true}); } catch {}
  });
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

module.exports = { SCHEMA, RELEASE, location, protectUpgrade, listBackups, snapshot, dailyBackup, restore };
