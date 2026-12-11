import { api, requireUser } from '../../lib/api'
import { canManageMembers, canReadMembers } from '../../lib/management-access'
import { memberAccountState, memberIdentity, type MemberRecord } from '../../lib/member-admin'
import { matchesMember, memberCategories } from '../../lib/scoring'
import { messageOf, type Input, type Tap, type NumberPicker } from '../../lib/ui'

const statuses = [
  { value: 'active', label: '启用账号' }, { value: 'inactive', label: '已停用或到期' },
  { value: 'departed', label: '已退队' }, { value: '', label: '全部' },
]
type MemberRow = Pick<MemberRecord, 'id' | 'username' | 'displayName' | 'studentNo' | 'memberType' | 'orgUnit'> &
  ReturnType<typeof memberAccountState> & { identity: string }

Page({
  data: {
    loading: true, error: '', allowed: false, canCreate: false, search: '', status: 'active', category: 0,
    statuses, memberCategories, members: [] as MemberRow[], rows: [] as MemberRow[],
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      if (!canReadMembers(user)) {
        this.setData({ allowed: false, canCreate: false, members: [], rows: [], error: '当前账号无权查看队员资料' })
        return
      }
      const members = await api<MemberRecord[]>('/members')
      const rows = members.map(member => ({
        id: member.id, username: member.username, displayName: member.displayName, studentNo: member.studentNo,
        memberType: member.departureId ? 'retired' : member.memberType,
        orgUnit: member.orgUnit, ...memberAccountState(member), identity: memberIdentity(member),
      }))
      this.setData({ members: rows, allowed: true, canCreate: canManageMembers(user) })
      this.applyFilters()
    } catch (error) {
      this.setData({ members: [], rows: [], error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  search(event: Input) { this.setData({ search: event.detail.value }); this.applyFilters() },
  chooseStatus(event: Tap) { this.setData({ status: event.currentTarget.dataset.value }); this.applyFilters() },
  chooseCategory(event: NumberPicker) { this.setData({ category: Number(event.detail.value) }); this.applyFilters() },

  applyFilters() {
    const { members, status, search, category } = this.data
    const query = search.trim().toLowerCase()
    const identity = memberCategories[category]?.value ?? ''
    this.setData({ rows: members.filter(member => (!status || member.state === status)
      && matchesMember(member, '', identity)
      && (matchesMember(member, query, '') || member.studentNo?.toLowerCase().includes(query))) })
  },
})
