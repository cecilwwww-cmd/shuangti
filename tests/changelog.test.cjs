'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = file => fs.readFileSync(path.join(__dirname,'../manual',file),'utf8')
function build(records) {
  const ctx = {window:{}}
  if (records === undefined) vm.runInNewContext(source('history.js'),ctx)
  else ctx.window.ST_CHANGELOG = records
  vm.runInNewContext(source('guide.js'),ctx)
  const page = slug => ctx.window.ST_GUIDE.find(chapter=>chapter.slug===slug)
  return {log:page('changelog'),update:page('update'),history:ctx.window.ST_CHANGELOG}
}

test('更新日志按公开清单显示完整内容，版本、锚点、筛选项和分类数量一致',()=>{
  const {log,update,history} = build()
  assert.equal(history[0].version,require('../package.json').version)
  assert.match(update.lead,/href="#changelog"/)
  assert.match(log.lead,/href="#update"/)
  assert.equal(log.sections.length,history.length)
  assert.equal(new Set(log.sections.map(item=>item.id)).size,history.length)
  assert.equal((log.lead.match(/aria-pressed="/g)||[]).length,4)
  history.forEach(({version,date,items},i)=>{
    const {title,html} = log.sections[i]
    assert.equal(title,'v'+version)
    assert.equal(html.includes('class="log-new"'),i===0)
    assert(html.includes('datetime="'+date+'"'))
    assert.equal((html.match(/<li data-kind=/g)||[]).length,items.length)
    for (const type of ['新增','调整','修复']) {
      const count = items.filter(item=>item.type===type).length
      assert.equal(html.includes('data-kind="'+type+'">'+type+' '+count+'</span>'),count>0)
    }
  })
})

test('追加新版本后，正式版更新日志仍保留各自的日期、手册与完整条目',()=>{
  const {history}=build()
  const text=fs.readFileSync(path.join(__dirname,'../CHANGELOG.md'),'utf8').replace(/\r\n?/g,'\n')
  const releases=text.split(/(?=^# )/m).filter(section=>section.startsWith('# 双提工作台正式版 '))
  const stable=Array.from(history).filter(entry=>!entry.version.includes('-'))
  assert.equal(releases.length,stable.length)
  stable.forEach(({version,date,items},index)=>{
    const header=releases[index].split(/\n## /,1)[0]
    assert(header.startsWith('# 双提工作台正式版 v'+version+'\n'))
    assert(header.includes('/releases/download/v'+version+'/shuangti-manual-v'+version+'.pdf'))
    assert(header.includes(date+'（北京时间）'))
    const bullets=Array.from(items,item=>'- 【'+item.type+'】'+item.text)
    assert.deepEqual(header.split('\n').filter(line=>line.startsWith('- ')),bullets,version)
  })
})

test('v2.1.3 的三条更新涵盖教师入口、助手组件、个人密钥和邀请重试',()=>{
  const {history,log}=build()
  const release=history.find(entry=>entry.version==='2.1.3')
  assert(release)
  assert.deepEqual(Array.from(release.items,item=>item.type),['新增','调整','修复'])
  const [entry,key,retry]=release.items
  assert.match(entry.text,/机构.*教师入口.*邀请.*密码.*无需手动报设备码/)
  assert.match(entry.text,/OpenCode/)
  assert.match(key.text,/按需下载/)
  assert.match(key.text,/DeepSeek.*Gemini.*API 密钥/)
  assert.match(retry.text,/仅限本机联调.*跨电脑.*连接机构.*新邀请/)
  assert.match(retry.text,/机构邀请.*自动重试.*尚未送达的邀请.*不重复提交注册/)
  const notes=fs.readFileSync(path.join(__dirname,'../CHANGELOG.md'),'utf8').replace(/\r\n?/g,'\n')
    .split(/(?=^# )/m).find(section=>section.startsWith('# 双提工作台正式版 v2.1.3\n'))
  assert(notes)
  assert.match(notes,/智能助手/)
  assert.match(notes,/Copilot/)
  assert(notes.includes('/tree/v2.1.3/deploy/teacher'))
  assert.match(notes,/TCP 443.*v2\.1\.0.*无需重装或迁移.*主控台.*技术管理员/)
  const page=log.sections.find(section=>section.id==='v2-1-3')
  assert(page.html.includes(retry.text))
})

test('官网与发布页的当前版本、日期和更新提示一致，最多显示六条',()=>{
  const {history,releaseNotes}=require('../tools/history.cjs')
  const {fromSite,fromGithub,compare}=require('../plugin/updates.cjs')
  const {version,date,items}=history[0]
  const body=releaseNotes()
  assert(body.includes(date+'（北京时间）'))
  assert.equal((body.match(/^# /gm)||[]).length,1)
  const site=fromSite({format:1,version,history})
  const github=fromGithub([{tag_name:'v'+version,draft:false,body,assets:[]}])
  assert.equal(github.version,site.version)
  assert.deepEqual(github.items,site.items)
  assert.deepEqual(site.items,items.slice(0,6))
  // Keep the published 2.1.0 record even when the newest release is a small fix.
  const stable=history.find(item=>item.version==='2.1.0')
  assert(stable)
  assert.equal(stable.date,'2027-01-02')
  assert(stable.items.some(item=>item.text.includes('组长')))
  for(const beta of ['2.1.0-beta.2','2.1.0-beta.1']){
    assert(history.some(item=>item.version===beta))
    assert(compare(version,beta)>0)
  }
})

test('单条修复在两端、两种来源均只显示本次变化，保留上版完整记录',()=>{
  const {fromSite,fromGithub}=require('../plugin/updates.cjs')
  const prior=require('../tools/history.cjs').history.find(item=>item.version==='2.1.0')
  const version='2.1.1'
  const items=[{type:'修复',text:'修复同网演示中证书有效期显示异常的问题。'}]
  const history=[{version,date:prior.date,items},prior]
  const {log}=build(history)
  assert.equal(log.sections.length,2)
  assert.equal((log.sections[0].html.match(/<li data-kind="修复"/g)||[]).length,1)
  assert.equal((log.sections[1].html.match(/<li data-kind=/g)||[]).length,prior.items.length)
  const body=['# 双提工作台 v'+version,'','- 【修复】'+items[0].text,'','## 安装','请先保存工作。'].join('\r\n')
  const list=[{tag_name:'v'+version,draft:false,prerelease:false,body}]
  for(const edition of ['teacher','control']){
    assert.deepEqual(fromSite({format:1,version,history},edition).items,items)
    assert.deepEqual(fromGithub(list,true,edition).items,items)
  }
})

test('缺少日志文件时仍可读软件更新步骤，公告正文只能作为纯文本显示',()=>{
  const {log,update} = build(null)
  assert.equal(log.sections.length,0)
  assert.match(log.lead,/href="#update\/release"/)
  assert(update.sections.some(s=>s.id==='teacher'))
  const data = build([{version:'3.0.0',date:'2028-04-21',items:[
    {type:'新增',text:'<a href="url">公告</a> & 【点击|intro】'},
    {type:'<script>',text:'不支持的类型'}
  ]}])
  const html = data.log.sections[0].html
  assert.doesNotMatch(html,/<a |<script>|不支持的类型/)
  assert.match(html,/公告/)
})
