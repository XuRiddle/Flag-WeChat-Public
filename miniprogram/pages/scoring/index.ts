import { api, requireUser } from '../../lib/api'
import { memberLabel, dateLabel } from '../../lib/format'
import { canReadReports, scoringScope } from '../../lib/management-access'
import { assignmentCounts, eventStatus, matchesMember, memberCategories, reportScopeLabel, rateLabel, trainingRate,
  type AssignmentMember, type Report, type ReportMember, type ScoreEvent, type ScoreMember, type SemesterOption } from '../../lib/scoring'
import { messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

const tabs = [
  { value: 'score', label: '计分明细' },
  { value: 'statistics', label: '队员统计' },
  { value: 'assignment', label: '任务参考' },
]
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
type EventRow = ScoreEvent & ReturnType<typeof eventStatus> & { date: string }
type SwitchEvent = WechatMiniprogram.CustomEvent<{ value: boolean }>

Page({
  data: {
    loading: true, error: '', scoreScope: '', reportScope: '', tab: '', initialTab: '', tabs, request: 0, detailRequest: 0,
    search: '', category: 0, sort: 0, period: 0, size: 0, candidatesOnly: true,
    memberCategories, periods, taskSizes, sorts: scoreSort, eventFilters,
    semesters: [] as SemesterOption[], semesterId: '', semesterIndex: 0, semesterName: '', activeSemester: false,
    scores: [] as ScoreMember[], statistics: [] as ReportMember[], assignments: [] as AssignmentMember[],
    averageScore: 0, totalHours: 0,
    scoreRows: [] as ScoreRow[], statisticsRows: [] as StatisticsRow[], assignmentRows: [] as AssignmentRow[],
    selected: null as ScoreRow | null, events: [] as EventRow[], eventRows: [] as EventRow[],
    eventFilter: '', eventLoading: false, eventError: '',
  },

  onLoad(options) {
    this.setData({ initialTab: options?.tab ?? '' })
    return this.initialize()
  },
  async onPullDownRefresh() {
    try { await (this.data.selected ? this.loadEvents() : this.retry()) } finally { wx.stopPullDownRefresh() }
  },
  retry() { return this.data.tab ? this.load() : this.initialize() },

  async initialize() {
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      if (!canReadReports(user)) {
        this.setData({ loading: false, error: '当前账号没有计分或统计查看权限' })
        return
      }
      const scope = scoringScope(user)
      const visibleTabs = scope ? tabs : tabs.slice(1)
      const tab = visibleTabs.find(item => item.value === this.data.initialTab)?.value ?? visibleTabs[0].value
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
    this.setData({
      request, loading: true, error: '', semesterName: '', activeSemester: false,
      scores: [], statistics: [], assignments: [], scoreRows: [], statisticsRows: [], assignmentRows: [],
      sorts: tab === 'score' ? scoreSort : tab === 'statistics' ? statisticsSort : assignmentSort,
    })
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
          : await api<Report<AssignmentMember>>('/participation-statistics/task-assignment' + query)
        if (this.data.request !== request) return
        const semesterIndex = result.semesters.findIndex(item => item.id === result.semesterId)
        const semester = result.semesters[semesterIndex]
        this.setData({ semesters: result.semesters, semesterId: result.semesterId ?? '', semesterIndex: Math.max(0, semesterIndex),
          semesterName: semester?.name ?? '', activeSemester: Boolean(semester?.isActive) })
        if (tab === 'statistics') this.setData({ statistics: result.members as ReportMember[] })
        else this.setData({ assignments: result.members as AssignmentMember[] })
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
    this.setData({ tab, sort: 0 })
    return this.load()
  },

  chooseSemester(event: NumberPicker) {
    const semester = this.data.semesters[Number(event.detail.value)]
    if (!semester || semester.id === this.data.semesterId) return
    this.setData({ semesterId: semester.id })
    return this.load()
  },

  search(event: Input) { this.setData({ search: event.detail.value }); this.applyFilters() },
  chooseCategory(event: Tap) { this.setData({ category: Number(event.currentTarget.dataset.index) }); this.applyFilters() },
  chooseSort(event: NumberPicker) { this.setData({ sort: Number(event.detail.value) }); this.applyFilters() },
  choosePeriod(event: NumberPicker) { this.setData({ period: Number(event.detail.value) }); this.applyFilters() },
  chooseSize(event: NumberPicker) { this.setData({ size: Number(event.detail.value) }); this.applyFilters() },
  toggleCandidates(event: SwitchEvent) { this.setData({ candidatesOnly: event.detail.value }); this.applyFilters() },
  resetFilters() {
    this.setData({ search: '', category: 0, sort: 0, period: 0, size: 0, candidatesOnly: true })
    this.applyFilters()
  },

  applyFilters() {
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
      const rank = (item: ReturnType<typeof assignmentCounts>) => [item.total, item.assigned, item.attended][sort]
      assignmentRows.sort((a, b) => rank(a) - rank(b) || a.attended - b.attended || a.assigned - b.assigned || byName(a, b))
      const maxAssigned = Math.max(1, ...assignmentRows.map(item => item.assigned))
      this.setData({ assignmentRows: assignmentRows.map(item => {
        const rate = trainingRate(item.attendance.attended, item.attendance.recorded)
        return { ...item, identity: memberLabel(item.memberType), lastLabel: item.last ? dateLabel(item.last) : '—',
          trainingRate: rate, rateText: rateLabel(rate), assignedShare: item.assigned / maxAssigned * 100 }
      }) })
    }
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
