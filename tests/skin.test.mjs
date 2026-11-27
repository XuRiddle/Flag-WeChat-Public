import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadPage } from './page-fixture.mjs'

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

test('导航和工作台快捷入口使用可随小程序打包的本地图标', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const cfg = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  const home = await loadPage('index', { skin: { currentSkin: () => 'crimson-documentary' } })
  const icons = new Set(cfg.tabBar.list.flatMap(tab => [tab.iconPath, tab.selectedIconPath]))
  for (const shortcut of home.data.shortcuts) icons.add(`assets/tab-${shortcut.icon}-active.png`)
  for (const path of icons) {
    const data = await readFile(new URL(path, root))
    assert.equal(data.readUInt32BE(0), 0x89504e47, path)
  }

  const folder = new URL('assets/', root)
  const entries = await readdir(folder, { withFileTypes: true })
  const sizes = await Promise.all(entries.filter(entry => entry.isFile()).map(entry => stat(new URL(entry.name, folder))))
  assert.ok(sizes.reduce((count, item) => count + item.size, 0) < 200000)
})
