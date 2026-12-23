import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadLibrary, loadPage } from './page-fixture.mjs'

test('日夜模式响应系统切换，可按设备时间或配置的日出日落切换', async () => {
  const storage = new Map()
  const wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value) }
  const skin = await loadLibrary('skin', {}, { wx })
  skin.selectMode('system')
  skin.systemThemeChanged('dark')
  assert.equal(skin.isDark(), true)
  skin.systemThemeChanged('light')
  assert.equal(skin.isDark(), false)
  const point = { latitude: 40, longitude: 0 }
  for (const [hour, minute, dark] of [[5, 59, true], [6, 0, false], [17, 59, false], [18, 0, true]]) {
    assert.equal(skin.campusIsDark(new Date(2026, 5, 21, hour, minute).getTime(), null), dark)
  }
  assert.equal(skin.campusIsDark(Date.parse('2026-06-21T04:00:00Z'), point), true)
  assert.equal(skin.campusIsDark(Date.parse('2026-06-21T06:00:00Z'), point), false)
  assert.equal(skin.campusIsDark(Date.parse('2026-06-21T18:00:00Z'), point), false)
  assert.equal(skin.campusIsDark(Date.parse('2026-12-21T18:00:00Z'), point), true)
  assert.equal((await loadLibrary('skin', {}, { wx })).currentMode(), 'system')
})

test('小程序独立保存日夜和皮肤，账号刷新、重新登录及重启不会套用网页偏好', async () => {
  const requests = []
  const storage = new Map([['flag-wechat-access-token', 'fixture'], ['flag-wechat-color-mode', 'auto'],
    ['flag-wechat-skin', 'dawn-formation']])
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request: request => requests.push(request),
    reLaunch: options => options.complete(),
  }
  const globals = { wx, getCurrentPages: () => [] }
  const skin = await loadLibrary('skin', {}, { wx })
  const api = await loadLibrary('api', { config: { apiBase: () => 'https://team.example.org/mini/api' }, skin }, globals)
  const page = await loadPage('account', {
    api, skin, format: await loadLibrary('format'), ui: await loadLibrary('ui', { skin }, globals),
    'management-access': await loadLibrary('management-access'),
  }, globals)
  const webUser = { id: 'one', role: 'member', capabilities: [], uiColorMode: 'light', uiTheme: 'crimson-documentary' }
  const first = page.onShow()
  requests[0].success({ statusCode: 200, data: { user: webUser } })
  await first
  assert.equal(page.data.error, '')
  assert.equal(page.data.mode, 'auto')
  assert.equal(page.data.skin, 'dawn-formation')
  const refresh = page.load()
  page.chooseMode({ currentTarget: { dataset: { mode: 'dark' } } })
  assert.equal(page.data.skin, 'dawn-formation')
  page.chooseSkin({ detail: { value: 'crimson-documentary' } })
  assert.equal(page.data.mode, 'dark')
  assert.equal(page.data.skin, 'crimson-documentary')
  assert.equal(requests.length, 2)
  const changedWebUser = { ...webUser, uiTheme: 'dawn-formation' }
  requests[1].success({ statusCode: 200, data: { user: changedWebUser } })
  await refresh
  api.logout()
  const login = api.login('demo', 'test-password')
  requests[2].success({ statusCode: 200, data: { accessToken: 'new-fixture' } })
  await login
  const reloaded = page.onShow()
  requests[3].success({ statusCode: 200, data: { user: changedWebUser } })
  await reloaded
  assert.deepEqual(requests.map(r => [r.method, r.url.split('/api/')[1]]), [
    ['GET', 'auth/me'], ['GET', 'auth/me'], ['POST', 'auth/login'], ['GET', 'auth/me'],
  ])
  assert.equal(page.data.mode, 'dark')
  assert.equal(page.data.skin, 'crimson-documentary')
  const restarted = await loadLibrary('skin', {}, { wx })
  assert.equal(restarted.currentMode(), 'dark')
  assert.equal(restarted.currentSkin(), 'crimson-documentary')
})

test('本地存储不可用时仍能切换外观，无效选择不会替换当前模式', async () => {
  const wx = { getStorageSync() { throw Error('unavailable') }, setStorageSync() { throw Error('unavailable') } }
  const skin = await loadLibrary('skin', {}, { wx })
  assert.equal(skin.selectMode('dark'), true)
  assert.equal(skin.selectSkin('dawn-formation'), true)
  assert.equal(skin.selectMode('unsupported'), false)
  assert.equal(skin.currentMode(), 'dark')
  assert.equal(skin.currentSkin(), 'dawn-formation')
})

test('皮肤选择会更新页面观察者，重新启动后恢复已保存的皮肤', async () => {
  const file = new URL('../miniprogram/lib/skin.ts', import.meta.url)
  const { outputText } = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const storage = new Map([['flag-wechat-skin', 'unsupported']])
  const native = {}
  const makeApp = () => {
    const context = {
      exports: {},
      getCurrentPages: () => [{ route: 'pages/account/index' }],
      wx: {
        getStorageSync: key => storage.get(key),
        setStorageSync: (key, value) => storage.set(key, value),
        setNavigationBarColor: options => { native.nav = options.backgroundColor },
        setBackgroundColor: options => { native.page = options.backgroundColor },
        setTabBarStyle: options => { native.tab = options.backgroundColor },
      },
    }
    runInNewContext(outputText, context)
    return context.exports
  }

  const skin = makeApp()
  assert.equal(skin.currentSkin(), 'crimson-documentary')
  let refreshed = 0
  const unsubscribe = skin.subscribeSkin(() => { refreshed += 1 })
  assert.equal(skin.selectSkin('dawn-formation'), true)
  assert.equal(skin.selectSkin('dawn-formation'), false)
  assert.equal(skin.selectSkin('unsupported'), false)
  assert.equal(refreshed, 1)
  assert.ok(skin.skinStyle().includes('--flag-hero:#102d46'))
  skin.applyNativeSkin()
  assert.equal(native.nav, '#f3f4f2')
  assert.equal(native.page, '#f3f4f2')
  assert.equal(native.tab, '#f9fcfd')
  assert.equal(makeApp().currentSkin(), 'dawn-formation')
  unsubscribe()
  assert.equal(skin.selectSkin('crimson-documentary'), true)
  assert.equal(refreshed, 1)
})

test('两套皮肤的四张本地旗帜插画均使用强制打包的 JPEG 格式', async () => {
  const root = new URL('../', import.meta.url)
  const cfg = JSON.parse(await readFile(new URL('project.config.json', root), 'utf8'))
  assert.ok(cfg.packOptions.include.some(entry => entry.type === 'suffix' && entry.value === '.jpg'))

  for (const [page, art] of [
    ['miniprogram/pages/login/index.wxml', 'cover'],
    ['miniprogram/pages/index/index.wxml', 'hero'],
  ]) {
    const markup = await readFile(new URL(page, root), 'utf8')
    assert.ok(!markup.includes('.webp'))
    for (const skin of ['crimson', 'formation']) {
      const name = skin + '-' + art + '.jpg'
      assert.ok(markup.includes('/assets/' + name))
      const data = await readFile(new URL('miniprogram/assets/' + name, root))
      assert.equal(data.readUInt16BE(0), 0xffd8)
      assert.equal(data.readUInt16BE(data.length - 2), 0xffd9)
    }
  }

})

test('代码包内的图片和音频资源合计小于 200 KiB', async () => {
  const root = fileURLToPath(new URL('../miniprogram/', import.meta.url))
  // Match the media extensions counted by the DevTools code quality check.
  const media = /\.(?:jpg|jpeg|png|svg|webp|gif|flac|m4a|ogg|ape|amr|wma|wav|mp3|mp4|aac|aiff|caf)$/i
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const sizes = await Promise.all(entries.filter(entry => entry.isFile() && media.test(extname(entry.name)))
    .map(entry => stat(join(entry.parentPath, entry.name))))
  const bytes = sizes.reduce((sum, item) => sum + item.size, 0)
  assert.ok(bytes < 200 * 1024, '小程序本地素材合计 ' + (bytes / 1024).toFixed(1) + ' KiB')
})

test('全站赤旗登录替代图案是随包读取的透明 PNG', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const markup = await readFile(new URL('pages/login/index.wxml', root), 'utf8')
  assert.ok(markup.includes('/assets/login-appearance/foreground.png'))
  const data = await readFile(new URL('assets/login-appearance/foreground.png', root))
  assert.equal(data.subarray(1, 4).toString(), 'PNG')
  assert.equal(data[25], 3, 'expected indexed PNG')
  let transparent = false
  for (let offset = 8; offset + 12 <= data.length;) {
    const length = data.readUInt32BE(offset)
    if (data.toString('ascii', offset + 4, offset + 8) === 'tRNS') {
      transparent = data.subarray(offset + 8, offset + 8 + length).includes(0)
      break
    }
    offset += length + 12
  }
  assert.ok(transparent, 'expected a palette entry with a transparent background')
})
