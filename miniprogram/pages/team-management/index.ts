import { api, ApiError, requireUser } from '../../lib/api'
import { chinaDate, memberLabel } from '../../lib/format'
import { accessibleTeamManagementTabs } from '../../lib/management-access'
import { confirmAction, feedback, messageOf, reviewNote, type Input, type NumberPicker, type Tap } from '../../lib/ui'
import type { User } from '../../lib/types'

type Tab = ReturnType<typeof accessibleTeamManagementTabs>[number]['id']
type Semester = { name: string; status: string } | null
type TeamMember = {
  id: string; displayName: string; username?: string; memberType?: string
  squadronName?: string | null; squadronId?: string | null; orgUnit?: string | null
}
type TeamStatus = 'ACTIVE' | 'ARCHIVED' | 'SEALED'
type Group = { id: string; name: string; description: string; status: TeamStatus; revision: number; memberCount: number; members: TeamMember[] }
type Squadron = { id: string; code: string; name: string; notes?: string | null; entryYear: number; status: TeamStatus; activeMemberCount: number }
type Squad = {
  id: string; name: string; traineeSquadronName: string; traineeSquadronId: string
  captains: TeamMember[]; status: TeamStatus; memberCount: number
}
type SquadRequest = { id: string; squadName?: string; displayName?: string; status?: string; note?: string; reason?: string; requestType?: string }
type ReviewRow = { id: string; kind: 'invitation' | 'join' | 'exit'; title: string; detail: string; canAccept: boolean }
type SquadMemberships = {
  semester: Semester; canJoin: boolean; canManage: boolean
  managedSquads: Array<{ id: string; name: string; status: TeamStatus; members: TeamMember[]; joinRequests: SquadRequest[]; exitRequests: SquadRequest[] }>
  myMembership: { name: string; traineeSquadronName: string; captains: TeamMember[]; pendingExitRequestId?: string } | null
  availableSquads: Array<{ id: string; name: string; traineeSquadronName: string; hasPendingApplication: boolean }>
  myInvitations: SquadRequest[]; myApplications: SquadRequest[]
}
type SquadOverview = {
  semester: Semester; canConfigure: boolean; squads: Squad[]
  squadronOptions: Array<{ id: string; name: string }>; captainCandidates: TeamMember[]
}
type Entry = {
  id: string; name: string; detail: string; notes: string; status: TeamStatus; statusLabel: string
  memberCount: number; members: TeamMember[]; captains: TeamMember[]; canEdit: boolean; canArchive: boolean
  code?: string; entryYear?: number; revision?: number; traineeSquadronId?: string; canEditMembers?: boolean
}
type Editor = {
  id: string; name: string; notes: string; code: string; entryYear: string; squadronIndex: number
  revision?: number; choosePeople: boolean; peopleLabel: string; memberIds: string[]
}
type Candidate = TeamMember & { description: string; checked: boolean; ineligible?: boolean }
type Option = TeamMember & { ineligible?: boolean }
type Checks = WechatMiniprogram.CustomEvent<{ value: string[] }>
type Write = { method: 'POST' | 'PATCH' | 'DELETE'; data: Record<string, unknown> }

const states = [{ id: '', label: '全部状态' }, { id: 'ACTIVE', label: '使用中' }, { id: 'ARCHIVED', label: '已归档' }, { id: 'SEALED', label: '已封存' }]
const squadMembershipPath = '/squad-memberships'
const statusLabel = (status: TeamStatus) => states.find(item => item.id === status)?.label ?? status

function searchMember(member: TeamMember) {
  return [member.displayName, member.username, member.squadronName, member.orgUnit].filter(Boolean).join(' ').toLowerCase()
}

Page({
  request: 0,
  active: true,
  candidates: [] as Option[],
  initialTab: '' as string,
  data: {
    tabs: [] as ReturnType<typeof accessibleTeamManagementTabs>, tab: '' as Tab | '',
    loading: true, ready: false, busy: false, error: '', actionError: '', semester: '',
    rows: [] as Entry[], visible: [] as Entry[], activeCount: 0, archivedCount: 0, groupMembers: 0,
    search: '', stateIndex: 0, states, expandedId: '',
    registrations: null as SquadMemberships | null, canEditSquadMembership: false, reviewRows: [] as ReviewRow[],
    canCreate: false, canPublish: false, canConfigure: false, groupWritable: false,
    squadronOptions: [] as SquadOverview['squadronOptions'],
    editor: null as Editor | null, peopleSearch: '', visiblePeople: [] as Candidate[],
  },

  onLoad(query) { this.initialTab = query.tab ?? '' },
  onShow() { if (!this.data.editor) return this.load() },
  onUnload() { this.active = false; this.request++ },
  async onPullDownRefresh() {
    try {
      if (!this.data.editor) await this.load()
    } finally { wx.stopPullDownRefresh() }
  },

  async load() {
    if (!this.active || this.data.busy) return
    const request = ++this.request
    this.setData({ ready: false, loading: true, error: '', actionError: '', registrations: null })
    try {
      const user = await requireUser()
      if (request !== this.request || !user) return
      const tabs = accessibleTeamManagementTabs(user)
      const tab = tabs.find(item => item.id === (this.data.tab || this.initialTab))?.id ?? tabs[0]?.id
      const visibleStates = tab === 'training-groups' ? states : states.slice(0, 3)
      this.setData({ tabs, tab: tab ?? '', states: visibleStates,
        stateIndex: tab === this.data.tab && visibleStates[this.data.stateIndex] ? this.data.stateIndex : 0 })
      if (!tab) throw new Error('当前账号没有队伍管理权限')
      if (tab === 'squadrons') await this.loadSquadrons(request)
      else if (tab === 'squads') await this.loadSquads(request, user)
      else await this.loadGroups(request, user)
      if (request === this.request) this.setData({ ready: true })
    } catch (error) {
      if (request === this.request) this.setData({ error: error instanceof ApiError && error.status === 404
        ? '当前服务尚未开放此栏目' : messageOf(error) })
    } finally {
      if (request === this.request) this.setData({ loading: false })
    }
  },

  async loadSquadrons(request: number) {
    const result = await api<{ semester: Semester; members: TeamMember[]; squadrons: Squadron[] }>('/organization')
    if (request !== this.request) return
    this.candidates = result.members
    const canEditRoster = ['ACTIVE', 'REVIEW'].includes(result.semester?.status ?? '')
    const rows = result.squadrons.map(item => {
      const members = result.members.filter(member => member.squadronId === item.id)
      return { ...item, notes: item.notes ?? '', detail: item.code + ' · ' + item.entryYear + ' 级',
        statusLabel: statusLabel(item.status), memberCount: item.activeMemberCount, members, captains: [],
        canEdit: true, canArchive: true, canEditMembers: canEditRoster && item.status === 'ACTIVE' && members.length === item.activeMemberCount }
    })
    this.updateRows(result.semester, rows, { canCreate: true })
  },

  async loadSquads(request: number, user: User) {
    const canRead = user.capabilities.includes('organization.squad.read.managed')
    const [overview, context] = await Promise.all([
      canRead ? api<SquadOverview>('/squads') : null,
      user.role === 'observer' ? null : api<SquadMemberships>(squadMembershipPath + '/context'),
    ])
    if (request !== this.request) return
    const semester = overview?.semester ?? context?.semester ?? null
    const open = semester?.status === 'ACTIVE'
    const canConfigure = Boolean(overview?.canConfigure && open && user.role !== 'observer')
    const managed = new Map(context?.managedSquads.map(item => [item.id, item]))
    this.candidates = overview?.captainCandidates ?? []
    const rows = (overview?.squads ?? []).map(item => ({
      ...item, notes: '', detail: item.traineeSquadronName, statusLabel: statusLabel(item.status), members: managed.get(item.id)?.members ?? [],
      canEdit: Boolean(open && (canConfigure || context?.canManage && managed.has(item.id))), canArchive: canConfigure,
    }))
    this.updateRows(semester, rows, { canCreate: canConfigure, canConfigure, canEditSquadMembership: Boolean(open && context),
      squadronOptions: overview?.squadronOptions ?? [], registrations: context, reviewRows: this.pendingRequests(context) })
  },

  pendingRequests(context: SquadMemberships | null): ReviewRow[] {
    if (!context) return []
    const invitations: ReviewRow[] = context.myInvitations.map(item => ({
      id: item.id, kind: 'invitation', title: (item.squadName ?? '分队') + '的入队邀请',
      detail: item.note ?? '', canAccept: !context.myMembership,
    }))
    if (!context.canManage) return invitations
    return [...invitations, ...context.managedSquads.flatMap(squad => [
      ...squad.joinRequests.filter(item => item.requestType === 'APPLICATION').map((item): ReviewRow => ({
        id: item.id, kind: 'join', title: (item.displayName ?? '队员') + '申请加入' + squad.name,
        detail: item.note ?? '', canAccept: squad.status === 'ACTIVE',
      })),
      ...squad.exitRequests.map((item): ReviewRow => ({
        id: item.id, kind: 'exit', title: (item.displayName ?? '队员') + '申请退出' + squad.name,
        detail: item.reason ?? '', canAccept: true,
      })),
    ])]
  },

  async loadGroups(request: number, user: User) {
    const result = await api<{ semester: Semester; groups: Group[] }>('/training-groups')
    if (request !== this.request) return
    const groupWritable = result.semester?.status === 'ACTIVE' && user.capabilities.includes('attendance.manage')
    const rows = result.groups.map(item => ({
      ...item, notes: item.description, detail: '', statusLabel: statusLabel(item.status), captains: [],
      canEdit: groupWritable && item.status === 'ACTIVE', canArchive: groupWritable && item.status !== 'SEALED',
    }))
    this.updateRows(result.semester, rows, { canCreate: groupWritable, canPublish: groupWritable, groupWritable })
  },

  updateRows(semester: Semester, rows: Entry[], flags: Partial<typeof this.data>) {
    const active = rows.filter(item => item.status === 'ACTIVE')
    this.setData({ rows, semester: semester?.name ?? '未设置学期', activeCount: active.length,
      archivedCount: rows.filter(item => item.status === 'ARCHIVED').length,
      groupMembers: new Set(active.flatMap(item => item.members.map(member => member.id))).size,
      canCreate: false, canPublish: false, groupWritable: false, canConfigure: false, canEditSquadMembership: false,
      ...flags,
    })
    this.renderRows()
  },

  chooseTab(event: Tap) {
    const tab = this.data.tabs.find(item => item.id === event.currentTarget.dataset.id)?.id
    if (!tab || this.data.busy || this.data.editor || this.data.tab === tab) return
    this.setData({ tab, stateIndex: 0, search: '', expandedId: '' })
    return this.load()
  },
  editSearch(event: Input) { this.setData({ search: event.detail.value }); this.renderRows() },
  chooseState(event: NumberPicker) { this.setData({ stateIndex: Number(event.detail.value) }); this.renderRows() },
  renderRows() {
    const keyword = this.data.search.trim().toLowerCase()
    const state = this.data.states[this.data.stateIndex]?.id
    this.setData({ visible: this.data.rows.filter((row: Entry) => (!state || row.status === state) &&
      (!keyword || [row.name, row.detail, row.notes, ...row.members.map(searchMember), ...row.captains.map(searchMember)]
        .some(text => text.toLowerCase().includes(keyword)))) })
  },
  expand(event: Tap) {
    const id = String(event.currentTarget.dataset.id ?? '')
    this.setData({ expandedId: this.data.expandedId === id ? '' : id })
  },

  async openEditor(event: Tap) {
    const id = String(event.currentTarget.dataset.id ?? '')
    const { busy, rows, tab, canCreate, canConfigure, squadronOptions, ready } = this.data
    const row = rows.find((item: Entry) => item.id === id)
    if (!ready || busy || this.data.editor || (id ? !row?.canEdit : !canCreate)) return
    this.setData({ actionError: '' })
    if (tab === 'training-groups') {
      this.setData({ busy: true })
      try {
        const candidates = await api<TeamMember[]>('/training-groups/candidates')
        if (!this.active) return
        const available = new Set(candidates.map(member => member.id))
        this.candidates = [...candidates, ...(row?.members ?? []).filter(member => !available.has(member.id))
          .map(member => ({ ...member, ineligible: true }))]
      } catch (error) {
        if (this.active) this.setData({ actionError: messageOf(error) })
        return
      } finally { if (this.active) this.setData({ busy: false }) }
    }
    const choosePeople = tab === 'training-groups' || (tab === 'squadrons' ? Boolean(row?.canEditMembers) : canConfigure)
    const people = tab === 'squads' ? row?.captains : row?.members
    this.setData({ editor: {
      id, name: row?.name ?? '', notes: row?.notes ?? '', code: row?.code ?? '',
      entryYear: String(row?.entryYear ?? chinaDate().slice(0, 4)), revision: row?.revision,
      squadronIndex: Math.max(0, squadronOptions.findIndex(item => item.id === row?.traineeSquadronId)),
      choosePeople, peopleLabel: tab === 'squads' ? '分队长' : '成员', memberIds: people?.map(member => member.id) ?? [],
    }, peopleSearch: '' })
    this.renderPeople()
    wx.nextTick(() => wx.pageScrollTo({ selector: '#team-entry-editor', duration: 160 }))
  },

  closeEditor() { if (!this.data.busy) this.setData({ editor: null, actionError: '' }) },
  editField(event: Input) {
    const key = event.currentTarget.dataset.key
    if (this.data.editor && !this.data.busy && ['name', 'code', 'notes', 'entryYear'].includes(key)) {
      this.setData({ ['editor.' + key]: event.detail.value })
    }
  },
  chooseSquadron(event: NumberPicker) { this.setData({ 'editor.squadronIndex': Number(event.detail.value) }) },
  editPeopleSearch(event: Input) { this.setData({ peopleSearch: event.detail.value }); this.renderPeople() },
  selectPeople(event: Checks) {
    const { editor, visiblePeople } = this.data
    if (!editor || this.data.busy) return
    const visible = new Set(visiblePeople.map((member: Candidate) => member.id))
    const present = editor.memberIds.filter(id => !visible.has(id))
    const selected = visiblePeople.filter(member => (!member.ineligible || member.checked) && event.detail.value.includes(member.id))
    this.setData({ 'editor.memberIds': [...new Set([...present, ...selected.map(member => member.id)])] })
    this.renderPeople()
  },
  renderPeople() {
    const keyword = this.data.peopleSearch.trim().toLowerCase()
    const selected = new Set(this.data.editor?.memberIds ?? [])
    const candidates: Option[] = this.candidates
    const visiblePeople = this.data.editor?.choosePeople ? candidates.filter(member => !keyword || searchMember(member).includes(keyword))
      .map(member => ({ ...member, checked: selected.has(member.id),
        description: [member.ineligible ? '成员已超出可选范围' : '', member.memberType ? memberLabel(member.memberType) : '',
          member.squadronName, member.orgUnit].filter(Boolean).join(' · '),
      })) : []
    this.setData({ visiblePeople })
  },

  save() {
    const { editor, tab, squadronOptions } = this.data
    if (!editor || this.data.busy) return
    const code = editor.code.trim()
    const name = editor.name.trim() || (tab === 'squadrons' && !editor.id && code ? code.toUpperCase() + '中队' : '')
    const notes = editor.notes.trim()
    const method = editor.id ? 'PATCH' : 'POST'
    if (name.length < 2) { this.setData({ actionError: '名称至少需要两个字符' }); return }
    const { memberIds } = editor
    if (tab === 'training-groups') {
      if ((this.candidates as Option[]).some(member => member.ineligible && memberIds.includes(member.id))) {
        this.setData({ actionError: '请先移除已超出可选范围的成员' }); return
      }
      if (memberIds.length > 500) { this.setData({ actionError: '每个小组最多可选 500 名成员' }); return }
      return this.write('/training-groups' + (editor.id ? '/' + editor.id : ''), { method,
        data: { name, description: notes, memberIds, ...(editor.id ? { expectedRevision: editor.revision } : {}) } })
    }
    if (tab === 'squadrons') {
      const base = '/organization/squadrons'
      if (!editor.id) {
        const entryYear = Number(editor.entryYear)
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(code) || !Number.isInteger(entryYear) || entryYear < 2000 || entryYear > 2100) {
          this.setData({ actionError: '请填写有效中队编号及 2000 至 2100 年的入队年份' }); return
        }
        return this.write(base, { method, data: { name, notes, entryYear, code } })
      }
      if (memberIds.length > 500) { this.setData({ actionError: '每个中队最多可选 500 名成员' }); return }
      const original = this.data.rows.find((item: Entry) => item.id === editor.id)?.members ?? []
      const configure = editor.choosePeople && (original.length !== memberIds.length || original.some(member => !memberIds.includes(member.id)))
      return this.write(base + '/' + editor.id + (configure ? '/configuration' : ''), { method,
        data: { name, notes, ...(configure ? { memberIds } : {}) } })
    }
    const traineeSquadronId = squadronOptions[editor.squadronIndex]?.id
    if (!editor.id && !traineeSquadronId) { this.setData({ actionError: '请选择预备役所属中队' }); return }
    if (memberIds.length > 12) { this.setData({ actionError: '每个分队最多可设置 12 名分队长' }); return }
    return this.write('/squads' + (editor.id ? '/' + editor.id : ''), { method,
      data: { name, ...(!editor.id ? { traineeSquadronId } : {}), ...(editor.choosePeople ? { captainIds: memberIds } : {}) } })
  },

  async changeStatus(event: Tap) {
    const { id, action } = event.currentTarget.dataset
    const { tab, rows, busy } = this.data
    const request = this.request
    const row = rows.find((item: Entry) => item.id === id)
    if (!row?.canArchive || busy || this.data.editor) return
    if (row.status !== 'ARCHIVED' && ['seal', 'remove'].includes(action)) return
    const status = row.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE'
    const label = action === 'seal' ? '封存' : action === 'remove' ? '删除' : status === 'ACTIVE' ? '恢复' : '归档'
    const irreversible = action === 'seal' || action === 'remove'
    if (!await confirmAction(label + row.name, irreversible ? '此操作不可撤销。已发布训练及历史记录将保留。' : '确认' + label + '此记录？')) return
    if (!this.active || this.request !== request) return
    if (tab === 'training-groups') {
      const path = '/training-groups/' + row.id
      if (action === 'remove') return this.write(path, { method: 'DELETE', data: { expectedRevision: row.revision } })
      if (action === 'seal') return this.write(path + '/seal', { method: 'PATCH', data: { expectedRevision: row.revision } })
      return this.write(path, { method: 'PATCH', data: { expectedRevision: row.revision, status } })
    }
    return this.write((tab === 'squads' ? '/squads/' : '/organization/squadrons/') + row.id, { method: 'PATCH', data: { status } })
  },

  async changeMembership(event: Tap) {
    if (this.data.busy || !this.data.canEditSquadMembership) return
    const { id, action } = event.currentTarget.dataset
    const context = this.data.registrations
    if (action === 'apply' && context?.canJoin && !context.myMembership && context.availableSquads.some(item => item.id === id && !item.hasPendingApplication)) {
      const note = await reviewNote('申请加入分队', false)
      if (note !== null && this.data.registrations === context) {
        if (note.length > 300) { this.setData({ actionError: '申请说明最多填写 300 个字符' }); return }
        return this.write(squadMembershipPath + '/squads/' + id + '/applications', { method: 'POST', data: { note } })
      }
    }
    if (action === 'exit' && context?.myMembership && !context.myMembership.pendingExitRequestId) {
      const reason = await reviewNote('申请退出分队', true)
      if (reason === null || this.data.registrations !== context) return
      if (reason.length < 2 || reason.length > 300) { this.setData({ actionError: '退队说明需填写 2 至 300 个字符' }); return }
      return this.write(squadMembershipPath + '/exit-requests', { method: 'POST', data: { reason } })
    }
    if (action === 'cancel-exit' && context?.myMembership?.pendingExitRequestId === id) {
      return this.write(squadMembershipPath + '/exit-requests/' + id + '/cancel', { method: 'PATCH', data: {} })
    }
    if (action === 'cancel-join' && context?.myApplications.some(item => item.id === id && item.status === 'PENDING')) {
      return this.write(squadMembershipPath + '/join-requests/' + id + '/cancel', { method: 'PATCH', data: {} })
    }
  },

  async reviewMembership(event: Tap) {
    if (this.data.busy || !this.data.canEditSquadMembership) return
    const { id, kind, decision } = event.currentTarget.dataset
    const row = this.data.reviewRows.find(item => item.id === id && item.kind === kind)
    if (!row || !['ACCEPT', 'REJECT'].includes(decision) || (decision === 'ACCEPT' && !row.canAccept)) return
    const request = this.request
    const label = decision === 'ACCEPT' ? '同意' : '拒绝'
    if (!await confirmAction(label + '请求', row.title)) return
    if (!this.active || request !== this.request) return
    const kindPath = row.kind === 'exit' ? 'exit-requests' : 'join-requests'
    return this.write(squadMembershipPath + '/' + kindPath + '/' + row.id + '/review', { method: 'PATCH', data: { decision } })
  },

  async write(path: string, options: Write) {
    if (!this.active || this.data.busy || !this.data.ready) return
    this.setData({ busy: true, actionError: '' })
    try {
      const result = await api<{ message: string }>(path, options)
      if (!this.active) return
      feedback(result.message)
      this.setData({ editor: null, busy: false })
      await this.load()
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error) })
    } finally { if (this.active) this.setData({ busy: false }) }
  },
})
