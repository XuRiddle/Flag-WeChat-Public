import { api, requireUser } from '../../lib/api'
import { dateTimeLabel, statusInfo } from '../../lib/format'
import type { AssetPermissions, AssetRequest, Loan, LoanItem } from '../../lib/types'
import { confirmAction, feedback, messageOf, reviewNote, routeParam, type Tap } from '../../lib/ui'

type Kind = 'borrow' | 'return' | 'loans'
type Row = ReturnType<typeof statusInfo> & {
  id: string; kind: Kind; status: string; statusDate: string; title: string; person: string; own: boolean;
  dates: string; note: string; reviewNote?: string | null; items: LoanItem[];
  review: boolean; dispatch: boolean; receive: boolean; cancel: boolean; request: boolean;
  blocked?: boolean; loanId?: string | null; activeReturn?: boolean;
}

Page({
  data: {
    loading: true, ready: false, busy: false, saving: false, error: '', actionError: '',
    tab: 'borrow', focus: '', canWork: false, rows: [] as Row[], visible: [] as Row[], dispatchId: '', dispatchSeconds: 0,
  },
  cancelPendingDispatch: undefined as (() => void) | undefined,

  onLoad(query) {
    const tab = ['borrow', 'return', 'loans', 'review'].includes(query.tab ?? '') ? query.tab : 'borrow'
    this.setData({ tab, focus: routeParam(query.id) })
  },

  onShow() { return this.load() },
  onHide() { this.cancelDispatch() },
  onUnload() { this.cancelDispatch() },
  async onPullDownRefresh() {
    try {
      if (this.data.saving && !this.data.dispatchId) return
      this.cancelDispatch()
      await this.load()
    } finally { wx.stopPullDownRefresh() }
  },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.ready, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const [loans, borrow, returns, permissions] = await Promise.all([
        api<Loan[]>('/assets/loans'), api<AssetRequest[]>('/assets/loan-requests'),
        api<AssetRequest[]>('/assets/return-requests'), api<AssetPermissions>('/assets/permissions'),
      ])
      const activeReturns = new Set(returns.filter(item => item.status === 'PENDING' || item.status === 'APPROVED').map(item => item.loanId))
      const requestRow = (item: AssetRequest, kind: 'borrow' | 'return'): Row => {
        const own = item.requesterId === user.id
        const pending = item.status === 'PENDING'
        const approved = item.status === 'APPROVED'
        return {
          ...item, ...statusInfo(item.status), kind, own, person: item.requesterName,
          title: kind === 'borrow' ? item.purpose ?? '借用申请' : '归还申请',
          dates: item.dueAt ? '应还 · ' + dateTimeLabel(item.dueAt) : '',
          statusDate: dateTimeLabel(item.createdAt), note: item.note ?? '',
          review: pending && item.canReview, dispatch: kind === 'borrow' && approved && Boolean(item.canDispatch) && !item.eligibilityBlocked,
          receive: kind === 'return' && approved && Boolean(item.canReceive && item.loanId),
          cancel: own && kind === 'borrow' && pending, request: false, blocked: item.eligibilityBlocked,
        }
      }
      const rows: Row[] = [
        ...borrow.map(item => requestRow(item, 'borrow')),
        ...returns.map(item => requestRow(item, 'return')),
        ...loans.map((item): Row => {
          const own = item.borrowerUsername === user.username
          const activeReturn = activeReturns.has(item.id)
          return {
            ...item, ...statusInfo(item.status), kind: 'loans', own, person: item.borrowerName,
            title: item.purpose, statusDate: dateTimeLabel(item.borrowedAt),
            dates: item.dueAt ? '应还 · ' + dateTimeLabel(item.dueAt) : '未设置归还日期',
            note: '', review: false, dispatch: false, receive: false, cancel: false, activeReturn,
            request: own && !activeReturn && item.items.some(entry => entry.quantity > (entry.returnedQuantity ?? 0)),
          }
        }),
      ]
      const canWork = permissions.canReviewUniform || permissions.canDispatchUniform
      this.setData({ rows, canWork, ready: true })
      this.filter(this.data.tab === 'review' && !canWork ? 'borrow' : this.data.tab)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseTab(event: Tap) {
    this.cancelDispatch()
    this.setData({ focus: '', actionError: '' })
    this.filter(event.currentTarget.dataset.tab)
  },

  filter(tab: string) {
    const focus = this.data.focus
    const visible = this.data.rows.filter(item => {
      if (focus) return item.kind === tab && item.id === focus
      if (tab === 'review') return item.review || item.dispatch || item.receive
      return item.own && item.kind === tab
    })
    this.setData({ tab, visible })
  },

  waitForDispatch(id: string) {
    return new Promise<boolean>(resolve => {
      this.setData({ dispatchId: id, dispatchSeconds: 3 })
      const finish = (send: boolean) => {
        clearInterval(timer)
        this.cancelPendingDispatch = undefined
        this.setData({ dispatchId: '', dispatchSeconds: 0 })
        resolve(send)
      }
      const timer = setInterval(() => {
        if (this.data.dispatchSeconds === 1) finish(true)
        else this.setData({ dispatchSeconds: this.data.dispatchSeconds - 1 })
      }, 1000)
      this.cancelPendingDispatch = () => finish(false)
    })
  },

  cancelDispatch() { this.cancelPendingDispatch?.() },

  async act(event: Tap) {
    if (this.data.saving || this.data.busy || this.data.error) return
    const { id, operation } = event.currentTarget.dataset
    const row = this.data.visible.find(item => item.id === id)
    if (!row || row.kind === 'loans') return
    const resource = row.kind === 'borrow' ? 'loan-requests' : 'return-requests'
    let path = '/assets/' + resource + '/' + row.id
    let method: 'POST' | 'PATCH' = 'PATCH'
    let data: Record<string, unknown> | undefined
    this.setData({ saving: true, actionError: '' })
    try {
      if (operation === 'cancel' && row.cancel) {
        if (!await confirmAction('撤销借用申请', '撤销后会保留审批记录。')) return
        path += '/cancel'
      } else if (operation === 'dispatch' && row.dispatch) {
        if (!await this.waitForDispatch(row.id)) return
        path += '/dispatch'
      } else if (operation === 'receive' && row.receive && row.loanId) {
        if (!await confirmAction('确认完好物资入库', '请核对实物和申请数量。损坏或遗失的物资请通过网页版处理。')) return
        path = '/assets/loans/' + row.loanId + '/return'
        method = 'POST'
        data = { requestId: row.id, items: row.items.map(item => ({ variantId: item.variantId, quantity: item.quantity, disposition: 'AVAILABLE' })) }
      } else if ((operation === 'approve' || operation === 'reject') && row.review) {
        const approve = operation === 'approve'
        if (approve && row.blocked) return
        const note = await reviewNote(approve ? '批准申请' : '驳回申请', !approve)
        if (note === null) return
        if (!approve && !note) {
          this.setData({ actionError: '请填写驳回原因' })
          return
        }
        path += '/review'
        data = { status: approve ? 'APPROVED' : 'REJECTED', reviewNote: note || undefined }
      } else {
        return
      }
      const result = await api<{ message: string }>(path, { method, data })
      feedback(result.message)
      await this.load()
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
