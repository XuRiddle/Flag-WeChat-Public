import { api, ApiError, discardApiTempFile, downloadApiFile, requireUser } from '../../lib/api'
import { chinaDate, dateLabel } from '../../lib/format'
import { archiveRow, attendanceAutomationPaths, automationChanged, automationForm, automationKeys, automationPayload,
  policyChanged, policyPath, policyPayload, semesterActions, trainingForm, volunteerForm,
  type AttendanceAutomation, type AutomationForm, type PolicyForm, type PolicyTab,
  type SemesterAction, type SemesterArchive, type SettingsTab, type VolunteerResponse } from '../../lib/system-settings'
import { confirmAction, feedback, messageOf, routeParam, type Input, type Tap } from '../../lib/ui'

const sections = [
  { id: 'archives', label: '学期档案' }, { id: 'volunteer', label: '志愿时长设置' },
  { id: 'training', label: '训练默认信息' }, { id: 'automation', label: '考勤自动处理' },
  { id: 'mail', label: '邮件图片限制' }, { id: 'protection', label: '数据保护' },
] as const
const blankSemester = { name: '', startsOn: '', endsOn: '', baseHours: '20', copyCurrentMembers: true, activate: false }
function nextDraft(archives: SemesterArchive[]) {
  const current = archives.find(item => item.isActive)
  const suggestion = current?.suggestion
  return { ...blankSemester, name: suggestion?.name ?? '', startsOn: suggestion?.startsOn ?? '', endsOn: suggestion?.endsOn ?? '',
    baseHours: String(suggestion?.baseHours ?? current?.baseHours ?? blankSemester.baseHours) }
}
type Toggle = WechatMiniprogram.CustomEvent<{ value: boolean }>
type AutomationKind = keyof typeof attendanceAutomationPaths

Page({
  active: true,
  reading: false,
  refreshArchives: false,
  forms: {} as Partial<Record<PolicyTab, PolicyForm>>,
  timers: {} as Partial<Record<AutomationKind, AutomationForm>>,
  data: {
    sections, tab: 'archives' as SettingsTab, allowed: false, loading: true, saving: false,
    error: '', actionError: '', conflict: false, notice: '', dirty: false,
    archives: [] as ReturnType<typeof archiveRow>[], creating: false, semesterDraft: { ...blankSemester },
    startLabel: '', endLabel: '', form: null as PolicyForm | null, openGroups: [true] as boolean[],
    automationKind: 'TRAINING' as AutomationKind, automation: null as AutomationForm | null, automationDirty: false,
    canActivate: false, earliestStart: '', canManageSessions: false, canExport: false, snapshotPath: '', snapshotName: '',
  },

  async onLoad(options) {
    const section = sections.find(item => item.id === options?.tab && item.id !== 'mail')
    if (section && section.id !== 'mail') this.setData({ tab: section.id })
    await this.load()
  },
  onUnload() {
    this.active = false
    discardApiTempFile(this.data.snapshotPath)
  },
  leavingForReview() { this.refreshArchives = true },
  onShow() {
    if (this.refreshArchives && this.data.tab === 'archives') {
      this.refreshArchives = false
      return this.load()
    }
  },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },
  async load() {
    if (this.data.saving || this.reading) return
    this.reading = true
    this.setData({ loading: true, error: '', actionError: '', conflict: false })
    const { tab } = this.data
    try {
      const user = await requireUser({ memberOnly: true })
      if (!this.active || !user) return
      if (user.role !== 'admin') throw new Error('系统设置仅向系统管理员开放')
      this.setData({
        allowed: true,
        canManageSessions: (user.globalCapabilities ?? user.capabilities).includes('attendance.manage'),
        canExport: (user.globalCapabilities ?? user.capabilities).includes('business.snapshot.export'),
      })
      if (tab === 'archives') {
        const result = await api<SemesterArchive[]>('/semesters')
        const canActivate = !result.some(item => item.isActive && item.status !== 'CLOSED')
        const archives = result.map(archiveRow)
        if (this.active) this.setData({ archives, canActivate, earliestStart: archives.find(item => item.isActive)?.nextStartsOn ?? '',
          ...(!canActivate && this.data.semesterDraft.activate ? { 'semesterDraft.activate': false } : {}) })
      } else if (tab === 'automation') {
        const kind = this.data.automationKind
        const result = await api<AttendanceAutomation>(attendanceAutomationPaths[kind])
        if (this.active) this.setAutomation(automationForm(result, this.timers[kind]))
      } else if (tab === 'volunteer' || tab === 'training') {
        const previous: PolicyForm | undefined = this.forms[tab]
        const policy = await api<VolunteerResponse>(policyPath)
        const next = tab === 'volunteer' ? volunteerForm(policy, previous) : trainingForm(policy, previous)
        if (!this.active) return
        this.forms[tab] = next
        this.setData({ form: next })
        this.updateUnloadAlert()
        if (previous?.dirty && previous.semester.id !== next.semester.id) feedback('已切换到当前学期的设置')
      }
    } catch (error) {
      if (this.active) this.setData({
        error: tab === 'automation' && error instanceof ApiError && error.status === 404
          ? '当前 Flag 服务或小程序网关尚未开放考勤自动处理设置' : messageOf(error),
      })
    } finally {
      this.reading = false
      if (this.active) this.setData({ loading: false })
    }
  },

  chooseTab(event: Tap) {
    const section = sections.find(item => item.id === event.currentTarget.dataset.id)
    if (!section || !this.data.allowed || section.id === this.data.tab || this.data.loading || this.data.saving) return
    if (section.id === 'mail') {
      wx.navigateTo({ url: '/pages/mail-image-settings/index' })
      return
    }
    this.setData({ tab: section.id, form: null, openGroups: [true], notice: '' })
    return this.load()
  },
  updateUnloadAlert() {
    const forms: Partial<Record<PolicyTab, PolicyForm>> = this.forms
    const timers: Partial<Record<AutomationKind, AutomationForm>> = this.timers
    const dirty = Boolean(forms.volunteer?.dirty || forms.training?.dirty || Object.values(timers).some(automationChanged) || (this.data.creating &&
      JSON.stringify(this.data.semesterDraft) !== JSON.stringify(nextDraft(this.data.archives))))
    if (dirty === this.data.dirty) return
    this.setData({ dirty })
    if (dirty) wx.enableAlertBeforeUnload?.({ message: '系统设置有未保存的修改，确定离开吗？' })
    else wx.disableAlertBeforeUnload?.()
  },
  toggleGroup(event: Tap) {
    const index = Number(event.currentTarget.dataset.index)
    if (!this.data.form?.groups[index]) return
    const openGroups = this.data.form.groups.map((_, i) => i === index ? !this.data.openGroups[i] : Boolean(this.data.openGroups[i]))
    this.setData({ openGroups })
  },
  editPolicy(event: Input | Toggle) {
    const { tab, form, saving, loading } = this.data
    if (!form || saving || loading || (tab !== 'volunteer' && tab !== 'training') || form.semester.status === 'CLOSED') return
    const key = event.currentTarget.dataset.key
    const fields = form.groups.flatMap(group => group.fields)
    const editedField = fields.find(field => field.key === key)
    if (!editedField || (editedField.when && !form.values[editedField.when])) return
    const values: PolicyForm['values'] = { ...form.values, [key]: event.detail.value }
    if (key.startsWith('independent.') && event.detail.value === true && !editedField.value) {
      const category = key.split('.')[1]
      for (const field of fields.filter(item => item.when === key)) {
        const sharedKey = field.key.replace('byMemberCategory.' + category + '.', '').replace('weekday.' + category + '.', 'weekday.')
        if (form.values[field.key] === field.value && form.values[sharedKey] !== undefined) values[field.key] = form.values[sharedKey]
      }
    }
    const next = { ...form, values, dirty: policyChanged({ ...form, values }) }
    this.forms[tab] = next
    this.setData({ form: next })
    this.updateUnloadAlert()
  },
  async discardPolicy() {
    const tab = this.data.tab
    if ((tab !== 'volunteer' && tab !== 'training') || this.data.saving || this.data.loading) return
    if (!await confirmAction('放弃修改', '清除此栏目未保存的修改并重新读取？') || !this.active) return
    delete this.forms[tab]
    this.setData({ form: null })
    this.updateUnloadAlert()
    await this.load()
  },
  async savePolicy() {
    const { tab, form, saving, loading, conflict } = this.data
    if (!form?.dirty || saving || loading || conflict || form.semester.status === 'CLOSED' || (tab !== 'volunteer' && tab !== 'training')) return
    this.setData({ saving: true, actionError: '', notice: '' })
    try {
      const data = policyPayload(form)
      const affectsScores = tab === 'volunteer' || form.groups.some(group => group.fields.some(field =>
        field.invert && form.values[field.key] !== field.value))
      if (affectsScores && !await confirmAction('保存计分规则', '将按新规则更新本学期分数与志愿时长，包括已封账场次。出勤记录不变。')) return
      if (!this.active) return
      const result = await api<{ version: string; message: string }>(policyPath + '/' + form.semester.id, { method: 'PATCH', data })
      if (!this.active) return
      delete this.forms[tab]
      this.setData({ form: null, notice: result.message })
      this.updateUnloadAlert()
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflict: error instanceof ApiError && error.status === 409 })
    } finally { if (this.active) this.setData({ saving: false }) }
    if (this.active && !this.forms[tab]) await this.load()
  },

  chooseAutomation(event: Tap) {
    const kind = event.currentTarget.dataset.kind
    if ((kind !== 'TRAINING' && kind !== 'TASK') || kind === this.data.automationKind ||
      this.data.tab !== 'automation' || this.data.loading || this.data.saving) return
    this.setData({ automationKind: kind, automation: null, automationDirty: false, notice: '' })
    return this.load()
  },
  setAutomation(automation: AutomationForm) {
    this.timers[this.data.automationKind] = automation
    this.setData({ automation, automationDirty: automationChanged(automation) })
    this.updateUnloadAlert()
  },
  editAutomation(event: Input) {
    const { automation, tab, saving, loading } = this.data
    const key = automationKeys.find(item => item === event.currentTarget.dataset.key)
    if (!automation || !key || tab !== 'automation' || saving || loading) return
    this.setAutomation({ ...automation, values: { ...automation.values, [key]: event.detail.value } })
  },
  discardAutomation() {
    const { automation, tab, saving, loading } = this.data
    if (!automation || tab !== 'automation' || saving || loading) return
    this.setAutomation(automationForm(automation.source))
    return this.load()
  },
  async saveAutomation() {
    const { automation, automationDirty, tab, loading, saving, conflict } = this.data
    if (!automation || !automationDirty || tab !== 'automation' || loading || saving || conflict) return
    this.setData({ saving: true, actionError: '', notice: '' })
    try {
      const kind = this.data.automationKind
      const data = automationPayload(automation)
      const name = kind === 'TASK' ? '任务' : '训练'
      if (!await confirmAction('保存' + name + '时限', name + '日结束后 ' + data.closeAfterHours + ' 小时关闭，再过 ' +
        data.sealAfterHours + ' 小时封账。保存后立即检查已有场次，到期会封账计分。') || !this.active) return
      const saved = await api<AttendanceAutomation & { message: string }>(attendanceAutomationPaths[kind], {
        method: 'PATCH', data,
      })
      if (this.active) {
        this.setAutomation(automationForm(saved))
        this.setData({ notice: saved.message })
      }
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflict: error instanceof ApiError && error.status === 409 })
    } finally { if (this.active) this.setData({ saving: false }) }
  },

  async toggleCreate() {
    if (this.data.loading || this.data.saving || !this.data.allowed) return
    if (!this.data.creating) {
      const draft = nextDraft(this.data.archives)
      this.setData({ creating: true, semesterDraft: draft, startLabel: dateLabel(draft.startsOn), endLabel: dateLabel(draft.endsOn) })
      return
    }
    if (JSON.stringify(this.data.semesterDraft) !== JSON.stringify(nextDraft(this.data.archives))
      && !await confirmAction('取消创建学期', '取消后会清除本次填写的内容。')) return
    if (this.active) this.clearCreate()
  },
  clearCreate() {
    this.setData({ creating: false, semesterDraft: { ...blankSemester }, startLabel: '', endLabel: '', actionError: '' })
    this.updateUnloadAlert()
  },
  editSemester(event: Input | Toggle) {
    const key = event.currentTarget.dataset.key as keyof typeof blankSemester
    if (!(key in blankSemester) || this.data.saving) return
    this.setData({ ['semesterDraft.' + key]: event.detail.value })
    if (key === 'startsOn' || key === 'endsOn') this.setData({ [key === 'startsOn' ? 'startLabel' : 'endLabel']: dateLabel(String(event.detail.value)) })
    this.updateUnloadAlert()
  },
  async createSemester() {
    const { semesterDraft, saving, loading, creating, allowed } = this.data
    if (!creating || saving || loading || !allowed || (semesterDraft.activate && !this.data.canActivate)) return
    const name = semesterDraft.name.trim()
    const baseHours = Number(semesterDraft.baseHours)
    if (semesterDraft.startsOn && semesterDraft.startsOn < this.data.earliestStart) {
      this.setData({ actionError: '新学期最早可从 ' + dateLabel(this.data.earliestStart) + ' 开始。' })
      return
    }
    if (name.length < 4 || !semesterDraft.startsOn || !semesterDraft.endsOn || semesterDraft.startsOn > semesterDraft.endsOn
      || !semesterDraft.baseHours.trim() || !Number.isFinite(baseHours) || baseHours < 0 || baseHours > 500) {
      this.setData({ actionError: '请填写有效的学期名称、起止日期和 0 至 500 小时的满志愿时长。' })
      return
    }
    this.setData({ saving: true, actionError: '', notice: '' })
    try {
      if (semesterDraft.activate && !await confirmAction('创建并启用学期', '确认启用“' + name + '”？后续请假、考勤和计分将进入该学期。')) return
      if (!this.active) return
      const result = await api<{ message: string }>('/semesters', { method: 'POST', data: { ...semesterDraft, name, baseHours } })
      if (!this.active) return
      this.clearCreate()
      this.setData({ notice: result.message })
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error) })
    } finally { if (this.active) this.setData({ saving: false }) }
    if (this.active && !this.data.creating) await this.load()
  },

  async changeSemester(event: Tap) {
    const id = routeParam(event.currentTarget.dataset.id)
    const action = event.currentTarget.dataset.action as SemesterAction
    const info = semesterActions[action]
    const item = this.data.archives.find(archive => archive.id === id)
    if (!item || !info || this.data.loading || this.data.saving || !this.data.allowed) return
    const available = action === 'activate' ? item.status === 'DRAFT' && this.data.canActivate
      : item.isActive && (action === 'start-review' ? item.status === 'ACTIVE'
        : item.status === 'REVIEW' && (action !== 'close' || !item.hasPending))
    if (!available) return
    this.setData({ saving: true, actionError: '', notice: '' })
    try {
      if (!await confirmAction(info.label, '“' + item.name + '”\n' + info.detail) || !this.active) return
      const result = await api<{ message: string }>('/semesters/' + id + '/' + action, { method: 'PATCH' })
      if (this.active) this.setData({ notice: result.message })
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error) })
    } finally { if (this.active) this.setData({ saving: false }) }
    if (this.active && !this.data.actionError) await this.load()
  },

  async downloadSnapshot() {
    if (this.data.tab !== 'protection' || !this.data.canExport || this.data.saving || this.data.loading) return
    this.setData({ saving: true, actionError: '' })
    try {
      const path = await downloadApiFile('/reports/backup.json', 60000)
      if (!this.active) { discardApiTempFile(path); return }
      discardApiTempFile(this.data.snapshotPath)
      this.setData({ snapshotPath: path, snapshotName: '国旗队业务数据快照-' + chinaDate() + '.json' })
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error) })
    } finally { if (this.active) this.setData({ saving: false }) }
  },
  shareSnapshot() {
    const { snapshotPath, snapshotName, canExport, saving } = this.data
    if (!snapshotPath || !canExport || saving) return
    const wechat = wx as typeof wx & { shareFileMessage?: (options: {
      filePath: string; fileName: string; fail(result: { errMsg: string }): void
    }) => void }
    if (!wechat.shareFileMessage) { feedback('当前微信版本无法转发文件，请在网页版下载'); return }
    wechat.shareFileMessage({
      filePath: snapshotPath, fileName: snapshotName,
      fail(result) { if (!result.errMsg.includes('cancel')) feedback('文件转发失败，请重新下载') },
    })
  },
})
