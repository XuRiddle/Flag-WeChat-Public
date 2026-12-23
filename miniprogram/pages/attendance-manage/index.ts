import { api, ApiError, requireUser } from '../../lib/api'
import { dateLabel } from '../../lib/format'
import { attendanceAccess, compareSchedule, isoDate, scheduleCard, type ScheduleCard } from '../../lib/schedule'
import type { SessionType, Training } from '../../lib/types'
import { messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

const sources = [
  { value: 'active', label: '未封账', path: '/attendance/sessions' },
  { value: 'history', label: '封账历史', path: '/attendance/sessions/history' },
  { value: 'cancelled', label: '已取消', path: '/attendance/sessions/cancelled' },
] as const
const trainingKinds = ['全部类型', '小训练', '大训练', '特殊训练']
const taskKinds = ['全部类型', '大任务', '小任务', '任务']

function scopeLabel(session: ScheduleCard) {
  if (session.targetGroupName) return '小组 · ' + session.audience
  if (session.targetSquadronName) return '中队 · ' + session.audience
  return session.audience + '训练'
}

Page({
  requestedId: '',
  data: {
    kind: 'TRAINING' as SessionType, sources, source: 'active', ready: false, loading: true, busy: false,
    error: '', filterError: '', showFilters: false, from: '', to: '', fromLabel: '', toLabel: '',
    category: 0, scope: 0, categories: trainingKinds, scopes: ['全部范围'],
    rows: [] as ScheduleCard[], visible: [] as ScheduleCard[],
  },

  onLoad(query) {
    this.requestedId = routeParam(query.sessionId ?? query.id)
    if (query.kind === 'TASK') this.setData({ kind: 'TASK', categories: taskKinds })
    const from = isoDate(query.from)
    const to = isoDate(query.to)
    if (!this.requestedId && from && to && from <= to) {
      this.setData({ from, to, fromLabel: dateLabel(from), toLabel: dateLabel(to), showFilters: true })
    }
  },
  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      if (!attendanceAccess(user).read) throw new Error('当前账号无权查看场次考勤')
      const id = this.requestedId
      if (id) {
        try {
          const summary = await api<Pick<Training, 'status' | 'sessionType' | 'finalizedAt'>>('/attendance/sessions/' + id + '/summary')
          const kind = summary.sessionType === 'TASK' ? 'TASK' : 'TRAINING'
          const source = summary.status === 'CANCELLED' ? 'cancelled' : summary.finalizedAt ? 'history' : 'active'
          this.setData({ kind, categories: kind === 'TASK' ? taskKinds : trainingKinds, source })
        } catch (error) {
          if (!(error instanceof ApiError && [400, 404].includes(error.status))) throw error
          // Older gateways can open the authorized detail directly.
        }
        this.requestedId = ''
        wx.navigateTo({
          url: '/pages/session/index?id=' + id + '&view=managed',
          fail: () => this.setData({ error: '场次详情打开失败，请重新加载列表' }),
        })
        return
      }
      const source = sources.find(item => item.value === this.data.source) ?? sources[0]
      const result = await api<Training[]>(source.path + '?sessionType=' + this.data.kind)
      const rows = result.filter(item => source.value !== 'active' || (!item.finalizedAt && item.status !== 'CANCELLED')).map(item => scheduleCard({
        ...item,
        status: source.value === 'history' ? 'FINALIZED' : item.status,
      }))
      rows.sort(source.value === 'active' ? compareSchedule : (left, right) => compareSchedule(right, left))
      this.setData({ ready: true, rows })
      this.refreshChoices()
    } catch (error) {
      this.setData({ error: messageOf(error), rows: [], visible: [] })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseKind(event: Tap) {
    if (this.data.busy) return
    const kind = event.currentTarget.dataset.kind === 'TASK' ? 'TASK' : 'TRAINING'
    if (kind === this.data.kind) return
    this.setData({ kind, categories: kind === 'TASK' ? taskKinds : trainingKinds, category: 0, scope: 0, rows: [], visible: [] })
    return this.load()
  },

  chooseSource(event: Tap) {
    const next = sources.find(item => item.value === event.currentTarget.dataset.source)
    if (this.data.busy || !next || next.value === this.data.source) return
    this.setData({ source: next.value, rows: [], visible: [] })
    return this.load()
  },

  refreshChoices() {
    const current = this.data.scopes[this.data.scope]
    const scopes = ['全部范围']
    if (this.data.kind === 'TRAINING') {
      scopes.push(...new Set(this.data.rows.filter(item => item.kind === 'TRAINING').map(scopeLabel)))
    }
    this.setData({ scopes, scope: Math.max(0, scopes.indexOf(current)) })
    this.filter()
  },

  toggleFilters() { this.setData({ showFilters: !this.data.showFilters }) },
  setCategory(event: NumberPicker) { this.setData({ category: Number(event.detail.value) }); this.filter() },
  setScope(event: NumberPicker) { this.setData({ scope: Number(event.detail.value) }); this.filter() },

  setDate(event: Input) {
    const date = isoDate(event.detail.value)
    if (!date) return
    if (event.currentTarget.dataset.field === 'from') this.setData({ from: date, fromLabel: dateLabel(date) })
    else this.setData({ to: date, toLabel: dateLabel(date) })
    this.filter()
  },

  resetFilters() {
    this.setData({ category: 0, scope: 0, from: '', to: '', fromLabel: '', toLabel: '' })
    this.filter()
  },

  filter() {
    const { rows, kind, from, to, category, categories, scope, scopes } = this.data
    if (from && to && from > to) {
      this.setData({ visible: [], filterError: '结束日期需等于或晚于开始日期' })
      return
    }
    const visible = rows.filter(row => row.kind === kind
      && (!from || row.sessionDate >= from) && (!to || row.sessionDate <= to)
      && (!category || row.kindLabel === categories[category])
      && (!scope || scopeLabel(row) === scopes[scope]))
    this.setData({ visible, filterError: '' })
  },
})
