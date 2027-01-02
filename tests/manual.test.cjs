'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const source = path.resolve(__dirname,'../manual')
const version = require('../package.json').version

function get(file, variable, base = source) {
  const ctx = {window:{}}
  if(file==='guide.js')vm.runInNewContext(fs.readFileSync(path.join(base,'history.js'),'utf8'),ctx)
  vm.runInNewContext(fs.readFileSync(path.join(base,file),'utf8'),ctx)
  return ctx.window[variable]
}

test('使用手册的页内链接、图名和版本有效',() => {
  const manifest = get('release.js','ST_MANUAL')
  const guide = get('guide.js','ST_GUIDE')
  const keys = guide.flatMap(chapter=>[chapter.slug,...chapter.sections.map(section=>chapter.slug+'/'+section.id)])
  const addresses = new Set(keys)
  assert.equal(manifest.version,version)
  assert.equal(addresses.size,keys.length)
  assert(guide.length>=18)
  for(const item of guide) {
    const markup = item.lead+item.sections.map(x=>x.html).join('')
    assert(!markup.includes('【'), item.slug+' 链接没有替换')
    for(const [,id] of markup.matchAll(/href="#([^"]+)"/g)) assert(addresses.has(id),'缺少锚点 '+id)
    for(const [,id] of markup.matchAll(/data-image="([^"]+)"/g)) {
      if (Object.keys(manifest.images).length===0) continue
      assert(manifest.images[id], '清单缺少截图 '+id)
      assert(fs.existsSync(path.join(source,manifest.images[id].src)))
    }
  }
  for(const slug of ['start/connect','start/activate','term/history','boards/add','task/reply','team/assign','team/share','team/task','assign/task','assign/group','inbox/message','people/reset','restore/restore','deploy/host','update/first','update/backup']) assert(addresses.has(slug))
  const front = fs.readFileSync(path.join(source,'home.html'),'utf8')
  for(const [,slug] of front.matchAll(/href="index\.html#([^"]+)"/g))assert(addresses.has(slug),'首页目标不存在 '+slug)
  for(const name of ['README.md','CHANGELOG.md']){
    const md = fs.readFileSync(path.join(source,'..',name),'utf8')
    for(const [,slug] of md.matchAll(/[/]shuangti[/]guide[/]#([\w/-]+)/g))assert(addresses.has(slug),name+' 目标不存在 '+slug)
  }
})

test('教师邀请、组长分工、登录与升级说明保留角色边界和兼容提示', () => {
  const guide = get('guide.js','ST_GUIDE')
  const body = slug => {
    const item=guide.find(p=>p.slug===slug)
    return item.lead+item.sections.map(section=>section.title+section.html).join('')
  }
  for(const role of ['联席老师','主讲老师','组长','管理员'])assert(body('intro').includes(role))
  for(const entry of ['粘贴完整邀请','机构连接码','生成设备码','一次性邀请码','HTTPS','本机示例班'])assert(body('start').includes(entry))
  for(const entry of ['本期在读学生','联席分配','飞书链接','普通任务','beta.2 机构服务','开通组长前请管理员升级到 v2.1.0','已升级的机构无需重复操作'])assert(body('team').includes(entry))
  assert.match(body('lead'),/主讲只读|对主讲只读/)
  assert.match(body('admin'),/打开教师端/)
  for(const entry of ['beta.2','beta.1','主控台','直连 2.0','勿覆盖','beta.2 服务仍可使用联席和主讲','直接连接 v2.1.0 机构服务'])assert(body('update').includes(entry))
  const text=guide.map(x=>body(x.slug)).join('')
  assert.doesNotMatch(text,/STC1-|\bST_[A-Z_]+\b|127\.0\.0\.1|localhost|school\.example\.org|node server\//i)
})

test('导入说明区分名单、排课、共同授课和学生交接', () => {
  const pages = get('guide.js','ST_GUIDE')
  const stars = pages.find(p=>p.slug==='stars')
  const section = id => stars.sections.find(s=>s.id===id).html
  assert.match(stars.lead,/学生分配 → 导入打星星榜/)
  assert.match(section('preview'),/学生明细.*默认.*班级汇总.*主联席（排课）/)
  const staff = section('teachers')
  assert.match(staff,/v2\.2\.0.*管理员.*确认共同授课.*两位主讲.*全班档案/)
  assert.match(staff,/旧服务.*一位/)
  assert.match(staff,/同班.*联席组合.*个人选择优先/)
  const duties = section('duties')
  assert.match(duties,/一两名学生.*仅答疑/)
  assert.match(duties,/v2\.1\.0.*不能保存.*v2\.2\.0.*保存/)
  const ui=fs.readFileSync(path.resolve(source,'../public/admin/roster-ui.js'),'utf8')
  for(const label of ['多位主讲','确认共同授课','全部确认共同授课','联席交接','选择接手老师','随本组','指定跟课','指定仅答疑','指定待核对','仅保存分工']) {
    assert((staff+duties).includes(label) && ui.includes(label),'手册和分配界面须一致 '+label)
  }
})

test('旧档案先建名单再导入记录，历史出勤和成绩分别查阅', () => {
  const pages=get('guide.js','ST_GUIDE')
  const section=(slug,id)=>pages.find(p=>p.slug===slug).sections.find(s=>s.id===id).html
  const setup=section('legacy','classroom')
  assert.match(setup,/从旧档案建班.*选择迁移包文件夹.*manifest\.json.*正式.*在岗组长.*备份并建档/)
  assert.match(setup,/无主讲.*组长.*教师端.*同一文件夹/)
  assert.match(section('legacy','folder'),/学生档案 → 导入旧档案 → 选择迁移包文件夹/)
  assert.match(section('legacy','missing'),/href="#assessment\/attendance"/)
  const history=section('assessment','attendance')
  assert.match(history,/期末测评 → 出勤与跟进.*上行.*出勤.*下行.*成绩/)
  assert.match(history,/未标记.*不算.*未参加/)
  assert.match(history,new RegExp('原记录.*查看跟进.*学生档案'))
})

test('离线与在线发行页始终按两类安装包和三种平台构建，发现损坏时停止', t => {
  const temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-manual-test-'))
  assert.equal(path.resolve(path.dirname(temp.path)),path.resolve(os.tmpdir()))
  t.after(()=>temp.remove())
  const site = path.join(temp.path,'site')
  const downloads = path.join(temp.path,'downloads')
  fs.cpSync(source,site,{recursive:true,filter:file=>path.basename(file)!=='images'})
  fs.mkdirSync(downloads)
  const sums = []
  // 小型测试数据只验证下载清单的生成和校验，不在发行目录打包。
  for (const platform of ['windows-x64','macos-arm64','macos-x64']) for (const kind of ['teacher','control']) {
    const name = `shuangti-${kind}-${platform}-v${version}.zip`
    const fixture = 'manifest-test '+name
    fs.writeFileSync(path.join(downloads,name),fixture)
    sums.push(createHash('sha256').update(fixture).digest('hex')+'  '+name)
  }
  const pdf='shuangti-manual-v'+version+'.pdf'
  const book='manual-test '+version
  fs.writeFileSync(path.join(downloads,pdf),book)
  sums.push(createHash('sha256').update(book).digest('hex')+'  '+pdf)
  fs.writeFileSync(path.join(downloads,'SHA256SUMS.txt'),sums.join('\r\n'))
  const build = (...extra) => spawnSync(process.execPath,[path.join(__dirname,'manual-release.cjs'),site,...extra],{encoding:'utf8'})
  const local = build()
  assert.equal(local.status,0,local.stderr)
  const page = name => fs.readFileSync(path.join(site,name+'.html'),'utf8')
  const manifest = () => get('release.js','ST_MANUAL',site)
  const links = manifest().assets
  assert.equal(links.length,6)
  assert(page('index').includes('data-start="home"'))
  assert(page('guide').includes('data-start="intro"'))
  assert(page('download').includes('data-start="install"'))
  assert(page('index').includes('href="guide.html#start"'))
  assert(page('index').includes('href="download.html"'))
  assert(!manifest().cleanUrls)
  assert.equal(manifest().pdf,'../downloads/'+pdf)
  for (const route of ['guide','download']) assert(!fs.existsSync(path.join(site,route)))
  assert(links.every(a=>a.href==='../downloads/'+a.filename))
  assert(links.every(a=>fs.existsSync(path.resolve(site,a.href))))
  const remote = build('--online')
  assert.equal(remote.status,0,remote.stderr)
  const prefix = 'https://github.com/cecilwwww-cmd/shuangti/releases/download/v'+version+'/'
  assert(manifest().assets.every(a=>a.href===prefix+a.filename))
  assert.equal(manifest().sums,prefix+'SHA256SUMS.txt')
  assert.equal(manifest().pdf,prefix+pdf)
  assert(page('guide').includes('data-start="intro"'))
  assert.equal(manifest().cleanUrls,true)
  for (const landing of ['home','index']) {
    assert(page(landing).includes('href="guide/#start"'))
    assert(page(landing).includes('href="download/"'))
    assert.doesNotMatch(page(landing), /href="[^"]*\.html/)
  }
  for (const route of ['guide','download']) {
    const nested = page(route+'/index')
    assert(!nested.includes('<base'))
    assert(nested.includes('href="#reading"'))
    assert(nested.includes('src="../manual.js"'))
    assert(nested.includes('href="../manual.css"'))
    assert.equal(nested.replaceAll('"../','"'),page(route))
    for (const [,ref] of nested.matchAll(/(?:src|href)="([^"#]+)"/g)) {
      assert(fs.existsSync(path.resolve(site,route,ref)),ref)
    }
  }
  fs.appendFileSync(path.join(downloads,pdf),'changed')
  const badPDF=build('--online')
  assert.notEqual(badPDF.status,0)
  assert.match(badPDF.stderr,/PDF 与校验清单不一致/)
  fs.writeFileSync(path.join(downloads,pdf),book)
  fs.appendFileSync(path.resolve(site,links[0].href),'changed')
  const damaged = build()
  assert.notEqual(damaged.status,0)
  assert.match(damaged.stderr,/校验清单/)
})
