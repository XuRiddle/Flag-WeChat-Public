import { api, requireUser } from '../../lib/api'
import { chinaDate, variantLabel } from '../../lib/format'
import type { AssetRequest, Category, Loan } from '../../lib/types'
import { feedback, messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

interface Choice {
  id: string; categoryId: string; kind: string; label: string; option: string; max: number; grouped: boolean
}

interface Draft extends Choice { quantity: string }

Page({
  data: {
    mode: 'borrow', loanId: '', preselected: '', choices: [] as Choice[], choiceLabels: [] as string[], drafts: [] as Draft[],
    purpose: '', due: false, dueAt: '', today: '', note: '',
    ready: false, loading: true, saving: false, error: '',
  },

  onLoad(query) {
    const loanId = routeParam(query.loanId)
    const mode = query.mode === 'return' ? 'return' : 'borrow'
    this.setData({ mode, loanId, preselected: routeParam(query.variant), today: chinaDate(), dueAt: chinaDate(30) })
    if (mode === 'return') wx.setNavigationBarTitle({ title: '申请归还' })
    return this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      let choices: Choice[]
      if (this.data.mode === 'return') {
        if (!this.data.loanId) throw new Error('借用单链接无效')
        const [loans, requests] = await Promise.all([api<Loan[]>('/assets/loans'), api<AssetRequest[]>('/assets/return-requests')])
        const loan = loans.find(item => item.id === this.data.loanId && item.borrowerUsername === user.username)
        if (!loan) throw new Error('找不到本人的借用单')
        if (requests.some(item => item.loanId === loan.id && ['PENDING', 'APPROVED'].includes(item.status))) {
          throw new Error('这张借用单已有待处理归还申请，请先查看办理进度')
        }
        choices = loan.items.map(item => {
          const kind = item.name ?? '物资'
          const max = item.quantity - (item.returnedQuantity ?? 0)
          return {
            id: item.variantId, categoryId: item.categoryId ?? item.variantId, kind, label: item.label,
            option: kind + ' · ' + item.label + '（未还 ' + max + '）',
            max, grouped: item.allowPartialReturn === false,
          }
        }).filter(item => item.max > 0)
      } else {
        const catalog = await api<Category[]>('/assets')
        choices = catalog.flatMap(category => category.variants.filter(item => item.isActive !== false
          && item.borrowEligibility?.canRequest && item.availableQuantity > 0).map(item => {
            const label = variantLabel(item)
            return {
              id: item.id, categoryId: category.id, kind: category.name, label,
              option: category.name + ' · ' + label + '（可用 ' + item.availableQuantity + '）',
              max: item.availableQuantity, grouped: false,
            }
          }))
      }
      this.setData({ choices, choiceLabels: ['请选择规格', ...choices.map(item => item.option)], ready: true })
      const selected = choices.find(item => item.id === this.data.preselected)
      if (selected) this.add(selected)
    } catch (error) {
      this.setData({ ready: false, error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  choose(event: NumberPicker) {
    const item = this.data.choices[Number(event.detail.value) - 1]
    if (item && !this.data.saving) this.add(item)
  },

  add(item: Choice) {
    const drafts = this.data.drafts
    if (drafts.some(draft => draft.id === item.id)) {
      feedback('已添加这项规格')
      return
    }
    const rows = item.grouped ? this.data.choices.filter(choice => choice.categoryId === item.categoryId) : [item]
    this.setData({ drafts: [...drafts, ...rows.map(row => ({ ...row, quantity: String(row.grouped ? row.max : 1) }))], error: '' })
  },

  remove(event: Tap) {
    const selected = this.data.drafts.find(item => item.id === event.currentTarget.dataset.id)
    if (!selected || this.data.saving) return
    this.setData({ drafts: this.data.drafts.filter(item => selected.grouped ? item.categoryId !== selected.categoryId : item.id !== selected.id) })
  },

  quantity(event: Input) {
    const id = event.currentTarget.dataset.id
    this.setData({ drafts: this.data.drafts.map(item => item.id === id && !item.grouped ? { ...item, quantity: event.detail.value } : item) })
  },

  purpose(event: Input) { this.setData({ purpose: event.detail.value }) },
  note(event: Input) { this.setData({ note: event.detail.value }) },
  dueToggle(event: WechatMiniprogram.CustomEvent<{ value: boolean }>) { this.setData({ due: event.detail.value }) },
  pickDue(event: Input) { this.setData({ dueAt: event.detail.value }) },

  async submit() {
    const { drafts, saving, mode, loanId, purpose, due, dueAt, note } = this.data
    if (saving) return
    if (!drafts.length) {
      this.setData({ error: '请添加至少一项物资' })
      return
    }
    if (drafts.some(item => !/^[0-9]+$/.test(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > item.max)) {
      this.setData({ error: '请填写有效整数数量，且不超过各项可办理数量' })
      return
    }
    if (mode === 'borrow' && (purpose.trim().length < 2 || (due && dueAt < chinaDate()))) {
      this.setData({ error: '请填写至少 2 字的用途，并检查归还日期' })
      return
    }
    this.setData({ saving: true, error: '' })
    const items = drafts.map(item => ({ variantId: item.id, quantity: Number(item.quantity) }))
    try {
      const path = mode === 'return' ? '/assets/loans/' + loanId + '/return-requests' : '/assets/loan-requests'
      const result = await api<{ message: string }>(path, {
        method: 'POST',
        data: mode === 'return'
          ? { items, note: note.trim() || undefined }
          : { items, purpose: purpose.trim(), dueAt: due ? dueAt + 'T23:59:59+08:00' : undefined },
      })
      feedback(result.message)
      wx.redirectTo({ url: '/pages/asset-records/index?tab=' + (mode === 'return' ? 'return' : 'borrow') })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
