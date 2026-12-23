import { api, requireUser } from '../../lib/api'
import { dateTimeLabel } from '../../lib/format'
import { canManageDeveloperSettings, canReadAppointments, canReadOperationLogs } from '../../lib/management-access'
import { messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

interface Overview {
  status: string
  service: string
  serverTime: string
  semester: { name: string } | null
  migrations: { count: number; latest: string | null }
  upcomingSessions: number
  capabilityCount: number
}

interface AuditEntry {
  id: string
  createdAt: string
  actorName: string | null
  actorUsername: string | null
  action: string
  actionLabel: string
  entityType: string
  entityLabel: string
  detailsSummary: string
}

function auditRow(item: AuditEntry) {
  return {
    id: item.id, time: dateTimeLabel(item.createdAt), actor: item.actorName || item.actorUsername || '系统',
    action: item.action === 'attendance.training.roster.update' ? '调整训练人员'
      : item.action === 'attendance.task.roster.update' ? '调整任务人员' : item.actionLabel || item.action,
    entity: item.entityLabel || item.entityType,
    summary: item.detailsSummary ?? '', longSummary: (item.detailsSummary?.length ?? 0) > 90,
  }
}

const pageSize = 20
const modules = [
  ['', '全部模块'], ['notification', '通知与催办'], ['registration', '队员注册'],
  ['auth', '账号安全'], ['member', '队员账号'], ['organization', '队伍建设'],
  ['leave', '请假'], ['attendance', '考勤'], ['training', '备赛小组'],
  ['score_event', '计分'], ['asset', '物资'], ['semester', '学期'], ['report', '统计导出'],
].map(([id, label]) => ({ id, label }))

Page({
  request: 0,
  data: {
    tab: 'overview', allowed: false, canManageSettings: false, canReadLogs: false,
    canEditSchema: false, canOpenAppointments: false, loading: true, error: '',
    overview: null as Overview | null, updated: '', logs: [] as ReturnType<typeof auditRow>[],
    search: '', appliedSearch: '', moduleIndex: 0, modules, page: 1, pages: 0, total: 0, expandedLog: '',
  },

  onLoad(options) {
    if (options?.tab === 'logs') this.setData({ tab: 'logs' })
  },
  onShow() { return this.load() },
  onHide() {
    this.request++
    this.setData({ allowed: false, overview: null, logs: [], loading: true })
  },
  onUnload() { this.request++ },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    const request = ++this.request
    const { appliedSearch, moduleIndex, page } = this.data
    this.setData({ loading: true, error: '', overview: null, logs: [], expandedLog: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (this.request !== request || !user) return
      const canManageSettings = canManageDeveloperSettings(user)
      const canReadLogs = canReadOperationLogs(user)
      const allowed = canManageSettings || canReadLogs
      const tab = (this.data.tab === 'overview' && canManageSettings) || !canReadLogs ? 'overview' : 'logs'
      this.setData({ tab, allowed, canManageSettings, canReadLogs,
        canEditSchema: allowed && user.systemAccessLevel === 'DEVELOPER',
        canOpenAppointments: allowed && canReadAppointments(user) })
      if (!allowed) {
        this.setData({ error: '当前账号没有开发者设置或操作日志权限' })
        return
      }
      if (tab === 'overview') {
        const overview = await api<Overview>('/developer/overview')
        if (this.request === request) this.setData({ overview, updated: dateTimeLabel(overview.serverTime) })
      } else {
        const module = modules[moduleIndex]?.id
        const query = 'limit=' + pageSize + '&offset=' + ((page - 1) * pageSize)
          + (appliedSearch ? '&search=' + encodeURIComponent(appliedSearch) : '')
          + (module ? '&module=' + encodeURIComponent(module) : '')
        const result = await api<{ items: AuditEntry[]; total: number }>('/admin/audit-logs?' + query)
        if (this.request !== request) return
        if (page > 1 && !result.items.length) {
          this.setData({ page: 1 })
          await this.load()
          return
        }
        this.setData({ logs: result.items.map(auditRow), total: result.total, pages: Math.ceil(result.total / pageSize) })
      }
    } catch (error) {
      if (this.request === request) this.setData({ error: messageOf(error) })
    } finally {
      if (this.request === request) this.setData({ loading: false })
    }
  },

  toggleDetails(event: Tap) {
    const id = event.currentTarget.dataset.id
    if (this.data.canReadLogs && this.data.logs.some(item => item.id === id && item.longSummary)) {
      this.setData({ expandedLog: this.data.expandedLog === id ? '' : id })
    }
  },
  chooseTab(event: Tap) {
    const tab = event.currentTarget.dataset.tab
    if (tab === this.data.tab || (tab !== 'overview' && tab !== 'logs')) return
    if (tab === 'overview' ? !this.data.canManageSettings : !this.data.canReadLogs) return
    this.setData({ tab, page: 1 })
    return this.load()
  },
  editSearch(event: Input) { this.setData({ search: event.detail.value }) },
  chooseModule(event: NumberPicker) {
    const moduleIndex = Number(event.detail.value)
    if (!this.data.canReadLogs || this.data.tab !== 'logs' || !modules[moduleIndex]) return
    this.setData({ moduleIndex, page: 1 })
    return this.load()
  },
  searchLogs() {
    if (!this.data.canReadLogs || this.data.tab !== 'logs') return
    this.setData({ appliedSearch: this.data.search.trim(), page: 1 })
    return this.load()
  },
  turnPage(event: Tap) {
    const direction = Number(event.currentTarget.dataset.step)
    const page = this.data.page + direction
    if (this.data.loading || !this.data.canReadLogs || this.data.tab !== 'logs'
      || ![-1, 1].includes(direction) || page < 1 || page > this.data.pages) return
    this.setData({ page })
    return this.load()
  },
})
