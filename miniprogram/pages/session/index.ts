import { api, ApiError, requireUser } from '../../lib/api'
import { canReadSchedule, chinaDate, memberLabel, statusInfo } from '../../lib/format'
import { attendanceAccess, scheduleCard, type ScheduleCard } from '../../lib/schedule'
import type { Training } from '../../lib/types'
import { canEditSession, type EditSession } from '../../lib/session-editor'
import { confirmAction, feedback, messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

interface Participant {
  id: string; displayName: string; memberType: string; isMe?: boolean; orgUnit?: string | null
  attendanceStatus?: string; hasApprovedLeave?: boolean; notes?: string | null; canEditAttendance?: boolean
}
type ManagedSession = EditSession
interface StatusOption { value: string; label: string }
interface RosterMember extends Participant { roleLabel: string; currentLabel: string }
interface Draft { status: string; label: string; notes: string; needsReview?: boolean }

const leaveStatuses = new Set(['LEAVE_APPROVED', 'LEAVE_PERSONAL', 'LEAVE_SICK'])
const emptyChoice = { value: '', label: '选择要登记的状态' }
const categories = [
  { value: 'all', label: '全部队员' },
  { value: 'reserve', label: '预备役' },
  { value: 'formal', label: '正式役' },
] as const
type Category = typeof categories[number]['value']

function membersInCategory(members: RosterMember[], category: Category) {
  if (category === 'all') return members
  return members.filter(({ memberType }) => category === 'reserve'
    ? memberType === 'reserve_first' || memberType === 'reserve_second' : memberType === 'formal')
}

function restoreDrafts(drafts: Record<string, Draft>, previous: RosterMember[], members: RosterMember[]) {
  const oldMembers = new Map(previous.map(member => [member.id, member]))
  const result: Record<string, Draft> = {}
  for (const member of members) {
    const draft = drafts[member.id]
    const old = oldMembers.get(member.id)
    if (!draft || !old || member.canEditAttendance === false) continue
    const changed = old.attendanceStatus !== member.attendanceStatus || old.hasApprovedLeave !== member.hasApprovedLeave
      || (old.notes ?? '') !== (member.notes ?? '') || old.memberType !== member.memberType
    result[member.id] = changed ? { ...draft, needsReview: true } : draft
  }
  return result
}

Page({
  data: {
    id: '', requestedManaged: false, busy: false, loading: true, saving: false, error: '', actionError: '',
    card: null as ScheduleCard | null, managed: false, editable: false, memberScopeLimited: false, revision: 0, recordedCount: 0,
    members: [] as RosterMember[], visible: [] as RosterMember[], options: [] as StatusOption[],
    categories, category: 'all' as Category, categoryLabel: '', categoryCount: 0, categoryDraftCount: 0, reviewCount: 0,
    filter: 'ALL', search: '', leaveCount: 0, exceptionCount: 0, canRemind: false, canChangeSession: false,
    sessionForEdit: null as EditSession | null, showSessionEditor: false, canAdjustRoster: false,
    editingId: '', editOptions: [] as StatusOption[], editIndex: 0, editNotes: '',
    drafts: {} as Record<string, Draft>, draftCount: 0, overrides: 0, confirmed: false,
  },

  onLoad(query) {
    this.setData({ id: routeParam(query.id), requestedManaged: query.view === 'managed' })
  },
  onShow() {
    if (!this.data.draftCount && !this.data.showSessionEditor) return this.load()
    return undefined
  },
  async onPullDownRefresh() { try { await this.refresh() } finally { wx.stopPullDownRefresh() } },

  async refresh() {
    if (this.data.saving || this.data.busy || this.data.showSessionEditor) return
    if (this.data.error && this.data.draftCount) return this.load(true)
    if (this.data.draftCount && !await confirmAction('刷新考勤', '刷新会清除尚未保存的本次修改。')) return
    await this.load()
  },

  async load(keepDrafts = false) {
    if (this.data.busy || (this.data.saving && !keepDrafts)) return
    this.setData({ busy: true, loading: true, error: '', actionError: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const id = this.data.id
      if (!id) throw new Error('场次链接无效')
      const { read, write, editRecords } = attendanceAccess(user)
      const managed = this.data.requestedManaged || (!canReadSchedule(user) && read)
      let card: ScheduleCard
      let editable = false
      let canChangeSession = false
      let canAdjustRoster = false
      let sessionForEdit: EditSession | null = null
      let memberScopeLimited = false
      let recordedCount = 0
      let revision = 0
      let options: StatusOption[] = []
      let participants: Participant[]
      if (managed) {
        if (!read) throw new Error('当前账号无权查看场次考勤')
        const result = await api<{ session: ManagedSession; members: Participant[]; options: StatusOption[] }>('/attendance/sessions/' + id)
        card = scheduleCard(result.session)
        recordedCount = result.session.recordedCount ?? 0
        memberScopeLimited = result.session.memberScopeLimited === true
        revision = result.session.revision
        options = result.options
        participants = result.members
        editable = editRecords && participants.some(member => member.canEditAttendance !== false)
          && Number.isInteger(revision) && ['ACTIVE', 'REVIEW'].includes(card.semesterStatus ?? '')
          && card.sessionStatus !== 'FINALIZED' && card.sessionStatus !== 'CANCELLED'
        canChangeSession = write && result.session.canManageEntireAudience !== false
          && ['ACTIVE', 'REVIEW'].includes(card.semesterStatus ?? '') && card.sessionStatus !== 'FINALIZED'
        if (write && card.kind === 'TRAINING' && canEditSession(result.session)) sessionForEdit = result.session
        canAdjustRoster = write && result.session.canManageEntireAudience === true && canEditSession(result.session)
          && card.sessionType === card.kind
          && (card.kind === 'TRAINING' ? !card.taskSize : card.taskSize === 'LARGE' || card.taskSize === 'SMALL')
      } else {
        const result = await api<Training & { participants: Participant[] }>('/training-schedule/' + id)
        card = scheduleCard(result)
        participants = result.participants
      }
      const labels = new Map(options.map(item => [item.value, item.label]))
      const members = participants.map(person => ({
        ...person, roleLabel: [...new Set([memberLabel(person.memberType), person.orgUnit].filter(Boolean))].join(' · '),
        currentLabel: person.attendanceStatus ? labels.get(person.attendanceStatus) ?? statusInfo(person.attendanceStatus).statusLabel : '',
      }))
      const drafts = keepDrafts && editable ? restoreDrafts(this.data.drafts, this.data.members, members) : {}
      const removedCount = keepDrafts ? Object.keys(this.data.drafts).length - Object.keys(drafts).length : 0
      const canRemind = canChangeSession && editable && ['OPEN', 'PLANNED'].includes(card.sessionStatus) && card.sessionDate >= chinaDate()
      this.setData({
        managed, card, options, editable, memberScopeLimited, members, recordedCount, revision, canRemind, canChangeSession, sessionForEdit,
        canAdjustRoster, category: managed && card.kind === 'TRAINING' ? this.data.category : 'all',
        editingId: '', drafts, confirmed: false,
        actionError: removedCount ? removedCount + ' 人已无法登记，其待保存修改已移除。' : '',
      })
      this.filterRoster()
    } catch (error) {
      this.setData({ error: messageOf(error), confirmed: false })
    } finally {
      this.setData({ loading: false, busy: false })
    }
  },
  sessionChanged(event: WechatMiniprogram.CustomEvent<{ erased: boolean }>) {
    if (!event.detail.erased) return this.load()
    const kind = this.data.card?.kind === 'TASK' ? 'TASK' : 'TRAINING'
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/attendance-manage/index?kind=' + kind }) })
  },
  openRoster() {
    const { canAdjustRoster, card, id, draftCount, saving, busy, error, showSessionEditor } = this.data
    if (!canAdjustRoster || !card || draftCount || saving || busy || error || showSessionEditor) return
    wx.navigateTo({
      url: '/pages/task-roster/index?id=' + id + '&kind=' + card.kind,
      events: { saved: () => this.setData({ category: 'all', search: '', filter: 'ALL' }) },
      fail: () => feedback('暂时无法打开场次名单，请返回后重试'),
    })
  },
  openSessionEditor() {
    if (!this.data.sessionForEdit || this.data.busy || this.data.saving || this.data.draftCount) return
    this.setData({ showSessionEditor: true, editingId: '' })
  },
  closeSessionEditor() {
    this.setData({ showSessionEditor: false })
    return this.load()
  },
  sessionEdited(event: WechatMiniprogram.CustomEvent<{ message: string }>) {
    feedback(event.detail.message)
    return this.closeSessionEditor()
  },

  chooseFilter(event: Tap) { this.setData({ filter: event.currentTarget.dataset.filter }); this.filterRoster() },
  setSearch(event: Input) { this.setData({ search: event.detail.value }); this.filterRoster() },
  chooseCategory(event: Tap) {
    if (this.data.saving || this.data.busy || !this.data.managed || this.data.card?.kind !== 'TRAINING') return
    const choice = categories.find(item => item.value === event.currentTarget.dataset.category)
    if (!choice || choice.value === this.data.category) return
    this.setData({ category: choice.value, editingId: '', confirmed: false })
    this.filterRoster()
  },

  filterRoster() {
    const { members, category, filter, search, drafts } = this.data
    const key = search.trim()
    const roster = membersInCategory(members, category)
    const selected = roster.filter(person => person.canEditAttendance !== false && drafts[person.id])
    const statusOf = (member: RosterMember) => drafts[member.id]?.status ?? member.attendanceStatus ?? ''
    const isException = (status: string) => Boolean(status && status !== 'PRESENT' && !leaveStatuses.has(status))
    const visible = roster.filter(person => {
      if (key && !(person.displayName + ' ' + person.roleLabel).includes(key)) return false
      const status = statusOf(person)
      if (filter === 'LEAVE') return leaveStatuses.has(status)
      if (filter === 'EXCEPTION') return isException(status)
      return true
    })
    this.setData({
      visible, categoryCount: roster.length, categoryLabel: category === 'all' ? '' : memberLabel(category),
      leaveCount: roster.filter(person => leaveStatuses.has(statusOf(person))).length,
      exceptionCount: roster.filter(person => isException(statusOf(person))).length,
      draftCount: Object.keys(drafts).length, categoryDraftCount: selected.length,
      overrides: selected.filter(person => person.hasApprovedLeave && drafts[person.id].status !== 'LEAVE_APPROVED').length,
      reviewCount: selected.filter(person => drafts[person.id].needsReview).length,
    })
  },

  openEditor(event: Tap) {
    if (!this.data.editable || this.data.busy || this.data.saving) return
    const id = event.currentTarget.dataset.id
    if (this.data.editingId === id) {
      this.setData({ editingId: '' })
      return
    }
    const member = this.data.members.find(person => person.id === id)
    if (!member || member.canEditAttendance === false) return
    const editOptions = [emptyChoice, ...this.data.options.filter(item => (item.value !== 'LEAVE_APPROVED' || member.hasApprovedLeave)
      && (this.data.card?.kind === 'TRAINING' || !['LEAVE_PERSONAL', 'LEAVE_SICK'].includes(item.value)))]
    const draft = this.data.drafts[id]
    const editIndex = Math.max(0, editOptions.findIndex(item => item.value === draft?.status))
    this.setData({ editingId: id, editOptions, editIndex: draft?.needsReview ? 0 : editIndex, editNotes: draft?.notes ?? member.notes ?? '' })
  },

  chooseStatus(event: NumberPicker) {
    if (this.data.saving) return
    const index = Number(event.detail.value)
    const item = this.data.editOptions[index]
    if (!item || !this.data.editingId) return
    this.setData({ editIndex: index })
    this.updateDraft(item.value ? { status: item.value, label: item.label, notes: this.data.editNotes } : null)
  },

  changeNotes(event: Input) {
    if (this.data.saving) return
    const draft = this.data.drafts[this.data.editingId]
    if (!draft) return
    const notes = event.detail.value
    this.setData({ editNotes: notes, ['drafts.' + this.data.editingId + '.notes']: notes, confirmed: false })
  },

  discardDraft() {
    if (this.data.saving || !this.data.editingId) return
    this.updateDraft(null)
    this.setData({ editingId: '' })
  },

  updateDraft(draft: Draft | null) {
    const drafts = { ...this.data.drafts }
    if (draft) drafts[this.data.editingId] = draft
    else delete drafts[this.data.editingId]
    this.setData({ drafts, confirmed: false, actionError: '' })
    this.filterRoster()
  },

  confirm(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    this.setData({ confirmed: event.detail.value.includes('checked') })
  },

  async saveRecords() {
    const { editable, confirmed, categoryDraftCount, reviewCount, members, category, drafts, id, revision, busy, saving } = this.data
    if (!editable || !confirmed || !categoryDraftCount || reviewCount || busy || saving) return
    const records = membersInCategory(members, category).filter(person => person.canEditAttendance !== false && drafts[person.id])
      .map(({ id: userId }) => ({ userId, status: drafts[userId].status, notes: drafts[userId].notes.trim() }))
    if (!records.length) return
    this.setData({ saving: true, actionError: '' })
    try {
      const result = await api<{ message: string }>('/attendance/sessions/' + id + '/records', {
        method: 'PUT', data: { records, expectedRevision: revision },
      })
      const remaining = { ...drafts }
      for (const record of records) delete remaining[record.userId]
      this.setData({ drafts: remaining, draftCount: Object.keys(remaining).length, confirmed: false, editingId: '' })
      feedback(result.message)
      await this.load(true)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await this.load(true)
      this.setData({ actionError: this.data.actionError || messageOf(error), confirmed: false })
    } finally {
      this.setData({ saving: false })
    }
  },
})
