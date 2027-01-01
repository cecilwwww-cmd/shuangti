'use strict';
// Post-build check for the exact metadata and payload intended for publication.
// No network, installed vault or live data involved.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const {version}=require('../package.json');
const client=require('../plugin/updates.cjs');
const {install}=require('../plugin/upgrade.cjs');
const {history}=require('./history.cjs');
const previous=history[1].version;
const dist=path.join(__dirname,'..','dist');
const feed=JSON.parse(fs.readFileSync(path.join(dist,'site','updates.json'),'utf8'));
const label='shuangti-teacher-update-v'+version+'.stupdate';
const asset=fs.readFileSync(path.join(dist,'downloads',label));

async function main(){
  const url='https://github.com/cecilwwww-cmd/shuangti/releases/download/v'+version+'/'+label;
  const result=await client.latest(async({url})=>{
    assert.equal(url,'https://cecilwwww-cmd.github.io/shuangti/updates.json');
    return {status:200,json:feed};
  },previous);
  assert.equal(result.version,version);
  assert.deepEqual(result.items,history[0].items.slice(0,6));
  const bytes=await client.download(async req=>{
    assert.equal(req.url,url);
    return {status:200,arrayBuffer:asset};
  },result.patch);
  const full=JSON.parse(gunzipSync(bytes));
  const work=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-check-'));
  try {
    for(const platform of ['windows-x64','macos-arm64','macos-x64']){
      const parent=path.join(work.path,platform);
      const folder=path.join(parent,'.obsidian','plugins','shuangti-sync');
      function stub(name,body) {
        const file=path.join(parent,name);
        fs.mkdirSync(path.dirname(file),{recursive:true});
        fs.writeFileSync(file,body,{flag:'wx'});
      }
      const sub='.obsidian/plugins/shuangti-sync/';
      const kept=[sub+'data.json',sub+'runtime/node'+(platform.startsWith('windows')?'.exe':''),
        '.shuangti/demo/shuangti.sqlite','.shuangti/demo/backups/keep','.obsidian/plugins/copilot/data.json','课堂笔记.md'];
      for(const name of kept)stub(name,'example:'+name);
      stub(sub+'flavor.json',JSON.stringify({platform,edition:'teacher'}));
      const manifest={id:'shuangti-sync',version:previous,name:'双提工作台'};
      stub(sub+'manifest.json',JSON.stringify(manifest));
      stub(sub+'main.js','old program');
      const {backup}=install({folder,version,bytes,sha256:result.patch.sha256});
      assert.equal(fs.readFileSync(path.join(backup,'main.js'),'utf8'),'old program');
      for(const name of kept)assert.equal(fs.readFileSync(path.join(parent,name),'utf8'),'example:'+name);
      const local=client.localBundle(folder,version);
      assert.deepEqual(JSON.parse(gunzipSync(local.bytes)),full);
      assert.throws(()=>install({folder,...local}),{code:'ST_VERSION'});
      console.log('OK',platform,previous,'→',version,'·',Object.keys(full.files).length,'program files');
    }
  }finally{work.remove();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
