import { api, ApiError } from '../../lib/api'
import { dateLabel, memberLabel, trainingLabel } from '../../lib/format'
import type { Candidate, SchedulingContext } from '../../lib/publication'
import { audienceEditPayload, canEditSession, editScopes, matchesSessionCategory, sessionBasics, sessionBasicsPayload,
  type EditPreview, type EditSession, type ScopeOption } from '../../lib/session-editor'
import { confirmAction, messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

type Member = Pick<Candidate, 'id' | 'displayName' | 'memberType'>
type MemberRow = Member & { selected: boolean; categoryLabel: string }
type Resolution = '' | 'CANCEL' | 'TRANSFER'
const mounted = new WeakSet<object>()
const blankBasics: ReturnType<typeof sessionBasics> = { name: '', location: '', scheduledTime: '', endTime: '' }

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    session: { type: Object, value: {} as EditSession },
    currentMembers: { type: Array, value: [] as Member[] },
  },
  data: {
    basics: blankBasics, basicsLocked: false, busy: '', error: '', contextError: '',
    scopes: [] as ScopeOption[], scopeIndex: 0, scopeChanged: false, training: false,
    candidates: null as Member[] | null, memberIds: null as string[] | null, shownMembers: [] as MemberRow[], search: '',
    preview: null as EditPreview | null, staged: null as ReturnType<typeof audienceEditPayload> | null,
    resolution: '' as Resolution, transfers: [] as { id: string; label: string }[], transferIndex: 0,
  },
  lifetimes: {
    attached() {
      mounted.add(this)
      const session = this.editableSession()
      if (!session) return
      const training = session.sessionType === 'TRAINING'
      this.setData({ basics: sessionBasics(session), basicsLocked: Boolean(session.leaveCount || session.recordedCount), training })
      if (training) void this.loadContext()
    },
    detached() { mounted.delete(this) },
  },
  methods: {
    editableSession() {
      const session = this.properties.session as EditSession | null
      return session && canEditSession(session) ? session : null
    },
    close() { if (!this.data.busy) this.triggerEvent('close') },

    async loadContext() {
      const session = this.editableSession()
      if (!session || !this.data.training || this.data.busy) return
      this.setData({ busy: 'context', contextError: '' })
      try {
        const { squadrons, groups } = await api<SchedulingContext>('/attendance/scheduling-context')
        if (!mounted.has(this)) return
        const scopes = editScopes(session, squadrons ?? [], groups ?? [])
        if ((session.targetSquadronName && !session.targetSquadronId) || (session.targetGroupName && !session.targetGroupId)) {
          throw new Error('当前场次的范围信息不完整，请重新读取场次')
        }
        const scopeIndex = scopes.findIndex(scope => scope.groupId === (session.targetGroupId ?? null)
          && scope.squadronId === (session.targetSquadronId ?? null))
        if (scopeIndex < 0) throw new Error('当前场次的人员范围不可用')
        this.setData({ scopes, scopeIndex, memberIds: session.targetGroupId ? session.participantIds ?? [] : null })
      } catch (error) {
        if (mounted.has(this)) this.setData({ contextError: messageOf(error) })
      } finally { if (mounted.has(this)) this.setData({ busy: '' }) }
      if (mounted.has(this) && this.data.scopes[this.data.scopeIndex]?.groupId) await this.loadCandidates()
    },
    editBasics(event: Input) {
      const field = event.currentTarget.dataset.field as keyof typeof blankBasics
      if (this.data.busy || this.data.basicsLocked || !(field in blankBasics)) return
      this.setData({ basics: { ...this.data.basics, [field]: event.detail.value }, error: '' })
    },
    async saveBasics() {
      const session = this.editableSession()
      if (!session || this.data.busy || this.data.basicsLocked) return
      this.setData({ busy: 'basics', error: '' })
      try {
        const data = sessionBasicsPayload(session, this.data.basics)
        if (!Object.keys(data).length) throw new Error('场次基本信息没有变化')
        if (!await confirmAction('保存场次信息', '确认保存本场的基本信息？') || !mounted.has(this)) return
        const path = '/attendance/sessions/' + session.id
        const latest = (await api<{ session: EditSession }>(path)).session
        if (!mounted.has(this)) return
        if (latest.revision !== session.revision || !canEditSession(latest) || latest.leaveCount || latest.recordedCount) {
          this.setData({ basicsLocked: true })
          throw new Error('场次或考勤已更新，请关闭编辑并重新读取场次')
        }
        const result = await api<{ message: string }>(path, { method: 'PATCH', data })
        if (mounted.has(this)) this.triggerEvent('changed', { message: result.message })
      } catch (error) {
        if (mounted.has(this)) this.setData({ error: messageOf(error) })
      } finally { if (mounted.has(this)) this.setData({ busy: '' }) }
    },

    clearPreview() {
      this.setData({ preview: null, staged: null, resolution: '', transfers: [], transferIndex: 0, error: '' })
    },
    chooseScope(event: NumberPicker) {
      const session = this.editableSession()
      const scopeIndex = Number(event.detail.value)
      const scope = this.data.scopes[scopeIndex]
      if (!session || !scope || this.data.busy || this.data.contextError || scopeIndex === this.data.scopeIndex) return
      this.setData({ scopeIndex, memberIds: scope.groupId && scope.groupId === session.targetGroupId ? session.participantIds ?? [] : null, search: '' })
      this.changeAudience()
      if (scope.groupId) return this.loadCandidates()
      return undefined
    },
    changeAudience() {
      const session = this.editableSession()
      const scope = this.data.scopes[this.data.scopeIndex]
      if (!session || !scope) return
      const { memberIds } = this.data
      this.clearPreview()
      const scopeChanged = scope.squadronId !== (session.targetSquadronId ?? null) || scope.groupId !== (session.targetGroupId ?? null)
        || (Boolean(scope.groupId) && (memberIds === null || [...memberIds].sort().join() !== [...(session.participantIds ?? [])].sort().join()))
      this.setData({ scopeChanged })
      this.filterMembers()
    },
    async loadCandidates() {
      if (this.data.busy || !this.data.scopes[this.data.scopeIndex]?.groupId) return
      if (this.data.candidates) { this.filterMembers(); return }
      this.setData({ busy: 'candidates', error: '' })
      try {
        const candidates = await api<Member[]>('/training-groups/candidates')
        if (mounted.has(this)) { this.setData({ candidates }); this.filterMembers() }
      } catch (error) {
        if (mounted.has(this)) this.setData({ error: messageOf(error) })
      } finally { if (mounted.has(this)) this.setData({ busy: '' }) }
    },
    searchMembers(event: Input) {
      this.setData({ search: event.detail.value })
      this.filterMembers()
    },
    filterMembers() {
      const session = this.editableSession()
      const scope = this.data.scopes[this.data.scopeIndex]
      if (!session || !scope?.groupId) return
      const roster = new Map((this.data.candidates ?? []).filter(item => matchesSessionCategory(session, item)).map(item => [item.id, item]))
      if (scope.groupId === session.targetGroupId) {
        const initial = new Set(session.participantIds ?? [])
        for (const item of this.properties.currentMembers) if (initial.has(item.id) && !roster.has(item.id)) roster.set(item.id, item)
      }
      const selected = new Set(this.data.memberIds ?? [])
      const query = this.data.search.trim().toLowerCase()
      const shownMembers = Array.from(roster.values()).map(item => ({ ...item, categoryLabel: memberLabel(item.memberType), selected: selected.has(item.id) }))
        .filter(item => !query || (item.displayName + ' ' + item.categoryLabel).toLowerCase().includes(query))
      this.setData({ shownMembers })
    },
    toggleMember(event: Tap) {
      const item = this.data.shownMembers.find(member => member.id === event.currentTarget.dataset.id)
      if (!item || this.data.busy || this.data.memberIds === null) return
      const next = new Set(this.data.memberIds)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      this.setData({ memberIds: [...next] })
      this.changeAudience()
    },
    syncMembers() {
      if (this.data.busy || !this.data.scopes[this.data.scopeIndex]?.groupId) return
      this.setData({ memberIds: null })
      this.changeAudience()
      return this.previewAudience()
    },

    async previewAudience() {
      const session = this.editableSession()
      const scope = this.data.scopes[this.data.scopeIndex]
      if (!session || !scope || this.data.busy || !this.data.scopeChanged || this.data.contextError) return
      this.setData({ busy: 'preview' })
      this.clearPreview()
      try {
        const staged = audienceEditPayload(scope, this.data.memberIds)
        const preview = await api<EditPreview>('/attendance/sessions/' + session.id + '/audience-preview', { method: 'POST', data: staged })
        if (!mounted.has(this)) return
        if (!/^[a-f0-9]{64}$/.test(preview.impactRevision)) throw new Error('未取得有效的人员范围预览')
        const transfers = [{ id: '', label: '请选择转入场次' }, ...preview.transferOptions.map(item => ({
          id: item.id, label: [dateLabel(item.sessionDate), item.name, item.targetGroupName || item.targetSquadronName || '全队',
            trainingLabel('TRAINING', item.trainingPeriod)].join(' · '),
        }))]
        this.setData({ staged, preview, transfers,
          memberIds: staged.targetGroupId && this.data.memberIds === null ? preview.members.map(item => item.id) : this.data.memberIds })
        this.filterMembers()
      } catch (error) {
        if (mounted.has(this)) this.setData({ error: messageOf(error) })
      } finally { if (mounted.has(this)) this.setData({ busy: '' }) }
    },
    chooseResolution(event: Input) {
      if (!this.data.preview?.affectedLeaves.length || this.data.busy) return
      const resolution = event.detail.value
      if (resolution === 'CANCEL' || resolution === 'TRANSFER') this.setData({ resolution, transferIndex: 0, error: '' })
    },
    chooseTransfer(event: NumberPicker) {
      const transferIndex = Number(event.detail.value)
      if (!this.data.busy && this.data.transfers[transferIndex]) this.setData({ transferIndex, error: '' })
    },
    async saveAudience() {
      const session = this.editableSession()
      const { preview, staged, resolution, transfers, transferIndex, scopeChanged, busy } = this.data
      if (!session || !preview || !staged || !scopeChanged || busy) return
      const transferSessionId = transfers[transferIndex]?.id
      const count = preview.affectedLeaves.length
      if (count && (!resolution || (resolution === 'TRANSFER' && !transferSessionId))) return
      this.setData({ busy: 'audience', error: '' })
      try {
        const prompt = count ? (resolution === 'CANCEL' ? '保存后将取消 ' + count + ' 条请假并撤回对应预扣分。'
          : '保存后将转移 ' + count + ' 条请假，并按目标场次重新处理对应预扣分。') : '确认保存预览中的参训人员范围？'
        if (!await confirmAction('保存人员范围', prompt) || !mounted.has(this)) return
        const data = { ...staged, impactRevision: preview.impactRevision, ...(count ? { resolution } : {}),
          ...(resolution === 'TRANSFER' ? { transferSessionId } : {}) }
        const result = await api<{ message: string }>('/attendance/sessions/' + session.id + '/audience', { method: 'PATCH', data })
        if (mounted.has(this)) this.triggerEvent('changed', { message: result.message })
      } catch (error) {
        if (mounted.has(this)) {
          if (error instanceof ApiError && error.status === 409) this.clearPreview()
          this.setData({ error: messageOf(error) })
        }
      } finally { if (mounted.has(this)) this.setData({ busy: '' }) }
    },
  },
})
