import { api, requireUser } from '../../lib/api'
import { dateTimeLabel } from '../../lib/format'
import type { InboxCounts, InboxItem } from '../../lib/types'
import { feedback, messageOf, routeParam, type Tap } from '../../lib/ui'
import { selectSnowmanSlot } from '../../lib/christmas-decor'

type MessageRow = InboxItem & { time: string; url: string; switchTab: boolean }

function destinations(item: InboxItem, canOpenTeamScores: boolean) {
  const id = routeParam(item.entityId)
  const focus = id ? '&id=' + id : ''
  if (item.type === 'LEAVE') return '/pages/leave/index' + (id ? '?id=' + id : '')
  if (item.type === 'SQUAD') return '/pages/team-management/index?tab=squads'
  if (item.type === 'ATTENDANCE') return canOpenTeamScores && item.link === '/scoring' ? '/pages/scoring/index' : '/pages/scoring/index?tab=attendance'
  if (item.type === 'UNIFORM_REQUEST') return '/pages/asset-records/index?tab=borrow' + focus
  if (item.type === 'RETURN_REQUEST') return '/pages/asset-records/index?tab=return' + focus
  if (item.type === 'LOAN') return '/pages/asset-records/index?tab=loans' + focus
  if (item.type === 'ASSET_NOTE') return '/pages/assets/index'
  return ''
}

Page({
  data: {
    ready: false, loading: true, busy: false, saving: false, error: '', actionError: '',
    snowman: null as ReturnType<typeof selectSnowmanSlot<'mail' | 'filter'>> | null,
    filter: 'all', history: false, unread: 0,
    rows: [] as MessageRow[], visible: [] as MessageRow[],
  },

  onLoad(query) {
    this.setData({ snowman: selectSnowmanSlot(['mail', 'filter']) })
    if (query.filter === 'action') this.setData({ filter: 'action' })
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    const history = this.data.history
    this.setData({ busy: true, loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const result = await api<{ items: InboxItem[]; counts?: InboxCounts }>(history ? '/inbox/history' : '/inbox')
      const rows = result.items.map(item => ({
        ...item, time: dateTimeLabel(item.createdAt), url: destinations(item, user.role === 'admin'), switchTab: item.type === 'ASSET_NOTE',
      }))
      this.setData({ rows, ready: true, unread: result.counts?.unread ?? 0 })
      this.filterRows(this.data.filter)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  choose(event: Tap) {
    if (this.data.busy || this.data.saving) return
    const filter = event.currentTarget.dataset.filter
    const history = filter === 'history'
    this.setData({ actionError: '' })
    if (history !== this.data.history) {
      this.setData({ filter, history, rows: [], visible: [] })
      return this.load()
    }
    this.filterRows(filter)
    return undefined
  },

  filterRows(filter: string) {
    const visible = this.data.rows.filter(row => {
      if (filter === 'unread') return !row.isRead
      if (filter === 'action') return row.priority !== 'INFO'
      return true
    })
    this.setData({ filter, visible })
  },

  async mark(event: Tap) {
    if (this.data.saving || this.data.history || this.data.busy) return
    const key = event.currentTarget.dataset.key
    this.setData({ saving: true, actionError: '' })
    try {
      await api(key ? '/inbox/read' : '/inbox/read-all', {
        method: 'POST', data: key ? { itemKeys: [key] } : undefined,
      })
      const rows = this.data.rows.map(item => !key || item.key === key ? { ...item, isRead: true } : item)
      this.setData({ rows, unread: rows.filter(item => !item.isRead).length })
      this.filterRows(this.data.filter)
      if (!key) feedback('全部标记为已读')
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
