import { api, requireUser } from '../../lib/api'
import { memberLabel } from '../../lib/format'
import { departmentTree, type Department } from '../../lib/organization'
import { canReadAppointments } from '../../lib/management-access'
import type { VisitorOverview } from '../../lib/types'
import { messageOf, type Input } from '../../lib/ui'

type Person = { key: string; name: string; identity: string; organization: string; positions: string }
type Group = { id: string; name: string; memberCount: number }
type Organization = {
  semester: { name: string } | null
  dutyGroups: { code: string; name: string }[]
  positionOptions: { code: string; name: string }[]
  departments?: Department[]
  squadrons: Array<{ id: string; name: string; status: string; activeMemberCount: number }>
  members: Array<{ id: string; displayName: string; memberType: string; dutyGroup: string | null; primaryDepartmentId?: string | null; squadronName: string | null; positionCodes: string[]; currentPositionCodes?: string[] }>
}

Page({
  data: {
    loading: true, busy: false, ready: false, error: '', semester: '', search: '',
    squadrons: [] as Group[], squads: [] as Group[], members: [] as Person[], visible: [] as Person[],
    departments: [] as ReturnType<typeof departmentTree>, canManageAppointments: false,
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.ready, error: '' })
    try {
      const user = await requireUser()
      if (!user) return
      if (user.role === 'observer') {
        const result = await api<VisitorOverview>('/visiting')
        this.setData({
          semester: result.semester?.name ?? '未设置学期', squadrons: result.squadrons, squads: result.squads,
          departments: [], canManageAppointments: false,
          members: result.members.map((person, index) => ({
            key: String(index), name: person.displayName, identity: memberLabel(person.memberType),
            organization: [person.squadronName, ...person.squadNames].filter(Boolean).join(' · '),
            positions: person.positions.join('、'),
          })),
        })
      } else {
        const result = await api<Organization>('/organization')
        const names = new Map(result.positionOptions.map(item => [item.code, item.name]))
        const groups = new Map(result.dutyGroups.map(item => [item.code, item.name]))
        const departments = departmentTree(result.departments ?? []).filter(item => item.enabled)
        const departmentsById = new Map(departments.map(item => [item.id, item.path]))
        this.setData({
          semester: result.semester?.name ?? '未设置学期', squads: [],
          departments,
          canManageAppointments: Boolean(result.departments && canReadAppointments(user)),
          squadrons: result.squadrons.filter(item => item.status === 'ACTIVE').map(item => ({
            id: item.id, name: item.name, memberCount: item.activeMemberCount,
          })),
          members: result.members.map(person => ({
            key: person.id, name: person.displayName, identity: memberLabel(person.memberType),
            organization: [person.squadronName, departmentsById.get(person.primaryDepartmentId ?? '') ?? groups.get(person.dutyGroup ?? '')]
              .filter(Boolean).join(' · '),
            positions: [...new Set(person.currentPositionCodes ?? person.positionCodes)].map(code => names.get(code)).filter(Boolean).join('、'),
          })),
        })
      }
      this.setData({ ready: true })
      this.filter(this.data.search)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  editSearch(event: Input) { this.filter(event.detail.value) },

  filter(search: string) {
    const keyword = search.trim()
    const visible = this.data.members.filter(item => (item.name + ' ' + item.organization + ' ' + item.positions).includes(keyword))
    this.setData({ search, visible })
  },
})
