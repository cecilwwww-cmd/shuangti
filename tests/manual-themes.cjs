'use strict'
const path = require('node:path')

// Use the actual rendered UI for each palette. Leave the browser session as we found it.
module.exports = async function captureThemes(page, directory, name) {
  const previous = await page.getAttribute('html', 'data-theme')
  async function switchTo(theme) {
    await page.evaluate(theme => {
      if (theme) document.documentElement.dataset.theme = theme
      else delete document.documentElement.dataset.theme
      return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    }, theme)
  }
  try {
    for (const theme of ['linen', 'night']) {
      await switchTo(theme)
      const filename = name + (theme === 'night' ? '-night' : '') + '.png'
      await page.screenshot({path: path.join(directory, filename), animations: 'disabled', caret: 'hide'})
    }
  } finally {
    await switchTo(previous)
  }
}
