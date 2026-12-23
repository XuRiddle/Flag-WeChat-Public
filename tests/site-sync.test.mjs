import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const tap = key => ({ currentTarget: { dataset: { key } } })
const change = (key, value) => ({ ...tap(key), detail: { value } })
const ui = { messageOf: error => error.message, feedback() {} }
const plain = value => JSON.parse(JSON.stringify(value))
class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }

test('注册读取自定义部门和跨部门职务，旧服务缺少目录时保留原组别', async () => {
  const departments = [
    { id: 'training', parentId: null, name: '训练组', legacyDutyGroup: 'TRAINING' },
    { id: 'child', parentId: 'training', name: '自定义分部', legacyDutyGroup: null },
    { id: 'support', parentId: null, name: '保障组', legacyDutyGroup: 'LOGISTICS' },
  ]
  const catalog = { revision: 4, departments, positions: [{ code: 'P_FIXTURE', departmentId: 'support', name: '协作员' }] }
  const submitted = []
  const options = { accepting: true, allowedCategories: ['FORMAL'], message: '', semester: { name: '测试学期' } }
  const fields = await loadLibrary('profile-fields')
  const api = {
    ApiError,
    async api(path, optionsForRequest) {
      if (path === '/registration/options') return options
      if (path === '/public/organization-catalog') return catalog
      if (path === '/registration') {
        submitted.push(plain(optionsForRequest.data))
        return { message: '已提交', application: { status: 'PENDING' } }
      }
      throw new Error('Unexpected route: ' + path)
    },
  }
  const organization = await loadLibrary('organization', { api, 'profile-fields': fields })
  const colleges = await loadLibrary('colleges')
  const page = await loadPage('registration', { api, colleges, organization, format: { memberLabel: name => name }, ui })
  await page.onLoad({})
  page.input(change('studentNo', '1234567890'))
  page.input(change('password', 'fixture-password'))
  page.input(change('displayName', '测试姓名'))
  const choose = (key, id) => {
    const picker = page.data.pickers.find(item => item.key === key)
    const index = picker.choices.findIndex(item => item.code === id)
    assert.notEqual(index, -1, key + ' ' + id)
    page.select(change(key, index))
  }
  choose('college', '第一书院')
  choose('memberType', 'formal')
  choose('primaryDepartmentId', 'training')
  page.checkRoles({ detail: { value: ['P_FIXTURE'] } })
  choose('primaryDepartmentId', 'child')
  await page.submit()
  assert.equal(submitted[0].primaryDepartmentId, 'child')
  assert.equal(submitted[0].dutyGroup, 'TRAINING')
  assert.deepEqual(submitted[0].positionCodes, ['P_FIXTURE'])

  const oldApi = { ApiError, async api(path) {
    if (path === '/registration/options') return options
    throw new ApiError('Not Found', 404)
  } }
  const legacyOrg = await loadLibrary('organization', { api: oldApi, 'profile-fields': fields })
  const legacy = await loadPage('registration', { api: oldApi, colleges, organization: legacyOrg, format: { memberLabel: name => name }, ui })
  await legacy.onLoad({})
  assert.ok(legacy.data.pickers.some(item => item.key === 'dutyGroup'))
  assert.ok(!legacy.data.pickers.some(item => item.key === 'primaryDepartmentId'))
})

test('保存手机号和书院时保留邮箱草稿，书院更新携带最新版本', async () => {
  const fields = await loadLibrary('profile-fields')
  const remote = { displayName: '测试姓名', username: 'fixture', phone: '2025550100', email: 'old@example.invalid',
    college: '第一书院', colleges: ['第一书院', '第二书院'], collegeRevision: 5 }
  const writes = []
  const api = { ApiError, requireUser: async () => ({ id: 'self' }), async api(_path, options) {
    if (!options) return { ...remote }
    writes.push(plain(options.data))
    Object.assign(remote, options.data)
    if ('college' in options.data) remote.collegeRevision++
    return { message: '已保存' }
  } }
  const page = await loadPage('profile', { api, 'profile-fields': fields, ui })
  await page.onLoad()
  page.changeText(change('phone', '2025550101'))
  page.changeText(change('email', 'draft@example.invalid'))
  await page.saveContact(tap('phone'))
  const college = page.data.sections.flatMap(section => section.items).find(item => item.key === 'college')
  await page.changeChoice(change('college', college.choices.findIndex(option => option.value === '第二书院')))
  assert.deepEqual(writes, [{ phone: '2025550101' }, { college: '第二书院', expectedRevision: 5 }])
  assert.equal(page.data.profile.collegeRevision, 6)
  assert.equal(page.data.contactDirty.email, true)
  assert.equal(page.data.sections.flatMap(section => section.items).find(item => item.key === 'email').value, 'draft@example.invalid')
})

test('小程序邮件预览按后端格式上传中文草稿和多张原图', async () => {
  const gif = Uint8Array.of(71, 73, 70, 56, 57, 97, 1, 2)
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3)
  const files = { '/one': gif, '/two': png }
  const wx = { getFileSystemManager: () => ({
    readFile: ({ filePath, success }) => success({ data: files[filePath].buffer }),
  }) }
  const requests = []
  const api = { api: async (path, options) => { requests.push({ path, options }); return { ok: true } } }
  const notifications = { mailRequestId: async () => 'cb3f35b9-c594-4ce8-8cc0-1675dea2a32b' }
  const mail = await loadLibrary('mail-images', { api, notifications }, { wx, ArrayBuffer, Uint8Array })
  const draft = { title: '测试标题', scheduledAt: '2030-12-12T02:00:00.000Z' }
  const result = await mail.mailImageRequest('/notifications/preview', draft, [
    { path: '/one', name: '一.gif', size: gif.length }, { path: '/two', name: '二.png', size: png.length },
  ], { maxImageMiB: 3, maxTotalMiB: 8 })
  assert.equal(result.ok, true)
  assert.equal(requests[0].path, '/notifications/preview')
  const request = requests[0].options
  const form = await new Response(request.data, { headers: { 'Content-Type': request.contentType } }).formData()
  assert.deepEqual(JSON.parse(form.get('draft')), draft)
  const attachments = form.getAll('images')
  assert.deepEqual(attachments.map(file => file.type), ['image/gif', 'image/png'])
  assert.deepEqual(new Uint8Array(await attachments[0].arrayBuffer()), gif)
  assert.deepEqual(new Uint8Array(await attachments[1].arrayBuffer()), png)
})
