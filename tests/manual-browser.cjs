'use strict'
// 可选的离线浏览器验收和 PDF 输出。依赖 Playwright 和本机 Chromium/Edge。
// node tests/manual-browser.cjs manual [--pdf 手册.pdf] [--shots 本机截图目录]
const { chromium } = require('playwright')
const { parseArgs } = require('node:util')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { positionals, values } = parseArgs({
  allowPositionals:true,
  options:{pdf:{type:'string'},shots:{type:'string'},'require-images':{type:'boolean'},'pdf-only':{type:'boolean'}}
})
const target = path.resolve(positionals[0] || 'manual')
const browserPath = [
  process.env.ST_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'
].find(v=>v && fs.existsSync(v))
const pageUrl = rel => new URL(rel,pathToFileURL(path.join(target,'index.html'))).href
const website = fs.readFileSync(path.join(target,'index.html'),'utf8').includes('data-start="home"')
const clean = fs.existsSync(path.join(target,'guide/index.html'))
const front = website ? 'index.html' : 'home.html'
const guide = website ? 'guide.html' : 'index.html'
const imageKeys = [...fs.readFileSync(path.join(target,'guide.js'),'utf8').matchAll(/\bimg\('([\w-]+)'/g)].map(m=>m[1])
const expectedImages = imageKeys.length
const nights = new Set(imageKeys.filter(key=>fs.existsSync(path.join(target,'images',key+'-night.png'))))
assert(expectedImages>=10)
const issues = []
const stats = []
const browserArgs = {headless:true, executablePath:browserPath, args:['--disable-extensions','--disable-background-networking']}
const vp = (width,height=900)=>({width,height})
const errors = (page, websiteOnly=false) => {
  page.on('pageerror', e=>issues.push(e.message))
  page.on('requestfailed', req=>issues.push('找不到文件 '+req.url()))
  page.on('request',req=>{
    if (websiteOnly && req.url().startsWith('https://manual.invalid/shuangti/')) return
    if (/^https?:/.test(req.url())) issues.push('意外网络请求 '+req.url())
  })
  page.setDefaultTimeout(7000)
}
async function picture(page,name) {
  if (!values.shots) return
  fs.mkdirSync(values.shots,{recursive:true})
  await page.screenshot({path:path.join(values.shots,name+'.png'),animations:'disabled'})
}
async function ensureFits(page,label) {
  const extra = await page.evaluate(()=>{
    const root=document.documentElement
    const over=[...document.querySelectorAll('.table-wrap, .course-flow, .head-inner, .hero-links, .packages li, .viewer-head')].filter(n=>n.scrollWidth-n.clientWidth>1).map(n=>n.className)
    return {page:Math.max(0,root.scrollWidth-root.clientWidth),over}
  })
  if(extra.page>1||extra.over.length) issues.push('水平溢出 '+label+' '+JSON.stringify(extra))
}
async function remaining(page) {
  await page.evaluate(async()=>{
    await document.fonts.ready
    await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})))
  })
}
async function checkPhoto(page,selector,key,dark=false) {
  const file = '/images/'+key+(dark && nights.has(key)?'-night':'')+'.png'
  await page.waitForFunction(({selector,file})=>{
    const img = document.querySelector(selector)
    return img?.complete && img.naturalWidth>0 && img.currentSrc.endsWith(file) && getComputedStyle(img).visibility!=='hidden'
  },{selector,file}).catch(error=>{
    throw Error(selector+' 未加载预期截图 '+file+'，'+error.message)
  })
  assert.equal(await page.locator(selector).evaluate(img=>getComputedStyle(img).filter),'none',file)
}
async function run(browser) {
  const page=await browser.newPage({locale:'zh-CN',viewport:vp(1440),offline:true})
  errors(page)
  await page.goto(pageUrl(guide+'?theme=dark'))
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
  await page.goto(pageUrl(guide+'?theme=light'))
  assert.notEqual(await page.locator('html').getAttribute('data-theme'),'dark')
  await page.goto(pageUrl(front))
  await remaining(page)
  assert.equal(await page.title(),'ShuangTi · 双提工作台')
  assert.equal((await page.locator('h1 span').innerText()).trim(),'联席、主讲与组长的共享工作台')
  const version=await page.evaluate(()=>window.ST_MANUAL.version)
  const edition='v'+version+(version.includes('-')?'':' 正式版')
  assert.equal(await page.locator('.edition').innerText(),edition)
  const rows=page.locator('.course-flow > a')
  assert.equal(await rows.count(),4)
  const first=rows.first()
  const before=await first.evaluate(el=>getComputedStyle(el).backgroundColor)
  await first.hover()
  await page.waitForFunction(bg=>getComputedStyle(document.querySelector('.course-flow > a')).backgroundColor!==bg,before)
  await page.mouse.move(1,1)
  await picture(page,'home')
  await ensureFits(page,'首页')
  const available=await page.evaluate(()=>Object.keys(window.ST_MANUAL.images))
  if(values['require-images']) assert.equal(available.length,expectedImages)
  if(available.includes('home')) {
    await checkPhoto(page,'.hero-photo img','home')
    for (const id of ['boards','tasks']) {
      const excerpt=page.locator('button[data-preview="'+id+'"]')
      await excerpt.click()
      await checkPhoto(page,'#viewer img',id)
      if(id==='boards') await page.keyboard.press('Escape')
      else await page.locator('#dismiss-photo').click()
      await page.locator('#viewer').waitFor({state:'hidden'})
      assert(await excerpt.evaluate(el=>document.activeElement===el))
    }
    await page.locator('.hero-photo .photo').click()
    await checkPhoto(page,'#viewer img','home')
    await page.locator('#grow').click()
    assert.equal(await page.locator('#zoom-level').innerText(),'150%')
    await page.keyboard.press('Escape')
    await page.locator('#theme').click()
    await checkPhoto(page,'.hero-photo img','home',true)
    await page.locator('.hero-photo .photo').click()
    await checkPhoto(page,'#viewer img','home',true)
    await page.keyboard.press('Escape')
    await page.locator('#viewer').waitFor({state:'hidden'})
    if (available.includes('admin')) {
      await page.locator('.preview-tabs button').first().focus()
      await page.keyboard.press('ArrowLeft')
      await checkPhoto(page,'#active-image img','admin',true)
    }
    await page.locator('#theme').click()
    await checkPhoto(page,'.hero-photo img','home')
    if (available.includes('admin')) await checkPhoto(page,'#active-image img','admin')
  }
  await page.locator('.hero-links a.primary-link').click()
  await page.waitForURL(pageUrl('download.html'))
  assert.equal(await page.locator('#reading h1').innerText(),'下载与安装')
  assert.equal(await page.locator('#control-files').getAttribute('open'),null)
  assert.equal(await page.locator('.release span').innerText(),edition)
  if (await page.evaluate(()=>!!window.ST_MANUAL.pdf)) {
    const pdf=await page.locator('#outline [download]').getAttribute('href')
    assert(pdf.endsWith('shuangti-manual-v'+version+'.pdf'))
    if (pdf.startsWith('../')) assert(fs.existsSync(path.resolve(target,pdf)))
  }
  await picture(page,'install')
  await page.locator('#control-files summary').click()
  const urls=await page.locator('.packages a').evaluateAll(nodes=>nodes.map(n=>n.href))
  assert.equal(urls.length,6)
  if (website || await page.evaluate(()=>!!window.ST_MANUAL.version)) {
    assert.equal(new Set(urls).size,6)
    assert(urls.every(u=>u.endsWith('.zip')))
    for(const link of urls) {
      if(link.startsWith('file:')) assert(fs.existsSync(new URL(link)),link)
      else assert(link.startsWith('https://github.com/cecilwwww-cmd/shuangti/releases/download/'))
    }
  }
  await page.locator('a[data-top="intro"]').click()
  await page.waitForURL(pageUrl(guide+'#intro'))
  await remaining(page)
  await picture(page,'intro')
  await page.keyboard.press('Control+k')
  await page.locator('#query').fill('换学期')
  assert.equal(await page.locator('#hits [aria-selected="true"]').getAttribute('href'),'#term/history')
  await picture(page,'search')
  await page.keyboard.press('Enter')
  await page.waitForURL(pageUrl(guide+'#term/history'))
  // hashchange 在 URL 变化之后才触发。等目标章节挂载，避免读到上一个标题。
  assert.equal(await page.locator('#reading article#term h1').innerText(),'学期与历史档案')
  await remaining(page)
  const position = await page.evaluate(()=>scrollY)
  const checkChapter = async () => {
    assert.equal(page.url(),pageUrl(guide+'#term/history'))
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
    if (available.includes('terms')) await checkPhoto(page,'#term figure img','terms',true)
    assert(Math.abs(await page.evaluate(()=>scrollY)-position)<=2,'切换或刷新后章节位置改变')
  }
  await page.locator('#theme').click()
  await checkChapter()
  await page.reload()
  await remaining(page)
  await checkChapter()
  await picture(page,'night')
  if (available.includes('terms')) {
    await page.emulateMedia({media:'print'})
    await checkPhoto(page,'#term figure img','terms')
    await page.emulateMedia({media:'screen'})
    await checkPhoto(page,'#term figure img','terms',true)
  }
  await page.locator('#theme').click()
  await page.locator('#open-search').click()
  await page.locator('#query').fill('<not-a-result>')
  assert.equal(await page.locator('#hits a').count(),0)
  await page.keyboard.press('Escape')
  for(const [term,id] of [['机构连接码','start/connect'],['一次性邀请码','start/activate'],['组长','team']]){
    await page.locator('#open-search').click()
    await page.locator('#query').fill(term)
    assert.equal(await page.locator('#hits [aria-selected="true"]').getAttribute('href'),'#'+id)
    await page.keyboard.press('Enter')
    await page.locator('article[id="'+id.split('/')[0]+'"]').waitFor()
    await page.waitForURL(pageUrl(guide+'#'+id))
    if(id==='team')await picture(page,'team')
  }
  await page.goto(pageUrl(guide+'#changelog'))
  const newest=page.locator('#changelog section').first()
  assert.equal(await newest.locator('button').getAttribute('aria-expanded'),'true')
  assert.equal(await newest.locator('li').count(),await page.evaluate(()=>window.ST_CHANGELOG[0].items.length))
  await picture(page,'changelog')
  await page.locator('.log-filters').getByText('修复',{exact:true}).click()
  assert.equal(await page.locator('#changelog li:visible:not([data-kind="修复"])').count(),0)
  assert(await page.locator('#changelog li:visible[data-kind="修复"]').count()>0)
  await page.goto(pageUrl(guide+'#changelog/v2-1-0-beta-2'))
  await page.locator('[id="changelog/v2-1-0-beta-2"] li').first().waitFor()
  assert.equal(await page.locator('.log-filters button[aria-pressed="true"]').innerText(),'全部')
  stats.push('连接码、个人邀请、组长搜索与版本历史导航通过')
  const keys=await page.evaluate(()=>window.ST_GUIDE.map(x=>x.slug))
  const widths=[320,390,768,861,1060,1081,1280,1440,1920]
  const checked = new Set()
  for(const width of widths) {
    await page.setViewportSize(vp(width,width<850?820:900))
    await page.goto(pageUrl(front))
    await ensureFits(page,width+' 首页')
    if(width===390)await picture(page,'phone-home')
    await page.goto(pageUrl(guide))
    if(width===1440) await page.locator('#theme').click()
    for(const slug of keys) {
      await page.evaluate(key=>location.hash=key,slug)
      await page.locator('article[id="'+slug+'"]').waitFor()
      await ensureFits(page,width+' '+slug)
      if(width===1440) {
        const ids=await page.locator('article figure[data-image]').evaluateAll(figs=>figs.map(fig=>fig.dataset.image))
        for (const key of ids) {
          await checkPhoto(page,'article figure[data-image="'+key+'"] img',key,true)
          checked.add(key)
        }
      }
      if(width===390&&slug==='term')await picture(page,'phone-term')
      if(width===390&&slug==='install')await picture(page,'phone-download')
    }
    if(width===1440) await page.locator('#theme').click()
  }
  assert.deepEqual(checked,new Set(available))
  stats.push('核对 '+checked.size+' 处截图，其中 '+nights.size+' 处提供深色版')
  await page.setViewportSize(vp(390,844))
  await page.goto(pageUrl(guide))
  await page.locator('#sections').click()
  assert.equal(await page.locator('#sections').getAttribute('aria-expanded'),'true')
  await page.locator('#sidebar a[data-page="task"]').click()
  await page.locator('article#task').waitFor()
  assert.equal(await page.locator('#sections').getAttribute('aria-expanded'),'false')
  await page.close()
  stats.push('首页、下载、手册、搜索、深浅色、手机导航与 '+keys.length+' 个章节，'+widths.length+' 种宽度')
  // 仅模拟浏览器报告的系统与芯片信息，不代表 macOS 或安装包实机验收。
  for (const [platform,architecture,bitness,expected] of [
    ['Windows','x86','64',['windows-x64']],['macOS','arm','64',['macos-arm64']],
    ['macOS','x86','64',['macos-x64']],['macOS','','',['macos-arm64','macos-x64']],
    ['Windows','arm','64',[]],['Windows','x86','32',[]]
  ]) {
    const osPage = await browser.newPage({locale:'zh-CN',viewport:vp(1081),offline:true})
    errors(osPage)
    await osPage.addInitScript(({platform,architecture,bitness})=>{
      Object.defineProperty(navigator,'userAgentData',{configurable:true,value:{
        platform, getHighEntropyValues:async()=>({architecture,bitness})
      }})
    },{platform,architecture,bitness})
    await osPage.goto(pageUrl('download.html'))
    const rows=await osPage.locator('article .packages').first().locator('li.this-device').evaluateAll(items=>items.map(e=>e.dataset.device))
    assert.deepEqual(rows,expected,platform+' '+architecture+' '+bitness)
    await ensureFits(osPage,platform+' '+architecture+' '+bitness)
    await osPage.close()
  }
  stats.push('六种浏览器平台信息模拟通过')
  // 使用模拟子路径验证 Pages 和 Web 服务器上的相对链接，不访问公网。
  const http = await browser.newPage({locale:'zh-CN',viewport:vp(1380)})
  errors(http,true)
  const base='https://manual.invalid/shuangti/'
  await http.route('**/*', async route=>{
    const url=route.request().url()
    if(!url.startsWith(base))return route.abort()
    const pathOnly=decodeURIComponent(new URL(url).pathname.slice('/shuangti/'.length))
    const file=path.resolve(target,!pathOnly || pathOnly.endsWith('/') ? pathOnly+'index.html' : pathOnly)
    // 模拟站点仅漏传夜间图，原图仍可点击放大。
    if(pathOnly==='images/missing-night.png')return route.fulfill({status:404,contentType:'image/png',body:''})
    if(pathOnly==='release.js' && available.includes('home'))return route.fulfill({
      contentType:'text/javascript',body:fs.readFileSync(file,'utf8')+'\nwindow.ST_MANUAL.images.home.night="images/missing-night.png";'
    })
    if(!file.startsWith(target+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort()
    return route.fulfill({path:file})
  })
  await http.goto(base+(website?'':front))
  if(available.includes('home')) {
    const missing=http.waitForResponse(base+'images/missing-night.png')
    await http.locator('#theme').click()
    assert.equal((await missing).status(),404)
    await checkPhoto(http,'.hero-photo img','home')
    await http.locator('.hero-photo .photo').click()
    await checkPhoto(http,'#viewer img','home')
    await http.keyboard.press('Escape')
    await http.locator('#theme').click()
  }
  await http.locator('.hero-links a').nth(1).click()
  await http.waitForURL(base+(clean?'guide/':guide)+'#start')
  assert.equal(await http.locator('article h1').innerText(),'登录与激活')
  await http.locator('[data-top="install"]').click()
  await http.waitForURL(base+(clean?'download/':'download.html'))
  await http.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async str=>{window.copied=str}}}))
  await http.locator('.share-download').click()
  assert.equal(await http.evaluate(()=>window.copied),clean ? base+'download/' : 'https://cecilwwww-cmd.github.io/shuangti/download/')
  await http.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('offline')}})
  await http.locator('.share-download').click()
  assert.equal(await http.locator('.share-url').inputValue(),await http.evaluate(()=>window.copied))
  await http.locator('.brand').click()
  await http.waitForURL(base+(clean?'':front))
  await http.locator('#open-search').click()
  await http.locator('#query').fill('邀请码')
  await http.locator('#hits a').first().click()
  await http.locator('article h1').waitFor()
  if(clean){
    for (const [legacy,expected,section] of [
      ['guide.html#team/assign','guide/#team/assign','team'],
      ['guide.html#update/first','guide/#update/first','update'],
      ['download.html#install/download','download/#install/download','install']
    ]){
      await http.goto(base+legacy)
      await http.waitForURL(base+expected)
      await http.locator('article[id="'+section+'"]').waitFor()
    }
    await http.locator('article a[href$="#update"]').first().click()
    await http.waitForURL(base+'guide/#update')
    await http.locator('article a[href$="#install/download"]').first().click()
    await http.waitForURL(base+'download/#install/download')
    stats.push('旧版网页书签和下载、升级跨页导航通过')
  }
  await http.close()
  stats.push('子路径离线加载通过')
  if (nights.has('home') && available.includes('home')) {
    // 暂停网络图片，确保旧图不会在新背景上继续显示。来回快速点击后也应出现正确的图。
    const slow=await browser.newPage({locale:'zh-CN',viewport:vp(1280)})
    slow.setDefaultTimeout(7000)
    const old=slow.locator('.hero-photo img')
    let resume
    const pending=new Promise(resolve=>{resume=resolve})
    await slow.route('**/*',async route=>{
      const req=route.request().url()
      if(!req.startsWith(base))return route.abort()
      let rel=decodeURIComponent(new URL(req).pathname.slice('/shuangti/'.length)) || 'index.html'
      if(rel.endsWith('/'))rel+='index.html'
      const file=path.resolve(target,rel)
      if(!file.startsWith(target+path.sep)||!fs.existsSync(file))return route.abort()
      if(rel==='images/home-night.png')await pending
      return route.fulfill({path:file})
    })
    try {
      await slow.goto(base+(website?'':front))
      await checkPhoto(slow,'.hero-photo img','home')
      const height=await old.evaluate(e=>e.offsetHeight)
      const request=slow.waitForRequest(base+'images/home-night.png')
      await slow.locator('#theme').click()
      await request
      assert.equal(await old.evaluate(e=>getComputedStyle(e).visibility),'hidden')
      assert.equal(await old.evaluate(e=>e.offsetHeight),height)
      await slow.locator('#theme').click()
      await checkPhoto(slow,'.hero-photo img','home')
      await slow.locator('#theme').click()
      resume()
      await checkPhoto(slow,'.hero-photo img','home',true)
      await slow.locator('#theme').click()
      await checkPhoto(slow,'.hero-photo img','home')
      stats.push('慢网切色、连续切换和画面高度保持通过')
    } finally {resume();await slow.close()}
  }
}
async function printPDF(browser, file) {
  const pdf=await browser.newPage({locale:'zh-CN',viewport:vp(665,994),offline:true})
  errors(pdf)
  await pdf.addInitScript(()=>localStorage.setItem('shuangti-guide-theme','dark'))
  await pdf.emulateMedia({media:'print'})
  await pdf.goto(pageUrl(guide+'?print=all'))
  await remaining(pdf)
  const heights=await pdf.evaluate(()=>[...document.querySelectorAll('.cover, article')].map(node=>({
    id:node.id||'cover',h:node.offsetHeight
  })))
  assert(heights.length>=26)
  assert.equal(await pdf.locator('.print-toc a').count(),heights.length-1)
  assert.equal(await pdf.locator('#team').count(),1)
  assert.notEqual(await pdf.locator('html').getAttribute('data-theme'),'dark')
  assert.equal(await pdf.evaluate(()=>localStorage.getItem('shuangti-guide-theme')),'dark')
  for(const key of await pdf.evaluate(()=>Object.keys(window.ST_MANUAL.images))) {
    await checkPhoto(pdf,'figure[data-image="'+key+'"] img',key)
  }
  if(values['require-images'])assert.equal(await pdf.locator('figure img').count(),expectedImages)
  const tall = heights.filter(e=>e.h>990)
  if(tall.length) console.warn('检查打印分页',tall)
  if(file) {
    fs.mkdirSync(path.dirname(path.resolve(file)),{recursive:true})
    await pdf.pdf({
      path:file,format:'A4',printBackground:true,preferCSSPageSize:true,
      outline:true,tagged:true,displayHeaderFooter:true,headerTemplate:'<span></span>',
      footerTemplate:'<div style="font:10px system-ui,sans-serif;color:#55647b;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
    })
  }
  stats.push('整册 '+(heights.length-1)+' 个章节及封面，最长 '+Math.max(...heights.map(i=>i.h))+'px')
  await pdf.close()
}
;(async()=> {
  const browser=await chromium.launch(browserArgs)
  try {
    if(!values['pdf-only'])await run(browser)
    await printPDF(browser,values.pdf)
    assert.deepEqual(issues,[])
    console.log(stats.join('\n'))
  } finally {await browser.close()}
})().catch(error=>{console.error(error.message.slice(0,1400));process.exitCode=1})
