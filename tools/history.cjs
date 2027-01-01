'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {compare,valid}=require('../plugin/updates.cjs');
const version=require('../package.json').version;
const folder=path.resolve(__dirname,'..');
const guide=fs.readFileSync(path.join(folder,'manual','history.js'),'utf8').trim();
const history=JSON.parse(guide.replace(/^window\.ST_CHANGELOG\s*=\s*/,'').replace(/;$/,''));
assert.equal(history[0]?.version,version,'填写本次联席和主讲能看到的更新内容');
assert.equal(require('../plugin/manifest.json').version,version);
assert(fs.readFileSync(path.join(folder,'public/base.js'),'utf8').includes("VERSION = '"+version+"'"));
for(const [i,release] of history.entries()){
  assert(valid(release.version)&&/^\d{4}-\d{2}-\d{2}$/.test(release.date)&&release.items.length>0);
  if(i)assert(compare(history[i-1].version,release.version)>0&&history[i-1].date>=release.date,'版本须按时间倒序');
  for(const item of release.items)assert(['新增','调整','修复'].includes(item.type)&&typeof item.text==='string'&&item.text.trim().length>0&&item.text.length<=145);
}
if(require.main===module) {
  const src=fs.readFileSync(path.join(folder,'CHANGELOG.md'),'utf8');
  const end=src.indexOf('\n# ',1);
  const notes=src.slice(0,end<0?undefined:end).trim();
  assert(notes.split('\n')[0].endsWith('v'+version),'核对发行说明版本');
  const sections=notes.split(/\n## /);
  const links=sections[0].split(/\r?\n/).slice(0,3).join('\n');
  const bullets=history[0].items.map(item=>'- 【'+item.type+'】'+item.text).join('\n');
  console.log(links+'\n\n'+bullets+'\n\n## '+sections.slice(1).join('\n## '));
}
module.exports={history};
