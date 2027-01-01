(() => {
  'use strict'
  const screen = document.getElementById('showroom')
  const photo = document.getElementById('active-image')
  const tools = window.ST_HELP
  if (!tools || !window.ST_MANUAL) return
  const {pictures,icon} = tools
  const images = window.ST_MANUAL.images || {}
  const sections = [
    ['boards','收集池','从 ClassIn 拖入文件夹，按班级和讲次核对学生'],
    ['profile','学生档案','回看同一位学生的作答、讲评和答疑记录'],
    ['lead','主讲看板','主讲按班级查看联席和学生的学习情况'],
    ['tasks','任务反馈','个人待办和收到的任务分开处理'],
    ['terms','历史档案','换回原来的年份和学期，查看往期教学记录'],
    ['admin','主控台','管理员在主控台维护学期、教师账号和学生分工']
  ].filter(([id])=>!!images[id])
  const hero = document.querySelector('.welcome')
  if (!images.home) hero.classList.add('no-photo')
  pictures(hero)
  if (!hero.querySelector('figure')) hero.classList.add('no-photo')
  document.querySelector('.primary-link').insertAdjacentHTML('afterbegin',icon('download',18))
  for (const link of document.querySelectorAll('.course-flow a, .getting-started a')) link.insertAdjacentHTML('beforeend',icon('next',16))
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
  buttons[0].click()
})()
