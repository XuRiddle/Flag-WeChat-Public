import { api, requireUser } from '../../lib/api'
import { canReviewLeaves, dateLabel, statusInfo, trainingLabel } from '../../lib/format'
import type { Leave } from '../../lib/types'
import { confirmAction, feedback, messageOf, reviewNote, routeParam, type Tap } from '../../lib/ui'

const leaveTypes: Record<string, string> = { PUBLIC: '公假', PRIVATE: '私假', SICK: '病假', PERSONAL: '事假' }

type Row = Leave & ReturnType<typeof statusInfo> & {
  own: boolean; date: string; typeLabel: string; trainingLabel: string; reviewers: string; cancellationLabel: string
}

Page({
  data: {
    loading: true, loaded: false, busy: false, saving: false, error: '', actionError: '',
    canReview: false, tab: 'mine', focus: '',
    records: [] as Row[], visible: [] as Row[],
  },

  onLoad(query) {
    this.setData({ focus: routeParam(query.id), tab: query.tab === 'review' ? 'review' : 'mine' })
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ loading: !this.data.loaded, busy: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const items = await api<Leave[]>('/leaves')
      const records = items.map(item => ({
        ...item, ...statusInfo(item.status), own: item.userId === user.id, date: dateLabel(item.trainingDate),
        typeLabel: leaveTypes[item.leaveType] ?? '请假',
        trainingLabel: item.trainingName ?? trainingLabel(undefined, item.trainingPeriod),
        reviewers: item.approverName || item.eligibleApproverNames.join('、'),
        cancellationLabel: item.cancellationRequestStatus ? statusInfo(item.cancellationRequestStatus).statusLabel : '',
      }))
      const canReview = canReviewLeaves(user) || records.some(item => item.canReview || item.canReviewCancellation)
      this.setData({ records, canReview, loaded: true })
      this.filter(canReview || this.data.tab !== 'review' ? this.data.tab : 'mine')
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseTab(event: Tap) {
    this.setData({ focus: '', actionError: '' })
    this.filter(event.currentTarget.dataset.tab)
  },

  filter(tab: string) {
    const focus = this.data.focus
    const visible = this.data.records.filter(item => {
      if (focus) return item.id === focus || item.cancellationRequestId === focus
      if (tab === 'review') return item.canReview || item.canReviewCancellation
      return item.own && item.isHistory === (tab === 'history')
    })
    this.setData({ tab, visible })
  },

  async act(event: Tap) {
    if (this.data.saving) return
    const { id, action } = event.currentTarget.dataset
    const item = this.data.visible.find(row => row.id === id)
    if (!item) return
    this.setData({ saving: true, actionError: '' })
    try {
      let path = '/leaves/' + item.id
      let method: 'PATCH' | 'POST' = 'PATCH'
      let data: Record<string, unknown> | undefined
      if (action === 'cancel' && item.canCancelDirectly) {
        if (!await confirmAction('撤销请假', '撤销后会保留这条历史记录。')) return
        path += '/cancel'
      } else if (action === 'withdrawal' && item.canRequestCancellation) {
        if (!await confirmAction('申请销假', '审批通过后，原请假记录将撤销。')) return
        path += '/cancellation-request'
        method = 'POST'
      } else {
        const cancellation = action === 'approve-cancel' || action === 'reject-cancel'
        const approve = action === 'approve' || action === 'approve-cancel'
        if (cancellation) {
          if (!item.canReviewCancellation || !item.cancellationRequestId) return
          path = '/leaves/cancellation-requests/' + item.cancellationRequestId
        } else if (!item.canReview || (!approve && action !== 'reject')) {
          return
        }
        const note = await reviewNote((approve ? '批准' : '驳回') + (cancellation ? '销假申请' : '请假申请'), !approve)
        if (note === null) return
        if (!approve && !note) {
          this.setData({ actionError: '请填写驳回原因' })
          return
        }
        path += '/review'
        data = { status: approve ? 'APPROVED' : 'REJECTED', reviewNote: note || undefined }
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
