import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

function compile(file) {
  const input = readFileSync(new URL('../miniprogram/' + file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  return new Function('exports', 'require', 'Page', 'wx', outputText)
}

const format = {}, schedule = {}, publication = {}, sessionEditor = {}
compile('lib/format.ts')(format)
compile('lib/schedule.ts')(schedule, () => format)
compile('lib/publication.ts')(publication, key => key === './format' ? format : schedule)
compile('lib/session-editor.ts')(sessionEditor, () => publication)
const sessionPage = compile('pages/session/index.ts')
class ApiError extends Error { status = 409 }
const tap = dataset => ({ currentTarget: { dataset } })
const value = value => ({ detail: { value } })

async function setup({ session = {}, canWrite = true, capabilities, readOnlyMember } = {}) {
  const row = (id, memberType, attendanceStatus) => ({
    id, memberType, displayName: id, attendanceStatus, notes: '', hasApprovedLeave: attendanceStatus === 'LEAVE_APPROVED',
  })
  const state = {
    session: { id: 'session', sessionDate: '2099-12-31', status: 'OPEN', sessionType: 'TRAINING', semesterStatus: 'ACTIVE', revision: 1, ...session },
    members: [row('甲', 'reserve_first', 'ABSENT'), row('乙', 'reserve_second', 'LEAVE_APPROVED'),
      row('丙', 'formal', 'PRESENT'), row('丁', 'retained', 'PRESENT')],
    calls: [], failNextRead: false, afterWrite: () => {},
  }
  const options = ['PRESENT', 'ABSENT', 'LEAVE_APPROVED', 'EARLY_LEAVE'].map(value => ({ value, label: format.statusInfo(value).statusLabel }))
  if (readOnlyMember) state.members.find(row => row.id === readOnlyMember).canEditAttendance = false
  const libraries = {
    '../../lib/format': format,
    '../../lib/schedule': schedule,
    '../../lib/session-editor': sessionEditor,
    '../../lib/ui': { messageOf: error => error.message, feedback() {}, routeParam: id => id },
    '../../lib/api': {
      ApiError,
      requireUser: async () => ({ role: 'member', capabilities: capabilities ?? (canWrite ? ['attendance.read.managed', 'attendance.manage'] : ['attendance.read.managed']) }),
      api: async (path, request) => {
        if (!request) {
          assert.equal(path, '/attendance/sessions/session')
          if (state.failNextRead) { state.failNextRead = false; throw new Error('读取失败') }
          return structuredClone({ session: state.session, members: state.members, options })
        }
        assert.equal(request.method, 'PUT')
        assert.equal(path, '/attendance/sessions/session/records')
        state.calls.push(request.data)
        if (request.data.expectedRevision !== state.session.revision) throw new ApiError('考勤已变化')
        for (const { userId, status, notes } of request.data.records) {
          Object.assign(state.members.find(row => row.id === userId), { attendanceStatus: status, notes })
        }
        state.session.revision++
        state.afterWrite()
        return { message: '已保存' }
      },
    },
  }
  let page
  const visits = []
  sessionPage({}, key => libraries[key], options => { page = options }, { navigateTo: options => visits.push(options) })
  page.setData = patch => {
    for (const [key, item] of Object.entries(patch)) {
      const fields = key.split('.')
      const dest = fields.slice(0, -1).reduce((obj, field) => obj[field], page.data)
      dest[fields.at(-1)] = item
    }
  }
  page.onLoad({ id: 'session', view: 'managed' })
  await page.onShow()
  assert.equal(page.data.error, '')
  const select = (id, status, notes) => {
    if (page.data.editingId !== id) page.openEditor(tap({ id }))
    const index = page.data.editOptions.findIndex(option => option.value === status)
    assert.ok(index >= 0)
    page.chooseStatus(value(index))
    if (notes !== undefined) page.changeNotes(value(notes))
  }
  const group = category => page.chooseCategory(tap({ category }))
  const confirmAndSave = () => { page.confirm(value(['checked'])); return page.saveRecords() }
  return { page, state, select, group, confirmAndSave, visits }
}

test('仅整场负责人能调整有效大、小任务，考勤草稿未保存时不能跳转', async () => {
  const task = { sessionType: 'TASK', taskSize: 'LARGE', canManageEntireAudience: true, recordedCount: 3 }
  for (const fields of [{}, { taskSize: 'SMALL', status: 'PLANNED', semesterStatus: 'REVIEW' }]) {
    const { page, select, visits } = await setup({ session: { ...task, ...fields } })
    assert.equal(page.data.canAdjustRoster, true)
    page.openRoster()
    assert.equal(visits[0].url, '/pages/task-roster/index?id=session&kind=TASK')
    select('甲', 'PRESENT')
    assert.equal(page.data.draftCount, 1)
    page.openRoster()
    assert.equal(visits.length, 1)
    assert.equal(page.data.draftCount, 1)
  }
  for (const fields of [{ status: 'CLOSED' }, { status: 'CANCELLED' }, { finalizedAt: '2026-12-22' },
    { canManageEntireAudience: false }, { canManageEntireAudience: undefined }, { taskSize: null },
    { sessionType: 'TRAINING' }, { semesterStatus: 'CLOSED' }]) {
    const { page } = await setup({ session: { ...task, ...fields } })
    assert.equal(page.data.canAdjustRoster, false)
  }
  for (const capabilities of [['attendance.records.manage.squad'], ['attendance.read.managed']]) {
    assert.equal((await setup({ session: task, capabilities })).page.data.canAdjustRoster, false)
  }
})

test('三类训练整场负责人可逐场调人，取消保留原筛选，保存后回到全部队员并刷新名单', async () => {
  for (const trainingPeriod of ['WEEKDAY', 'WEEKEND', 'SPECIAL']) {
    const { page, state, group, visits, select } = await setup({
      session: { canManageEntireAudience: true, trainingPeriod, leaveCount: 1, recordedCount: 3 },
    })
    assert.equal(page.data.canAdjustRoster, true)
    assert.ok(page.data.sessionForEdit)
    group('reserve')
    page.setSearch(value('甲'))
    page.chooseFilter(tap({ filter: 'EXCEPTION' }))
    page.openRoster()
    assert.equal(visits[0].url, '/pages/task-roster/index?id=session&kind=TRAINING')
    await page.onShow()
    assert.equal(page.data.category, 'reserve')
    assert.equal(page.data.search, '甲')
    assert.equal(page.data.filter, 'EXCEPTION')
    page.openRoster()
    state.members.push({ id: '新', displayName: '新队员', memberType: 'formal' })
    state.session.revision++
    visits[1].events.saved()
    await page.onShow()
    assert.equal(page.data.category, 'all')
    assert.equal(page.data.search, '')
    assert.equal(page.data.filter, 'ALL')
    assert.equal(page.data.visible.at(-1).displayName, '新队员')
    assert.equal(page.data.revision, 2)
    select('甲', 'PRESENT')
    group('formal')
    page.openRoster()
    assert.equal(visits.length, 2)
  }
})

test('训练人员调整受整场权限、学期及场次状态限制', async () => {
  const session = { canManageEntireAudience: true, status: 'PLANNED', semesterStatus: 'REVIEW' }
  assert.equal((await setup({ session })).page.data.canAdjustRoster, true)
  for (const fields of [{ canManageEntireAudience: false }, { canManageEntireAudience: undefined },
    { status: 'CLOSED' }, { status: 'CANCELLED' }, { semesterStatus: 'CLOSED' }, { finalizedAt: '2026-12-22' }]) {
    const { page, visits } = await setup({ session: { ...session, ...fields } })
    assert.equal(page.data.canAdjustRoster, false)
    page.openRoster()
    assert.equal(visits.length, 0)
  }
  for (const capabilities of [['attendance.records.manage.squad'], ['attendance.read.managed']]) {
    assert.equal((await setup({ session, capabilities })).page.data.canAdjustRoster, false)
  }
})

test('分队考勤只开放后台标为可编辑的记录，提交带场次版本', async () => {
  const capabilities = ['attendance.records.manage.squad']
  assert.deepEqual(schedule.attendanceAccess({ role: 'member', capabilities }), { read: true, write: false, editRecords: true })
  const { page, state, select, confirmAndSave } = await setup({ capabilities, readOnlyMember: '乙',
    session: { memberScopeLimited: true, canManageEntireAudience: false },
  })
  assert.equal(page.data.editable, true)
  assert.equal(page.data.memberScopeLimited, true)
  assert.equal(page.data.canChangeSession, false)
  assert.equal(page.data.canRemind, false)
  page.openEditor(tap({ id: '乙' }))
  assert.equal(page.data.editingId, '')
  select('甲', 'PRESENT')
  await confirmAndSave()
  assert.deepEqual(state.calls, [{ records: [{ userId: '甲', status: 'PRESENT', notes: '' }], expectedRevision: 1 }])
  assert.equal(state.members.find(row => row.id === '乙').attendanceStatus, 'LEAVE_APPROVED')
})

test('训练分类组合状态和搜索，分组保存只提交明确选中的队员，保留其他组草稿', async () => {
  const { page, state, select, group, confirmAndSave } = await setup()
  assert.equal(page.data.canRemind, true)
  group('reserve')
  assert.deepEqual(page.data.visible.map(row => row.id), ['甲', '乙'])
  assert.equal(page.data.leaveCount, 1)
  assert.equal(page.data.exceptionCount, 1)
  select('甲', 'PRESENT')
  assert.equal(page.data.exceptionCount, 0)
  group('formal')
  select('丙', 'ABSENT', '请复核')
  page.confirm(value(['checked']))
  group('reserve')
  assert.equal(page.data.confirmed, false)
  assert.equal(page.data.categoryDraftCount, 1)
  assert.equal(page.data.draftCount, 2)
  page.chooseFilter(tap({ filter: 'LEAVE' }))
  page.setSearch(value('乙'))
  assert.deepEqual(page.data.visible.map(row => row.id), ['乙'])
  await confirmAndSave()
  assert.deepEqual(state.calls[0], { records: [{ userId: '甲', status: 'PRESENT', notes: '' }], expectedRevision: 1 })
  assert.equal(page.data.draftCount, 1)
  assert.equal(page.data.categoryDraftCount, 0)
  group('formal')
  await confirmAndSave()
  assert.deepEqual(state.calls[1], { records: [{ userId: '丙', status: 'ABSENT', notes: '请复核' }], expectedRevision: 2 })
  assert.equal(page.data.draftCount, 0)
})

test('冲突后刷新最新名单，发生变化的本人草稿须再次选择状态才能提交', async () => {
  const { page, state, select, group, confirmAndSave } = await setup()
  group('formal')
  select('丙', 'ABSENT', '原草稿')
  state.session.revision++
  state.members[2].notes = '其他人已补充'
  await confirmAndSave()
  assert.equal(page.data.reviewCount, 1)
  assert.equal(page.data.revision, 2)
  assert.equal(page.data.drafts['丙'].notes, '原草稿')
  assert.equal(page.data.members[2].notes, '其他人已补充')
  await confirmAndSave()
  assert.equal(state.calls.length, 1)
  select('丙', 'EARLY_LEAVE', '重新核对')
  await confirmAndSave()
  assert.equal(state.calls[1].expectedRevision, 2)
  assert.equal(state.members[2].notes, '重新核对')
})

test('分组保存后刷新失败可以重读并审核其他类别的草稿', async () => {
  const { page, state, select, group, confirmAndSave } = await setup()
  select('甲', 'PRESENT')
  select('丙', 'EARLY_LEAVE')
  group('reserve')
  state.afterWrite = () => { state.failNextRead = true; state.members[2].attendanceStatus = 'ABSENT' }
  await confirmAndSave()
  assert.equal(page.data.error, '读取失败')
  assert.equal(page.data.draftCount, 1)
  await page.refresh()
  group('formal')
  assert.equal(page.data.error, '')
  assert.equal(page.data.reviewCount, 1)
  assert.equal(page.data.drafts['甲'], undefined)
})

test('封账历史支持训练分类，任务保留整场名单，提醒入口按场次日期和权限显示', async () => {
  const history = await setup({ session: { finalizedAt: '2026-11-27T00:00:00Z' } })
  history.group('reserve')
  assert.equal(history.page.data.visible.length, 2)
  assert.equal(history.page.data.editable, false)
  assert.equal(history.page.data.canRemind, false)
  const task = await setup({ session: { sessionType: 'TASK' } })
  task.group('formal')
  assert.equal(task.page.data.visible.length, 4)
  assert.equal(task.page.data.category, 'all')
  for (const options of [{ session: { sessionDate: '2001-01-01' } }, { session: { status: 'CLOSED' } },
    { session: { status: 'CANCELLED' } }, { session: { semesterStatus: 'CLOSED' } }, { canWrite: false }]) {
    assert.equal((await setup(options)).page.data.canRemind, false)
  }
})
