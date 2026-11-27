import { api, requireUser } from '../../lib/api'
import { trainingCard } from '../../lib/format'
import type { LeaveRouting, Training } from '../../lib/types'
import { feedback, messageOf, routeParam, type Input, type NumberPicker } from '../../lib/ui'

const types = [
  { code: 'PUBLIC', label: '公假' }, { code: 'PRIVATE', label: '私假' },
  { code: 'SICK', label: '病假' }, { code: 'PERSONAL', label: '事假' },
]
type Option = ReturnType<typeof trainingCard> & { optionLabel: string }

Page({
  data: {
    requestedId: '', options: [] as Option[], optionLabels: [] as string[], selection: -1, typeIndex: -1,
    typeLabels: ['请选择请假类型', ...types.map(item => item.label)],
    routingLabel: '', blocking: '', routingFailed: false, checking: false, revision: 0,
    ready: false, loading: true, saving: false, error: '', reason: '',
  },

  onLoad(query) {
    this.setData({ requestedId: routeParam(query.sessionId) })
    return this.load()
  },

  async load() {
    if (this.data.saving) return
    this.setData({ error: '', loading: true })
    try {
      if (!await requireUser({ memberOnly: true })) return
      const rows = await api<Training[]>('/leaves/training-options')
      const options = rows.map(item => {
        const card = trainingCard(item)
        return { ...card, optionLabel: [card.dayLabel, card.timeLabel, card.name].join(' · ') }
      })
      const selection = options.findIndex(item => item.id === this.data.requestedId)
      this.setData({ options, optionLabels: ['请选择训练场次', ...options.map(item => item.optionLabel)], ready: true })
      if (selection >= 0) await this.loadRouting(selection)
      else this.setData({ selection: -1, error: this.data.requestedId ? '原场次已不可请假，请重新选择' : '' })
    } catch (error) {
      this.setData({ ready: false, error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  chooseTraining(event: NumberPicker) { return this.loadRouting(Number(event.detail.value) - 1) },

  async loadRouting(selection: number) {
    if (this.data.saving) return
    const item = this.data.options[selection]
    const revision = this.data.revision + 1
    this.setData({ selection: item ? selection : -1, revision, checking: Boolean(item), routingLabel: '', blocking: '', routingFailed: false, error: '' })
    if (!item) return
    try {
      const result = await api<LeaveRouting>('/leaves/routing-context?trainingSessionId=' + item.id)
      if (revision === this.data.revision) {
        this.setData({
          routingLabel: [result.routingLabel, ...result.eligibleApproverNames].filter(Boolean).join(' · '),
          blocking: result.blockingReason ?? '',
        })
      }
    } catch (error) {
      if (revision === this.data.revision) this.setData({ routingFailed: true, error: messageOf(error) })
    } finally {
      if (revision === this.data.revision) this.setData({ checking: false })
    }
  },

  retryRouting() { return this.loadRouting(this.data.selection) },
  chooseType(event: NumberPicker) { this.setData({ typeIndex: Number(event.detail.value) - 1 }) },
  onReason(event: Input) { this.setData({ reason: event.detail.value }) },

  async submit() {
    const { selection, typeIndex, reason, saving, checking, routingFailed, blocking } = this.data
    if (saving || checking || routingFailed || blocking) return
    const item = this.data.options[selection]
    const kind = types[typeIndex]
    if (!item || !kind || reason.trim().length < 4) {
      this.setData({ error: '请选择训练和请假类型，并填写至少 4 字的原因' })
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      const result = await api<{ message: string }>('/leaves', {
        method: 'POST', data: { trainingSessionId: item.id, leaveType: kind.code, reason: reason.trim() },
      })
      feedback(result.message)
      wx.redirectTo({ url: '/pages/leave/index' })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
