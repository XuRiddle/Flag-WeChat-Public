import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const access = await loadLibrary('management-access')
const tap = dataset => ({ currentTarget: { dataset } })
const input = value => ({ detail: { value } })
const semester = { name: '活动学期', status: 'ACTIVE' }

async function manager(user, api) {
  return loadPage('team-management', {
    api: { requireUser: async () => user, api, ApiError: Error },
    format: { chinaDate: () => '2026-12-12', memberLabel: String },
    'management-access': access,
    ui: { feedback() {}, confirmAction: async () => true, messageOf: error => error.message },
  }, { wx: { nextTick: callback => callback(), pageScrollTo() {} } })
}

test('队伍管理入口只打开本人有权查看的栏目，失效直达链接回退到可访问栏目', async () => {
  const paths = []
  const person = { role: 'member', capabilities: ['attendance.read.managed'] }
  const page = await manager(person, async path => {
    paths.push(path)
    return { semester, groups: [] }
  })
  page.onLoad({ tab: 'squadrons' })
  await page.onShow()
  assert.equal(page.data.tab, 'training-groups')
  assert.equal(page.data.tabs.length, 1)
  assert.equal(page.data.canCreate, false)
  await page.chooseTab(tap({ id: 'squads' }))
  await page.openEditor(tap({}))
  assert.deepEqual(paths, ['/training-groups'])
})

test('备赛小组编辑保留筛选外勾选，当前使用中的组员在概览去重', async () => {
  const person = { role: 'member', capabilities: ['attendance.read.managed', 'attendance.manage'] }
  const members = [{ id: 'a', displayName: '张三' }, { id: 'b', displayName: '李四' }]
  const rows = [
    { id: '1', revision: 4, status: 'ACTIVE', name: '甲队', description: '', members, memberCount: 2 },
    { id: '2', revision: 1, status: 'ACTIVE', name: '乙队', description: '', members: members.slice(1), memberCount: 1 },
  ]
  const calls = []
  const page = await manager(person, async (path, options) => {
    calls.push({ path, options })
    if (options?.method) return { message: '保存成功' }
    if (path.endsWith('/candidates')) return members
    return { semester, groups: rows }
  })
  page.onLoad({})
  await page.onShow()
  assert.equal(page.data.groupMembers, 2)
  await page.openEditor(tap({ id: '1' }))
  page.editPeopleSearch(input('李'))
  page.selectPeople(input([]))
  assert.deepEqual(Array.from(page.data.editor.memberIds), ['a'])
  await page.save()
  const write = calls.find(call => call.options)
  assert.equal(write.path, '/training-groups/1')
  assert.equal(write.options.method, 'PATCH')
  assert.equal(write.options.data.expectedRevision, 4)
  assert.deepEqual(Array.from(write.options.data.memberIds), ['a'])
})

test('只有中队成员变更才提交完整名单，未取得完整名单的中队仅编辑基本信息', async () => {
  const writes = []
  const page = await manager({ role: 'leader', capabilities: ['organization.squadron.manage'] }, async (path, options) => {
    if (options) { writes.push({ path, options }); return { message: '保存成功' } }
    return { semester, members: [{ id: 'a', displayName: '张三', squadronId: '1' }],
      squadrons: [{ id: '1', code: '26', name: '26 中队', entryYear: 2026, status: 'ACTIVE', activeMemberCount: 2 }] }
  })
  page.onLoad({})
  await page.onShow()
  await page.openEditor(tap({ id: '1' }))
  assert.equal(page.data.editor.choosePeople, false)
  await page.save()
  assert.equal(writes[0].path, '/organization/squadrons/1')
  assert.equal('memberIds' in writes[0].options.data, false)
})

test('分队管理仅向管理范围内的待处理请求提交分队审批', async () => {
  const writes = []
  const page = await manager({ role: 'leader', capabilities: ['organization.squad.read.managed', 'organization.squad.manage'] },
    async (path, options) => {
      if (options) { writes.push({ path, options }); return { message: '已处理' } }
      if (path === '/squads') return { semester, canConfigure: false, squads: [], squadronOptions: [], captainCandidates: [] }
      return {
        semester, canJoin: false, canManage: true, myInvitations: [],
        managedSquads: [{ id: '1', name: '一分队', status: 'ACTIVE', members: [],
          joinRequests: [{ id: 'join', requestType: 'APPLICATION', displayName: '张三' }],
          exitRequests: [{ id: 'exit', displayName: '李四' }],
        }],
      }
    })
  page.onLoad({})
  await page.onShow()
  assert.deepEqual(Array.from(page.data.reviewRows, row => row.kind), ['join', 'exit'])
  await page.reviewMembership(tap({ id: 'elsewhere', kind: 'join', decision: 'ACCEPT' }))
  await page.reviewMembership(tap({ id: 'exit', kind: 'exit', decision: 'REJECT' }))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].path, '/squad-memberships/exit-requests/exit/review')
  assert.equal(writes[0].options.data.decision, 'REJECT')
})
