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
  for(const slug of ['start/activate','term/history','boards/add','task/reply','assign/task','inbox/message','people/reset','restore/restore']) assert(addresses.has(slug))
})

test('离线与在线发行页始终按两个身份包和三个系统构建，发现损坏时停止', t => {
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
  for (const route of ['guide','download']) assert(!fs.existsSync(path.join(site,route)))
  assert(links.every(a=>a.href==='../downloads/'+a.filename))
  assert(links.every(a=>fs.existsSync(path.resolve(site,a.href))))
  const remote = build('--online')
  assert.equal(remote.status,0,remote.stderr)
  const prefix = 'https://github.com/cecilwwww-cmd/shuangti/releases/download/v'+version+'/'
  assert(manifest().assets.every(a=>a.href===prefix+a.filename))
  assert.equal(manifest().sums,prefix+'SHA256SUMS.txt')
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
  fs.appendFileSync(path.resolve(site,links[0].href),'changed')
  const damaged = build()
  assert.notEqual(damaged.status,0)
  assert.match(damaged.stderr,/校验清单/)
})
