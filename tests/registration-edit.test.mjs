import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

test('查询凭据变更会清空申请，重新查询后才能按对应版本修改资料', async () => {
  const application = {
    studentNo: '100001', revision: 4, status: 'PENDING', displayName: '测试队员',
    college: '第一书院', memberType: 'reserve_first', gradeLabel: '大一', positionCodes: [],
  }
  const writes = []
  const page = await loadPage('registration', {
    colleges: await loadLibrary('colleges'),
    api: { api: (path, options) => {
      if (path === '/registration/revise') writes.push(options.data)
      return { application, message: '已保存' }
    } },
    format: { memberLabel: () => '预备役' },
    ui: { feedback() {} },
  })
  const input = (key, value) => page.input({ currentTarget: { dataset: { key } }, detail: { value } })
  page.setData({ mode: 'query', options: { accepting: true, allowedCategories: ['RESERVE'] } })
  input('studentNo', application.studentNo)
  input('password', 'fixture-password')
  await page.query()
  assert.equal(page.data.application, application)

  input('studentNo', '')
  assert.equal(page.data.application, null)
  page.edit()
  assert.equal(page.data.mode, 'query')
  input('studentNo', application.studentNo)
  await page.query()
  input('password', 'updated-password')
  assert.equal(page.data.application, null)
  page.edit()
  await page.submit()
  assert.equal(page.data.mode, 'query')
  assert.equal(writes.length, 0)

  await page.query()
  page.edit()
  assert.equal(page.data.mode, 'revise')
  await page.submit()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].studentNo, application.studentNo)
  assert.equal(writes[0].expectedRevision, application.revision)
  assert.equal(writes[0].profile.displayName, application.displayName)
})
