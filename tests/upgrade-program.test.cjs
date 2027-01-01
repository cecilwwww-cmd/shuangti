'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {gzipSync,gunzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const {install} = require('../plugin/upgrade.cjs');
const {localBundle,targetFolder,fromSite,download} = require('../plugin/updates.cjs');

const encode = data => Buffer.from(data).toString('base64');
const hash = data => createHash('sha256').update(data).digest('hex');
const before = '2.1.0-beta.1', after = '2.1.0-beta.10';
const metadata = version => JSON.stringify({id:'shuangti-sync',name:'双提工作台',version});
function fixture(t,platform='windows-x64') {
  const tmp = fs.realpathSync(os.tmpdir());
  const vault = fs.mkdtempSync(path.join(tmp,'st-upgrade-'));
  t.after(()=>{
    const dir = fs.realpathSync(vault);
    assert.equal(path.dirname(dir),tmp);
    assert.equal(dir,vault);
    fs.rmSync(dir,{recursive:true});
  });
  const folder = path.join(vault,'.obsidian','plugins','shuangti-sync');
  function write(rel,data) {
    const file = path.join(folder,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
  }
  const privateFiles = {
    '../../../.shuangti/demo/shuangti.sqlite':'synthetic DB',
    '../../../.shuangti/demo/shuangti.sqlite-wal':'pending entries',
    '../../../个人笔记.md':'我的笔记', '../../workspace.json':'{}',
    '../copilot/data.json':'{"mode":"example"}',
    'data.json':'{"theme":"ocean","check":true}',
    'flavor.json':JSON.stringify({edition:'teacher',platform}),
    [platform === 'windows-x64' ? 'runtime/node.exe' : 'runtime/node']:'unchanged runtime',
    'public/extra.txt':'personal note'
  };
  const old = {
    'main.js':'old program', 'manifest.json':metadata(before),
    'public/main.js':'old ui','public/index.html':'old html','server/db.cjs':'old db'
  };
  for (const [rel,data] of Object.entries({...privateFiles,...old})) write(rel,data);
  const verify = (dir=folder,files=privateFiles)=>{
    for (const [rel,data] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(dir,rel),'utf8'),data,rel);
  };
  return {folder,write,verify,old};
}

function packet(folder,{version=after,overrides={},change=()=>{}}={}) {
  const source = {
    'manifest.json':metadata(version),'main.js':'new program','styles.css':'body{}',
    'start.cjs':'startup','upgrade.cjs':'installer','updates.cjs':'updates',
    'LICENSE':'MIT','THIRD_PARTY.md':'notices','public/index.html':'new html',
    'public/main.js':'new ui','server/index.cjs':'new server','server/db.cjs':'new db',
    'server/backup.cjs':'backup current database',
    'public/learning/next.js':'new module','manual/index.html':'user guide',
    'public/vendor/fonts/KaTeX_Main-Bold.woff2':Buffer.from([0,1,2,255]),
    ...overrides
  };
  const convert = fn => Object.fromEntries(Object.entries(source).map(([key,value])=>[key,fn(value)]));
  const files = convert(encode);
  files['program.json'] = encode(JSON.stringify({version,files:convert(hash)}));
  const pkg = {format:1,version,runtime:'v24.15.0',files};
  change(pkg);
  const bytes = gzipSync(JSON.stringify(pkg));
  return {folder,version,bytes,sha256:hash(bytes)};
}

test('teacher upgrade adds a module, retains existing teacher data and saves previous program',t=>{
  for (const platform of ['windows-x64','macos-arm64','macos-x64']) {
    const {folder,old,verify} = fixture(t,platform);
    const pkg = packet(folder);
    const result = install(pkg);
    assert.equal(result.version,after);
    assert.equal(result.previous,before);
    assert.ok(result.count > 3);
    verify();
    verify(folder,{'manifest.json':metadata(after),'public/learning/next.js':'new module','main.js':'new program'});
    verify(result.backup,old);
    assert.equal(fs.existsSync(path.join(result.backup,'data.json')),false);
    assert.equal(fs.existsSync(path.join(result.backup,'runtime')),false);
    assert.deepEqual(fs.readFileSync(path.join(folder,'public/vendor/fonts/KaTeX_Main-Bold.woff2')),Buffer.from([0,1,2,255]));
    assert.throws(()=>install(pkg),{code:'ST_VERSION'});
    assert.throws(()=>install(packet(folder,{version:before})),{code:'ST_VERSION'});
    install(packet(folder,{version:'2.1.0-rc.1'}));
    install(packet(folder,{version:'2.1.0'}));
    verify();
    assert.throws(()=>install(packet(folder,{version:'2.1.0-rc.2'})),{code:'ST_VERSION'});
  }
});

test('rejects invalid contents, wrong edition and unsupported runtime before installing',t=>{
  const {folder,old,verify,write} = fixture(t);
  const bad = (change,code='ST_FORMAT') => assert.throws(()=>install(packet(folder,{change})),{code});
  const valid = packet(folder);
  assert.throws(()=>install({...valid,sha256:'0'.repeat(64)}),{code:'ST_HASH'});
  const bytes = Buffer.from('not a gzip file');
  assert.throws(()=>install({...valid,bytes,sha256:hash(bytes)}),{code:'ST_FORMAT'});
  bad(pkg=>{delete pkg.files['main.js'];});
  bad(pkg=>{delete pkg.files['server/backup.cjs'];});
  bad(pkg=>{pkg.files['main.js'] += '!';});
  bad(pkg=>{pkg.files['main.js'] = encode('changed');},'ST_HASH');
  bad(pkg=>{pkg.files['manifest.json'] = encode(metadata(after).replace('双提工作台','双提主控台'));},'ST_EDITION');
  bad(pkg=>{pkg.files['manifest.json'] = encode(metadata(before));},'ST_VERSION');
  bad(pkg=>{pkg.runtime = 'v99';},'ST_RUNTIME');
  bad(pkg=>{pkg.edition = 'control';},'ST_EDITION');
  const duplicate = gzipSync(gunzipSync(valid.bytes).toString().replace('"main.js":','"main.js":"ZmFrZQ==","main.js":'));
  assert.throws(()=>install({...valid,bytes:duplicate,sha256:hash(duplicate)}),{code:'ST_FORMAT'});
  write('flavor.json',JSON.stringify({edition:'control',platform:'windows-x64'}));
  assert.throws(()=>install(valid),{code:'ST_EDITION'});
  verify(folder,old);
  assert.equal(fs.existsSync(path.join(folder,'.updates')),false);
});

test('主控台在线升级核对更新包标志、内部清单和已安装仓库，拒绝互换附件',async t=>{
  const previous='2.1.0',version='2.1.1',edition='control';
  const control=v=>metadata(v).replace('双提工作台','双提主控台');
  const target=fixture(t),teacher=fixture(t);
  const flavor=JSON.stringify({edition,platform:'windows-x64'});
  target.write('flavor.json',flavor);
  target.write('manifest.json',control(previous));
  const overrides={'manifest.json':control(version)};
  const change=pkg=>{pkg.edition=edition;};
  const program=packet(target.folder,{version,overrides,change});
  const updates={format:1,version,history:[{version}],control:{bytes:program.bytes.length,sha256:program.sha256}};
  const {patch}=fromSite(updates,edition);
  const bytes=await download(async({url})=>{
    assert(url.endsWith('/download/v2.1.1/shuangti-control-update-v2.1.1.stupdate'));
    return {status:200,arrayBuffer:program.bytes};
  },patch,edition);
  const job={folder:target.folder,version,edition,bytes,sha256:patch.sha256};
  for(const invalid of [
    {...job,edition:'teacher'},
    {...job,folder:teacher.folder},
    {...packet(target.folder,{version}),edition},
    {...packet(target.folder,{version,overrides}),edition},
    {...packet(target.folder,{version,change}),edition},
  ])assert.throws(()=>install(invalid),{code:'ST_EDITION'});
  for(const vault of [teacher,target])assert(!fs.existsSync(path.join(vault.folder,'.updates')));
  const result=install(job);
  assert.equal(result.previous,previous);
  target.verify(target.folder,{'manifest.json':control(version),'flavor.json':flavor,
    'data.json':'{"theme":"ocean","check":true}','../../../.shuangti/demo/shuangti.sqlite':'synthetic DB'});
  target.verify(result.backup,{'manifest.json':control(previous)});
  teacher.verify();
  assert.throws(()=>install(job),{code:'ST_VERSION'});
});

test('主控台从同系统同角色仓库离线升级，教师端与主控台不能混装',t=>{
  const previous='2.1.0-beta.2',version='2.1.0';
  const control=v=>metadata(v).replace('双提工作台','双提主控台');
  for(const platform of ['windows-x64','macos-arm64','macos-x64']){
    const target=fixture(t,platform),teacher=fixture(t,platform),fresh=fixture(t,platform);
    const root=path.resolve(target.folder,'../../..');
    const other=path.resolve(teacher.folder,'../../..');
    const flavor=JSON.stringify({edition:'control',platform});
    target.write('flavor.json',flavor);
    target.write('manifest.json',control(previous));
    fresh.write('flavor.json',flavor);
    const updates={
      'server/cloud.cjs':'module.exports = {};',
      'server/cloud-transport.cjs':'module.exports = {};',
      'manifest.json':control(version)
    };
    const payload=packet(fresh.folder,{version,overrides:updates});
    const program=JSON.parse(gunzipSync(payload.bytes));
    for(const [rel,encoded] of Object.entries(program.files))fresh.write(rel,Buffer.from(encoded,'base64'));
    const select=(path,device=platform,edition='control')=>targetFolder(path,fresh.folder,device,version,edition);
    assert.deepEqual(select(root),{folder:target.folder,version:previous});
    assert.throws(()=>select(root,platform,'teacher'),{code:'ST_EDITION'});
    assert.throws(()=>select(other),{code:'ST_EDITION'});
    assert.throws(()=>select(root,platform==='windows-x64'?'macos-x64':'windows-x64'),{code:'ST_DEVICE'});
    assert.throws(()=>localBundle(fresh.folder,version),{code:'ST_EDITION'});
    const bundle=localBundle(fresh.folder,version,'control');
    assert.equal(bundle.edition,'control');
    assert.equal(JSON.parse(gunzipSync(bundle.bytes)).edition,'control');
    assert.throws(()=>install({folder:target.folder,...bundle,edition:'teacher'}),{code:'ST_EDITION'});
    assert.throws(()=>install({folder:teacher.folder,...bundle}),{code:'ST_EDITION'});
    assert.throws(()=>install(packet(target.folder,{version})),{code:'ST_EDITION'});
    assert.throws(()=>install({...packet(target.folder,{version}),edition:'control'}),{code:'ST_EDITION'});
    assert(!fs.existsSync(path.join(target.folder,'.updates')));
    const {backup}=install({folder:target.folder,...bundle});
    target.verify(backup,{'manifest.json':control(previous),'main.js':'old program'});
    target.verify(target.folder,{...updates,'flavor.json':flavor,'data.json':'{"theme":"ocean","check":true}',
      '../../../.shuangti/demo/shuangti.sqlite':'synthetic DB','../../../个人笔记.md':'我的笔记'});
    assert.throws(()=>select(root),{code:'ST_VERSION'});
    teacher.verify();
  }
});

test('refuses unsafe names, conflicting casing and unexpected root files',t=>{
  const {folder,verify,old} = fixture(t);
  for (const rel of ['../copilot/main.js','manifest.JSON','flavor.json','data.json','runtime/node','cloud.cjs',
    'public/../main.js','public//x.js','public\\nested.js','public/.hidden.js','public/aux.js',
    'public/main.js:other.js','public/MAIN.js','public/LEARNING/b.js','public/main.js/a.js',
    'manual/old.sqlite','server/a.js','server/node_modules/extra.cjs','public/%2e%2e/out.js']) {
    assert.throws(()=>install(packet(folder,{overrides:{[rel]:'x'}})),{code:'ST_PATH'},rel);
  }
  verify();verify(folder,old);
});

test('rejects an existing directory link and an active update lock',t=>{
  const {folder,verify,old,write} = fixture(t);
  write('.updates/install.lock','other installation');
  assert.throws(()=>install(packet(folder)),{code:'ST_BUSY'});
  fs.unlinkSync(path.join(folder,'.updates/install.lock'));
  const link = path.join(folder,'public/learning');
  const sibling = path.resolve(folder,'../copilot');
  let linked = false;
  try {
    fs.symlinkSync(sibling,link,'junction');
    linked = true;
  } catch (error) {
    // Some Windows sandboxes prohibit junctions even in a temporary folder.
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    const lstat = fs.lstatSync;
    t.mock.method(fs,'lstatSync',(file,...opts)=>file === link ?
      {isDirectory:()=>false,isSymbolicLink:()=>true} : lstat(file,...opts));
    t.diagnostic('Directory links disallowed by this host, simulated lstat result used');
  }
  try {
    assert.throws(()=>install(packet(folder)),{code:'ST_PATH'});
    assert.equal(fs.existsSync(path.join(sibling,'next.js')),false);
  } finally { if (linked) fs.unlinkSync(link); }
  verify();verify(folder,old);
});

test('a locked manifest triggers rollback of changes including newly added modules',t=>{
  const {folder,verify,old} = fixture(t);
  const rename = fs.renameSync;
  const order = [];
  t.mock.method(fs,'renameSync',(src,dest)=>{
    order.push(path.basename(dest));
    if (dest === path.join(folder,'manifest.json')) throw Object.assign(new Error('locked'),{code:'EBUSY'});
    return rename(src,dest);
  });
  assert.throws(()=>install(packet(folder)),{code:'ST_WRITE'});
  assert.ok(order.includes('next.js') && order.indexOf('next.js') < order.indexOf('manifest.json'));
  verify();verify(folder,old);
  assert.equal(fs.existsSync(path.join(folder,'public/learning/next.js')),false);
  assert.equal(fs.existsSync(path.join(folder,'.updates/install.lock')),false);
});

test('rollback does not overwrite a concurrent edit and exposes the recovery copy',t=>{
  const {folder,verify,old,write} = fixture(t);
  const rename = fs.renameSync;
  t.mock.method(fs,'renameSync',(src,dest)=>{
    if (dest === path.join(folder,'manifest.json')) {
      write('main.js','concurrent edit');
      throw new Error('cannot complete');
    }
    return rename(src,dest);
  });
  assert.throws(()=>install(packet(folder)),error=>{
    assert.equal(error.code,'ST_RECOVERY');
    verify(error.backup,old);
    return true;
  });
  verify();
  verify(folder,{'main.js':'concurrent edit','manifest.json':metadata(before),'server/db.cjs':'old db'});
});
