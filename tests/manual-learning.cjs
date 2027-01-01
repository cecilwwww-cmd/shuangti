'use strict'
// 复现教学章节截图。只在本机的临时虚构体验库打开三处教学页面。
// 需要 Playwright 与 Chromium。默认只生成预览图。--images 用于更新手册中的米色、夜间两套插图。
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { start } = require('../server/index.cjs')
const preview = process.argv.includes('--images') ? path.join(__dirname,'../manual/images') : path.join(__dirname,'manual-review.local.out','learning')
const browserPath = [
  process.env.ST_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'
].find(file => file && fs.existsSync(file))

async function prepare() {
  const temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(),'st-instructions-'))
  let app, browser
  try {
    app = await start({port:0,demo:true,host:'127.0.0.1',dataDir:temp.path})
    browser = await chromium.launch({
      executablePath:browserPath,headless:true,args:['--disable-extensions','--disable-background-networking']
    })
    const page = await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:900}})
    const origin = new URL(app.url).origin
    const at = s => page.locator(s)
    const nav = key => at(`.rail-nav button[data-nav="${key}"]`).click()
    const issues = []
    await page.route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.origin===origin || ['data:','blob:'].includes(url.protocol)) return route.continue()
      issues.push('出现非本机请求')
      return route.abort()
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>issues.push(e.message))
    fs.mkdirSync(preview,{recursive:true})
    async function snapshot(name) {
      await page.mouse.move(0,0)
      await page.evaluate(()=>document.fonts.ready)
      await page.locator('#feedback.visible').waitFor({state:'hidden'})
      assert.doesNotMatch(await at('body').innerText(),/邀请码|口令|密码|API Key|https?:\/\/|[A-Z]:\\|@|localhost|127\.0\.0\.1/i)
      assert.equal(await at('[type="password"]').count(),0)
      assert.deepEqual(issues,[])
      await require('./manual-themes.cjs')(page,preview,name)
    }
    await page.goto(app.url)
    await at('[data-role="assistant"]').click()
    await at('[data-demo="0"]').click()
    await at('[data-season="秋"]').click()
    await at('[data-pick]').click()
    await nav('students')
    await at('.ly-roster [data-student="A101"] .ly-name').click()
    await at('[data-la="lens"][data-value="chapters"]').click()
    await at('select[name="grade"]').selectOption('高一')
    await at('[data-chapter="1"]').first().click()
    assert.match(await at('[data-tab-body]').innerText(),/P91/)
    await snapshot('chapters')
    await nav('qa')
    await at('[data-clip]').waitFor()
    await at('[name="studentId"]').selectOption('A101')
    await at('[name="title"]').fill('斜面上的静摩擦力')
    await at('[name="questionText"]').fill('物块没动，怎么判断摩擦力方向？')
    await at('[name="hint"]').fill('如果斜面完全光滑，物块会往哪边滑？')
    await at('[name="correction"]').fill('物块有向下滑的趋势，静摩擦力沿斜面向上。')
    await snapshot('qa')
    await nav('assessment')
    await at('[data-gate="4"][data-id="A101"]').click()
    await at('dialog button[value="合格"]').click()
    await page.waitForFunction(()=>document.querySelector('[data-gate="4"][data-id="A101"]')?.innerText.includes('合格'))
    await snapshot('assessment')
    console.log('已在隔离的演示库核对讲义、答疑、测评。截图预览 '+preview)
  } finally {
    await browser?.close()
    await app?.close()
    temp.remove()
  }
}
prepare().catch(err=>{console.error(err);process.exitCode=1})
