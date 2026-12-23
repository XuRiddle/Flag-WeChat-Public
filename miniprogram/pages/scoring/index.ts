import { api, requireUser } from '../../lib/api'
import { memberLabel, dateLabel } from '../../lib/format'
import { canReadReports, scoringScope } from '../../lib/management-access'
import { assignmentCounts, attendanceCell, eventStatus, matchesMember, memberCategories, reportScopeLabel, rateLabel, trainingRate,
  type AssignmentMember, type AssignmentReport, type AssignmentSession, type Report, type ReportMember, type ScoreEvent, type ScoreMember, type SemesterOption } from '../../lib/scoring'
import { messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

const tabs = [
  { value: 'attendance', label: '我的考勤' },
  { value: 'score', label: '计分明细' },
  { value: 'statistics', label: '队员统计' },
  { value: 'assignment', label: '任务安排参考' },
]
const assignmentModes = [
  { value: 'TASK', label: '逐场任务' }, { value: 'TRAINING', label: '逐场训练' }, { value: 'SUMMARY', label: '队员汇总' },
] as const
type AssignmentMode = typeof assignmentModes[number]['value']
const formalCategory = memberCategories.findIndex(item => item.value === 'formal')
const monthsAll = { value: '', label: '全部月份' }
const rowLimit = 24
const sessionLimit = 16
const periods = [
  { value: '', label: '全部训练' }, { value: 'WEEKDAY', label: '工作日训练' },
  { value: 'WEEKEND', label: '周末集中训练' }, { value: 'SPECIAL', label: '专项训练' },
  { value: 'COMPETITION', label: '赛事训练' },
]
const taskSizes = [
  { value: '', label: '全部任务' }, { value: 'LARGE', label: '大任务' },
  { value: 'SMALL', label: '小任务' }, { value: 'UNSIZED', label: '未分类任务' },
]
const eventFilters = [
  { value: '', label: '全部' }, { value: 'pending', label: '待入账' },
  { value: 'posted', label: '已入账' }, { value: 'reversed', label: '已冲销' },
]
const statisticsSort = ['姓名', '训练出勤次数', '训练出勤率', '请假次数', '缺勤次数', '任务出勤次数']
const assignmentSort = ['已出＋待出（少到多）', '已安排（少到多）', '已出（少到多）']
const scoreSort = ['姓名', '积分（高到低）', '志愿时长（高到低）', '有待入账记录']
const byName = (a: { displayName: string; username: string }, b: { displayName: string; username: string }) =>
  a.displayName.localeCompare(b.displayName, 'zh-CN', { numeric: true }) || a.username.localeCompare(b.username, 'zh-CN', { numeric: true })
type ScoreRow = ScoreMember & { identity: string; pending: boolean }
type StatisticsRow = ReportMember & { identity: string; rate: number | null; rateText: string }
type AssignmentRow = ReturnType<typeof assignmentCounts> & { identity: string; lastLabel: string; trainingRate: number | null; rateText: string; assignedShare: number }
type MatrixRow = { id: string; name: string; identity: string; cells: Array<ReturnType<typeof attendanceCell> & { id: string }> }
type MatrixColumn = { id: string; name: string; date: string; category: string }
type EventRow = ScoreEvent & ReturnType<typeof eventStatus> & { date: string }
type SwitchEvent = WechatMiniprogram.CustomEvent<{ value: boolean }>

Page({
  categoriesByMode: { TASK: formalCategory, TRAINING: 0, SUMMARY: 0 },
  assignmentSessions: [] as AssignmentSession[],
  data: {
    loading: true, error: '', scoreScope: '', reportScope: '', tab: '', initialTab: '', tabs, request: 0, detailRequest: 0,
    search: '', category: 0, sort: 0, period: 0, size: 0, candidatesOnly: true,
    memberCategories, periods, taskSizes, sorts: scoreSort, eventFilters,
    semesters: [] as SemesterOption[], semesterId: '', semesterIndex: 0, semesterName: '', activeSemester: false,
    scores: [] as ScoreMember[], statistics: [] as ReportMember[], assignments: [] as AssignmentMember[],
    averageScore: 0, totalHours: 0,
    scoreRows: [] as ScoreRow[], statisticsRows: [] as StatisticsRow[], assignmentRows: [] as AssignmentRow[],
    assignmentModes, assignmentMode: 'TASK' as AssignmentMode, supportsMatrix: false, assignmentCount: 0,
    months: [monthsAll], monthIndex: 0, columns: [] as MatrixColumn[], matrix: [] as MatrixRow[],
    rowPage: 0, rowPages: 1, sessionPage: 0, sessionPages: 1, sessionCount: 0,
    selected: null as ScoreRow | null, events: [] as EventRow[], eventRows: [] as EventRow[],
    eventFilter: '', eventLoading: false, eventError: '',
  },

  onLoad(options) {
    this.setData({ initialTab: options?.tab ?? '' })
    return this.initialize()
  },
  async onPullDownRefresh() {
    try {
      if (this.data.tab === 'attendance') await this.selectComponent('#personal-attendance')?.load()
      else await (this.data.selected ? this.loadEvents() : this.retry())
    } finally { wx.stopPullDownRefresh() }
  },
  retry() { return this.data.tab ? this.load() : this.initialize() },

  async initialize() {
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const scope = scoringScope(user)
      const personalOnly = ['reserve_first', 'reserve_second'].includes(user.memberType) || !canReadReports(user)
      const visibleTabs = personalOnly ? tabs.slice(0, 1) : tabs.filter(item => item.value !== 'score' || scope)
      const tab = visibleTabs.find(item => item.value === this.data.initialTab)?.value
        ?? (scope && !personalOnly ? 'score' : 'attendance')
      this.setData({
        tabs: visibleTabs, tab, reportScope: reportScopeLabel(user),
        scoreScope: scope === 'team' ? '全队' : scope === 'squad' ? '所带分队' : '职责范围及本人',
      })
      await this.load()
    } catch (error) {
      this.setData({ loading: false, error: messageOf(error) })
    }
  },

  async load() {
    const { tab, semesterId } = this.data
    if (!tab) return
    const request = this.data.request + 1
    this.assignmentSessions = []
    this.setData({
      request, loading: tab !== 'attendance', error: '', semesterName: '', activeSemester: false,
      scores: [], statistics: [], assignments: [], scoreRows: [], statisticsRows: [], assignmentRows: [],
      columns: [], matrix: [], assignmentCount: 0, sessionCount: 0, rowPage: 0, sessionPage: 0,
      sorts: tab === 'score' ? scoreSort : tab === 'statistics' ? statisticsSort : assignmentSort,
    })
    if (tab === 'attendance') return
    try {
      if (tab === 'score') {
        const result = await api<{ semester: { name: string } | null; members: ScoreMember[] }>('/scoring/summary')
        if (this.data.request !== request) return
        const totalScore = result.members.reduce((total, item) => total + item.score, 0)
        const totalHours = result.members.reduce((total, item) => total + item.volunteerHours, 0)
        this.setData({
          semesterName: result.semester?.name ?? '', scores: result.members,
          averageScore: result.members.length ? Math.round(totalScore / result.members.length) : 0,
          totalHours: Number(totalHours.toFixed(2)),
        })
      } else {
        const query = semesterId ? '?semesterId=' + encodeURIComponent(semesterId) : ''
        const result = tab === 'statistics'
          ? await api<Report<ReportMember>>('/participation-statistics' + query)
          : await api<AssignmentReport>('/participation-statistics/task-assignment' + query)
        if (this.data.request !== request) return
        const semesterIndex = result.semesters.findIndex(item => item.id === result.semesterId)
        const semester = result.semesters[semesterIndex]
        this.setData({ semesters: result.semesters, semesterId: result.semesterId ?? '', semesterIndex: Math.max(0, semesterIndex),
          semesterName: semester?.name ?? '', activeSemester: Boolean(semester?.isActive) })
        if (tab === 'statistics') this.setData({ statistics: result.members as ReportMember[] })
        else {
          const assignment = result as AssignmentReport
          const supportsMatrix = Array.isArray(assignment.sessions)
          this.assignmentSessions = assignment.sessions ?? []
          const mode = supportsMatrix ? this.data.assignmentMode : 'SUMMARY'
          this.setData({ assignments: assignment.members, supportsMatrix, category: this.categoriesByMode[mode] })
        }
      }
      this.applyFilters()
    } catch (error) {
      if (this.data.request === request) this.setData({ error: messageOf(error) })
    } finally {
      if (this.data.request === request) this.setData({ loading: false })
    }
  },

  chooseTab(event: Tap) {
    const tab = event.currentTarget.dataset.value
    if (tab === this.data.tab || !this.data.tabs.some(item => item.value === tab)) return
    this.setData({ tab, sort: 0, category: 0, monthIndex: 0, search: '' })
    return this.load()
  },

  chooseSemester(event: NumberPicker) {
    const semester = this.data.semesters[Number(event.detail.value)]
    if (!semester || semester.id === this.data.semesterId) return
    this.setData({ semesterId: semester.id, monthIndex: 0 })
    return this.load()
  },

  search(event: Input) { this.setData({ search: event.detail.value }); this.applyFilters() },
  chooseCategory(event: Tap) {
    const category = Number(event.currentTarget.dataset.index)
    if (!memberCategories[category]) return
    if (this.data.tab === 'assignment') this.categoriesByMode[this.data.supportsMatrix ? this.data.assignmentMode : 'SUMMARY'] = category
    this.setData({ category })
    this.applyFilters()
  },
  chooseSort(event: NumberPicker) { this.setData({ sort: Number(event.detail.value) }); this.applyFilters() },
  choosePeriod(event: NumberPicker) { this.setData({ period: Number(event.detail.value) }); this.applyFilters() },
  chooseSize(event: NumberPicker) { this.setData({ size: Number(event.detail.value) }); this.applyFilters() },
  toggleCandidates(event: SwitchEvent) { this.setData({ candidatesOnly: event.detail.value }); this.applyFilters() },
  chooseAssignmentMode(event: Tap) {
    const entry = assignmentModes.find(item => item.value === event.currentTarget.dataset.value)
    if (!entry || this.data.assignmentMode === entry.value) return
    this.setData({ assignmentMode: entry.value, monthIndex: 0, category: this.categoriesByMode[entry.value] })
    this.applyFilters()
  },
  chooseMonth(event: NumberPicker) {
    this.setData({ monthIndex: Number(event.detail.value) })
    this.applyFilters()
  },
  turnMatrixPage(event: Tap) {
    const { axis, step } = event.currentTarget.dataset
    const direction = Number(step)
    if (![-1, 1].includes(direction)) return
    const { rowPage, sessionPage, rowPages, sessionPages } = this.data
    if (axis === 'row' && rowPage + direction >= 0 && rowPage + direction < rowPages) this.setData({ rowPage: rowPage + direction })
    else if (axis === 'session' && sessionPage + direction >= 0 && sessionPage + direction < sessionPages) this.setData({ sessionPage: sessionPage + direction })
    else return
    this.applyFilters(false)
  },
  showAttendanceCell(event: Tap) {
    const { member, session } = event.currentTarget.dataset
    const row = this.data.matrix.find(item => item.id === member)
    const column = this.data.columns.find(item => item.id === session)
    const cell = row?.cells.find(item => item.id === session)
    if (row && column && cell?.detail) wx.showModal({ title: row.name + ' · ' + cell.label, content: column.date + '\n' + column.name + '\n' + cell.detail, showCancel: false })
  },
  resetFilters() {
    if (this.data.tab === 'assignment') this.categoriesByMode[this.data.supportsMatrix ? this.data.assignmentMode : 'SUMMARY'] = 0
    this.setData({ search: '', category: 0, sort: 0, period: 0, size: 0, candidatesOnly: true, monthIndex: 0 })
    this.applyFilters()
  },

  applyFilters(resetPage = true) {
    const { tab, search, category, sort, activeSemester, candidatesOnly, period, size } = this.data
    const matches = (member: ScoreMember | ReportMember | AssignmentMember) =>
      matchesMember(member, search, memberCategories[category]?.value ?? '')
    if (tab === 'score') {
      const scoreRows = this.data.scores.filter(matches).map(item => ({
        ...item, identity: memberLabel(item.memberType), pending: Boolean(item.pendingDeduction || item.pendingAddition),
      })).filter(item => sort !== 3 || item.pending)
      scoreRows.sort((a, b) => (sort === 1 ? b.score - a.score : sort === 2 ? b.volunteerHours - a.volunteerHours : 0) || byName(a, b))
      this.setData({ scoreRows })
    } else if (tab === 'statistics') {
      const statisticsRows = this.data.statistics.filter(matches).map(item => {
        const rate = trainingRate(item.trainingAttended, item.trainingRecorded)
        return { ...item, identity: memberLabel(item.memberType), rate, rateText: rateLabel(rate) }
      })
      const rank = (item: StatisticsRow) => [0, item.trainingAttended, item.rate ?? -1, item.leaveCount,
        item.trainingAbsent, item.taskAttended][sort]
      statisticsRows.sort((a, b) => rank(b) - rank(a) || byName(a, b))
      this.setData({ statisticsRows })
    } else {
      const assignmentRows = this.data.assignments.filter(matches)
        .filter(item => !activeSemester || !candidatesOnly || item.taskCandidate)
        .map(item => assignmentCounts(item, periods[period]?.value ?? '', taskSizes[size]?.value ?? ''))
      const rank = (item: ReturnType<typeof assignmentCounts>) => [item.total, item.assigned, item.attended][sort] ?? item.total
      assignmentRows.sort((a, b) => rank(a) - rank(b) || a.attended - b.attended || a.assigned - b.assigned || byName(a, b))
      this.setData({ assignmentCount: assignmentRows.length })
      if (this.data.supportsMatrix && this.data.assignmentMode !== 'SUMMARY') {
        this.renderMatrix(assignmentRows, resetPage)
        return
      }
      const maxAssigned = Math.max(1, ...assignmentRows.map(item => item.assigned))
      this.setData({ assignmentRows: assignmentRows.map(item => {
        const rate = trainingRate(item.attendance.attended, item.attendance.recorded)
        return { ...item, identity: memberLabel(item.memberType), lastLabel: item.last ? dateLabel(item.last) : '—',
          trainingRate: rate, rateText: rateLabel(rate), assignedShare: item.assigned / maxAssigned * 100 }
      }) })
    }
  },

  renderMatrix(members: AssignmentMember[], resetPage: boolean) {
    const { assignmentMode, monthIndex, period, size } = this.data
    const categories = assignmentMode === 'TASK' ? taskSizes : periods
    const category = categories[assignmentMode === 'TASK' ? size : period]?.value
    const allSessions: AssignmentSession[] = this.assignmentSessions
    const sessions = allSessions.filter(item => item.kind === assignmentMode)
    const monthValues = [...new Set(sessions.map(item => item.date.slice(0, 7)))].sort().reverse()
    const months = [monthsAll, ...monthValues.map(value => ({ value, label: value.slice(0, 4) + '年' + Number(value.slice(5)) + '月' }))]
    const wantedMonth = this.data.months[monthIndex]?.value
    const selectedMonth = months.find(item => item.value === wantedMonth) ?? monthsAll
    const scoped = sessions.filter(item => (!category || item.category === category) && item.date.startsWith(selectedMonth.value))
    const rowPages = Math.max(1, Math.ceil(members.length / rowLimit))
    const sessionPages = Math.max(1, Math.ceil(scoped.length / sessionLimit))
    const rowPage = resetPage ? 0 : Math.min(this.data.rowPage, rowPages - 1)
    const sessionPage = resetPage ? 0 : Math.min(this.data.sessionPage, sessionPages - 1)
    const visible = scoped.slice(sessionPage * sessionLimit, (sessionPage + 1) * sessionLimit)
    const columns = visible.map(item => ({
      id: item.id, name: item.name, date: dateLabel(item.date) + (item.time ? ' ' + item.time : ''),
      category: categories.find(option => option.value === item.category)?.label ?? '',
    }))
    const matrix = members.slice(rowPage * rowLimit, (rowPage + 1) * rowLimit).map(member => ({
      id: member.id, name: member.displayName, identity: memberLabel(member.memberType),
      cells: visible.map(item => ({ id: item.id, ...attendanceCell(item.attendance[member.id]) })),
    }))
    this.setData({ months, monthIndex: Math.max(0, months.indexOf(selectedMonth)), columns, matrix, assignmentRows: [],
      rowPage, rowPages, sessionPage, sessionPages, sessionCount: scoped.length })
  },

  openScore(event: Tap) {
    const id = routeParam(event.currentTarget.dataset.id)
    const selected = this.data.scoreRows.find(item => item.id === id)
    if (!selected) return
    this.setData({ selected, eventFilter: '' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    return this.loadEvents()
  },

  closeScore() {
    this.setData({ selected: null, detailRequest: this.data.detailRequest + 1, events: [], eventRows: [], eventError: '', eventLoading: false })
  },

  async loadEvents() {
    const selected = this.data.selected
    if (!selected) return
    const detailRequest = this.data.detailRequest + 1
    this.setData({ detailRequest, eventLoading: true, eventError: '', events: [], eventRows: [] })
    try {
      const entries = await api<ScoreEvent[]>('/scoring/members/' + selected.id + '/events')
      if (this.data.detailRequest !== detailRequest) return
      this.setData({ events: entries.map(item => ({ ...item, ...eventStatus(item), date: dateLabel(item.occurredOn) })) })
      this.filterEvents(this.data.eventFilter)
    } catch (error) {
      if (this.data.detailRequest === detailRequest) this.setData({ eventError: messageOf(error) })
    } finally {
      if (this.data.detailRequest === detailRequest) this.setData({ eventLoading: false })
    }
  },

  chooseEventFilter(event: Tap) { this.filterEvents(event.currentTarget.dataset.value) },
  filterEvents(eventFilter: string) {
    this.setData({ eventFilter, eventRows: this.data.events.filter(item => !eventFilter || item.group === eventFilter) })
  },
})
