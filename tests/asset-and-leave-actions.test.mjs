import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPage } from './page-fixture.mjs'

const tap = (id, operation) => ({ currentTarget: { dataset: { id, operation } } })

test('确认出库保留三秒，撤销、切换列表或离开页面会取消提交', async () => {
  const writes = []
  let tick
  const page = await loadPage('asset-records', {
    api: { api: (path, options) => { writes.push({ path, options }); return { message: '已出库' } } },
    ui: { feedback() {} },
  }, {
    setInterval(callback, delay) { assert.equal(delay, 1000); tick = callback; return 1 },
    clearInterval() { tick = undefined },
  })
  page.load = async () => {}
  page.data.rows = [{ id: 'test-loan', kind: 'borrow', dispatch: true }]
  const dispatch = tap('test-loan', 'dispatch')
  for (const cancel of [
    () => page.cancelDispatch(), () => page.onHide(), () => page.onUnload(),
    () => page.chooseTab({ currentTarget: { dataset: { tab: 'borrow' } } }),
  ]) {
    page.filter('review')
    const action = page.act(dispatch)
    tick()
    assert.equal(page.data.dispatchSeconds, 2)
    cancel()
    await action
    assert.equal(tick, undefined)
    assert.equal(writes.length, 0)
  }
  page.filter('review')
  const action = page.act(dispatch)
  await page.act(dispatch)
  tick()
  tick()
  assert.equal(writes.length, 0)
  tick()
  await action
  assert.equal(writes.length, 1)
  assert.equal(writes[0].path, '/assets/loan-requests/test-loan/dispatch')
  assert.equal(writes[0].options.method, 'PATCH')
})

test('借用范围变更后仍可说明原因驳回，不能批准原申请', async () => {
  const writes = []
  const page = await loadPage('asset-records', {
    api: { api: (path, options) => { writes.push({ path, options }); return { message: '已处理' } } },
    ui: { reviewNote: async () => '借用范围已调整', feedback() {} },
  })
  page.load = async () => {}
  page.data.visible = [{ id: 'test-loan', kind: 'borrow', review: true, blocked: true }]
  await page.act(tap('test-loan', 'approve'))
  assert.equal(writes.length, 0)
  await page.act(tap('test-loan', 'reject'))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].options.data.status, 'REJECTED')
})

test('清空场次后忽略尚未返回的审批人，提交不会使用上一场训练', async () => {
  let finishRouting
  const calls = []
  const page = await loadPage('leave-form', {
    api: { api: path => { calls.push(path); return new Promise(resolve => { finishRouting = resolve }) } },
  })
  page.data.options = [{ id: 'initial-training' }]
  page.data.typeIndex = 0
  page.data.reason = '个人时间安排冲突'
  const pending = page.chooseTraining({ detail: { value: '1' } })
  await page.chooseTraining({ detail: { value: '0' } })
  assert.equal(page.data.checking, false)
  finishRouting({ routingLabel: '原审批人', eligibleApproverNames: ['审批人'] })
  await pending
  assert.equal(page.data.selection, -1)
  assert.equal(page.data.routingLabel, '')
  await page.submit()
  assert.equal(calls.length, 1)
})
