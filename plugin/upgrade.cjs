'use strict';
// The host supplies the digest from the official release, never from the download itself.
// Only program files are eligible. In particular the running Node executable never moves.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {gunzipSync} = require('node:zlib');
const {TextDecoder} = require('node:util');

const roots = ['manifest.json','main.js','styles.css','start.cjs','upgrade.cjs','updates.cjs',
  'program.json','LICENSE','THIRD_PARTY.md'];
const extensions = new Map([
  ['public',['.css','.js','.svg','.woff2','.txt','.html']],
  ['manual',['.html','.js','.css','.svg','.png']],
  ['server',['.cjs']]
]);
const required = [...roots,'server/index.cjs','server/db.cjs','server/backup.cjs',
  'public/index.html','public/main.js','manual/index.html'];
const MiB = 1024 * 1024;
const hash = content => createHash('sha256').update(content).digest('hex');
const fail = (code,backup) => { throw Object.assign(new Error(code),{code,backup}); };
const check = (ok,code='ST_FORMAT') => { if (!ok) fail(code); };
const record = x => x && typeof x === 'object' && !Array.isArray(x);
const editions = new Map([['teacher','双提工作台'],['control','双提主控台']]);
function decode(buf) {
  try {
    const obj = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf));
    if (record(obj)) return obj;
  } catch {}
  fail('ST_FORMAT');
}

// The format has a flat files map and scalar metadata. Refuse duplicate keys
// before relying on JSON.parse's last value (names, hashes and base64 contain no colons).
function inventory(buf) {
  const obj = decode(buf);
  check(record(obj.files));
  const keys = Object.keys(obj).length + Object.keys(obj.files).length;
  check((buf.toString('utf8').match(/"\s*:/g) || []).length === keys);
  return obj;
}

function order(version) {
  const m = typeof version === 'string' && /^(\d{1,8})\.(\d{1,8})\.(\d{1,8})(?:-(beta|rc)\.(\d{1,8}))?$/.exec(version);
  check(m && ![m[1],m[2],m[3],m[5]].some(s=>/^0\d/.test(s)),'ST_VERSION');
  return [+m[1],+m[2],+m[3],m[4] === 'beta' ? 1 : m[4] === 'rc' ? 2 : 3,Number(m[5]||0)];
}

function validateName(name,seen) {
  const parts = name.split('/');
  check(name.length <= 200 && parts.length <= 8 && (roots.includes(name) ||
    (parts.length > 1 && extensions.get(parts[0])?.includes(path.posix.extname(name)))),'ST_PATH');
  let prefix = '';
  for (const [i,part] of parts.entries()) {
    check(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,94}$/.test(part) && !part.endsWith('.') &&
      !/^(?:con|prn|nul|aux|com\d|lpt\d|node_modules|data|runtime)(?:\.|$)/i.test(part),'ST_PATH');
    // Check every prefix on case-sensitive filesystems too. A file cannot also be a directory.
    prefix += part;
    const key = prefix.toLowerCase();
    if (i !== parts.length-1) prefix += '/';
    check(!seen.has(key) || seen.get(key) === prefix,'ST_PATH');
    seen.set(key,prefix);
  }
}

function unpack(bytes,sha256,version,edition) {
  order(version);
  check(Buffer.isBuffer(bytes) && bytes.length <= 24*MiB);
  check(typeof sha256 === 'string' && sha256 === hash(bytes),'ST_HASH');
  let raw;
  try { raw = gunzipSync(bytes,{maxOutputLength:48*MiB}); } catch { fail('ST_FORMAT'); }
  const pkg = inventory(raw);
  check(pkg.format === 1);
  // The original format has no edition field and always means teacher. A control
  // upgrade needs an explicit selection by the host AND a control bundle.
  check(editions.has(edition) && (Object.hasOwn(pkg,'edition') ? pkg.edition : 'teacher') === edition,'ST_EDITION');
  check(pkg.runtime === 'v24.15.0','ST_RUNTIME');
  check(pkg.version === version,'ST_VERSION');
  const names = Object.keys(pkg.files);
  check(names.length <= 1024 && required.every(rel=>Object.hasOwn(pkg.files,rel)));
  const files = new Map(), seen = new Map();
  for (const rel of names) {
    validateName(rel,seen);
    const encoded = pkg.files[rel];
    check(typeof encoded === 'string' && encoded.length <= 12*MiB);
    const content = Buffer.from(encoded,'base64');
    check(content.length > 0 && content.length <= 8*MiB && content.toString('base64') === encoded);
    files.set(rel,content);
  }
  const metadata = files.get('manifest.json');
  const manifest = decode(metadata);
  check(manifest.id === 'shuangti-sync' && manifest.name === editions.get(edition),'ST_EDITION');
  check(manifest.version === version,'ST_VERSION');
  const index = inventory(files.get('program.json'));
  check(index.version === version && Object.keys(index.files).length === files.size-1);
  for (const [rel,data] of files) {
    if (rel !== 'program.json') check(index.files[rel] === hash(data),'ST_HASH');
  }
  // Publish the new version last, after the entire code and its inventory are in place.
  files.delete('manifest.json');
  files.set('manifest.json',metadata);
  return files;
}

const stat = file => fs.lstatSync(file,{throwIfNoEntry:false});
const directory = file => check(stat(file)?.isDirectory(),'ST_PATH');
function checkCase(parent,part) {
  check(!fs.readdirSync(parent).some(name=>name !== part && name.toLowerCase() === part.toLowerCase()),'ST_PATH');
}
function current(root,rel,created) {
  let parent = root;
  for (const part of rel.split('/').slice(0,-1)) {
    checkCase(parent,part);
    const child = path.join(parent,part);
    if (!stat(child)) {
      if (!created) return null;
      fs.mkdirSync(child,{mode:0o700});
      created.push(child);
    }
    directory(child);
    parent = child;
  }
  const file = path.join(root,rel);
  checkCase(parent,path.basename(file));
  const info = stat(file);
  if (!info) return null;
  check(info.isFile() && info.nlink === 1 && info.size <= 8*MiB,'ST_PATH');
  return fs.readFileSync(file);
}

function installed(root,version,edition) {
  check(typeof root === 'string' && path.isAbsolute(root) && path.basename(root) === 'shuangti-sync' &&
    path.basename(path.dirname(root)) === 'plugins','ST_PATH');
  for (const folder of [path.dirname(path.dirname(root)),path.dirname(root),root]) directory(folder);
  const flavor = decode(current(root,'flavor.json'));
  const manifest = decode(current(root,'manifest.json'));
  check(flavor.edition === edition && ['windows-x64','macos-arm64','macos-x64'].includes(flavor.platform) &&
    manifest.id === 'shuangti-sync' && manifest.name === editions.get(edition),'ST_EDITION');
  const target = order(version), active = order(manifest.version);
  const diff = target.findIndex((v,i)=>v!==active[i]);
  check(diff >= 0 && target[diff] > active[diff],'ST_VERSION');
  return manifest.version;
}

const write = (file,data) => fs.writeFileSync(file,data,{flag:'wx',mode:0o600,flush:true});
function commit(root,previous,version,files,store) {
  const tx = fs.mkdtempSync(path.join(store,previous+'-'));
  const backup = path.join(tx,'previous');
  const plan = [], applied = [], created = [];
  let savedBytes = 0;
  try {
    fs.mkdirSync(backup,{mode:0o700});
    for (const [rel,data] of files) {
      const old = current(root,rel);
      if (old) {
        savedBytes += old.length;
        check(savedBytes <= 64*MiB,'ST_PATH');
        const saved = path.join(backup,rel);
        fs.mkdirSync(path.dirname(saved),{recursive:true,mode:0o700});
        write(saved,old);
      }
      if (old?.equals(data)) continue;
      const stage = path.join(tx,'incoming-'+plan.length);
      write(stage,data);
      plan.push({rel,stage,old});
    }
    write(path.join(tx,'journal.json'),JSON.stringify({previous,version,
      changed:plan.filter(item=>item.old).map(item=>item.rel),
      added:plan.filter(item=>!item.old).map(item=>item.rel)},null,2));
    for (const step of plan) {
      const {rel,stage,old} = step;
      const onDisk = current(root,rel,created);
      check(old ? onDisk && old.equals(onDisk) : !onDisk,'ST_BUSY');
      fs.renameSync(stage,path.join(root,rel));
      applied.push(step);
    }
    for (const [rel,expected] of files) {
      const actual = current(root,rel);
      check(actual && expected.equals(actual),'ST_WRITE');
    }
    write(path.join(tx,'installed'),version);
    return {version,previous,backup,count:applied.length};
  } catch (error) {
    let incomplete = false;
    for (const {rel,stage,old} of applied.reverse()) {
      try {
        // Do not touch a file that has been edited by another process since our write.
        if (!files.get(rel).equals(current(root,rel))) { incomplete = true; continue; }
        if (old) {
          write(stage,old);
          fs.renameSync(stage,path.join(root,rel));
        } else fs.unlinkSync(path.join(root,rel));
      } catch { incomplete = true; }
    }
    for (const dir of created.reverse()) {
      try { fs.rmdirSync(dir); } catch { /* do not remove non-empty directories */ }
    }
    if (incomplete) fail('ST_RECOVERY',backup);
    try { write(path.join(tx,'rolled-back'),previous); } catch {}
    if (error.code === 'ST_PATH' || error.code === 'ST_BUSY') throw error;
    fail('ST_WRITE',backup);
  } finally {
    for (const {stage} of plan) {
      try { fs.unlinkSync(stage); } catch { /* already committed or restored */ }
    }
  }
}

function install({folder,version,bytes,sha256,edition='teacher'}) {
  const files = unpack(bytes,sha256,version,edition);
  try {
    const previous = installed(folder,version,edition);
    const store = path.join(folder,'.updates');
    if (!stat(store)) fs.mkdirSync(store,{mode:0o700});
    directory(store);
    const lock = path.join(store,'install.lock');
    try { write(lock,version); } catch (error) {
      if (error.code === 'EEXIST') fail('ST_BUSY');
      throw error;
    }
    try {
      // A second window may have completed an update while this window was verifying.
      check(installed(folder,version,edition) === previous,'ST_BUSY');
      return commit(folder,previous,version,files,store);
    } finally {
      try { fs.unlinkSync(lock); } catch {}
    }
  } catch (error) {
    if (error.code?.startsWith('ST_')) throw error;
    fail('ST_WRITE');
  }
}

module.exports = {install};
