'use strict';
// Executed only as the existing service user. No listener or external connections.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { open, listBackups } = require('./server/db.cjs');
const { roles } = require('./server/fields.cjs');
const { location } = require('./server/backup.cjs');
const { ok, equal } = require('node:assert/strict');

function digest(raw, release) {
  raw.exec('PRAGMA trusted_schema=OFF');
  const val = name => raw.prepare('SELECT value FROM meta WHERE key=?').get(name)?.value;
  equal(val('release'), release);
  equal(val('mode'), 'production');
  equal(raw.prepare('PRAGMA user_version').get().user_version, 2);
  equal(raw.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  ok(!raw.prepare('PRAGMA foreign_key_check').get());
  ok(raw.prepare("SELECT 1 FROM users WHERE role='admin'").get());
  const hash = createHash('sha256');
  if (release === '2.1.0') {
    // No leaders exist at migration. Any later assignment is itself a write.
    for (const row of raw.prepare('SELECT userId FROM leaders ORDER BY userId').iterate()) {
      hash.update('leaders:' + JSON.stringify(row) + '\n');
    }
  }
  for (const table of ['meta','users','sessions','invites','terms','classes','students','files','records',
    'revisions','todos','tasks','messages','links','audit','feeds','requests']) {
    hash.update('\n' + table + '\n');
    const where = table === 'meta' ? " WHERE key<>'release'" : '';
    for (const row of raw.prepare('SELECT * FROM ' + table + where + ' ORDER BY rowid').iterate()) {
      if (table === 'files') {
        // Hash original image bytes too, without inflating them into a JSON array.
        row.data = createHash('sha256').update(row.data).digest('hex');
      }
      hash.update(JSON.stringify(row) + '\n');
    }
  }
  return hash.digest('hex');
}
function readOnly(dir) {
  return new DatabaseSync(join(dir,'production','shuangti.sqlite'), {readOnly:true});
}
function instance(raw) {
  raw.exec('PRAGMA trusted_schema=OFF');
  const id = raw.prepare("SELECT value FROM meta WHERE key='instance'").get()?.value;
  ok(typeof id === 'string' && id.length > 0);
  return id;
}
function inspect(dir, version, resume = false) {
  const raw = readOnly(dir);
  try {
    // Read one consistent snapshot even when a running service is accepting writes.
    raw.exec('BEGIN');
    if (resume) {
      const original = readOnly(join(dir,'..','data-1'));
      try { equal(instance(raw),instance(original)); } finally { original.close(); }
    }
    return digest(raw, version);
  } finally { raw.close(); }
}
function migrate(dir) {
  const before = inspect(dir,'2.1.0-beta.2');
  const names = new Set(listBackups(location(dir,false)).map(b => b.name));
  const db = open(dir,false);
  try {
    equal(db.get('SELECT COUNT(*) AS n FROM account_users').n,db.get('SELECT COUNT(*) AS n FROM users').n);
    ok(roles.includes('leader'));
    const after = digest(db.raw,'2.1.0');
    equal(after,before);
    const recovery = listBackups(db).filter(b=>b.name.startsWith('upgrade-') && !names.has(b.name));
    equal(recovery.length,1);
    return after;
  } finally { db.raw.close(); }
}
try {
  const [mode,dir] = process.argv.slice(2);
  ok(dir && ['migrate','verify','original','resume'].includes(mode));
  const version = mode === 'original' ? '2.1.0-beta.2' : '2.1.0';
  process.stdout.write(mode === 'migrate' ? migrate(dir) : inspect(dir,version,mode === 'resume'));
} catch {
  process.exitCode = 1; // Never print database contents, credentials or hashes on errors.
}
