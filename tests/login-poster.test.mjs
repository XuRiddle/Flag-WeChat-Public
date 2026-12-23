import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const bannerFrame = { left: 16, top: 100, width: 358, height: 153 }
const bannerLayout = {
  '.login-cover-slot': bannerFrame,
  '.cover-portrait': { left: 215, top: 62, width: 156, height: 234 },
  '.cover-brand': { left: 31, top: 151, width: 143, height: 82 },
}
const startupLayout = {
  '.login-cover-slot': bannerFrame,
  '.cover-portrait-probe': bannerLayout['.cover-portrait'],
  '.cover-brand': bannerLayout['.cover-brand'],
}

const publicAppearance = { revision: 3, crimsonStyle: 'ribbon-orbit', dawnStyle: 'group-static' }

async function loginPage({ signedIn = false, appearance = publicAppearance } = {}) {
  let nextTimer = 0
  const timers = new Map()
  const measurements = []
  const credentials = []
  const launches = []
  let hiddenHomeCount = 0
  const wx = {
    getMenuButtonBoundingClientRect: () => ({ top: 52, height: 32, bottom: 84 }),
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    hideHomeButton: () => { hiddenHomeCount++ },
    reLaunch: ({ url }) => launches.push(url),
    hideKeyboard: options => options.complete(),
    createSelectorQuery() {
      const selectors = []
      return {
        select(selector) { selectors.push(selector); return this },
        boundingClientRect() { return this },
        exec(callback) { measurements.push({ selectors, callback }); return this },
      }
    },
  }
  const page = await loadPage('login', {
    api: {
      api: async () => appearance,
      hasSessionToken: () => signedIn,
      HOME: '/pages/index/index',
      takeLoginNotice: () => '',
      login: async (...values) => { credentials.push(values) },
    },
    'login-appearance': await loadLibrary('login-appearance'),
    skin: { currentSkin: () => 'crimson-documentary', currentMode: () => 'light', isDark: () => false,
      modeOptions: [], subscribeSkin: () => () => {} },
    ui: { ...await loadLibrary('ui', {}, { wx }), messageOf: error => error.message },
  }, {
    wx,
    setTimeout: callback => {
      const id = ++nextTimer
      timers.set(id, callback)
      return id
    },
    clearTimeout: id => timers.delete(id),
  })
  return {
    page, credentials, timers, launches,
    hiddenHomeCount: () => hiddenHomeCount,
    measure(layout) {
      assert.equal(measurements.length, 1)
      const { selectors, callback } = measurements.shift()
      callback(selectors.map(selector => layout[selector] ?? null))
    },
    finishTransition() {
      assert.equal(timers.size, 1)
      const [[id, callback]] = timers
      timers.delete(id)
      callback()
    },
  }
}

async function closeStartupPoster(ui) {
  const closing = ui.page.closePoster()
  ui.measure(startupLayout)
  await closing
  ui.finishTransition()
}

test('启动入口打开时，已登录用户直接进入主页', async () => {
  const app = JSON.parse(await readFile(new URL('../miniprogram/app.json', import.meta.url), 'utf8'))
  assert.equal(app.entryPagePath, 'pages/login/index')
  assert.ok(app.tabBar.list.some(item => item.pagePath === 'pages/index/index'))
  const ui = await loginPage({ signedIn: true })
  ui.page.onLoad()
  await ui.page.onShow()
  assert.deepEqual(ui.launches, ['/pages/index/index'])
  assert.equal(ui.page.data.loginReady, false)
})

test('未登录时第一屏为完整海报，开始登录沿用封面收回动画', async () => {
  const ui = await loginPage()
  const { page } = ui
  page.onLoad()
  await page.onShow()
  assert.equal(page.data.loginReady, true)
  assert.equal(page.data.posterActive, true)
  assert.equal(page.data.posterExpanded, true)
  assert.equal(page.data.crimsonStyle, 'ribbon-orbit')
  assert.equal(page.data.posterMotionEnabled, true)
  assert.equal(ui.timers.size, 0)

  const closing = page.closePoster()
  ui.measure(startupLayout)
  await closing
  assert.equal(page.data.posterActive, true)
  assert.equal(page.data.posterExpanded, false)
  assert.match(page.data.posterFrame, /--portrait-y:62px;--portrait-scale:/)
  assert.equal(page.data.posterBrandFrame, 'left:31px;top:151px;width:143px;')
  ui.finishTransition()
  assert.equal(page.data.posterActive, false)
  assert.equal(page.data.startupPoster, false)
})

test('登录海报展开和收回时品牌文字固定，并保留登录输入', async () => {
  const markup = await readFile(new URL('../miniprogram/pages/login/index.wxml', import.meta.url), 'utf8')
  assert.match(markup, /class="login-home" bindtap="openPoster"/)
  assert.match(markup, /style="\{\{posterTimingStyle \+ posterFrame\}\}" bindtap="openPoster"/)
  assert.match(markup, /catchtap="closePoster"[^>]*>开始登录<\/button>/)
  assert.match(markup, /开始登录<\/button>\s*<\/view>\s*<\/view>\s*<view class="cover-brand /)

  const ui = await loginPage()
  const { page } = ui
  page.onLoad()
  await page.onShow()
  await closeStartupPoster(ui)
  assert.equal(ui.hiddenHomeCount(), 1)
  assert.equal(page.data.navHeight, 92)
  assert.equal(page.data.posterTimingStyle, '--poster-duration:480ms;')
  assert.equal(page.data.crimsonStyle, 'ribbon-orbit')
  page.usernameInput({ detail: { value: 'test-user' } })
  page.passwordInput({ detail: { value: 'test-pass' } })

  const opening = page.openPoster()
  await Promise.resolve()
  await page.openPoster()
  ui.measure(bannerLayout)
  await opening
  assert.equal(page.data.posterActive, true)
  assert.equal(page.data.posterExpanded, false)
  assert.match(page.data.posterFrame, /--cover-top:100px;--cover-left:16px;/)
  assert.match(page.data.posterFrame, /--cover-right:16px;--cover-bottom:591px;/)
  assert.match(page.data.posterFrame, /--portrait-y:62px;--portrait-scale:/)
  const brand = page.data.posterBrandFrame
  assert.equal(brand, 'left:31px;top:151px;width:143px;')
  ui.finishTransition()
  assert.equal(page.data.posterExpanded, true)
  assert.equal(page.data.posterBrandFrame, brand)
  await page.submit()
  assert.equal(ui.credentials.length, 0)

  const closing = page.closePoster()
  ui.measure({ '.login-cover-slot': { ...bannerFrame, top: 105 } })
  await closing
  assert.equal(page.data.posterExpanded, false)
  assert.equal(page.data.posterActive, true)
  assert.match(page.data.posterFrame, /--cover-top:105px/)
  assert.match(page.data.posterFrame, /--portrait-y:67px;/)
  assert.equal(page.data.posterBrandFrame, brand)
  ui.finishTransition()
  assert.equal(page.data.posterActive, false)
  assert.equal(page.data.posterFrame, '')
  assert.equal(page.data.posterBrandFrame, '')
  assert.equal(page.data.username, 'test-user')
  assert.equal(page.data.password, 'test-pass')
  await page.submit()
  assert.deepEqual(ui.credentials, [['test-user', 'test-pass']])
})

test('首屏插画跟随开发者的动效开关和赤旗样式', async () => {
  for (const [crimsonStyle, miniPosterMotionEnabled] of [['trio-reveal', false], ['trio-reveal', true], ['ribbon-orbit', true]]) {
    const ui = await loginPage({ appearance: { ...publicAppearance, crimsonStyle, miniPosterMotionEnabled } })
    ui.page.onLoad()
    assert.equal(ui.page.data.posterMotionEnabled, false)
    await ui.page.onShow()
    assert.equal(ui.page.data.crimsonStyle, crimsonStyle)
    assert.equal(ui.page.data.posterMotionEnabled, miniPosterMotionEnabled)
    await closeStartupPoster(ui)
    assert.equal(ui.page.data.crimsonStyle, crimsonStyle)
    assert.equal(ui.page.data.posterMotionEnabled, miniPosterMotionEnabled)
  }
})

test('退出登录页时取消尚未开始的海报展开', async () => {
  const ui = await loginPage()
  ui.page.onLoad()
  await closeStartupPoster(ui)
  const opening = ui.page.openPoster()
  await Promise.resolve()
  ui.page.onHide()
  ui.measure(bannerLayout)
  await opening

  assert.equal(ui.page.data.posterActive, false)
  assert.equal(ui.page.data.posterExpanded, false)
  assert.equal(ui.timers.size, 0)
})
