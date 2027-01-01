'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {compare,valid}=require('../plugin/updates.cjs');
const version=require('../package.json').version;
const folder=path.resolve(__dirname,'..');
const guide=fs.readFileSync(path.join(folder,'manual','history.js'),'utf8').trim();
const history=JSON.parse(guide.replace(/^window\.ST_CHANGELOG\s*=\s*/,'').replace(/;$/,''));
assert.equal(history[0]?.version,version,'填写本次联席、主讲和组长能看到的更新内容');
assert.equal(require('../plugin/manifest.json').version,version);
assert(fs.readFileSync(path.join(folder,'public/base.js'),'utf8').includes("VERSION = '"+version+"'"));
for(const [i,release] of history.entries()){
  assert(valid(release.version)&&/^\d{4}-\d{2}-\d{2}$/.test(release.date)&&release.items.length>0);
  if(i)assert(compare(history[i-1].version,release.version)>0&&history[i-1].date>=release.date,'版本须按时间倒序');
  for(const item of release.items)assert(['新增','调整','修复'].includes(item.type)&&typeof item.text==='string'&&item.text.trim().length>0&&item.text.length<=145);
}
// 官网、教师端版本提示和 GitHub 发布页使用同一组条目。兼容 Windows 换行。
function releaseNotes() {
  const source=fs.readFileSync(path.join(folder,'CHANGELOG.md'),'utf8').replace(/\r\n?/g,'\n');
  const notes=source.split(/\n# /,1)[0].trim();
  const [header]=notes.split(/\n## /,1);
  const lines=header.split('\n');
  assert(lines[0].endsWith('v'+version),'核对发行说明版本');
  assert(header.includes('/releases/download/v'+version+'/shuangti-manual-v'+version+'.pdf'),'核对本版手册链接');
  assert(lines.includes(history[0].date+'（北京时间）'),'核对发行说明日期');
  const bullets=history[0].items.map(item=>'- 【'+item.type+'】'+item.text);
  assert.deepEqual(lines.filter(line=>line.startsWith('- ')),bullets,'发行说明和教师端更新条目须一致');
  return notes;
}
if(require.main===module)console.log(releaseNotes());
module.exports={history,releaseNotes};
