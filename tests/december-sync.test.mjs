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
    'management-access': await loadLibrary('management-access'),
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
    'management-access': await loadLibrary('management-access'),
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
  assert.equal(page.data.memberCategories[page.data.category].value, 'formal')
  assert.equal(page.data.sessionCount, 2)
  assert.equal(page.data.matrix[0].cells.map(cell => cell.label).join(','), '待出,未登记')
  page.chooseMonth({ detail: { value: 2 } })
  assert.equal(page.data.sessionCount, 1)
  assert.equal(page.data.columns[0].id, 'task1')
  page.chooseAssignmentMode(tap({ value: 'TRAINING' }))
  assert.equal(page.data.category, 0)
  assert.equal(page.data.matrix[0].cells[0].label, '早退')
  page.chooseCategory(tap({ index: 1 }))
  page.chooseAssignmentMode(tap({ value: 'TASK' }))
  assert.equal(page.data.memberCategories[page.data.category].value, 'formal')
  page.chooseAssignmentMode(tap({ value: 'TRAINING' }))
  assert.equal(page.data.category, 1)
  page.chooseAssignmentMode(tap({ value: 'SUMMARY' }))
  assert.equal(page.data.category, 0)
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
      assert.equal(path, '/scoring/config')
      return { semester: data.semester, version: data.version, config: {
        trainingDefaults: data.defaults, penalties: data.penalties, manualScores: { COLLEGE_SUPPORT: { reserve: 6, other: 6 } },
      } }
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
  assert.equal(payload.config.trainingDefaults.location, '新操场')
  assert.equal(payload.config.trainingDefaults.largeTime, '19:00')
  assert.deepEqual(Object.keys(payload.config.trainingDefaults).sort(), Object.keys(data.defaults).sort())
  assert.equal('independent.RESERVE' in page.data.form.values, false)
  assert.equal(payload.config.manualScores.COLLEGE_SUPPORT.other, 6)
  assert.equal(payload.expectedVersion, 'v2')
  assert.equal(payload.config.trainingDefaults.weekdays.join(), '3')
})

test('学期复核与网页版共用未结场次，返回后刷新且结算前不可启用下一学期', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const settings = await loadLibrary('system-settings', { format, 'member-admin': { colleges: [] }, schedule, publication })
  const term = { id: 'active', isActive: true, status: 'REVIEW', baseHours: 25, openSessionCount: 1,
    suggestion: { name: '春季测试学期', startsOn: '2027-02-20', endsOn: '2027-07-15', baseHours: 25 },
    openTaskCount: 1, firstOpenTaskId: 'task', startsOn: '2026-09-01', endsOn: '2027-01-31' }
  let writes = 0
  const page = await loadPage('system-settings', {
    api: { requireUser: async () => ({ role: 'admin', capabilities: ['attendance.manage'] }),
      async api(path, options) {
        if (options) writes++
        return [term, { ...term, isActive: false, id: 'future', status: 'DRAFT' }]
      } },
    format, 'system-settings': settings, ui: { ...ui, routeParam: value => value },
  }, { wx: { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} } })
  await page.onLoad({ tab: 'archives' })
  assert.equal(page.data.canActivate, false)
  assert.equal(page.data.archives[0].hasPending, true)
  assert.equal(page.data.archives[0].firstOpenTaskId, 'task')
  assert.equal(page.data.canManageSessions, true)
  await page.changeSemester(tap({ id: 'active', action: 'close' }))
  await page.changeSemester(tap({ id: 'future', action: 'activate' }))
  assert.equal(writes, 0)
  page.leavingForReview()
  Object.assign(term, { openSessionCount: 0, openTaskCount: 0, firstOpenTaskId: null, status: 'CLOSED' })
  await page.onShow()
  assert.equal(page.data.archives[0].hasPending, false)
  assert.equal(page.data.canActivate, true)
  await page.toggleCreate()
  assert.equal(page.data.semesterDraft.baseHours, '25')
  assert.equal(page.data.semesterDraft.startsOn, '2027-02-20')
  assert.equal(page.data.earliestStart, '2027-02-01')
  page.editSemester({ ...tap({ key: 'startsOn' }), detail: { value: '2027-01-31' } })
  await page.createSemester()
  assert.match(page.data.actionError, /最早/)
  assert.equal(writes, 0)
})

test('训练发布按身份采用对应默认安排，并把范围传给单场、批量和小组预览', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const groupId = 'ac4925f2-ef89-490d-af5e-85ee84a1e225'
  const defaults = { smallTime: '21:15', largeTime: '18:30', location: '操场', weekdays: [3],
    enabledPeriods: ['WEEKDAY', 'WEEKEND', 'SPECIAL'],
    byMemberCategory: { RESERVE: { smallTime: '19:20', largeTime: '17:30', location: '预备役训练场', weekdays: [5] } } }
  const data = {
    semester: { id: 'term', name: '测试学期', startsOn: '2026-09-01', endsOn: '2027-01-31' },
    defaults, squadrons: [], groups: [{ id: groupId, name: '备赛一组' }],
  }
  const writes = []
  const api = { requireUser: async () => ({ role: 'admin', capabilities: ['attendance.manage'] }), api: async (path, options) => {
    if (path === '/attendance/scheduling-context') return data
    writes.push({ path, data: options.data })
    return { items: [], policyVersion: 'v1', createCount: 1, skippedCount: 0 }
  } }
  const modules = { api, format, schedule, publication, ui: { ...ui, routeParam: value => value } }
  const wx = { setNavigationBarTitle() {}, pageScrollTo() {} }
  const pick = (dataset, value) => ({ ...tap(dataset), detail: { value } })
  const page = await loadPage('publish', modules, { wx })
  await page.onLoad({ date: '2026-12-16' })
  assert.equal(Object.hasOwn(page.buildBody(), 'targetMemberCategory'), false)
  page.changeMemberCategory(tap({ category: 'RESERVE' }))
  assert.equal(page.data.form.location, '预备役训练场')
  assert.equal(page.data.form.scheduledTime, '19:20')
  await page.preview()
  assert.equal(writes[0].path, '/attendance/sessions/preview')
  assert.equal(writes[0].data.targetMemberCategory, 'RESERVE')
  page.toggleMode(tap({ mode: 'batch' }))
  page.changeDate(pick({ field: 'startDate' }, '2026-12-12'))
  page.changeDate(pick({ field: 'endDate' }, '2026-12-19'))
  await page.preview()
  assert.equal(writes[1].path, '/attendance/sessions/batch-preview')
  assert.equal(writes[1].data.targetMemberCategory, 'RESERVE')
  assert.equal(writes[1].data.weekdays.join(), '5')
  assert.equal(writes[1].data.weekdayPlans[0].scheduledTime, '19:20')
  page.changeMemberCategory(tap({ category: 'FORMAL' }))
  assert.equal(page.data.form.location, '操场')
  assert.equal(page.data.hasPreview, false)
  assert.equal(page.buildBody().targetMemberCategory, 'FORMAL')

  defaults.largeWeekdays = [3]
  Object.assign(defaults.byMemberCategory.RESERVE, { largeWeekdays: [], smallDurationMinutes: 45 })
  const planned = await loadPage('publish', modules, { wx })
  await planned.onLoad({ date: '2026-12-16' })
  assert.equal(planned.data.form.period, 'WEEKEND')
  assert.equal(planned.data.form.endTime, '21:30')
  planned.changeMemberCategory(tap({ category: 'RESERVE' }))
  assert.equal(planned.data.form.period, 'WEEKDAY')
  assert.equal(planned.data.form.endTime, '20:05')
  assert.equal(planned.data.planRows.find(row => row.weekday === 5).endTime, '20:05')
  planned.changeDate(pick({ field: 'date' }, '2026-12-20'))
  assert.equal(planned.data.form.period, 'WEEKDAY')
  planned.changeTime(pick({ field: 'endTime' }, '20:10'))
  planned.changeTime(pick({ field: 'scheduledTime' }, '19:18'))
  assert.equal(planned.data.form.endTime, '20:10')
  assert.equal(publication.suggestedEndTime('22:01', 'WEEKEND', defaults), '')

  const group = await loadPage('publish', modules, { wx })
  await group.onLoad({ date: '2026-12-16', groupId })
  assert.equal(group.data.form.period, 'SPECIAL')
  group.changeTime(pick({ field: 'scheduledTime' }, '20:00'))
  group.changeMemberCategory(tap({ category: 'RESERVE' }))
  assert.equal(group.buildBody().targetGroupId, groupId)
  assert.equal(group.buildBody().targetMemberCategory, 'RESERVE')
  assert.equal(group.buildBody().scheduledTime, '20:00')
  await group.onLoad({ groupId: 'dc4925f2-ef89-490d-af5e-85ee84a1e226' })
  assert.equal(group.data.ready, false)
  assert.match(group.data.error, /备赛小组已不可用/)
})

test('训练设置能撤下独立安排并沿用旧服务共享配置，特殊奖励可设置和清空', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const settings = await loadLibrary('system-settings', { format, 'member-admin': { colleges: [] }, schedule, publication })
  const semester = { id: 'term', name: '测试学期', status: 'ACTIVE' }
  const defaults = { smallTime: '21:15', largeTime: '18:30', location: '操场', weekdays: [3], enabledPeriods: ['WEEKDAY'],
    specialLeavePenalty: { reserve: 0, other: 0 } }
  const penalties = Object.fromEntries(['WEEKDAY_LEAVE', 'WEEKEND_LEAVE', 'EXPLAINED_LATE', 'UNEXCUSED_LATE',
    'ABSENT', 'EARLY_LEAVE', 'TASK_LATE', 'TASK_MISSED_DUE_TO_LATE', 'SICK_LEAVE'].map(key => [key, { reserve: 0, other: 0 }]))
  const data = { semester, version: 'v1', defaults, penalties }
  Object.assign(data.defaults, { smallDurationMinutes: 60, largeDurationMinutes: 180 })
  let training = settings.trainingForm(data)
  assert.equal(Object.hasOwn(settings.policyPayload(training).defaults, 'byMemberCategory'), false)
  training.values['independent.RESERVE'] = true
  training.values['weekday.RESERVE.5'] = true
  training.values['defaults.byMemberCategory.RESERVE.smallTime'] = '19:30'
  assert.equal(settings.policyPayload(training).defaults.byMemberCategory.RESERVE.smallTime, '19:30')
  assert.equal(settings.policyPayload(training).defaults.byMemberCategory.RESERVE.weekdays.join(), '3,5')
  const persisted = settings.policyPayload(training).defaults
  training = settings.trainingForm({ ...data, defaults: persisted, version: 'v2' })
  training.values['independent.RESERVE'] = false
  assert.deepEqual(Object.keys(settings.policyPayload(training).defaults.byMemberCategory), [])
  const config = {
    baseScore: 100, fullHours: 20, decimals: 2, capAtFullHours: true,
    coefficients: { reserve_first: 1, reserve_second: 1, formal: 1, retained: 1, retired: 1 },
    fixedHours: { retained: false, retired: false }, taskRewards: { LARGE: 10, SMALL: 5 }, penalties,
    colleges: {}, trainingDefaults: persisted, specialTrainingReward: null,
  }
  const volunteer = settings.volunteerForm({ semester, version: 'v2', config })
  volunteer.values['config.specialTrainingReward'] = '2.75'
  const payload = settings.policyPayload(volunteer)
  assert.equal(payload.config.specialTrainingReward, 2.75)
  assert.equal(payload.config.trainingDefaults.byMemberCategory.RESERVE.smallTime, '19:30')
  volunteer.values['config.specialTrainingReward'] = ''
  assert.equal(settings.policyPayload(volunteer).config.specialTrainingReward, null)
  config.penalties.ABSENT = { reserve: 4, other: -3 }
  config.normalTrainingScores = { WEEKDAY: 1, WEEKEND: 2 }
  const inherited = settings.volunteerForm({ semester, version: 'v2', config })
  assert.equal(Object.hasOwn(settings.policyPayload(inherited).config, 'taskExceptions'), false)
  inherited.values['config.taskRewards.SMALL'] = '8'
  assert.equal(settings.policyPayload(inherited).config.taskExceptions.SMALL, -5)
  config.taskExceptions = { LARGE: -1, SMALL: 0 }
  const scored = settings.volunteerForm({ semester, version: 'v3', config })
  assert.equal(scored.values['config.penalties.ABSENT.reserve'], '-4')
  assert.equal(scored.values['config.penalties.ABSENT.other'], '3')
  scored.values['config.taskExceptions.LARGE'] = '-4'
  scored.values['config.penalties.ABSENT.reserve'] = '+2.5'
  scored.values['config.normalTrainingScores.WEEKEND'] = '-2'
  const changed = settings.policyPayload(scored).config
  assert.equal(changed.taskExceptions.LARGE, -4)
  assert.equal(changed.penalties.ABSENT.reserve, -2.5)
  assert.equal(changed.normalTrainingScores.WEEKEND, -2)
  scored.values['config.penalties.ABSENT.reserve'] = '--1'
  assert.throws(() => settings.policyPayload(scored), /分值/)

  const editable = settings.trainingForm({ semester, version: 'v3', config })
  editable.values['defaults.specialLeavePenalty.other'] = '1.5'
  editable.values['weekday.RESERVE.5.large'] = true
  editable.values['defaults.byMemberCategory.RESERVE.largeDurationMinutes'] = '165'
  const revised = settings.policyPayload(editable).config
  assert.equal(revised.trainingDefaults.specialLeavePenalty.other, -1.5)
  assert.equal(revised.trainingDefaults.byMemberCategory.RESERVE.largeWeekdays.join(), '5')
  assert.equal(revised.trainingDefaults.byMemberCategory.RESERVE.largeDurationMinutes, 165)
  assert.equal(revised.trainingDefaults.largeDurationMinutes, 180)
  editable.values['defaults.byMemberCategory.RESERVE.largeDurationMinutes'] = '330'
  assert.throws(() => settings.policyPayload(editable), /当天/)
})

test('自动考勤时限确认 0 小时，并发更新后保留本次修改和其他管理员的字段', async () => {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const settings = await loadLibrary('system-settings', { format, 'member-admin': { colleges: [] }, schedule, publication })
  class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }
  let stored = { closeAfterHours: 72, sealAfterHours: 168, revision: 1 }
  const writes = []
  const page = await loadPage('system-settings', {
    api: { ApiError, requireUser: async () => ({ role: 'admin', capabilities: [] }),
      async api(path, options) {
        if (path === '/attendance/automation-settings/tasks') {
          if (!options) return { closeAfterHours: 12, sealAfterHours: 42, revision: 7 }
          assert.equal(options.method, 'PATCH')
          assert.equal(options.data.expectedRevision, 7)
          assert.equal(options.data.closeAfterHours, 16)
          assert.equal(options.data.sealAfterHours, 42)
          return { closeAfterHours: 16, sealAfterHours: 42, revision: 8, message: '已保存任务时限' }
        }
        assert.equal(path, '/attendance/automation-settings')
        if (!options) return stored
        assert.equal(options.method, 'PATCH')
        const { expectedRevision, ...after } = options.data
        writes.push(options.data)
        if (expectedRevision !== stored.revision) throw new ApiError('已更新', 409)
        return stored = { ...after, revision: expectedRevision + 1, message: '已保存' }
      } },
    format, 'system-settings': settings, ui,
  }, { wx: { enableAlertBeforeUnload() {}, disableAlertBeforeUnload() {} } })
  await page.onLoad({ tab: 'automation' })
  page.editAutomation({ ...tap({ key: 'closeAfterHours' }), detail: { value: '0' } })
  assert.equal(page.data.dirty, true)
  await page.chooseAutomation(tap({ kind: 'TASK' }))
  assert.equal(page.data.automation.values.closeAfterHours, '12')
  page.editAutomation({ ...tap({ key: 'closeAfterHours' }), detail: { value: '16' } })
  await page.saveAutomation()
  assert.equal(page.data.automation.source.revision, 8)
  assert.equal(page.data.dirty, true)
  await page.chooseAutomation(tap({ kind: 'TRAINING' }))
  assert.equal(page.data.automation.values.closeAfterHours, '0')
  stored = { ...stored, revision: 2, sealAfterHours: 96 }
  await page.saveAutomation()
  assert.equal(page.data.conflict, true)
  await page.load()
  await page.saveAutomation()
  assert.equal(writes[1].closeAfterHours, 0)
  assert.equal(writes[1].sealAfterHours, 96)
  assert.equal(writes[1].expectedRevision, 2)
  assert.equal(page.data.dirty, false)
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
