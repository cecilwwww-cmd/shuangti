'use strict'
// 从发版成品生成纯静态清单，方便同一份说明书在本地或 GitHub Pages 使用。
// node tests/manual-release.cjs dist/manual [--online] [--downloads dist/downloads]
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { parseArgs } = require('node:util')
const pkg = require('../package.json')
const platforms = ['windows-x64','macos-arm64','macos-x64']
const roles = ['teacher','control']
const names = ['home','terms','boards','profile','chapters','qa','assessment','tasks','assignment','lead','admin']
const {positionals,values} = parseArgs({
  allowPositionals:true,
  options:{online:{type:'boolean'}, downloads:{type:'string'}, 'images-only':{type:'boolean'}, 'require-images':{type:'boolean'}}
})
const dir = path.resolve(positionals[0] || 'manual')
const original = path.resolve(__dirname,'../manual')
if (fs.realpathSync(dir) === fs.realpathSync(original) && !values['images-only']) {
  throw Error('请先将 manual/ 复制到发行目录，避免覆盖源码手册。')
}
const downloads = path.resolve(values.downloads || path.join(dir,'../downloads'))
const online = !!values.online
const version = pkg.version
const remote = 'https://github.com/cecilwwww-cmd/shuangti/releases/download/v'+version+'/'
const relative = path.relative(dir,downloads).split(path.sep).map(encodeURIComponent).join('/')
if (!fs.existsSync(path.join(dir,'manual.js')) || !fs.existsSync(path.join(dir,'index.html'))) throw Error('参数须指向已准备好的 manual 目录')
if (!online && !values['images-only'] && path.isAbsolute(path.relative(dir,downloads))) throw Error('离线下载清单需要把下载包与说明书放在同一个盘符。')
const url = file => (online ? remote : relative+'/')+encodeURIComponent(file)
function imageSize(rel) {
  const head = fs.readFileSync(path.join(dir,rel)).subarray(0,24)
  if (head.length<24 || head.toString('hex',0,8) !== '89504e470d0a1a0a') throw Error('截图格式应为 PNG '+rel)
  return {w:head.readUInt32BE(16),h:head.readUInt32BE(20)}
}
function readImages() {
  const images = {}
  for (const key of names) {
    const rel = 'images/'+key+'.png'
    const file = path.join(dir,rel)
    if (!fs.existsSync(file)) {
      if (values['require-images']) throw Error('缺少真实界面截图 '+rel)
      continue
    }
    const image = {src:rel,...imageSize(rel)}
    const night = 'images/'+key+'-night.png'
    if (fs.existsSync(path.join(dir,night))) {
      const size = imageSize(night)
      if (size.w*image.h!==size.h*image.w) throw Error('深浅色截图宽高比不一致 '+night)
      image.night = night
    } else if (values['require-images']) throw Error('缺少夜间截图 '+night)
    images[key] = image
  }
  return images
}
async function digest(file) {
  const hasher = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hasher.update(chunk)
  return hasher.digest('hex')
}
async function main() {
  const manifest = {version, assets:[],images:readImages()}
  if (!values['images-only']) {
    const name = 'SHA256SUMS.txt'
    const sums = fs.readFileSync(path.join(downloads,name),'utf8').replace(/^\ufeff/,'').split(/\r?\n/)
    for (const role of roles) for (const platform of platforms) {
      const filename = `shuangti-${role}-${platform}-v${version}.zip`
      const file = path.join(downloads,filename)
      const bytes = fs.statSync(file).size
      const sha256 = await digest(file)
      const ok = sums.some(line=>{
        const pair = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
        return !!pair && pair[1].toLowerCase()===sha256 && path.basename(pair[2])===filename
      })
      if (!bytes || !ok) throw Error('下载包与校验清单不一致 '+filename)
      manifest.assets.push({role,platform,filename,href:url(filename),bytes,sha256})
    }
    const pdf = 'shuangti-manual-v'+version+'.pdf'
    const book = path.join(downloads,pdf)
    if (fs.existsSync(book)) {
      const hash = await digest(book)
      if (!sums.includes(hash+'  '+pdf)) throw Error('PDF 与校验清单不一致')
      manifest.pdf = url(pdf)
    }
    manifest.sums=url(name)
    manifest.portal=true
    // 生成独立首页和手册入口。本地文件及 /项目名/ 子路径均可使用。
    const template = fs.readFileSync(path.join(dir,'index.html'),'utf8')
    const intro = template.includes('data-start="intro"') ? template : fs.readFileSync(path.join(dir,'guide.html'),'utf8')
    let landing = fs.readFileSync(path.join(dir,'home.html'),'utf8').replaceAll('href="index.html#','href="guide.html#')
    if (online) {
      manifest.cleanUrls = true
      landing = landing.replaceAll('href="guide.html#','href="guide/#').replaceAll('href="download.html"','href="download/"')
      // 只调整目录入口的静态资源，保留本页锚点和所有旧文件入口。
      const install = fs.readFileSync(path.join(dir,'download.html'),'utf8')
      for (const [route,html] of [['guide',intro],['download',install]]) {
        const nested = html.replace(/((?:href|src)=")(?=[\w.-]+\.(?:svg|css|js)")/g,'$1../')
        fs.mkdirSync(path.join(dir,route),{recursive:true})
        fs.writeFileSync(path.join(dir,route,'index.html'),nested)
      }
    }
    fs.writeFileSync(path.join(dir,'guide.html'),intro)
    fs.writeFileSync(path.join(dir,'index.html'),landing)
    fs.writeFileSync(path.join(dir,'home.html'),landing)
  }
  fs.writeFileSync(path.join(dir,'release.js'),'// Generated by tests/manual-release.cjs\nwindow.ST_MANUAL = '+JSON.stringify(manifest,null,2)+';\n')
  console.log(`手册 v${version} 已写入 ${dir}，${manifest.assets.length} 个安装包，${Object.keys(manifest.images).length} 张界面图。`)
}
main().catch(err=>{console.error(err.message);process.exitCode=1})
