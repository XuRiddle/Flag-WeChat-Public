import { api, requireUser } from '../../lib/api'
import { variantLabel } from '../../lib/format'
import type { AssetPermissions, Category, VisitorOverview } from '../../lib/types'
import { messageOf, type Input, type Tap } from '../../lib/ui'

interface StockCard {
  id: string
  name: string
  usage: string
  total: number
  available: number
  variants: Array<{ id: string; label: string; available: number; total: number; borrowable: boolean; notes: { id: string; content: string }[] }>
}

Page({
  data: {
    loading: true, ready: false, busy: false, error: '', observer: false, review: false,
    search: '', expanded: '', rows: [] as StockCard[], visible: [] as StockCard[],
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.ready, error: '' })
    try {
      const user = await requireUser()
      if (!user) return
      let rows: StockCard[]
      let review = false
      const observer = user.role === 'observer'
      if (observer) {
        const result = await api<VisitorOverview>('/visiting')
        rows = result.assets.map((item, index) => ({
          id: String(index), name: item.name, usage: item.variantCount + ' 项规格',
          total: item.totalQuantity, available: item.availableQuantity, variants: [],
        }))
      } else {
        const [catalog, permissions] = await Promise.all([
          api<Category[]>('/assets'), api<AssetPermissions>('/assets/permissions'),
        ])
        review = permissions.canReviewUniform || permissions.canDispatchUniform
        rows = catalog.map(category => {
          const variants = category.variants.filter(item => item.isActive !== false).map(item => ({
            id: item.id, label: variantLabel(item), available: item.availableQuantity, total: item.totalQuantity,
            borrowable: Boolean(item.borrowEligibility?.canRequest && item.availableQuantity > 0),
            notes: (item.notes ?? []).filter(note => note.status === 'OPEN'),
          }))
          return {
            id: category.id, name: category.name,
            usage: category.trackingMode === 'CONSUMABLE' ? '消耗品' : category.overviewGroup || variants.length + ' 项规格',
            total: variants.reduce((sum, item) => sum + item.total, 0),
            available: variants.reduce((sum, item) => sum + item.available, 0),
            variants,
          }
        })
      }
      this.setData({ rows, review, observer, ready: true })
      this.applyFilter(this.data.search)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  search(event: Input) { this.applyFilter(event.detail.value) },

  applyFilter(search: string) {
    const keyword = search.trim().toLowerCase()
    const visible = this.data.rows.filter(item => !keyword
      || item.name.toLowerCase().includes(keyword)
      || item.variants.some(variant => variant.label.toLowerCase().includes(keyword)))
    this.setData({ search, visible })
  },

  toggle(event: Tap) {
    const id = event.currentTarget.dataset.id
    if (this.data.observer) return
    this.setData({ expanded: this.data.expanded === id ? '' : id })
  },
})
