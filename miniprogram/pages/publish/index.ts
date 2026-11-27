import { api, requireUser } from '../../lib/api'
import { chinaDate, dateLabel, memberLabel, taskSizeLabels } from '../../lib/format'
import { attendanceAccess, isoDate, weekdayFor } from '../../lib/schedule'
import {
  beginningTime, clampDate, initialBatchRange, initialPlans, periodChoices, previewRow, recommendTaskDate,
  suggestedEndTime, timeRangeIsValid,
  type Candidate, type Choice, type PublicationPreview, type SchedulingContext, type Semester, type TrainingDefaults,
  type TrainingPeriod, type WeekdayPlan,
} from '../../lib/publication'
import type { SessionType, TaskSize } from '../../lib/types'
import { messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

interface Scope { label: string; squadronId: string | null; groupId: string | null }
interface Form {
  name: string; location: string; notes: string; date: string; startDate: string; endDate: string
  scheduledTime: string; endTime: string; period: TrainingPeriod | ''; audience: number; size: TaskSize
}
interface CandidateRow extends Candidate { group: string; selected: boolean }
interface StagedPublication { path: string; body: Record<string, unknown> }

const allTeam: Scope = { label: '全队', squadronId: null, groupId: null }
const blankForm: Form = {
  name: '', location: '', notes: '', date: '', startDate: '', endDate: '',
  scheduledTime: '', endTime: '', period: '', audience: 0, size: 'LARGE',
}

Page({
  data: {
    kind: 'TRAINING' as SessionType, batch: true, selectedDate: '', datePinned: false,
    busy: '', ready: false, error: '', actionError: '',
    semester: null as Semester | null, defaults: null as TrainingDefaults | null,
    scopes: [allTeam], periods: [] as Choice[], planRows: [] as WeekdayPlan[],
    form: blankForm, labels: {} as Record<string, string>, periodIndex: 0, suggestedDate: '', suggestedLabel: '',
    search: '', candidates: [] as CandidateRow[], shownCandidates: [] as CandidateRow[], selectedCount: 0,
    previewRows: [] as ReturnType<typeof previewRow>[], hasPreview: false, createCount: 0, skippedCount: 0,
    expandedPreview: '', previewMembers: [] as Array<{ id: string; displayName: string; selected: boolean; reason?: string }>,
    confirmed: false, published: null as { id: string; message: string } | null,
  },

  pending: null as StagedPublication | null,
  roster: [] as Array<NonNullable<PublicationPreview['items'][number]['roster']>['members'] | undefined>,

  onLoad(query) {
    const kind = query.kind === 'TASK' ? 'TASK' : 'TRAINING'
    const selectedDate = isoDate(query.date)
    this.setData({ kind, selectedDate, batch: kind === 'TRAINING' && !selectedDate })
    wx.setNavigationBarTitle({ title: kind === 'TASK' ? '新建任务' : '新建训练' })
    return this.load()
  },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: 'load', ready: false, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      if (!attendanceAccess(user).write) throw new Error('当前账号无权发布训练或任务')
      const context = await api<SchedulingContext>('/attendance/scheduling-context')
      if (!context.semester || !context.defaults) throw new Error('当前学期未开放发布')
      const { semester, defaults } = context
      const { kind, selectedDate } = this.data
      const people = kind === 'TASK' ? await api<Candidate[]>('/attendance/task-candidates') : []
      const candidates = people.map(item => ({
        ...item, group: [item.squadronName, item.orgUnit, memberLabel(item.memberType)].filter(Boolean).join(' · '), selected: false,
      })).sort((left, right) => left.displayName.localeCompare(right.displayName, 'zh-CN'))
      const scopes = [
        allTeam,
        ...context.squadrons.map(item => ({ label: '中队 · ' + item.name, squadronId: item.id, groupId: null })),
        ...context.groups.map(item => ({ label: '备赛小组 · ' + item.name, squadronId: null, groupId: item.id })),
      ]
      const periods = periodChoices(defaults, false)
      const today = chinaDate()
      const suggestedDate = kind === 'TASK' ? recommendTaskDate('LARGE', today, semester) : ''
      const chosenDate = selectedDate || suggestedDate || clampDate(today, semester)
      const validChosen = chosenDate >= semester.startsOn && chosenDate <= semester.endsOn
      const date = validChosen ? chosenDate : ''
      const preferred = [0, 6].includes(weekdayFor(date || today)) ? 'WEEKEND' : 'WEEKDAY'
      const period = periods.some(item => item.value === preferred) ? preferred : periods[1]?.value ?? ''
      const scheduledTime = kind === 'TRAINING' ? beginningTime(period, defaults) : ''
      const form = {
        ...blankForm, name: kind === 'TRAINING' ? '日常训练' : taskSizeLabels.LARGE,
        location: defaults.location, date, ...initialBatchRange(today, semester), period,
        scheduledTime, endTime: suggestedEndTime(scheduledTime),
      }
      this.setData({
        semester, defaults, scopes, periods, form, candidates, suggestedDate, suggestedLabel: dateLabel(suggestedDate),
        datePinned: Boolean(selectedDate), planRows: initialPlans(defaults, periods), ready: true,
      })
      this.updateForm(form)
      this.filterCandidates('')
      if (!validChosen) this.setData({ actionError: '日程选中的日期不在当前学期，请重新选择日期' })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: '' })
    }
  },

  clearPreview() {
    this.pending = null
    this.roster = []
    this.setData({
      hasPreview: false, previewRows: [], expandedPreview: '', previewMembers: [], confirmed: false, actionError: '',
    })
  },

  updateForm(changes: Partial<Form>) {
    const form = { ...this.data.form, ...changes }
    const labels = { date: dateLabel(form.date), startDate: dateLabel(form.startDate), endDate: dateLabel(form.endDate) }
    const periodIndex = Math.max(0, this.data.periods.findIndex(item => item.value === form.period))
    this.clearPreview()
    this.setData({ form, labels, periodIndex })
  },

  toggleMode(event: Tap) {
    if (this.data.busy || this.data.kind === 'TASK') return
    this.clearPreview()
    this.setData({ batch: event.currentTarget.dataset.mode === 'batch' })
  },

  changeText(event: Input) {
    const field = event.currentTarget.dataset.field
    if (!this.data.busy && (field === 'name' || field === 'location' || field === 'notes')) this.updateForm({ [field]: event.detail.value })
  },

  changeDate(event: Input) {
    if (this.data.busy) return
    const field = event.currentTarget.dataset.field
    const date = isoDate(event.detail.value)
    if (!date || (field !== 'date' && field !== 'startDate' && field !== 'endDate')) return
    if (field === 'date') this.setData({ datePinned: true })
    this.updateForm({ [field]: date })
  },

  changeTime(event: Input) {
    if (this.data.busy) return
    const time = event.detail.value
    const end = event.currentTarget.dataset.field === 'endTime'
    const weekday = event.currentTarget.dataset.weekday
    if (weekday !== undefined) {
      this.updatePlan(Number(weekday), end ? { endTime: time } : { scheduledTime: time, endTime: suggestedEndTime(time) })
    } else {
      this.updateForm(end ? { endTime: time } : { scheduledTime: time, endTime: suggestedEndTime(time) })
    }
  },

  changePeriod(event: NumberPicker) {
    const defaults = this.data.defaults
    if (this.data.busy || !defaults) return
    const periodIndex = Number(event.detail.value)
    const choice = this.data.periods[periodIndex]
    if (!choice) return
    const scheduledTime = beginningTime(choice.value, defaults)
    const timing = { period: choice.value, scheduledTime, endTime: suggestedEndTime(scheduledTime) }
    const weekday = event.currentTarget.dataset.weekday
    if (weekday !== undefined) this.updatePlan(Number(weekday), { ...timing, periodIndex })
    else this.updateForm(timing)
  },

  changeAudience(event: NumberPicker) {
    const defaults = this.data.defaults
    if (this.data.busy || !defaults) return
    const audience = Number(event.detail.value)
    const choice = this.data.scopes[audience]
    if (!choice) return
    const wasGroup = Boolean(this.data.scopes[this.data.form.audience].groupId)
    const specialOnly = Boolean(choice.groupId)
    if (wasGroup === specialOnly) {
      this.updateForm({ audience })
      return
    }
    const periods = periodChoices(defaults, specialOnly)
    const forced = specialOnly && periods.some(item => item.value === 'SPECIAL') ? 'SPECIAL' : ''
    const planRows = this.data.planRows.map(item => ({
      ...item, period: forced as TrainingPeriod | '', periodIndex: forced ? 1 : 0, scheduledTime: '', endTime: '',
    }))
    this.setData({ periods, planRows })
    this.updateForm({ audience, period: forced, scheduledTime: '', endTime: '' })
  },

  chooseWeekdays(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    if (this.data.busy) return
    const chosen = new Set(event.detail.value.map(Number))
    this.clearPreview()
    this.setData({ planRows: this.data.planRows.map(item => ({ ...item, selected: chosen.has(item.weekday) })) })
  },

  updatePlan(weekday: number, changes: Partial<WeekdayPlan>) {
    this.clearPreview()
    this.setData({ planRows: this.data.planRows.map(item => item.weekday === weekday ? { ...item, ...changes } : item) })
  },

  chooseTask(event: Tap) {
    const { form, semester, datePinned } = this.data
    if (this.data.busy || !semester) return
    const size = event.currentTarget.dataset.size === 'SMALL' ? 'SMALL' : 'LARGE'
    if (form.size === size) return
    const suggestedDate = recommendTaskDate(size, chinaDate(), semester)
    this.setData({ suggestedDate, suggestedLabel: dateLabel(suggestedDate) })
    const name = form.name === taskSizeLabels[form.size] ? taskSizeLabels[size] : form.name
    this.updateForm({ size, name, date: !datePinned && suggestedDate ? suggestedDate : form.date })
  },

  useSuggestedDate() {
    if (!this.data.busy && this.data.suggestedDate) {
      this.setData({ datePinned: false })
      this.updateForm({ date: this.data.suggestedDate })
    }
  },

  searchMembers(event: Input) { this.filterCandidates(event.detail.value) },

  filterCandidates(search: string) {
    const key = search.trim().toLowerCase()
    const candidates = this.data.candidates
    const shownCandidates = candidates.filter(item => (item.displayName + ' ' + item.username + ' ' + item.group).toLowerCase().includes(key))
    this.setData({ search, shownCandidates, selectedCount: candidates.filter(item => item.selected).length })
  },

  chooseCandidate(event: Tap) {
    if (this.data.busy) return
    const id = event.currentTarget.dataset.id
    const candidates = this.data.candidates.map(item => item.id === id ? { ...item, selected: !item.selected } : item)
    this.clearPreview()
    this.setData({ candidates })
    this.filterCandidates(this.data.search)
  },

  buildBody() {
    const { form, kind, batch, semester, scopes, periods, planRows, candidates } = this.data
    if (!semester || form.name.trim().length < 2) throw new Error('请填写至少 2 个字符的场次名称')
    const inSemester = (date: string) => Boolean(isoDate(date) && date >= semester.startsOn && date <= semester.endsOn)
    const base = { name: form.name.trim(), location: form.location.trim() }
    const scope = scopes[form.audience]
    if (kind === 'TRAINING' && batch) {
      const plans = planRows.filter(plan => plan.selected)
      if (!inSemester(form.startDate) || !inSemester(form.endDate) || form.endDate < form.startDate) throw new Error('请设置当前学期内的排期起止日期')
      if (!plans.length) throw new Error('请至少选择一个训练星期')
      if (plans.some(plan => !plan.period || !periods.some(item => item.value === plan.period) || !timeRangeIsValid(plan.scheduledTime, plan.endTime))) {
        throw new Error('请为每个选中的星期填写有效训练类型、集合与结束时间')
      }
      return {
        ...base, startDate: form.startDate, endDate: form.endDate,
        targetSquadronId: scope.squadronId, targetGroupId: scope.groupId,
        weekdays: plans.map(plan => plan.weekday),
        weekdayPlans: plans.map(plan => ({
          weekday: plan.weekday, trainingPeriod: plan.period, scheduledTime: plan.scheduledTime, endTime: plan.endTime,
        })),
      }
    }
    if (!inSemester(form.date)) throw new Error('请选择当前学期内的场次日期')
    if (!timeRangeIsValid(form.scheduledTime, form.endTime, kind === 'TASK')) throw new Error('请确认集合时间和同一天的结束时间')
    const single = {
      ...base, sessionType: kind, sessionDate: form.date, scheduledTime: form.scheduledTime, endTime: form.endTime || undefined,
    }
    if (kind === 'TASK') {
      const participantIds = candidates.filter(item => item.selected).map(item => item.id)
      if (!participantIds.length) throw new Error('请勾选至少一名出任务队员')
      return { ...single, taskSize: form.size, participantIds, taskNotes: form.notes.trim() }
    }
    if (!form.period || !periods.some(item => item.value === form.period)) throw new Error('请选择已启用的训练类型')
    return { ...single, trainingPeriod: form.period, targetSquadronId: scope.squadronId, targetGroupId: scope.groupId }
  },

  async preview() {
    if (this.data.busy) return
    this.clearPreview()
    try {
      const body = this.buildBody()
      const path = this.data.batch ? '/attendance/sessions/batch' : '/attendance/sessions'
      this.setData({ busy: 'preview' })
      const result = await api<PublicationPreview>(this.data.batch ? path + '-preview' : path + '/preview', { method: 'POST', data: body })
      this.pending = { path, body: {
        ...body, expectedPolicyVersion: result.policyVersion,
        expectedAudienceRevision: result.audienceRevision, expectedPriorityRevision: result.priorityRevision,
      } }
      this.roster = result.items.map(item => item.roster?.members)
      this.setData({
        hasPreview: true, previewRows: result.items.map(previewRow), createCount: result.createCount, skippedCount: result.skippedCount,
      }, () => wx.pageScrollTo({ selector: '#publication-preview', duration: 240 }))
    } catch (error) {
      this.setData({ actionError: messageOf(error) }, () => wx.pageScrollTo({ selector: '#publication-error', duration: 240 }))
    } finally {
      this.setData({ busy: '' })
    }
  },

  expandRoster(event: Tap) {
    const id = String(event.currentTarget.dataset.id)
    const expandedPreview = this.data.expandedPreview === id ? '' : id
    this.setData({ expandedPreview, previewMembers: expandedPreview ? this.roster[Number(id)] ?? [] : [] })
  },

  confirm(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    this.setData({ confirmed: event.detail.value.includes('checked') })
  },

  async publish() {
    const pending = this.pending
    if (this.data.busy || !pending || !this.data.confirmed || !this.data.createCount) return
    this.setData({ busy: 'publish', actionError: '' })
    try {
      const result = await api<{ id?: string; firstId?: string | null; message: string }>(pending.path, { method: 'POST', data: pending.body })
      this.clearPreview()
      this.setData({ published: { id: result.id ?? result.firstId ?? '', message: result.message } })
    } catch (error) {
      this.clearPreview()
      this.setData({ actionError: messageOf(error) }, () => wx.pageScrollTo({ selector: '#publication-error', duration: 240 }))
    } finally {
      this.setData({ busy: '' })
    }
  },

  startAgain() {
    this.setData({ published: null })
    return this.load()
  },
  backToCalendar() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/training/index' }) })
  },
})
