import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

test('按需注入时，页面和嵌套组件在各自的 JSON 中声明实际引用的组件', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const app = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  assert.equal(app.lazyCodeLoading, 'requiredComponents')
  assert.deepEqual(app.usingComponents ?? {}, {})
  const components = []
  for (const entry of await readdir(new URL('components/', root), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = new URL('components/' + entry.name + '/', root)
    // DevTools can leave empty template directories named after built-in elements.
    if (!(await readdir(dir)).length) continue
    assert.equal(JSON.parse(await readFile(new URL('index.json', dir), 'utf8')).component, true)
    components.push(entry.name)
  }
  const files = [...app.pages, ...components.map(name => 'components/' + name + '/index'), 'custom-tab-bar/index']
  for (const file of files) {
    const config = JSON.parse(await readFile(new URL(file + '.json', root), 'utf8'))
    const template = await readFile(new URL(file + '.wxml', root), 'utf8')
    const used = new Set([...template.matchAll(/<([a-z][a-z0-9-]*)[\s/>]/g)].map(([, tag]) => tag))
    const expected = Object.fromEntries(components.filter(name => used.has(name))
      .map(name => [name, '/components/' + name + '/index']))
    assert.deepEqual(config.usingComponents ?? {}, expected, file)
  }
})

test('底栏使用已注册的四个页面和图标，跟随当前页面与主题', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const app = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  let current
  const wx = { getStorageSync() {}, setStorageSync() {}, setBackgroundColor() {}, setNavigationBarColor() {} }
  const skin = await loadLibrary('skin', {}, { wx, getCurrentPages: () => [current] })
  assert.equal(app.tabBar.custom, true)
  assert.equal(app.tabBar.list.length, skin.primaryTabs.length)
  const bar = { setData(changes) { Object.assign(this, changes) } }
  for (const [index, target] of app.tabBar.list.entries()) {
    const tab = skin.primaryTabs[index]
    assert.equal(target.pagePath, tab.route)
    assert.equal(target.text, tab.label)
    assert.equal(target.iconPath, 'assets/tab-' + tab.icon + '.png')
    assert.equal(target.selectedIconPath, 'assets/tab-' + tab.icon + '-active.png')
    current = { route: tab.route, getTabBar: () => bar }
    skin.applyNativeSkin()
    assert.equal(bar.route, target.pagePath)
  }
  const daytime = bar.variables
  skin.selectSkin('dawn-formation')
  skin.selectMode('dark')
  skin.applyNativeSkin()
  assert.notEqual(bar.variables, daytime)
  assert.equal(bar.variables, skin.skinStyle())
})

test('从下一场安排定位到对应周和日期，跨周进入时清除旧筛选', async () => {
  const format = await loadLibrary('format')
  const wx = { switchTab: ({ url }) => assert.equal(url, '/pages/training/index') }
  const schedule = await loadLibrary('schedule', { format }, { wx })
  const api = {
    requireUser: async () => ({ role: 'member', capabilities: [] }),
    api: async () => ({ sessions: [{ id: 'one', sessionDate: '2027-01-03', name: '周末训练', sessionType: 'TRAINING' }] }),
  }
  const page = await loadPage('training', { api, format, schedule, ui: { messageOf: error => error.message } })
  page.setData({ kind: 'TASK', mine: true })
  schedule.openScheduleDay('2027-01-03')
  await page.onShow()
  assert.equal(page.data.from, '2026-12-28')
  assert.equal(page.data.selectedDay, '2027-01-03')
  assert.equal(page.data.agenda[0].sessions[0].id, 'one')
  assert.equal(schedule.takeScheduleDay(), '')
})

test('原生 navigator 的查询参数使用微信可识别的分隔符，静态目标已注册', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const config = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  for (const page of config.pages) {
    const wxml = await readFile(new URL(page + '.wxml', root), 'utf8')
    for (const [, url] of wxml.matchAll(/\burl="([^"]+)"/g)) {
      assert.ok(!url.includes('&amp;'), page + ' ' + url)
      if (url.startsWith('/')) assert.ok(config.pages.includes(url.slice(1).split('?')[0]), page + ' ' + url)
    }
  }
})

test('考勤消息按账号跳转到计分或个人考勤', async () => {
  let role = 'admin'
  const page = await loadPage('inbox', {
    api: {
      requireUser: async () => ({ role }),
      api: async () => ({ items: [{ type: 'ATTENDANCE', link: '/scoring' }] }),
    },
    format: { dateTimeLabel: () => '' }, ui: { routeParam: () => '' },
  })
  await page.onShow()
  assert.equal(page.data.visible[0].url, '/pages/scoring/index')
  role = 'member'
  await page.onShow()
  assert.equal(page.data.visible[0].url, '/pages/scoring/index?tab=attendance')
})

test('预备役通过旧计分链接只加载本人考勤，分队消息直达分队栏目', async () => {
  const scope = await loadLibrary('management-access')
  const format = await loadLibrary('format')
  const scoring = await loadLibrary('scoring', { 'management-access': scope })
  const api = {
    requireUser: async () => ({ role: 'member', memberType: 'reserve_second', capabilities: ['score.workspace.read'] }),
    api: async path => {
      assert.equal(path, '/inbox')
      return { items: [{ type: 'SQUAD', link: '/squads' }] }
    },
  }
  const ui = { routeParam: () => '', messageOf: error => error.message }
  const page = await loadPage('scoring', { api, 'management-access': scope, scoring, format, ui })
  await page.onLoad({ tab: 'assignment' })
  assert.equal(page.data.error, '')
  assert.equal(page.data.tab, 'attendance')
  assert.equal(page.data.tabs.length, 1)
  const inbox = await loadPage('inbox', { api, format, ui })
  await inbox.onShow()
  assert.equal(inbox.data.visible[0].url, '/pages/team-management/index?tab=squads')
})

test('按场次类型加载考勤和档案，旧服务混合返回的任务及已封账训练不混入当前训练', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const ui = { routeParam: () => '', messageOf: error => error.message }
  const requests = []
  const api = {
    requireUser: async () => ({ role: 'member', capabilities: ['attendance.records.manage.squad'] }),
    api: async path => {
      requests.push(path)
      const base = { sessionDate: '2026-12-12', name: '日常训练', status: 'OPEN' }
      return [
        { ...base, id: 'a', sessionType: 'TRAINING', targetMemberCategory: 'RESERVE', automaticCloseAt: '2026-12-15T16:00:00Z' },
        { ...base, id: 'b', sessionType: 'TASK' },
        { ...base, id: 'c', sessionType: 'TRAINING', finalizedAt: '2026-12-15T16:00:00Z' },
      ]
    },
  }
  const page = await loadPage('attendance-manage', { api, format, schedule, ui })
  page.onLoad({})
  await page.onShow()
  assert.equal(page.data.visible.length, 1)
  assert.equal(page.data.visible[0].audience, '预备役')
  assert.equal(page.data.visible[0].automaticCloseLabel, '2026年12月16日 00:00')
  await page.chooseKind({ currentTarget: { dataset: { kind: 'TASK' } } })
  assert.equal(page.data.visible[0].id, 'b')
  await page.chooseSource({ currentTarget: { dataset: { source: 'history' } } })
  assert.deepEqual(requests, ['/attendance/sessions?sessionType=TRAINING', '/attendance/sessions?sessionType=TASK',
    '/attendance/sessions/history?sessionType=TASK'])
})
