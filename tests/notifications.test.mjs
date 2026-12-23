import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

async function source(path) {
  const file = await readFile(new URL('../miniprogram/' + path, import.meta.url), 'utf8')
  return ts.transpileModule(file, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
}
const [formatCode, helperCode, pageCode] = await Promise.all(['lib/format.ts', 'lib/notifications.ts', 'pages/notifications/index.ts'].map(source))
const memberId = '11111111-1111-4111-8111-111111111111'
const sourceId = '22222222-2222-4222-8222-222222222222'
const personalId = '33333333-3333-4333-8333-333333333333'
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })
const settle = () => new Promise(resolve => setImmediate(resolve))
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

let random = 0
function fixture({ context = {}, sources = [], intercept, storage = new Map(), runtime = {} } = {}) {
  const outbound = []
  const scheduled = new Map()
  let now = 100
  let timer = 0
  let page
  const wx = {
    getRandomValues: async () => ({ randomValues: new Uint8Array(16).fill(++random).buffer }),
    getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showModal: ({ success }) => success({ confirm: true, content: '常用值班安排' }),
    pageScrollTo() {}, reLaunch() {},
  }
  async function api(path, options = {}) {
    outbound.push({ path, ...options })
    const override = intercept?.(path, options)
    if (override !== undefined) return override
    if (path === '/notifications/context') return { canCompose: true, canNotifySessions: false, mailEnabled: true, groups: [], members: [
      { id: memberId, displayName: '甲', hasEmail: true, email: 'a***@example.invalid', squadIds: [], squadronIds: [], groupIds: [] },
      { id: 'unusable', displayName: '乙', hasEmail: false, email: '', squadIds: [], squadronIds: [], groupIds: [] },
    ], ...context }
    if (path.startsWith('/notifications/remindable')) return sources
    if (path === '/notifications/templates') return options.method === 'POST' ? { id: personalId, ...options.data } : []
    if (path === '/notifications/templates/' + personalId && options.method === 'DELETE') return {}
    if (path === '/notifications/preview') return { title: '系统主题', body: '系统正文', previewHash: 'f'.repeat(64), emailCount: 1, coolingUntil: null, recipients: [] }
    if (path.startsWith('/notifications?box=sent&page=')) return { items: [], hasMore: false }
    if (path === '/notifications' && options.method === 'POST') return { message: '已提交' }
    throw new Error('Unexpected mock route ' + path)
  }
  const common = {
    wx, Date: class extends Date { static now() { return now } },
    setInterval: fn => { scheduled.set(++timer, fn); return timer }, clearInterval: id => scheduled.delete(id),
  }
  const format = {}
  runInNewContext(formatCode, { ...common, exports: format })
  if (!runtime.helper) {
    runtime.helper = {}
    runInNewContext(helperCode, { ...common, require: () => format, exports: runtime.helper })
  }
  const modules = {
    '../../lib/api': { api, ApiError, requireUser: async () => ({ role: 'member', id: memberId }) },
    '../../lib/notifications': runtime.helper, '../../lib/format': format,
    '../../lib/ui': { messageOf: error => error.message, routeParam: id => /^[\da-f-]{36}$/i.test(id) ? id : '', confirmAction: async () => true },
  }
  runInNewContext(pageCode, { ...common, require: name => modules[name], exports: {}, Page: value => { page = value } })
  page.setData = (data, callback) => { Object.assign(page.data, data); callback?.() }
  const sendCalls = () => outbound.filter(call => call.path === '/notifications' && call.method === 'POST')
  async function advance(ms) { now += ms; for (const fn of [...scheduled.values()]) fn(); await settle() }
  async function start(query = {}) { page.onLoad(query); await page.onShow() }
  return { page, outbound, sendCalls, advance, start }
}

async function noticePreview(page) {
  page.chooseTemplate(event({}, 1))
  page.applyTemplate()
  page.chooseMembers(event({ id: memberId }))
  await page.buildPreview()
  assert.ok(page.data.preview)
}

test('普通通知只向勾选的有效队员预览，编辑、手动撤销、切后台和离开页面都终止倒计时', async () => {
  for (const operation of ['undo', 'edit', 'hide', 'unload', 'history']) {
    const { page, start, advance, sendCalls, outbound } = fixture()
    await start()
    assert.equal(page.data.recipients.length, 1)
    await noticePreview(page)
    const preview = outbound.find(call => call.path === '/notifications/preview')
    assert.deepEqual(Array.from(preview.data.recipientIds), [memberId])
    assert.equal(preview.data.title, '队务通知')
    assert.equal(preview.data.scheduledAt, undefined)
    page.confirmSend()
    await advance(2999)
    assert.equal(sendCalls().length, 0)
    if (operation === 'undo') page.confirmSend()
    if (operation === 'edit') page.changeText(event({ field: 'body' }, '修改后的安排'))
    if (operation === 'hide') page.onHide()
    if (operation === 'unload') page.onUnload()
    if (operation === 'history') await page.toggleHistory()
    await advance(20)
    assert.equal(sendCalls().length, 0, operation)
  }
})

test('未知发送结果在同一预览中重试沿用提交编号，完整等待三秒后才发送', async () => {
  let attempts = 0
  const { page, start, advance, sendCalls } = fixture({ intercept(path, options) {
    if (path === '/notifications' && options.method === 'POST' && attempts++ === 0) throw new ApiError('连接中断', 0)
  } })
  await start()
  await noticePreview(page)
  page.confirmSend()
  await advance(3000)
  assert.equal(sendCalls().length, 1)
  assert.ok(page.data.preview)
  page.onHide()
  await page.onShow()
  page.confirmSend()
  await advance(2999)
  assert.equal(sendCalls().length, 1)
  await advance(1)
  assert.equal(sendCalls().length, 2)
  assert.equal(sendCalls()[0].data.requestId, sendCalls()[1].data.requestId)
  assert.match(sendCalls()[1].data.requestId, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  assert.equal(sendCalls()[1].data.previewHash, 'f'.repeat(64))
  assert.equal(page.data.preview, null)
})

test('场次和事项模板提交自定义主题和补充说明，范围由服务端解析', async () => {
  for (const type of ['SESSION', 'LEAVE', 'UNIFORM_REQUEST', 'RETURN_REQUEST', 'LOAN']) {
    const { start, page, outbound } = fixture({ context: { canCompose: false, canNotifySessions: type === 'SESSION' },
      sources: [{ id: sourceId, sourceType: type, label: '待跟进事项' }] })
    await start({ sourceType: type, sourceId })
    assert.ok(outbound.some(call => call.path === '/notifications/remindable?sessionId=' + sourceId))
    assert.equal(page.data.kinds.length, 1)
    assert.equal(page.data.kind, type === 'SESSION' ? 'SESSION' : 'REMINDER')
    assert.equal(page.data.sourceIndex, 1)
    page.chooseTemplate(event({}, 1))
    page.applyTemplate()
    page.changeText(event({ field: 'title' }, '确认本次安排'))
    await page.buildPreview()
    const { data } = outbound.find(call => call.path === '/notifications/preview')
    assert.equal(data.customTitle, '确认本次安排')
    assert.ok(data.supplement)
    assert.equal(data.sourceType, type)
    assert.equal(data.sourceId, sourceId)
    assert.equal(data.recipientIds, undefined)
    assert.equal(data.body, undefined)
  }
})

test('离开页面后重建相同内容且收件范围不变，恢复未确认的提交编号，成功后移除', async () => {
  const storage = new Map()
  const first = fixture({ storage, intercept(path) {
    if (path === '/notifications') throw new ApiError('超时', 504)
  } })
  await first.start()
  await noticePreview(first.page)
  first.page.confirmSend()
  await first.advance(3000)
  first.page.onUnload()
  assert.equal(storage.size, 1)
  const storedId = first.sendCalls()[0].data.requestId
  const second = fixture({ storage })
  await second.start()
  await noticePreview(second.page)
  assert.match(second.page.data.notice, /上次/)
  second.page.confirmSend()
  await second.advance(3000)
  assert.equal(second.sendCalls()[0].data.requestId, storedId)
  assert.equal(storage.size, 0)
})

test('无有效学期时已登录队员仍可打开个人发送记录', async () => {
  const { page, start, outbound } = fixture({ intercept(path) {
    if (path === '/notifications/context') throw new ApiError('无有效学期', 400)
  } })
  await start()
  assert.equal(page.data.authenticated, true)
  assert.equal(page.data.ready, false)
  await page.toggleHistory()
  assert.ok(outbound.some(call => call.path === '/notifications?box=sent&page=1'))
  assert.equal(page.data.historyError, '')
})

test('设备缓存不可用时仍可发送，并在同一次小程序运行期间跨页面恢复原提交编号', async () => {
  const failStorage = () => { throw new Error('Storage unavailable') }
  const storage = { get: failStorage, set: failStorage, delete: failStorage }
  const runtime = {}
  const first = fixture({ storage, runtime, intercept(path) {
    if (path === '/notifications') throw new ApiError('连接中断', 0)
  } })
  await first.start()
  await noticePreview(first.page)
  first.page.confirmSend()
  await first.advance(3000)
  assert.equal(first.sendCalls().length, 1)
  const id = first.sendCalls()[0].data.requestId
  first.page.onUnload()
  const next = fixture({ storage, runtime })
  await next.start()
  await noticePreview(next.page)
  assert.match(next.page.data.notice, /上次/)
  next.page.confirmSend()
  await next.advance(3000)
  assert.equal(next.sendCalls()[0].data.requestId, id)
  assert.equal(next.page.data.notice, '已提交')
})

test('禁用邮件、冷却期与超范围事项不可发送，切后台后返回的旧预览不显示', async () => {
  const disabled = fixture({ context: { mailEnabled: false } })
  await disabled.start()
  await disabled.page.buildPreview()
  assert.ok(!disabled.outbound.some(call => call.path === '/notifications/preview'))
  const missing = fixture({ context: { canCompose: false, canNotifySessions: false } })
  await missing.start({ sourceType: 'SESSION', sourceId })
  assert.equal(missing.page.data.kinds.length, 0)
  assert.match(missing.page.data.actionError, /范围/)
  let release
  const backend = fixture({ intercept(path) { if (path === '/notifications/preview') return new Promise(resolve => { release = resolve }) } })
  await backend.start()
  backend.page.chooseTemplate(event({}, 1))
  backend.page.applyTemplate()
  backend.page.chooseMembers(event({ id: memberId }))
  const late = backend.page.buildPreview()
  backend.page.onHide()
  release({ emailCount: 1, previewHash: 'f'.repeat(64) })
  await late
  assert.equal(backend.page.data.preview, null)
  await backend.page.onShow()
  const current = backend.page.buildPreview()
  release({ emailCount: 1, coolingUntil: '2030-01-01T16:00:00Z', previewHash: 'f'.repeat(64) })
  await current
  backend.page.confirmSend()
  await backend.advance(4000)
  assert.equal(backend.sendCalls().length, 0)
})

test('个人模板保存和删除仅调用模板接口', async () => {
  const { page, start, outbound } = fixture()
  await start()
  page.chooseTemplate(event({}, 1))
  page.applyTemplate()
  await page.manageTemplate(event({ action: 'save' }))
  assert.equal(page.data.templates.at(-1), '个人 · 常用值班安排')
  page.chooseTemplate(event({}, page.data.templates.length - 1))
  await page.manageTemplate(event({ action: 'delete' }))
  assert.ok(!page.data.templates.some(name => name.startsWith('个人 · ')))
  assert.ok(outbound.some(call => call.path.endsWith(personalId) && call.method === 'DELETE'))
  assert.ok(!outbound.some(call => call.path === '/notifications'))
})

const scheduledAt = '2030-01-01T16:10:00.000Z'
function scheduleMail(page, date = '2030-01-02', time = '00:10') {
  page.chooseSendMode(event({ mode: 'SCHEDULED' }))
  page.setSchedule(event({ field: 'scheduleDate' }, date))
  page.setSchedule(event({ field: 'scheduleTime' }, time))
}

test('定时预览按北京时间换算，修改时间撤销倒计时，弱网重试沿用相同提交编号', async () => {
  let attempts = 0
  const { page, start, advance, outbound, sendCalls } = fixture({ intercept(path, options) {
    if (path === '/notifications/preview') return { scheduledAt: options.data.scheduledAt,
      previewHash: 'c'.repeat(64), emailCount: 1, coolingUntil: null }
    if (path === '/notifications' && attempts++ === 0) throw new ApiError('连接中断', 0)
  } })
  await start()
  scheduleMail(page)
  await noticePreview(page)
  assert.equal(outbound.find(call => call.path === '/notifications/preview').data.scheduledAt, scheduledAt)
  assert.equal(page.data.previewSchedule, '2030年1月2日 00:10')
  page.confirmSend()
  page.setSchedule(event({ field: 'scheduleTime' }, '00:11'))
  await advance(3000)
  assert.equal(sendCalls().length, 0)
  assert.equal(page.data.preview, null)
  await page.buildPreview()
  page.confirmSend()
  await advance(3000)
  page.confirmSend()
  await advance(3000)
  assert.equal(sendCalls().length, 2)
  assert.equal(sendCalls()[1].data.scheduledAt, '2030-01-01T16:11:00.000Z')
  assert.equal(sendCalls()[0].data.requestId, sendCalls()[1].data.requestId)
})

test('拒绝无效、逾期、晚于截止时间或未获后端确认的定时预览', async () => {
  const { page, start, advance, outbound, sendCalls } = fixture()
  await start()
  page.chooseTemplate(event({}, 1))
  page.applyTemplate()
  page.chooseMembers(event({ id: memberId }))
  for (const date of ['2030-02-31', '1969-12-31']) {
    scheduleMail(page, date)
    await page.buildPreview()
    assert.match(page.data.actionError, /晚于当前时间/)
  }
  scheduleMail(page)
  page.setDue(event({ field: 'dueDate' }, '2030-01-02'))
  page.setDue(event({ field: 'dueTime' }, '00:10'))
  await page.buildPreview()
  assert.match(page.data.actionError, /早于邮件截止时间/)
  assert.ok(!outbound.some(call => call.path === '/notifications/preview'))
  page.clearDue()
  await page.buildPreview()
  assert.match(page.data.actionError, /服务器未确认/)
  assert.equal(page.data.preview, null)
  page.confirmSend()
  await advance(4000)
  assert.equal(sendCalls().length, 0)
})

test('发送详情显示预约结果，取消后刷新状态，重试只对可重试的失败邮件开放', async () => {
  const cancelled = '2030-01-01T16:00:00.000Z'
  let cancelledAt = null
  let status = 'QUEUED'
  let attempts = 0
  const { page, start, outbound } = fixture({ intercept(path) {
    if (path.startsWith('/notifications?box=sent')) {
      return { items: [{ id: sourceId, scheduledAt, cancelledAt }], hasMore: false }
    }
    if (path === '/notifications/' + sourceId) {
      return { id: sourceId, scheduledAt, cancelledAt, canCancel: status === 'QUEUED',
        recipients: [{ id: memberId, emailStatus: status, emailReason: cancelledAt ? 'SCHEDULE_CANCELLED' : null, attempts }] }
    }
    if (path.endsWith('/cancel')) {
      status = 'SKIPPED'; cancelledAt = cancelled
      return { message: '预约已取消' }
    }
    if (path.endsWith('/retry')) {
      status = 'QUEUED'
      return { message: '已重新排队' }
    }
  } })
  const open = () => page.openSentMail(event({ id: sourceId }))
  await start()
  await page.toggleHistory()
  await open()
  assert.equal(page.data.sentDetail.scheduledLabel, '2030年1月2日 00:10')
  assert.equal(page.data.sentDetail.canCancel, true)
  await page.manageSentMail(event({ action: 'cancel' }))
  assert.equal(page.data.records[0].cancelledAt, cancelled)
  assert.equal(page.data.sentDetail.canCancel, false)
  assert.equal(page.data.sentDetail.recipients[0].reason, '定时预约已取消')
  await page.manageSentMail(event({ action: 'cancel' }))
  assert.equal(outbound.filter(call => call.path.endsWith('/cancel') && call.method === 'POST').length, 1)

  cancelledAt = null
  status = 'UNKNOWN'
  attempts = 1
  page.closeSentMail()
  await open()
  assert.equal(page.data.sentDetail.canRetry, false)
  await page.manageSentMail(event({ action: 'retry' }))
  assert.ok(!outbound.some(call => call.path.endsWith('/retry')))
  status = 'FAILED'
  page.closeSentMail()
  await open()
  assert.equal(page.data.sentDetail.canRetry, true)
  await page.manageSentMail(event({ action: 'retry' }))
  assert.equal(outbound.filter(call => call.path.endsWith('/retry') && call.method === 'POST').length, 1)
  assert.equal(page.data.sentDetail.canRetry, false)
})
