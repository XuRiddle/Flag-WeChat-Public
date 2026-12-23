import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadLibrary } from './page-fixture.mjs'

const tap = dataset => ({ currentTarget: { dataset } })
const change = (dataset, value) => ({ ...tap(dataset), detail: { value } })
const session = {
  id: 'training', name: '周末训练', status: 'OPEN', semesterStatus: 'ACTIVE', sessionType: 'TRAINING', trainingPeriod: 'SPECIAL',
  sessionDate: '2026-12-12', targetMemberCategory: 'FORMAL', scheduledAt: '2026-12-12T11:00:00Z', revision: 2,
}
class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }

async function fixture(overrides, api, confirm = async () => true) {
  const format = await loadLibrary('format')
  const schedule = await loadLibrary('schedule', { format })
  const publication = await loadLibrary('publication', { format, schedule })
  const models = await loadLibrary('session-editor', { publication })
  const modules = { format, publication, 'session-editor': models, api: { api, ApiError },
    ui: { confirmAction: confirm, messageOf: error => error.message } }
  let component
  const source = await readFile(new URL('../miniprogram/components/session-editor/index.ts', import.meta.url), 'utf8')
  runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: {}, Component: value => { component = value }, require: path => modules[path.split('/').at(-1)],
  })
  const events = []
  const view = {
    ...component.methods, data: component.data, properties: { session: { ...session, ...overrides }, currentMembers: [] },
    setData(patch) { Object.assign(this.data, patch) }, triggerEvent(name, detail) { events.push({ name, detail }) },
  }
  let deferred
  const loadContext = view.loadContext.bind(view)
  view.loadContext = () => (deferred = loadContext())
  component.lifetimes.attached.call(view)
  await deferred
  return { view, events, models }
}

test('小组训练编辑仅显示符合身份的队员，冻结预览参数后确认转移请假', async () => {
  const calls = []
  const prompts = []
  let stale = true
  const { view, events } = await fixture({}, async (path, request) => {
    calls.push({ path, request })
    if (path === '/attendance/scheduling-context') return { groups: [{ id: 'group', name: '备赛' }], squadrons: [] }
    if (path === '/training-groups/candidates') return [
      { id: 'reserve', memberType: 'reserve_first', displayName: '预备役甲' },
      { id: 'formal', memberType: 'formal', displayName: '正式役乙' },
    ]
    if (path.endsWith('/audience-preview')) return {
      impactRevision: (stale ? 'a' : 'b').repeat(64), sessionRevision: 2,
      members: [{ id: 'formal', displayName: '正式役乙' }], affectedLeaves: [{ id: 'leave', name: '队员丙', status: 'APPROVED' }],
      transferOptions: [{ id: 'destination', name: '周末二队', sessionDate: '2026-12-12', trainingPeriod: 'SPECIAL' }],
    }
    if (stale) throw new ApiError('请重新预览', 409)
    return { message: '人员范围已更新' }
  }, async (_title, prompt) => { prompts.push(prompt); return true })
  assert.equal(calls.length, 1)
  await view.chooseScope(change({}, 1))
  assert.equal(view.data.shownMembers.map(item => item.id).join(), 'formal')
  await view.saveAudience()
  assert.equal(calls.length, 2)
  await view.previewAudience()
  assert.equal(calls[2].request.method, 'POST')
  assert.equal(calls[2].request.data.targetGroupId, 'group')
  assert.equal(Object.hasOwn(calls[2].request.data, 'participantIds'), false)
  view.chooseResolution(change({}, 'TRANSFER'))
  await view.saveAudience()
  assert.equal(calls.length, 3)
  view.chooseTransfer(change({}, 1))
  await view.saveAudience()
  assert.equal(view.data.preview, null)
  assert.equal(events.length, 0)
  stale = false
  await view.previewAudience()
  view.chooseResolution(change({}, 'TRANSFER'))
  view.chooseTransfer(change({}, 1))
  await view.saveAudience()
  const prepared = JSON.parse(JSON.stringify(calls.at(-1).request.data))
  assert.equal(calls.at(-1).request.method, 'PATCH')
  assert.equal(calls.at(-1).path, '/attendance/sessions/training/audience')
  assert.equal(prepared.impactRevision, 'b'.repeat(64))
  assert.equal(prepared.transferSessionId, 'destination')
  assert.equal(prepared.resolution, 'TRANSFER')
  assert.equal(Object.hasOwn(prepared, 'targetMemberCategory'), false)
  assert.match(prompts.at(-1), /转移 1 条请假/)
  assert.equal(events[0].name, 'changed')
})

test('历史缺少结束时间可仅改地点，已发生版本冲突或范围受限时阻止写入', async () => {
  const calls = []
  const { view, events, models } = await fixture({}, async (path, request) => {
    calls.push({ path, request })
    if (path.endsWith('/scheduling-context')) return { squadrons: [], groups: [] }
    return { session: { ...session, revision: 3 } }
  })
  view.editBasics(change({ field: 'location' }, '操场二'))
  assert.equal(models.sessionBasics(session).scheduledTime, '19:00')
  assert.deepEqual(JSON.parse(JSON.stringify(models.sessionBasicsPayload(session, view.data.basics))), { location: '操场二' })
  await view.saveBasics()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].request, undefined)
  assert.equal(events.length, 0)
  assert.match(view.data.error, /已更新/)
  assert.equal(models.canEditSession({ ...session, memberScopeLimited: true }), false)
  assert.equal(models.canEditSession({ ...session, status: 'CLOSED' }), false)
})
