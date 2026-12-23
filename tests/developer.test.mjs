import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const access = await loadLibrary('management-access')

test('开发者中心独立于队务管理角色，切换账号后重新校验', async () => {
  let user = { role: 'admin', systemAccessLevel: 'TEAM' }
  const paths = []
  const page = await loadPage('developer', {
    api: {
      requireUser: async () => user,
      api: async path => { paths.push(path); return { serverTime: '2026-11-27T00:00:00Z' } },
    },
    format: { dateTimeLabel: String },
    'management-access': access,
  })
  await page.onShow()
  assert.equal(page.data.allowed, false)
  assert.equal(paths.length, 0)
  user = { role: 'member', systemAccessLevel: 'DEVELOPER' }
  await page.onShow()
  assert.equal(page.data.allowed, true)
  assert.deepEqual(paths, ['/developer/overview'])
  page.onHide()
  assert.equal(page.data.overview, null)
  user = { role: 'member', systemAccessLevel: 'TEAM' }
  await page.onShow()
  assert.equal(page.data.allowed, false)
  assert.equal(paths.length, 1)
})

test('日志按已提交的搜索词分页并忽略离开页面后的响应', async () => {
  let complete
  const paths = []
  const page = await loadPage('developer', {
    api: {
      requireUser: async () => ({ role: 'member', systemAccessLevel: 'DEVELOPER' }),
      api: async path => {
        paths.push(path)
        if (path.includes('offset=20')) return new Promise(resolve => { complete = resolve })
        return { items: [{ id: '1', actionLabel: '修改队员', details: { raw: 'internal' } }], total: 21 }
      },
    },
    format: { dateTimeLabel: () => '' },
    'management-access': access,
  })
  await page.onLoad({ tab: 'logs' })
  await page.onShow()
  await page.chooseModule({ detail: { value: page.data.modules.findIndex(module => module.id === 'organization') } })
  page.editSearch({ detail: { value: '  张 & 李  ' } })
  await page.searchLogs()
  assert.equal(page.data.pages, 2)
  assert.equal(page.data.logs[0].action, '修改队员')
  assert.equal('details' in page.data.logs[0], false)
  page.editSearch({ detail: { value: '未提交搜索' } })
  const next = page.turnPage({ currentTarget: { dataset: { step: '1' } } })
  await new Promise(resolve => setImmediate(resolve))
  const url = new URL(paths.at(-1), 'http://example.invalid')
  assert.equal(url.searchParams.get('offset'), '20')
  assert.equal(url.searchParams.get('search'), '张 & 李')
  assert.equal(url.searchParams.get('module'), 'organization')
  page.onHide()
  complete({ items: [{ id: 'late' }], total: 21 })
  await next
  assert.equal(page.data.logs.length, 0)
})

test('委派设置和日志各自授权，局部授权和个人拒绝不跨越全队授权', async () => {
  let user = { role: 'member', systemAccessLevel: 'TEAM', capabilities: ['developer.settings.manage', 'audit.logs.read'], globalCapabilities: ['audit.logs.read'] }
  const paths = []
  const page = await loadPage('developer', {
    api: { requireUser: async () => user, api: async path => {
      paths.push(path)
      return path.startsWith('/admin/') ? { items: [], total: 0 } : { serverTime: '' }
    } },
    format: { dateTimeLabel: String },
    'management-access': access,
  })
  await page.onShow()
  assert.equal(page.data.tab, 'logs')
  assert.equal(page.data.canManageSettings, false)
  assert.match(paths[0], /^\/admin\/audit-logs\?/)
  user = { ...user, globalCapabilities: ['developer.settings.manage', 'audit.logs.read'],
    capabilityOverrides: [{ capabilityCode: 'audit.logs.read', effect: 'DENY' }] }
  await page.onShow()
  assert.equal(page.data.tab, 'overview')
  assert.equal(page.data.canReadLogs, false)
  assert.equal(page.data.canEditSchema, false)
  assert.equal(paths.at(-1), '/developer/overview')
  assert.equal(access.canOpenDeveloperCenter({ ...user, role: 'observer' }), false)
})
