(() => {
  'use strict'
  const pages = window.ST_GUIDE
  const home = document.body.dataset.start === 'home'
  const edition = window.ST_MANUAL || {}
  const pkg = edition.version ? 'v' + edition.version : '同步版'
  const editionLabel = pkg + (edition.version && !edition.version.includes('-') ? ' 正式版' : '')
  const url = new URL(location)
  const site = edition.cleanUrls && /^https?:$/.test(url.protocol)
  if (site && url.pathname.endsWith('.html')) {
    // 保留外部链接带来的参数和章节，返回时跳过旧入口。
    url.pathname = url.pathname.replace(/\/(?:home|index)\.html$/, '/').replace(/\.html$/, '/')
    location.replace(url.href)
    return
  }
  const prefix = edition.cleanUrls && document.currentScript.getAttribute('src').startsWith('../') ? '../' : ''
  const front = site ? prefix || './' : prefix + (edition.portal ? 'index.html' : 'home.html')
  const guide = prefix + (site ? 'guide/' : edition.portal ? 'guide.html' : 'index.html')
  const download = prefix + (site ? 'download/' : 'download.html')
  // 本地双击公开站副本时，浏览器不能自动打开目录内的 index.html。
  if (home && edition.cleanUrls && !site) {
    for (const link of document.querySelectorAll('a[href^="guide/"],a[href^="download/"]')) {
      link.setAttribute('href',link.getAttribute('href').replace(/^(guide|download)\//,'$1.html'))
    }
  }
  const destination = slug => {
    if (slug === 'home') return front
    if (slug === 'install') return download
    if (site && slug.startsWith('install/')) return download+'#'+slug
    if (home || document.body.dataset.start === 'install') return guide+'#'+slug
    return '#'+slug
  }
  const repo = 'https://github.com/cecilwwww-cmd/shuangti'
  const root = document.documentElement
  const el = id => document.getElementById(id)
  const side = el('sidebar')
  const top = el('top')
  const reading = el('reading')
  const toc = el('outline')
  const search = el('search')
  const gallery = el('viewer')
  const isMac = /Mac/i.test(navigator.userAgentData?.platform || navigator.platform)
  const menuToggle = () => el('sections')
  const booklet = url.searchParams.get('print') === 'all'
  if (!booklet) {
    // The workbench may open its guide in an external browser.
    const scheme = url.searchParams.get('theme')
    if (scheme==='dark'||scheme==='light') {
      root.dataset.theme = scheme
      url.searchParams.delete('theme')
      try { history.replaceState(history.state,'',url.href) } catch {}
      try { localStorage.setItem('shuangti-guide-theme',scheme) } catch {}
    } else {
      try { if (localStorage.getItem('shuangti-guide-theme')==='dark') root.dataset.theme='dark' } catch {}
    }
  }
  const labels = [
    ['首页','home'], ['简介', 'intro'], ['下载与安装', 'install'], ['快速入门', 'start'],
    ['使用指南', 'boards'], ['更新', 'changelog'], ['常见问题', 'trouble']
  ]
  const esc = text => String(text ?? '').replace(/[&<>"']/g, s => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[s])
  const icons = {
    search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15.25 15.25 21 21',
    copy: 'M8 8h13v13H8zM15 5V3H3v12h2',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    print: 'M6 8V3h12v5M6 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zm12-3h.1',
    sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10',
    moon: 'M20.5 14.2a8.6 8.6 0 0 1-10.7-10.7A9 9 0 1 0 20.5 14.2Z',
    bars: 'M3 5h18M3 12h18M3 19h18',
    close: 'M5 5l14 14M19 5 5 19',
    right: 'M8 5l7 7-7 7',
    left: 'M16 5l-7 7 7 7',
    next: 'M4 12h16M13 5l7 7-7 7',
    prev: 'M20 12H4M11 5l-7 7 7 7',
    up: 'M12 20V4M5 11l7-7 7 7',
    source: 'M8 7l-5 5 5 5m8-10 5 5-5 5M14 4l-4 16',
    external: 'M8 16 20 4M10 4h10v10M8 5H5a2 2 0 0 0-2 2v12c0 1 .9 2 2 2h12a2 2 0 0 0 2-2v-3',
    screen: 'M2 5a1 1 0 0 1 1-1h18a1 1 0 0 1 1 1v12H2ZM8 21h8m-4-4v4',
    laptop: 'M4 17V5q0-1 1-1h14q1 0 1 1v12M2 17h20l-2 3H4Z',
    arrow: 'M3 12h18m-7-7 7 7-7 7',
    book: 'M12 6v15M3 4h4a5 5 0 0 1 5 3 5 5 0 0 1 5-3h4v15h-4q-3 0-5 2-2-2-5-2H3Z',
    enlarge: 'M15 4h5v5M9 4H4v5m16 6v5h-5M4 15v5h5',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    reset: 'M5 9V4m0 5h5M5 9a8 8 0 1 1 0 7',
    enter: 'M20 4v10H4m5-5-5 5 5 5',
    locate: 'M5 12l4 4L19 6'
  }
  const icon = (id, size = 18) => `<svg class="ic" width="${size}" height="${size}" fill="none" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[id]}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  const button = (id, name, ico) => `<button class="icon-btn" type="button" id="${id}" title="${name}" aria-label="${name}">${icon(ico, 19)}</button>`
  const brand = `<a class="brand" href="${front}"><img width="35" height="35" src="${prefix}mark.svg" alt="">双提工作台</a>`
  const headLink = ([name,slug]) => `<a href="${destination(slug)}" data-top="${slug}">${name}</a>`
  const groups = [...new Set(pages.map(p => p.group))]
  top.innerHTML = `<div class="head-inner">
    <div class="identity">${button('sections', '打开章节目录','bars')}${brand}</div>
    <div class="header-body">
      <button type="button" id="open-search" aria-keyshortcuts="Control+k Meta+k" aria-label="搜索说明书">${icon('search', 19)}<span>搜索说明书</span><kbd>${isMac ? '⌘ K' : 'Ctrl K'}</kbd></button>
      <nav aria-label="常用页面" class="header-links">${labels.map(headLink).join('')}</nav>
      <div class="tools">
        ${button('theme','切换外观','moon')}
        <a href="${repo}" class="icon-btn" title="项目源码" aria-label="在 GitHub 上查看项目源码" rel="noopener noreferrer" target="_blank">${icon('source',20)}</a>
      </div>
    </div>
  </div>`
  side.innerHTML = `<div class="nav-body">${groups.map(group=>`
    <div class="group"><h2>${group}</h2>${pages.filter(p=>p.group===group).map(page =>
      `<a href="${destination(page.slug)}" data-page="${page.slug}">${page.slug==='intro'?'软件简介':page.title}</a>`
    ).join('')}</div>`).join('')}
    <div class="nav-footer">
      <a href="${repo}" rel="noopener noreferrer" target="_blank">开源项目 ${icon('external',14)}</a>
      <span>${esc(pkg)}</span>
    </div></div>`
  let current
  // 章节内仍用原生锚点。跨页时直接设置目标 href，支持复制链接和新标签页。
  const chapterLink = slug => !site || booklet || slug.split('/')[0]===current?.slug ? '#'+slug : destination(slug)
  let stickyIndex = []
  let scrollPending = false
  function setPhotoSource(image) {
    const {day,night} = image.dataset
    const next = root.dataset.theme==='dark' && night ? night : day
    const previous = image.getAttribute('src')
    if (previous===next) return
    // 网络慢时浏览器会继续绘制旧图。先遮住它，保留原来的宽高和滚动位置。
    const picture = image.closest('picture')
    if (picture && previous) {
      picture.setAttribute('aria-busy','true')
      const ready = () => {
        if (image.currentSrc===image.src && image.complete && image.naturalWidth) {
          picture.removeAttribute('aria-busy')
          image.onload = null
        }
      }
      image.onload = ready
      image.src = next
      // 连续切回缓存中的图时，有些浏览器不会再触发 load。
      if (image.decode) image.decode().then(ready,()=>{})
      else ready()
    } else image.src = next
  }
  function theme() {
    const dark = root.dataset.theme === 'dark'
    const toggle = el('theme')
    toggle.innerHTML = icon(dark ? 'sun' : 'moon',19)
    toggle.title = dark ? '切为浅色' : '切为深色'
    toggle.setAttribute('aria-label', toggle.title)
    // 原位切图，保留章节、滚动位置和首页当前选中的预览。
    for (const image of document.querySelectorAll('img[data-night]')) setPhotoSource(image)
    toggle.onclick = () => {
      root.dataset.theme = dark ? 'light' : 'dark'
      try { localStorage.setItem('shuangti-guide-theme',root.dataset.theme) } catch {}
      theme()
    }
  }
  theme()


  // 搜索只在本页内存中进行，查询和状态均不写入服务器。
  const plain = html => {
    const template = document.createElement('template')
    template.innerHTML = html
    return template.content.textContent.replace(/\s+/g,' ').trim()
  }
  const normalize = v => String(v || '').normalize('NFKC').toLowerCase().trim()
  const index = pages.flatMap(pg => [
    { slug: pg.slug, title: pg.title, group: pg.group, body:plain(pg.lead), words:pg.words },
    ...pg.sections.map(s => ({ slug: pg.slug+'/'+s.id, title:s.title, group:pg.title, body:plain(s.html), words:s.words }))
  ])
  search.innerHTML = `<div class="query">${icon('search',23)}
    <input id="query" type="search" autocomplete="off" spellcheck="false" role="combobox"
      aria-label="搜索说明书" aria-controls="hits" aria-expanded="true" aria-autocomplete="list" placeholder="搜“连接机构”“邀请码”“换学期”…">
    ${button('dismiss-search', '关闭搜索','close')}
    </div>
    <div class="search-result"><span id="hit-status" role="status"></span>
    <div id="hits" role="listbox" aria-label="搜索结果"></div></div>
    <div class="hotkeys"><kbd>↑</kbd> <kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开 <kbd>Esc</kbd> 关闭</div>`
  const input = el('query')
  const hits = el('hits')
  let selected = 0
  function setActive(i, scroll = false) {
    if (!hits.children.length) {
      input.removeAttribute('aria-activedescendant')
      return
    }
    hits.children[selected]?.setAttribute('aria-selected','false')
    selected = (i + hits.children.length) % hits.children.length
    const option = hits.children[selected]
    option.setAttribute('aria-selected','true')
    input.setAttribute('aria-activedescendant',option.id)
    if (scroll) option.scrollIntoView({block:'nearest'})
  }
  function highlighted(text, terms) {
    const lower = normalize(text)
    const match = terms.map(word => [lower.indexOf(word),word.length]).filter(x=>x[0]>=0).sort((a,b)=>a[0]-b[0])[0]
    if (!match) return esc(text)
    const [start, length] = match
    return esc(text.slice(0,start))+'<mark>'+esc(text.slice(start,start+length))+'</mark>'+esc(text.slice(start+length))
  }
  function matchResults() {
    const q = normalize(input.value)
    const terms = q.split(/\s+/).filter(Boolean)
    const featured = ['install','start/connect','start/activate','term/history','boards/add','task/reply','assign/task','trouble/sync']
    let results
    if (!q) results = featured.map(s => index.find(i=>i.slug===s)).filter(Boolean)
    else results = index.map(item => {
      const fields = [item.title, item.words, item.group, item.body].map(normalize)
      const scores = terms.map(q=> {
        if (fields[0]===q) return 140
        if (fields[0].includes(q)) return 90
        if (fields[1].includes(q)) return 64
        if (fields[3].includes(q)) return 37
        if (fields[2].includes(q)) return 23
        return 0
      })
      const score = scores.includes(0) ? 0 : scores.reduce((a,b)=>a+b,0)
      return {...item, score}
    }).filter(item=>item.score).sort((a,b)=>b.score-a.score)
    el('hit-status').textContent = !q ? '常用操作' : results.length ? `找到 ${results.length} 处` : '没有找到相关内容。试试“激活”“学期”或“任务”。'
    hits.innerHTML = results.map((item,i)=>{
      const text = item.body || item.words
      const pos = Math.max(0, normalize(text).indexOf(terms[0] || '') - 18)
      const excerpt = (pos ? '…' : '')+text.slice(pos,pos+78)+(text.length>pos+78?'…':'')
      return `<a href="${home ? destination(item.slug) : chapterLink(item.slug)}" role="option" aria-selected="false" id="hit-${i}" tabindex="-1">
        <span><strong>${highlighted(item.title,terms)}</strong><small>${esc(item.group)}</small></span>
        <span class="excerpt">${highlighted(excerpt,terms)}</span>${icon('enter',16)}</a>`
    }).join('')
    hits.scrollTop = 0
    setActive(0)
  }
  el('open-search').onclick = () => {
    if (gallery.open || search.open) return
    menu(false)
    input.value = ''
    matchResults()
    search.showModal()
    input.focus()
  }
  el('dismiss-search').onclick = () => search.close()
  input.oninput = matchResults
  input.onkeydown = e => {
    if (e.isComposing) return
    if (e.key === 'Escape') {
      // 搜索框有内容时，浏览器默认只清空文字。与对话框下方的关闭提示保持一致。
      e.preventDefault()
      search.close()
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(selected + (e.key === 'ArrowDown' ? 1 : -1), true)
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      hits.children[selected]?.click()
    }
  }
  hits.onpointermove = e => {
    const row = e.target.closest('a')
    if (row) setActive(Number(row.id.split('-')[1]))
  }
  const narrow = matchMedia('(max-width: 860px)')
  menuToggle().setAttribute('aria-controls','sidebar')
  function menu(show) {
    show = !!show && narrow.matches
    menuToggle().setAttribute('aria-expanded',String(show))
    menuToggle().setAttribute('aria-label',show?'收起章节目录':'打开章节目录')
    menuToggle().innerHTML = icon(show?'close':'bars',21)
    side.classList.toggle('open',show)
    side.inert = narrow.matches && !show
    el('shade').hidden = !show
    document.body.classList.toggle('menu-open',show)
    reading.inert = show
    top.querySelector('.header-body').inert = show
    if (show) side.focus({preventScroll:true})
  }
  menu(false)
  narrow.addEventListener?.('change', ()=>menu(false))
  menuToggle().onclick = () => menu(!side.classList.contains('open'))
  el('shade').onclick = () => menu(false)
  window.addEventListener('keydown',e=>{
    if (!e.isComposing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='k' && !gallery.open) {
      e.preventDefault()
      el('open-search').click()
    }
    if (e.key==='Escape' && side.classList.contains('open')) {
      menu(false)
      menuToggle().focus()
    }
  })

  // 浏览器版本和模拟层可能隐藏芯片架构。无法确定时保留所有选择。
  async function device() {
    const agent = navigator.userAgentData
    let platform = agent?.platform || navigator.platform
    if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1)) return null
    let architecture, bits
    try {
      const more = await agent?.getHighEntropyValues?.(['architecture','bitness'])
      architecture = more?.architecture
      bits = more?.bitness
    } catch {}
    if (/Win/i.test(platform) && architecture !== 'arm' && bits !== '32') return 'windows-x64'
    if (!/Mac/i.test(platform)) return null
    if (architecture === 'arm') return 'macos-arm64'
    if (architecture === 'x86' && bits === '64') return 'macos-x64'
    return 'macos'
  }
  const detect = device()
  const families = [
    { id:'windows-x64',title:'Windows', detail:'64 位 · x64', icon:'screen' },
    { id:'macos-arm64',title:'macOS', detail:'Apple 芯片 · M 系列', icon:'laptop' },
    { id:'macos-x64',title:'macOS', detail:'Intel 芯片 · x64', icon:'laptop' }
  ]
  function install(target) {
    const remote = edition.version ? repo+'/releases/download/'+encodeURIComponent(pkg)+'/' : ''
    const assets = edition.assets || []
    const checksums = edition.sums || (remote && remote+'SHA256SUMS.txt')
    const route = role => `<ul class="packages">${families.map(os=>{
      const filename = 'shuangti-'+role+'-'+os.id+'-'+pkg+'.zip'
      const chosen = assets.find(a=>a.platform===os.id && a.role===role)
        || (remote && {filename,href:remote+encodeURIComponent(filename)})
      const name = role==='teacher'?'教师端':'主控台'
      const pretty = chosen?.bytes ? (chosen.bytes/1048576).toFixed(1)+' MB' : ''
      const attachment = chosen
        ? `<a class="grab" href="${esc(chosen.href)}" download="${esc(chosen.filename)}" aria-label="下载${name} ${os.title} ${os.detail}" title="${esc(chosen.filename)}">${icon('download',17)}下载</a>`
        : `<a class="asset-fallback" href="${repo}/releases" target="_blank" rel="noopener noreferrer">查找版本 ${icon('external',15)}</a>`
      return `<li data-device="${os.id}">
        ${icon(os.icon,24)}
        <div class="pkg-title"><b>${os.title}</b><span>${os.detail}</span></div>
        <span class="pkg-current"></span>
        <span class="size">ZIP${pretty?' · '+pretty:''}</span>
        ${attachment}
      </li>`
    }).join('')}</ul>`
    const version = esc(editionLabel)
    target.innerHTML = `<div class="release"><b>双提教师端</b><span>${version}</span></div>${route('teacher')}
      <details id="control-files"><summary>管理员下载双提主控台</summary>
      <p>管理员用这个独立安装包分配教师账号和班级。解压后用 Obsidian 打开「双提主控台」，按<a href="#admin">管理员说明</a>连接机构。</p>${route('control')}</details>
      <div class="alternative">
        <button class="share-download" type="button" aria-live="polite">${icon('copy',15)}复制下载页链接</button>
        <a href="${repo}/releases" target="_blank" rel="noopener noreferrer">更多版本 ${icon('external',14)}</a>
        ${checksums?`<a href="${esc(checksums)}" download="SHA256SUMS.txt">校验文件 SHA256SUMS.txt ${icon('download',14)}</a>`:''}
      </div>`
    const share = target.querySelector('.share-download')
    const shareUrl = site ? new URL(download,location.href).href : 'https://cecilwwww-cmd.github.io/shuangti/download/'
    const label=share.innerHTML
    let reset
    share.onclick = async () => {
      clearTimeout(reset)
      try {
        await navigator.clipboard.writeText(shareUrl)
        share.textContent = '已复制，可发给同事'
        reset=setTimeout(()=>{share.innerHTML=label},2400)
      } catch {
        let input=target.querySelector('.share-url')
        if(!input) {
          input=document.createElement('input')
          input.type='text'
          input.readOnly=true
          input.value=shareUrl
          input.className='share-url'
          input.setAttribute('aria-label','下载页网址，选中后复制')
          share.parentElement.append(input)
        }
        share.textContent='请手动复制网址'
        input.focus()
        input.select()
      }
    }
    detect.then(id => {
      if (!id || booklet) return
      for (const row of target.querySelectorAll('[data-device]')) {
        const matched = row.dataset.device===id || (id==='macos' && row.dataset.device.startsWith('macos-'))
        if (!matched) continue
        row.classList.add('this-device')
        row.querySelector('.pkg-current').textContent = id==='macos' ? '核对芯片' : '当前系统'
      }
    })
  }

  function openPhoto(img, origin=img) {
    if (gallery.open) return
    const start = origin.getBoundingClientRect()
    gallery.innerHTML = `<div class="viewer-head"><span>${esc(img.alt)}</span>
      ${button('shrink','缩小','minus')}<button type="button" id="zoom-level" title="适应窗口"></button>
      ${button('grow','放大','plus')}${button('dismiss-photo','关闭截图','close')}</div>
      <div class="pan" tabindex="0"></div>`
    const pan = gallery.querySelector('.pan')
    const item = img.cloneNode()
    item.onerror = () => {
      if (item.dataset.night && item.getAttribute('src')===item.dataset.night) {
        item.src = item.dataset.day
        return
      }
      item.remove()
      pan.textContent = '预览未能加载，请关闭后重试。'
      for (const id of ['shrink','grow','zoom-level']) el(id).disabled = true
    }
    pan.append(item)
    let zoom = 1
    function setScale(scale) {
      const oldW = pan.scrollWidth || 1
      const oldH = pan.scrollHeight || 1
      const x = (pan.scrollLeft + pan.clientWidth/2)/oldW
      const y = (pan.scrollTop + pan.clientHeight/2)/oldH
      zoom = Math.max(1,Math.min(scale,4))
      el('zoom-level').textContent = Math.round(100*zoom)+'%'
      el('shrink').disabled = zoom <= 1
      el('grow').disabled = zoom >= 4
      const ratio = item.naturalWidth/item.naturalHeight || img.naturalWidth/img.naturalHeight || img.width/img.height
      item.style.width = Math.floor(zoom * Math.min(pan.clientWidth,pan.clientHeight * ratio))+'px'
      item.style.cursor = zoom === 1 ? 'zoom-in' : 'zoom-out'
      pan.scrollLeft = pan.scrollWidth*x-pan.clientWidth/2
      pan.scrollTop = pan.scrollHeight*y-pan.clientHeight/2
    }
    item.onclick = () => setScale(zoom===1?2:1)
    el('shrink').onclick = () => setScale(zoom-.5)
    el('grow').onclick = () => setScale(zoom+.5)
    el('zoom-level').onclick = () => setScale(1)
    gallery.showModal()
    setScale(1)
    // 由点击的位置展开，关闭时收回原位。系统减少动效时保留原生对话框。
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const animated = home && !!gallery.animate && !reduced.matches
    let opening, closing
    const finish = () => { if (gallery.open) gallery.close() }
    const dismiss = () => {
      if (closing) return
      if (!animated || reduced.matches || !origin.isConnected) return finish()
      const from = getComputedStyle(gallery).transform
      opening?.cancel()
      gallery.classList.add('closing')
      closing = gallery.animate([{transform:from}, fold],
        {duration:175,easing:'cubic-bezier(.4,0,.7,.4)',fill:'forwards'})
      closing.finished.then(finish,finish)
    }
    // Align the actual bitmap, excluding the toolbar and letterbox margins.
    const end = item.getBoundingClientRect()
    const box = gallery.getBoundingClientRect()
    const x = start.x + start.width/2 - end.x - end.width/2
    const y = start.y + start.height/2 - end.y - end.height/2
    const scale = Math.max(.08,Math.min(1,start.width/Math.max(1,end.width)))
    const fold = {transform:'translate('+x+'px,'+y+'px) scale('+scale+')'}
    if (animated) {
      gallery.style.transformOrigin=(end.x-box.x+end.width/2)+'px '+(end.y-box.y+end.height/2)+'px'
      if (origin===img) origin.style.visibility='hidden'
      opening = gallery.animate([fold,{transform:'none'}],{duration:325,easing:'cubic-bezier(.18,.85,.23,1)'})
    }
    el('dismiss-photo').onclick = dismiss
    gallery.oncancel = e => {e.preventDefault();dismiss()}
    const watcher = new ResizeObserver(()=>setScale(zoom))
    watcher.observe(pan)
    gallery.addEventListener('close', () => {
      watcher.disconnect()
      opening?.cancel()
      closing?.cancel()
      gallery.classList.remove('closing')
      gallery.style.removeProperty('transform-origin')
      if (animated && origin===img) origin.style.removeProperty('visibility')
      item.remove()
    }, {once:true})
    item.onload = ()=>setScale(zoom)
  }
  for (const node of [gallery,search]) {
    node.addEventListener('click',e=>{
      if (e.target!==node) return
      const r=node.getBoundingClientRect()
      if (e.clientX<r.left || e.clientX>=r.right || e.clientY<r.top || e.clientY>=r.bottom) {
        if (node===gallery) el('dismiss-photo').click()
        else node.close()
      }
    })
  }
  function pictures(parent) {
    for (const fig of parent.querySelectorAll('figure[data-image]')) {
      const key = fig.dataset.image
      const url = edition.images?.[key]
      if (!url) {fig.remove();continue}
      const trigger = fig.querySelector('button')
      const image = fig.querySelector('img') || document.createElement('img')
      if (!image.parentElement) {
        image.alt = trigger.dataset.alt || ''
        trigger.prepend(image)
      }
      trigger.insertAdjacentHTML('beforeend',icon('enlarge',19))
      if (url.w && url.h) {image.width=url.w;image.height=url.h}
      image.dataset.day = prefix + (url.src || url)
      if (!booklet && url.night) {
        image.dataset.night = prefix + url.night
        // 浏览器打印当前页时，独立于屏幕主题选择米色截图。
        const picture = document.createElement('picture')
        const print = document.createElement('source')
        print.media = 'print'
        print.srcset = image.dataset.day
        image.replaceWith(picture)
        picture.append(print,image)
      }
      image.onerror = function () {
        if (this.dataset.night && this.getAttribute('src')===this.dataset.night) {
          delete this.dataset.night
          setPhotoSource(this)
        } else this.closest('figure')?.remove()
      }
      setPhotoSource(image)
      trigger.onclick = () => openPhoto(image)
    }
  }
  function renderPage(page, book) {
    const meta = book ? `<div class="print-heading"><span>双提工作台 · 使用手册</span><span>${page.group}</span></div>` : ''
    const body = page.sections.map(s=>`<section id="${page.slug}/${s.id}">
        <h2><a href="#${page.slug}/${s.id}">${s.title}</a></h2>
        ${s.html}</section>`).join('')
    return `<article id="${page.sheet || page.slug}">${meta}<h1>${page.title}</h1>
      <div class="lead">${page.lead}</div>${body}</article>`
  }
  // 只在整册里分页。分界版本归入下一页，原有的 changelog/版本号 链接不变。
  function bookletSheets(page) {
    if (page.slug !== 'changelog') return [page]
    const breaks = new Map([['v2-1-5', 'v2.1.1 至 v2.1.5'], ['v2-1-0', '早期版本']])
    const sheets = []
    for (const section of page.sections) {
      const label = breaks.get(section.id)
      if (!sheets.length || label) {
        const first = !sheets.length
        sheets.push({...page, sections:[],
          sheet:first ? 'changelog-recent' : 'changelog-'+section.id,
          title:page.title+' · '+(first ? '最近版本' : label),
          lead:first ? page.lead : '<p>这里保留了当时的操作说明。现在安装或升级，请看<a href="#update">软件更新</a>。</p>'})
      }
      sheets.at(-1).sections.push(section)
    }
    return sheets.length > 1 ? sheets : [page]
  }
  const printAll = () => {
    const link = new URL(guide,location.href)
    link.searchParams.set('print','all')
    return link.href
  }
  function renderBooklet() {
    document.body.classList.add('book-mode')
    document.title = '双提工作台使用手册'
    const chapters = pages.map(bookletSheets)
    const contents = chapters.flat()
    const heading = `<div class="cover">
      <img src="${prefix}mark.svg" alt="" width="72" height="72">
      <h1>双提工作台<br>使用手册</h1>
      <p>联席老师、主讲老师、组长和机构管理员</p>
      <p>${esc(editionLabel)}　适用于 Obsidian 桌面版</p>
      <div class="print-toc">${groups.map(g=>`<div><h2>${g}</h2>
        ${contents.filter(page=>page.group===g).map(page=>`<a href="#${page.sheet || page.slug}">${page.title}</a>`).join('')}</div>`).join('')}
      </div></div>`
    reading.innerHTML = `<div class="print-controls"><a href="${guide}">${icon('prev')}回到说明书</a><button id="print-all" class="grab">${icon('print')}打印整册或存为 PDF</button></div>`+
      heading + chapters.map(sheets=>{
        const html = sheets.map(page=>renderPage(page,true)).join('')
        return sheets.length > 1 ? `<div id="${sheets[0].slug}">${html}</div>` : html
      }).join('')
    const download = reading.querySelector('[data-download]')
    if (download) download.innerHTML = `<p>在<a href="https://cecilwwww-cmd.github.io/shuangti/download/">官网下载页</a>选教师端（teacher）或主控台（control）的 ZIP。</p>
      <table><thead><tr><th>系统</th><th>选择</th><th>文件名中含有</th></tr></thead><tbody>${families.map(o=>`<tr><th>${o.title}</th><td>${o.detail}</td><td><code>${o.id}</code></td></tr>`).join('')}</tbody></table>`
    pictures(reading)
    el('print-all').onclick = () => window.print()
  }

  function pageNav(page) {
    const n = pages.indexOf(page)
    const prev = pages[n-1], next = pages[n+1]
    const entry = (label,item,kind) => !item ? '<span></span>' :
      `<a href="#${item.slug}" class="${kind}"><span>${label}</span><strong>${kind==='prev'?icon('prev'):''}${item.title}${kind==='next'?icon('next'):''}</strong></a>`
    return `<nav class="pager" aria-label="前后章节">${entry('上一页',prev,'prev')}${entry('下一页',next,'next')}</nav>`
  }
  function printTools() {
    return `<div class="print-tools">
      <button type="button" class="print">${icon('print',16)}打印本页</button>
      <a href="${esc(printAll())}">${icon('book',16)}整册阅读与打印</a>
      ${edition.pdf?`<a href="${esc(edition.pdf)}" download>${icon('download',16)}下载 PDF</a>`:''}
    </div>`
  }
  function pageScroll() {
    if (scrollPending) return
    scrollPending = true
    requestAnimationFrame(()=>{
      scrollPending = false
      const visible = stickyIndex.filter(item=>item.node?.getClientRects().length)
      let section = visible[0]
      for (const item of visible) {
        if (item.node.getBoundingClientRect().top < top.offsetHeight+80) section = item
      }
      if (window.scrollY + innerHeight >= document.documentElement.scrollHeight-4 && window.scrollY > 4) section = visible[visible.length-1]
      for (const item of stickyIndex) {
        if (item === section) item.anchor.setAttribute('aria-current','location')
        else item.anchor.removeAttribute('aria-current')
      }
      if (el('page-top')) el('page-top').hidden = window.scrollY < 160
    })
  }
  function display(slug, focus) {
    const [key, anchor] = slug.split('/')
    const page = pages.find(pg=>pg.slug===key) || pages[0]
    if (current !== page) {
      current = page
      document.title = page.title + ' · 双提工作台使用手册'
      const major = page.slug==='update' ? 'changelog' : labels.some(l=>l[1]===page.slug) ? page.slug : 'boards'
      for (const link of [...side.querySelectorAll('a[data-page]'),...top.querySelectorAll('[data-top]')]) {
        const active = link.dataset.page===page.slug || link.dataset.top===major
        if (active) {
          link.setAttribute('aria-current','page')
          if (link.dataset.page) {
            const y = link.getBoundingClientRect().top - side.getBoundingClientRect().top
            if (y<5 || y+link.offsetHeight+18>side.clientHeight) side.scrollTop += y-side.clientHeight/2
          }
        } else link.removeAttribute('aria-current')
      }
      const links = page.sections.map(s=>`<a href="#${page.slug}/${s.id}">${s.title}</a>`).join('')
      const toolbar = `<div class="mobile-tools"><button id="chapter-list" type="button">${icon('bars',16)}章节目录</button><details><summary>本页目录</summary><nav>${links}</nav></details></div>`
      reading.innerHTML = toolbar + renderPage(page,false)+pageNav(page)+printTools()
      toc.innerHTML = `<h2>本页目录</h2><nav>${links}</nav>${printTools()}<button id="page-top" type="button" hidden>${icon('up',16)}回到顶部</button>`
      const download = reading.querySelector('[data-download]')
      if (download) install(download)
      if (site) {
        for (const link of reading.querySelectorAll('a[href^="#"]')) {
          link.setAttribute('href',chapterLink(link.hash.slice(1)))
        }
      }
      pictures(reading)
      el('chapter-list').onclick = () => menu(true)
      for (const btn of document.querySelectorAll('button.print')) btn.onclick = () => window.print()
      el('page-top').onclick = () => go(page.slug)
      stickyIndex = [...toc.querySelectorAll('nav a')].map(a=>({node:el(a.hash.slice(1)),anchor:a}))
    }
    if (page.slug==='changelog') window.ST_BIND_CHANGELOG?.(reading,anchor)
    const matching = page.sections.find(s=>s.id===anchor)
    if (focus) reading.focus({preventScroll:true})
    if (matching) el(page.slug+'/'+matching.id).scrollIntoView({block:'start'})
    else window.scrollTo(0,0)
    pageScroll()
  }
  const locationKey = () => location.hash.slice(1) || document.body.dataset.start
  function go(slug) {
    menu(false)
    if (search.open) search.close()
    for (const detail of reading.querySelectorAll('.mobile-tools details')) detail.open = false
    const key = slug === 'reading' ? current.slug : slug
    if (locationKey() === key || (key==='intro' && !location.hash && document.body.dataset.start==='intro')) display(key,true)
    else location.hash = key
  }
  if (home) {
    window.ST_HELP = {pictures,icon,guide,editionLabel,preview(key,description,button) {
      const entry = edition.images?.[key]
      if (!entry) return
      const image = new Image(entry.w,entry.h)
      image.alt = description
      image.dataset.day = entry.src
      if (entry.night) image.dataset.night = entry.night
      setPhotoSource(image)
      openPhoto(image,button)
    }}
    top.querySelector('[data-top="home"]').setAttribute('aria-current','page')
    return
  }
  if (booklet) {
    renderBooklet()
    return
  }
  document.addEventListener('click',e=>{
    if (e.defaultPrevented || e.button>0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const link = e.target.closest('a[href^="#"]')
    if (!link) return
    e.preventDefault()
    go(link.hash.slice(1))
  })
  window.addEventListener('hashchange',()=>display(locationKey(),true))
  window.addEventListener('scroll',pageScroll,{passive:true})
  window.addEventListener('resize',pageScroll)
  display(locationKey(),false)
})()
