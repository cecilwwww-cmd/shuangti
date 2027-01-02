(() => {
  'use strict'
  const screen = document.getElementById('showroom')
  const photo = document.getElementById('active-image')
  const tools = window.ST_HELP
  if (!tools || !window.ST_MANUAL) return
  const {pictures,icon,editionLabel} = tools
  document.querySelector('.edition').textContent = editionLabel
  const images = window.ST_MANUAL.images || {}
  const sections = [
    ['boards','收集池','从 ClassIn 拖入文件夹，按班级和讲次核对学生'],
    ['profile','学生档案','回看同一位学生的作答、讲评和答疑记录'],
    ['lead','主讲看板','主讲按班级查看联席和学生的学习情况'],
    ['assignment','联席分配','组长可在老师卡片上直接发任务，或在首页选多位同事一起跟进'],
    ['tasks','任务反馈','个人待办和收到的任务分开处理'],
    ['terms','历史档案','换回原来的年份和学期，查看往期教学记录'],
    ['admin','主控台','管理员在主控台维护学期、教师账号和学生分工']
  ].filter(([id])=>!!images[id])
  const hero = document.querySelector('.welcome')
  if (!images.home) hero.classList.add('no-photo')
  pictures(hero)
  if (!hero.querySelector('figure')) hero.classList.add('no-photo')
  document.querySelector('.primary-link').insertAdjacentHTML('afterbegin',icon('download',18))
  for (const link of document.querySelectorAll('.course-flow a > span, .getting-started a')) link.insertAdjacentHTML('beforeend',icon('next',16))
  for (const button of hero.querySelectorAll('[data-preview]')) {
    const entry = sections.find(([id])=>id===button.dataset.preview)
    if (!entry || !tools.preview) continue
    button.hidden = false
    button.onclick = () => tools.preview(entry[0],entry[1]+' · '+entry[2],button)
  }
  if (!sections.length) return
  screen.hidden = false
  const buttons = sections.map(([id,name,description])=>{
    const tab = document.createElement('button')
    tab.textContent = name
    tab.onclick = () => {
      for (const entry of buttons) entry.setAttribute('aria-pressed', String(entry===tab))
      photo.innerHTML = `<figure data-image="${id}"><button class="photo" type="button" aria-label="放大${name}"><img alt="${description}"></button><figcaption>${description}</figcaption></figure>`
      pictures(photo)
    }
    screen.querySelector('.preview-tabs').appendChild(tab)
    return tab
  })
  screen.querySelector('.preview-tabs').addEventListener('keydown', event=>{
    const i=buttons.indexOf(event.target)
    if(i===-1) return
    const index={ArrowLeft:(i+buttons.length-1)%buttons.length,ArrowRight:(i+1)%buttons.length,Home:0,End:buttons.length-1}[event.key]
    if(index==null) return
    event.preventDefault()
    buttons[index].focus()
    buttons[index].click()
  })
  buttons[0].click()
})()
