'use strict';
// Post-build check for the exact metadata and payload intended for publication.
// No network, installed vault or live data involved.
// --beta2 <published .stupdate> runs the original update client and installer
// against this build, with an isolated copy of the old demonstration database.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const {parseArgs}=require('node:util');
const {values}=parseArgs({options:{dist:{type:'string'},beta2:{type:'string'}}});
const {version}=require('../package.json');
const client=require('../plugin/updates.cjs');
const {install}=require('../plugin/upgrade.cjs');
const {history,releaseNotes}=require('./history.cjs');
const beta2='2.1.0-beta.2';
const body=releaseNotes();
const dist=path.resolve(values.dist||path.join(__dirname,'..','dist'));
const feed=JSON.parse(fs.readFileSync(path.join(dist,'site','updates.json'),'utf8'));
const editions=['teacher','control'];
const label=edition=>'shuangti-'+edition+'-update-v'+version+'.stupdate';
const assets=editions.map(edition=>{
  const name=label(edition),bytes=fs.readFileSync(path.join(dist,'downloads',name));
  const digest=createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(feed[edition],{bytes:bytes.length,sha256:digest});
  return {name,bytes,size:bytes.length,state:'uploaded',digest:'sha256:'+digest};
});
assert.notEqual(feed.teacher.sha256,feed.control.sha256);

function original(dir){
  if(!values.beta2)return {client,install};
  const bytes=fs.readFileSync(values.beta2);
  // Only execute the exact files from the previously published release.
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    '73fb98e5fd590205045f1065d0109c60f94cdb147f4d852718058fab85996995','Expected published beta.2 update');
  const pkg=JSON.parse(gunzipSync(bytes));
  assert.equal(pkg.version,beta2);
  for(const [name,encoded] of Object.entries(pkg.files)){
    const file=path.join(dir,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,Buffer.from(encoded,'base64'),{flag:'wx'});
  }
  return {dir,client:require(path.join(dir,'updates.cjs')),install:require(path.join(dir,'upgrade.cjs')).install};
}
async function oldData(dir,data){
  const tables=['users','terms','classes','students','records','revisions','files','tasks','todos','messages','links'];
  const old=require(path.join(dir,'server','db.cjs')).open(data,true);
  // Compare all beta.2 columns by primary key even if the new release adds columns.
  const queries=[];
  const read=db=>queries.map(sql=>db.all(sql));
  let rows,instance;
  try{
    for(const table of tables){
      const columns=old.all('PRAGMA table_info('+table+')');
      const keys=columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk);
      const names=list=>list.map(c=>'"'+c.name+'"').join(',');
      queries.push('SELECT '+names(columns)+' FROM '+table+' ORDER BY '+names(keys));
    }
    await require(path.join(dir,'server','demo.cjs')).seed(old);
    assert.equal(old.meta('release'),beta2);
    assert(old.get('SELECT count(*) AS n FROM files').n>0);
    rows=read(old);
    instance=old.meta('instance');
  }finally{old.raw.close();}
  return folder=>{
    const db=require(path.join(folder,'server','db.cjs'));
    for(let i=0;i<2;i++){
      const fresh=db.open(data,true);
      try{
        assert.equal(fresh.meta('release'),version);
        assert.equal(fresh.meta('instance'),instance);
        assert.deepEqual(read(fresh),rows);
        assert.equal(db.listBackups(fresh).filter(row=>row.name.startsWith('upgrade-')).length,1);
      }finally{fresh.raw.close();}
    }
  };
}
async function run(work,edition){
  // The optional beta.2 fixture covers teachers only. Keep checking control
  // against the previous release even when this older teacher fixture is used.
  const teacher=edition==='teacher';
  const previous=teacher&&values.beta2?beta2:history[1].version;
  const old=teacher?original(path.join(work.path,'reference')):{client,install};
  const asset=assets.find(item=>item.name===label(edition)).bytes;
  const wrong=assets.find(item=>item.name!==label(edition)).bytes;
  const url='https://github.com/cecilwwww-cmd/shuangti/releases/download/v'+version+'/'+label(edition);
  const result=await old.client.latest(async({url})=>{
    assert.equal(url,'https://cecilwwww-cmd.github.io/shuangti/updates.json');
    return {status:200,json:feed};
  },previous,edition);
  assert.equal(result.version,version);
  assert.deepEqual(result.items,history[0].items.slice(0,6));
  assert.deepEqual(result.patch,{version,...feed[edition],...(teacher?{}:{edition})});
  const mirror=await old.client.latest(async({url})=>{
    if(url.endsWith('/updates.json'))return {status:503};
    assert.equal(url,'https://api.github.com/repos/cecilwwww-cmd/shuangti/releases?per_page=20');
    return {status:200,json:[{tag_name:'v'+version,draft:false,prerelease:false,body,
      assets:assets.map(({name,size,state,digest})=>({name,size,state,digest}))}]};
  },previous,edition);
  assert.equal(mirror.version,version);
  assert.deepEqual(mirror.items,result.items);
  assert.deepEqual(mirror.patch,result.patch);
  const bytes=await old.client.download(async req=>{
    assert.equal(req.url,url);
    return {status:200,arrayBuffer:asset};
  },result.patch,edition);
  const full=JSON.parse(gunzipSync(bytes));
  assert.equal(full.runtime,'v24.15.0');
  assert.equal(full.format,1);
  if(teacher)assert(!Object.hasOwn(full,'edition'));
  else assert.equal(full.edition,'control');
  assert(Object.hasOwn(full.files,'server/cloud.cjs'));
  assert(!Object.hasOwn(full.files,'cloud.cjs'));
  for(const platform of ['windows-x64','macos-arm64','macos-x64']){
    const parent=path.join(work.path,edition,platform);
    const folder=path.join(parent,'.obsidian','plugins','shuangti-sync');
    function stub(name,body) {
      const file=path.join(parent,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,body,{flag:'wx'});
    }
    const sub='.obsidian/plugins/shuangti-sync/';
    const kept=[sub+'data.json',sub+'runtime/node'+(platform.startsWith('windows')?'.exe':''),
      '.shuangti/production/shuangti.sqlite','.shuangti/demo/backups/keep','.obsidian/plugins/copilot/data.json','课堂笔记.md'];
    for(const name of kept)stub(name,'example:'+name);
    stub(sub+'flavor.json',JSON.stringify({platform,edition}));
    const manifest={id:'shuangti-sync',version:previous,name:teacher?'双提工作台':'双提主控台'};
    if(old.dir)fs.cpSync(old.dir,folder,{recursive:true,errorOnExist:true,force:false});
    else {
      stub(sub+'manifest.json',JSON.stringify(manifest));
      stub(sub+'main.js','old program');
    }
    const before=fs.readFileSync(path.join(folder,'main.js'));
    const check=old.dir?await oldData(old.dir,path.join(parent,'.shuangti')):null;
    // A swapped attachment must fail even if its digest is also swapped.
    assert.throws(()=>install({folder,version,edition,bytes:wrong,
      sha256:createHash('sha256').update(wrong).digest('hex')}),{code:'ST_EDITION'});
    assert(!fs.existsSync(path.join(folder,'.updates')));
    const {backup}=old.install({folder,version,bytes,sha256:result.patch.sha256,edition});
    assert.deepEqual(fs.readFileSync(path.join(backup,'main.js')),before);
    check?.(folder);
    for(const name of kept)assert.equal(fs.readFileSync(path.join(parent,name),'utf8'),'example:'+name);
    const local=require(path.join(folder,'updates.cjs')).localBundle(folder,version,edition);
    assert.deepEqual(JSON.parse(gunzipSync(local.bytes)),full);
    assert.throws(()=>install({folder,...local}),{code:'ST_VERSION'});
    console.log('OK',edition,platform,previous,'→',version,'·',Object.keys(full.files).length,'program files');
  }
}
async function main(){
  const work=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-check-'));
  try{for(const edition of editions)await run(work,edition);}finally{work.remove();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
