import { api, ApiError, requireUser } from '../../lib/api'
import { parseImageLimits, type MailImageLimits } from '../../lib/mail-images'
import { feedback, messageOf, type Input } from '../../lib/ui'

const endpoint = '/notifications/image-settings'
let draft: { owner: string; single?: string; total?: string } | null = null

Page({
  data: {
    loading: true, saving: false, error: '', actionError: '', conflict: false, config: null as MailImageLimits | null,
    single: '', total: '', dirty: false,
  },
  active: true,
  reading: false,
  owner: '',
  onLoad() { return this.load() },
  onUnload() { this.active = false },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },
  async load() {
    if (this.data.saving || this.reading) return
    this.reading = true
    this.setData({ loading: true, error: '', actionError: '', config: null, conflict: false })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || !this.active) return
      if (user.role !== 'admin') throw new Error('当前账号没有修改邮件图片限额的权限')
      this.owner = user.id
      if (draft && draft.owner !== user.id) draft = null
      const config = parseImageLimits(await api<MailImageLimits>(endpoint))
      if (!config) throw new Error('当前邮件图片限额不可用')
      if (this.active) this.install(config)
    } catch (error) { if (this.active) this.setData({ error: messageOf(error) }) }
    finally {
      this.reading = false
      if (this.active) this.setData({ loading: false })
    }
  },
  install(config: MailImageLimits, single = draft?.single ?? String(config.maxImageMiB), total = draft?.total ?? String(config.maxTotalMiB)) {
    const changedSingle = single === String(config.maxImageMiB) ? undefined : single
    const changedTotal = total === String(config.maxTotalMiB) ? undefined : total
    const dirty = changedSingle !== undefined || changedTotal !== undefined
    draft = dirty ? { owner: this.owner, single: changedSingle, total: changedTotal } : null
    this.setData({ config, single, total, dirty })
  },
  update(event: Input) {
    const key = event.currentTarget.dataset.key
    const { config, saving } = this.data
    if (!config || saving || this.reading || (key !== 'single' && key !== 'total')) return
    const single = key === 'single' ? event.detail.value : this.data.single
    const total = key === 'total' ? event.detail.value : this.data.total
    this.install(config, single, total)
    if (!this.data.conflict) this.setData({ actionError: '' })
  },
  discard() {
    if (this.data.saving || this.reading) return
    draft = null
    return this.load()
  },
  async save() {
    const { config, single, total, saving, conflict } = this.data
    if (!config || saving || conflict || !this.data.dirty) return
    const maxImageMiB = Number(single)
    const maxTotalMiB = Number(total)
    if (!Number.isInteger(maxImageMiB) || !Number.isInteger(maxTotalMiB)
      || maxImageMiB < 1 || maxImageMiB > maxTotalMiB || maxTotalMiB > config.maxConfigurableMiB) {
      this.setData({ actionError: '请输入 1 到 ' + config.maxConfigurableMiB + ' MiB 的整数，单张限额不能超过每封合计。' })
      return
    }
    this.setData({ saving: true, actionError: '' })
    try {
      const result = parseImageLimits(await api<MailImageLimits>(endpoint, { method: 'PATCH', data: { maxImageMiB, maxTotalMiB, expectedRevision: config.revision } }))
      if (!result) throw new Error('限额保存结果无效，请重读')
      const pending = draft
      if (pending && pending.owner === this.owner && (pending.single === undefined || pending.single === single)
        && (pending.total === undefined || pending.total === total)) draft = null
      if (this.active) { this.install(result); feedback('邮件图片限额已保存') }
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflict: error instanceof ApiError && error.status === 409 })
    } finally { if (this.active) this.setData({ saving: false }) }
  },
})
