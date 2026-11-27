import { api, requireUser } from '../../lib/api'
import { dateTimeLabel } from '../../lib/format'
import { messageOf, type Input, type Tap } from '../../lib/ui'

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
    action: item.actionLabel || item.action, entity: item.entityLabel || item.entityType,
    summary: item.detailsSummary,
  }
}

const pageSize = 20

Page({
  request: 0,
  data: {
    tab: 'overview', allowed: false, loading: true, error: '',
    overview: null as Overview | null, updated: '', logs: [] as ReturnType<typeof auditRow>[],
    search: '', appliedSearch: '', page: 1, pages: 0, total: 0,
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
    const { tab, appliedSearch, page } = this.data
    this.setData({ loading: true, error: '', overview: null, logs: [] })
    try {
      const user = await requireUser({ memberOnly: true })
      if (this.request !== request || !user) return
      if (user.role === 'observer' || user.systemAccessLevel !== 'DEVELOPER') {
        this.setData({ allowed: false, error: '此功能仅向平台开发者开放' })
        return
      }
      this.setData({ allowed: true })
      if (tab === 'overview') {
        const overview = await api<Overview>('/developer/overview')
        if (this.request === request) this.setData({ overview, updated: dateTimeLabel(overview.serverTime) })
      } else {
        const query = 'limit=' + pageSize + '&offset=' + ((page - 1) * pageSize)
          + (appliedSearch ? '&search=' + encodeURIComponent(appliedSearch) : '')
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

  chooseTab(event: Tap) {
    const tab = event.currentTarget.dataset.tab
    if (!this.data.allowed || !['overview', 'logs'].includes(tab) || tab === this.data.tab) return
    this.setData({ tab, page: 1 })
    return this.load()
  },
  editSearch(event: Input) { this.setData({ search: event.detail.value }) },
  searchLogs() {
    if (!this.data.allowed || this.data.tab !== 'logs') return
    this.setData({ appliedSearch: this.data.search.trim(), page: 1 })
    return this.load()
  },
  turnPage(event: Tap) {
    const direction = Number(event.currentTarget.dataset.step)
    const page = this.data.page + direction
    if (this.data.loading || ![-1, 1].includes(direction) || page < 1 || page > this.data.pages) return
    this.setData({ page })
    return this.load()
  },
})
