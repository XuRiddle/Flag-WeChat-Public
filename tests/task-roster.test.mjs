import assert from 'node:assert/strict'
import test from 'node:test'
import { loadComponent, loadLibrary, loadPage } from './page-fixture.mjs'

const format = await loadLibrary('format')
const schedule = await loadLibrary('schedule', { format })
const ui = await loadLibrary('ui', {}, { Error })
const roster = await loadLibrary('task-roster', {}, { Error })
const id = 'b909fe46-5565-4519-a780-0188b7596048'
const path = '/attendance/sessions/' + id + '/task-roster'
const tap = dataset => ({ currentTarget: { dataset } })
const select = (...ids) => ({ detail: { ids } })
const member = (id, displayName, squadronName, orgUnit, selectionDisabled = false) =>
  ({ id, username: 'Test' + id, displayName, squadronName, orgUnit, memberType: 'formal', selectionDisabled })
const members = [
  member('1', '甲', '一中队', '后勤组', true), member('2', '乙', '一中队', '后勤组'),
  member('3', '丙', '二中队', '后勤组'), member('4', '丁', '一中队', '宣传组', true),
  member('5', '戊', '二中队', '宣传组'),
]
const editor = { name: '测试任务', revision: 3, participantIds: ['1', '2'], members }
const preview = { impactRevision: 'c'.repeat(64), total: 2, transferLeaveCount: 1,
  added: [{ id: '3', displayName: '丙', transfer: '将从周末训练转入' }], removed: [{ id: '2', displayName: '乙' }] }
const previewTap = tap({ action: 'preview' }), saveTap = tap({ action: 'save' })
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

test('任务选人同时按中队、组别和账号筛选，跨筛选保留已选，单选和批量操作都保护锁定人员', async () => {
  const component = await loadComponent('task-member-picker', { format })
  const view = {
    ...component.methods, data: { ...component.data, members, selectedIds: ['1', '2', '5'] },
    setData(changes) { Object.assign(this.data, changes) },
    triggerEvent(name, detail) {
      assert.equal(name, 'selection')
      this.data.selectedIds = detail.ids
      component.observers.selectedIds.call(this)
    },
  }
  component.observers.members.call(view, members)
  const filter = (field, value) => view.changeFilter({ ...tap({ field }), detail: { value } })
  filter('squadron', view.data.squadrons.indexOf('一中队'))
  filter('unit', view.data.units.indexOf('后勤组'))
  assert.equal(view.data.rows.length, 2)
  view.chooseVisible(tap({ action: 'remove' }))
  assert.equal(view.data.selectedIds.join(), '1,5')
  view.toggle(tap({ id: '1' }))
  view.toggle(tap({ id: '5' }))
  assert.equal(view.data.selectedIds.join(), '1,5')
  view.resetFilters()
  view.toggle(tap({ id: '4' }))
  assert.equal(view.data.selectedIds.join(), '1,5')
  view.searchMembers({ detail: { value: '  test3 ' } })
  view.chooseVisible(tap({ action: 'add' }))
  assert.equal(view.data.selectedIds.join(), '1,5,3')
  view.resetFilters()
  view.toggleSelected()
  assert.equal(view.data.rows.length, 3)
  view.toggle(tap({ id: '3' }))
  assert.equal(view.data.rows.length, 2)
  view.data.disabled = true
  view.chooseVisible(tap({ action: 'remove' }))
  assert.equal(view.data.selectedIds.join(), '1,5')
  view.data.disabled = false
  view.resetFilters()
  view.chooseVisible(tap({ action: 'add' }))
  assert.equal([...view.data.selectedIds].sort().join(), '1,2,3,5')
})

test('名单不完整、重复、锁定增删或预览人员不匹配时拒绝保存，人数边界为 1 至 500', () => {
  assert.equal(roster.rosterChanges(['1'], []).canPreview, false)
  assert.equal(roster.rosterChanges(['1', '2'], ['2', '1']).canPreview, false)
  for (const size of [1, 500, 501]) {
    assert.equal(roster.rosterChanges([], Array.from({ length: size }, (_, i) => String(i))).canPreview, size <= 500)
  }
  for (const ids of [['2'], ['1', '4'], ['1', '3', '3'], ['1', '6']]) {
    assert.throws(() => roster.validateSelection(editor, ids), /名单|锁定/)
  }
  assert.throws(() => roster.validateSelection({ ...editor, members: members.slice(1) }, editor.participantIds), /不完整/)
  for (const change of [{ total: 1 }, { impactRevision: '' }, { added: [{ id: '5' }] }, { removed: [] }]) {
    assert.throws(() => roster.reviewRoster(editor, ['1', '3'], { ...preview, ...change }), /不一致/)
  }
})

async function fixture(overrides = {}) {
  const calls = [], events = []
  const state = { canReload: true, ...overrides }
  const wx = {
    setNavigationBarTitle({ title }) { state.title = title },
    pageScrollTo() {}, enableAlertBeforeUnload: () => events.push('dirty'), disableAlertBeforeUnload: () => events.push('clean'),
    navigateBack: ({ success }) => { events.push('back'); success?.() },
  }
  const api = {
    ApiError, requireUser: async () => ({ role: 'member', capabilities: state.capabilities ?? ['attendance.manage'] }),
    api: async (url, options) => {
      calls.push([url, options?.method || 'GET', structuredClone(options?.data)])
      if (!options) {
        if (state.loadError) throw state.loadError
        return structuredClone(state.editor ?? editor)
      }
      if (options.method === 'POST') return state.pending ?? structuredClone(preview)
      if (state.saveError) throw state.saveError
      return { message: '保存成功' }
    },
  }
  const page = await loadPage('task-roster', { 'task-roster': roster, format, schedule, api, ui: {
    ...ui, feedback: value => events.push(value), confirmAction: async () => state.canReload,
  } }, { wx, Error, getCurrentPages: () => [{}, {}] })
  page.getOpenerEventChannel = () => ({ emit: name => events.push(name) })
  await page.onLoad({ id: state.id ?? id, kind: state.kind })
  return { page, calls, state, events }
}

test('训练和旧训练使用本场名单接口，旧名单版本在预览和保存时原样回传', async () => {
  const trainingPath = '/attendance/sessions/' + id + '/training-roster'
  for (const version of [{}, { rosterRevision: 'd'.repeat(64) }]) {
    const { page, state, calls } = await fixture({ kind: 'TRAINING',
      editor: { ...editor, ...version, name: '小训练', sessionDate: '2026-12-28' } })
    assert.equal(page.data.day, '2026年12月28日')
    assert.equal(state.title, '调整训练人员')
    page.chooseParticipants(select('2', '3'))
    assert.match(page.data.error, /锁定/)
    assert.equal(page.data.canPreview, false)
    page.chooseParticipants(select('1', '3'))
    await page.submit(previewTap)
    assert.equal(page.data.preview.transferLeaveCount, 1)
    assert.match(page.data.preview.added[0].transfer, /周末训练/)
    await page.submit(saveTap)
    const data = { expectedRevision: 3, participantIds: ['1', '3'],
      ...(version.rosterRevision ? { expectedRosterRevision: version.rosterRevision } : {}) }
    assert.deepEqual(calls, [[trainingPath, 'GET', undefined], [trainingPath + '-preview', 'POST', data],
      [trainingPath, 'PATCH', { ...data, impactRevision: preview.impactRevision }]])
    assert.equal(page.data.saved, true)
  }
})

test('旧训练名单变化后必须重新预览，刷新后采用新版本，类型错误不回退到任务操作', async () => {
  const { page, calls, state } = await fixture({ kind: 'TRAINING', editor: { ...editor, rosterRevision: 'b'.repeat(64) },
    saveError: new ApiError('本场名单已变化，请重新读取名单后再调整', 409) })
  page.chooseParticipants(select('1', '3'))
  await page.submit(previewTap)
  await page.submit(saveTap)
  assert.equal(page.data.preview, null)
  assert.equal(page.data.selected.join(), '1,3')
  assert.match(page.data.error, /重新读取名单/)
  state.editor.rosterRevision = 'f'.repeat(64)
  await page.load()
  page.chooseParticipants(select('1', '3'))
  await page.submit(previewTap)
  assert.equal(calls.at(-1)[2].expectedRosterRevision, state.editor.rosterRevision)
  assert.ok(calls.every(([p]) => p.includes('/training-roster')))
  assert.equal((await fixture({ kind: 'OTHER' })).calls.length, 0)
  const invalid = await fixture({ kind: 'TRAINING', editor: { ...editor, rosterRevision: 'broken' } })
  assert.equal(invalid.page.data.roster, null)
  assert.match(invalid.page.data.error, /不完整/)
})

test('只给负责人读取名单，旧网关提示升级，无效链接不发起请求', async () => {
  for (const opts of [{ id: 'invalid' }, { capabilities: ['attendance.records.manage.squad'] }]) {
    const { page, calls } = await fixture(opts)
    assert.ok(page.data.error)
    assert.equal(calls.length, 0)
  }
  const { page } = await fixture({ loadError: new ApiError('Not Found', 404) })
  assert.match(page.data.error, /网关/)
})

test('取消调整时可保留未保存修改，明确放弃后才离开且没有写入', async () => {
  const { page, calls, state, events } = await fixture({ canReload: false })
  page.chooseParticipants(select('1', '3'))
  await page.cancel()
  assert.deepEqual(events, ['dirty'])
  assert.equal(page.data.selected.join(), '1,3')
  assert.equal(page.data.busy, '')
  state.canReload = true
  await page.cancel()
  assert.deepEqual(events, ['dirty', 'clean', 'back'])
  assert.deepEqual(calls, [[path, 'GET', undefined]])
})

test('预览与保存分别提交版本，同步锁定选择并防止重复保存，完成后通知上页', async () => {
  let resolve
  const { page, calls, events } = await fixture({ pending: new Promise(done => { resolve = done }) })
  await page.submit(previewTap)
  page.chooseParticipants(select('1', '3'))
  assert.equal(page.data.addedCount, 1)
  assert.equal(page.data.removedCount, 1)
  await page.submit(saveTap)
  const request = page.submit(previewTap)
  page.chooseParticipants(select('1'))
  await page.submit(previewTap)
  assert.equal(calls.length, 2)
  resolve(preview)
  await request
  assert.equal(page.data.preview.added[0].account, 'Test3')
  assert.equal(page.data.preview.added[0].transfer, '将从周末训练转入')
  assert.equal(page.data.preview.transferLeaveCount, 1)
  await page.submit(previewTap)
  assert.equal(calls.length, 2)
  await Promise.all([page.submit(saveTap), page.submit(saveTap)])
  await page.submit(saveTap)
  const body = { expectedRevision: 3, participantIds: ['1', '3'] }
  assert.deepEqual(calls, [[path, 'GET', undefined], [path + '-preview', 'POST', body],
    [path, 'PATCH', { ...body, impactRevision: preview.impactRevision }]])
  assert.deepEqual(events, ['dirty', 'clean', 'saved', 'back', '保存成功'])
})

test('返回修改和保存冲突使预览失效，重新读取前可取消并保留选择', async () => {
  const { page, calls, state } = await fixture({ saveError: new ApiError('名单已变化', 409) })
  page.chooseParticipants(select('1', '3'))
  await page.submit(previewTap)
  page.edit()
  await page.submit(saveTap)
  assert.equal(calls.length, 2)
  await page.submit(previewTap)
  await page.submit(saveTap)
  assert.equal(page.data.preview, null)
  assert.match(page.data.error, /已变化/)
  assert.equal(page.data.selected.join(), '1,3')
  await page.submit(saveTap)
  state.canReload = false
  await page.load()
  assert.equal(calls.length, 4)
  assert.equal(page.data.selected.join(), '1,3')
  state.canReload = true
  await page.load()
  assert.equal(page.data.changed, false)
  assert.equal(page.data.selected.join(), '1,2')
  assert.equal(page.data.error, '')
})

test('批量训练以实际创建数决定是否直接调整，不能把多场修改指向第一场', async () => {
  for (const created of [0, 1, 3]) {
    const page = await loadPage('publish', {
      api: { api: async () => ({ firstId: created ? id : null, created, message: '批量完成' }) },
      format, schedule, publication: await loadLibrary('publication', { format, schedule }), ui,
    }, { wx: { pageScrollTo() {} } })
    page.setData({ batch: true, kind: 'TRAINING', confirmed: true, createCount: 3 })
    page.pending = { path: '/attendance/sessions/batch', body: {} }
    await page.publish()
    assert.equal(page.data.published.count, created)
    assert.equal(page.data.published.id, created === 1 ? id : '')
  }
})

test('批量发布后打开指定日期区间的训练列表，可清除筛选查看全部', async () => {
  const calls = []
  const api = {
    requireUser: async () => ({ role: 'member', capabilities: ['attendance.manage'] }),
    api: async url => {
      calls.push(url)
      return ['2026-12-20', '2026-12-21', '2026-12-23', '2026-12-24'].map(sessionDate =>
        ({ id: sessionDate, name: '训练', sessionType: 'TRAINING', sessionDate, status: 'PLANNED' }))
    },
  }
  const list = await loadPage('attendance-manage', { api, format, schedule, ui })
  list.onLoad({ kind: 'TRAINING', from: '2026-12-21', to: '2026-12-23' })
  await list.onShow()
  assert.deepEqual(calls, ['/attendance/sessions?sessionType=TRAINING'])
  assert.equal(list.data.showFilters, true)
  assert.equal(list.data.visible.map(item => item.sessionDate).join(), '2026-12-21,2026-12-23')
  list.resetFilters()
  assert.equal(list.data.visible.length, 4)
})

test('新建任务变更人员撤销发布确认，保留发布结果的任务 ID，再次新建清空选择', async () => {
  const publication = await loadLibrary('publication', { format, schedule })
  const calls = []
  const api = {
    requireUser: async () => ({ role: 'member', capabilities: ['attendance.manage'] }),
    api: async (url, options) => {
      if (url.endsWith('/task-candidates')) return members
      if (url.endsWith('/scheduling-context')) return {
        semester: { startsOn: '2026-01-01', endsOn: '2027-12-31' }, squadrons: [], groups: [],
        defaults: { enabledPeriods: ['WEEKDAY'], weekdays: [1], smallTime: '06:45', largeTime: '07:00', location: '广场' },
      }
      calls.push(structuredClone(options.data))
      return url.endsWith('/preview') ? { items: [], policyVersion: 'v1', createCount: 1, skippedCount: 0 } : { id, message: '完成' }
    },
  }
  const page = await loadPage('publish', { format, schedule, publication, ui, api },
    { wx: { setNavigationBarTitle() {}, pageScrollTo() {} } })
  await page.onLoad({ kind: 'TASK', date: '2026-12-28' })
  page.updateForm({ scheduledTime: '06:45' })
  page.chooseParticipants(select('2'))
  await page.preview()
  page.confirm({ detail: { value: ['checked'] } })
  page.chooseParticipants(select('2', '3'))
  await page.publish()
  assert.equal(page.data.confirmed, false)
  assert.equal(calls.length, 1)
  await page.preview()
  page.confirm({ detail: { value: ['checked'] } })
  await page.publish()
  assert.equal(page.data.published.id, id)
  assert.deepEqual(calls[2].participantIds, ['2', '3'])
  await page.startAgain()
  assert.equal(page.data.participantIds.length, 0)
})
