import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const tap = dataset => ({ currentTarget: { dataset } })
const ui = { messageOf: error => error.message, feedback() {}, confirmAction: async () => true }
const currentHoliday = {
  revision: 3, headerEnabled: false, footerEnabled: false, overlayEnabled: false,
  snowmenEnabled: false, lightsEnabled: true, trimScale: 100, density: 45, speed: 70,
}

test('开发者的装饰草稿在版本冲突后只覆盖本人改过的字段', async () => {
  class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }
  let stored = currentHoliday
  const patches = []
  const api = {
    ApiError, requireUser: async () => ({ systemAccessLevel: 'DEVELOPER' }),
    async api(path, options) {
      assert.equal(path, '/developer/christmas-decor')
      if (!options) return stored
      patches.push(options.data)
      if (options.data.expectedRevision !== stored.revision) throw new ApiError('已更新', 409)
      const { expectedRevision, ...saved } = options.data
      return stored = { ...saved, revision: expectedRevision + 1 }
    },
  }
  const decor = await loadLibrary('christmas-decor', { api })
  const page = await loadPage('appearance', {
    api, ui, 'christmas-decor': decor,
    'seasonal-effects': await loadLibrary('seasonal-effects'),
    'login-appearance': await loadLibrary('login-appearance'),
  }, { wx: { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} } })
  await page.onLoad({ section: 'christmas' })
  page.toggle({ ...tap({ key: 'snowmenEnabled' }), detail: { value: true } })
  assert.equal(decor.currentChristmasDecor().snowmenEnabled, false)
  stored = { ...stored, revision: 4, footerEnabled: true }
  await page.save()
  assert.equal(page.data.conflict, true)
  await page.reloadConflict()
  assert.equal(page.data.draft.revision, 4)
  assert.equal(page.data.draft.snowmenEnabled, true)
  assert.equal(page.data.draft.footerEnabled, true)
  await page.save()
  assert.equal(page.data.dirty, false)
  assert.equal(patches[1].expectedRevision, 4)
  assert.equal(decor.currentChristmasDecor().snowmenEnabled, true)
  const old = { ...currentHoliday }
  delete old.snowmenEnabled
  assert.equal('snowmenEnabled' in decor.parseChristmasDecor(old), false)
})

test('开发者仅在后端支持时编辑首屏海报动效，并通过原外观设置保存', async () => {
  let stored = { revision: 1, crimsonStyle: 'trio-reveal', dawnStyle: 'group-static' }
  const writes = []
  const api = {
    requireUser: async () => ({ systemAccessLevel: 'DEVELOPER' }),
    async api(path, options) {
      assert.equal(path, '/developer/login-appearance')
      if (!options) return stored
      assert.equal(options.method, 'PATCH')
      const { expectedRevision, ...saved } = options.data
      writes.push({ ...options.data })
      return stored = { ...saved, revision: expectedRevision + 1 }
    },
  }
  const page = await loadPage('appearance', {
    api, ui, 'christmas-decor': await loadLibrary('christmas-decor', { api }),
    'seasonal-effects': await loadLibrary('seasonal-effects'),
    'login-appearance': await loadLibrary('login-appearance'),
  }, { wx: { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} } })
  const turnOff = { ...tap({ key: 'miniPosterMotionEnabled' }), detail: { value: false } }
  await page.onLoad({ section: 'login' })
  page.toggle(turnOff)
  assert.equal(page.data.dirty, false)
  assert.equal(Object.hasOwn(page.data.draft, 'miniPosterMotionEnabled'), false)

  stored = { ...stored, revision: 2, miniPosterMotionEnabled: true }
  await page.load()
  page.toggle(turnOff)
  await page.save()
  assert.deepEqual(writes, [{ expectedRevision: 2, crimsonStyle: 'trio-reveal', dawnStyle: 'group-static', miniPosterMotionEnabled: false }])
  assert.equal(page.data.draft.miniPosterMotionEnabled, false)
})

test('逐场表支持任务与训练、按月筛选及汇总回退，状态以服务端返回为准', async () => {
  const scope = await loadLibrary('management-access')
  const scoring = await loadLibrary('scoring', { 'management-access': scope })
  const format = await loadLibrary('format')
  const member = { id: 'member', displayName: '测试队员', username: 'member', memberType: 'formal', orgUnit: null,
    taskCandidate: true, training: {}, task: {} }
  const semester = { id: 'semester', name: '测试学期', isActive: true }
  const sessions = [
    { id: 'task2', name: '未来任务', date: '2026-12-12', time: '14:00', category: 'LARGE', kind: 'TASK', attendance: { member: 'PENDING' } },
    { id: 'task1', name: '已完成任务', date: '2026-11-12', time: null, category: 'SMALL', kind: 'TASK', attendance: { member: 'ASSIGNED' } },
    { id: 'train1', name: '工作日训练', date: '2026-11-11', time: '20:00', category: 'WEEKDAY', kind: 'TRAINING', attendance: { member: 'EARLY_LEAVE' } },
  ]
  let oldBackend = false
  const page = await loadPage('scoring', {
    api: {
      requireUser: async () => ({ role: 'admin', capabilities: [] }),
      async api() { return { semesters: [semester], semesterId: semester.id, members: [member], ...(oldBackend ? {} : { sessions }) } },
    },
    scoring, format, ui, 'management-access': scope,
  })
  await page.onLoad({ tab: 'assignment' })
  assert.equal(page.data.sessionCount, 2)
  assert.equal(page.data.matrix[0].cells.map(cell => cell.label).join(','), '待出,未登记')
  page.chooseMonth({ detail: { value: 2 } })
  assert.equal(page.data.sessionCount, 1)
  assert.equal(page.data.columns[0].id, 'task1')
  page.chooseAssignmentMode(tap({ value: 'TRAINING' }))
  assert.equal(page.data.matrix[0].cells[0].label, '早退')
  page.chooseAssignmentMode(tap({ value: 'SUMMARY' }))
  assert.equal(page.data.assignmentRows[0].displayName, member.displayName)
  oldBackend = true
  await page.load()
  assert.equal(page.data.supportsMatrix, false)
  assert.equal(page.data.assignmentRows.length, 1)
})

test('切换系统设置栏目保留训练草稿，重读时采用其他管理员更新过的字段', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const settings = await loadLibrary('system-settings', { format, 'member-admin': { colleges: [] }, schedule, publication })
  const data = {
    semester: { id: 'term', name: '测试学期', status: 'ACTIVE' }, version: 'v1',
    defaults: { smallTime: '21:15', largeTime: '18:30', location: '操场', weekdays: [3], enabledPeriods: ['WEEKDAY'],
      specialLeavePenalty: { reserve: 0, other: 0 } },
    penalties: { WEEKDAY_LEAVE: { reserve: 4, other: 3 }, WEEKEND_LEAVE: { reserve: 6, other: 3 } },
  }
  const page = await loadPage('system-settings', {
    api: { requireUser: async () => ({ role: 'admin', capabilities: [] }), async api(path) {
      if (path === '/semesters') return []
      assert.equal(path, '/scoring/training-config')
      return data
    } },
    format, 'system-settings': settings, ui,
  }, { wx: { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} } })
  await page.onLoad({ tab: 'training' })
  page.editPolicy({ ...tap({ key: 'defaults.location' }), detail: { value: '新操场' } })
  assert.equal(page.data.dirty, true)
  await page.chooseTab(tap({ id: 'archives' }))
  data.version = 'v2'
  data.defaults.largeTime = '19:00'
  await page.chooseTab(tap({ id: 'training' }))
  const payload = settings.policyPayload(page.data.form)
  assert.equal(payload.defaults.location, '新操场')
  assert.equal(payload.defaults.largeTime, '19:00')
  assert.equal(payload.expectedVersion, 'v2')
  assert.equal(payload.defaults.weekdays.join(), '3')
})

test('公开版默认只连接本机，体验版和正式版需要配置各自的 HTTPS 网关', async () => {
  let envVersion = 'develop'
  const config = await loadLibrary('../config', {}, {
    wx: { getAccountInfoSync: () => ({ miniProgram: { envVersion } }) },
  })
  assert.equal(config.apiBase(), 'http://127.0.0.1:3001/api')
  for (const version of ['trial', 'release']) {
    envVersion = version
    assert.throws(() => config.apiBase(), /还未配置/)
    config.endpoints[version] = 'https://team.example.org/mini/api/'
    assert.equal(config.apiBase(), 'https://team.example.org/mini/api')
  }
})

test('HTTPS 文件下载保留认证，会话失效时清理临时文件并回到登录页', async () => {
  const endpoint = 'https://team.example.org/mini/api'
  const calls = []
  const cleared = []
  const visits = []
  let statusCode = 200
  const api = await loadLibrary('api', { config: { apiBase: () => endpoint } }, {
    getCurrentPages: () => [],
    wx: {
      getStorageSync: () => 'fixture-token',
      removeStorageSync() {},
      reLaunch({ url, complete }) { visits.push(url); complete() },
      getFileSystemManager: () => ({ unlink: ({ filePath }) => cleared.push(filePath) }),
      downloadFile(options) {
        calls.push(options)
        options.success({ statusCode, tempFilePath: 'wxfile://fixture' })
      },
    },
  })
  const path = await api.downloadApiFile('/reports/backup.json', 60000)
  assert.equal(path, 'wxfile://fixture')
  assert.equal(calls[0].url, endpoint + '/reports/backup.json')
  assert.equal(calls[0].header.Authorization, 'Bearer fixture-token')
  assert.equal(calls[0].timeout, 60000)
  statusCode = 401
  await assert.rejects(api.downloadApiFile('/reports/backup.json'), { status: 401 })
  assert.deepEqual(cleared, ['wxfile://fixture'])
  assert.deepEqual(visits, ['/pages/login/index'])
})
