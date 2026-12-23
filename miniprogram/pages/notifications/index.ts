import { api, ApiError, discardApiTempFile, downloadApiFile, requireUser } from '../../lib/api'
import { chinaDate, dateTimeLabel } from '../../lib/format'
import { chooseMailImages, mailImageRequest, maxMailImages, parseImageLimits, validateImageSizes, type MailImage, type MailImageLimits } from '../../lib/mail-images'
import { builtIn, eligibleMembers, forgetMailSubmission, initialMailSchedule, lastMailSubmission, mailDraft, mailKinds, mailRequestId, mailSources,
  rememberMailSubmission, sentMailDetail, sentMailRow, type MailContext, type MailCopy,
  type MailDraft, type MailKind, type MailPreview, type MailSendMode, type MailSource, type MailSubmission, type MailTemplate,
  type SentMail, type SentMailDetail } from '../../lib/notifications'
import { confirmAction, messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

type Choice = { value: string; label: string }
type Pending = { draft: MailDraft; requestId: string; previewHash: string; images: MailImage[] }
type HistoryAction = 'cancel' | 'retry'
const emptySource: Choice = { value: '', label: '请选择' }
const historyActions = {
  cancel: { title: '取消预约', prompt: '确定取消这批定时邮件？开始投递前可取消。' },
  retry: { title: '重试失败邮件', prompt: '仅重新排队服务器允许重试的失败邮件，结果不确定的邮件不会重发。' },
}

Page({
  data: {
    authenticated: false, ready: false, error: '', actionError: '', notice: '', busy: '', mailEnabled: false, from: '', today: chinaDate(),
    kind: 'NOTICE' as MailKind, kinds: [] as ReturnType<typeof mailKinds>, title: '', body: '',
    sources: [emptySource], sourceIndex: 0, groups: ['全部范围'], groupIndex: 0, search: '',
    recipients: [] as { id: string; label: string; selected: boolean }[], matchedCount: 0, shown: 40, selectedIds: [] as string[],
    dueDate: '', dueTime: '18:00', sendMode: 'IMMEDIATE' as MailSendMode, scheduleDate: '', scheduleTime: '',
    templates: ['选择模板'], templateIndex: 0, personalSelected: false, templateError: '',
    preview: null as MailPreview | null, previewSchedule: '', cooling: '', seconds: 0, history: false, historyBusy: false,
    historyAction: '' as HistoryAction | '', historyNotice: '',
    records: [] as ReturnType<typeof sentMailRow>[], page: 1, more: false, historyError: '',
    sentDetail: null as ReturnType<typeof sentMailDetail> | null, sentPreview: false,
    imageLimits: null as MailImageLimits | null, images: [] as MailImage[], canSetImageLimits: false, choosingImages: false,
  },
  context: null as MailContext | null,
  allSources: [] as MailSource[],
  personal: [] as MailTemplate[],
  copies: {} as Partial<Record<MailKind, MailCopy>>,
  owner: '', linked: '', visible: false, unloaded: false, loadVersion: 0, revision: 0, historyVersion: 0,
  requestId: '', pending: null as Pending | null, timer: undefined as ReturnType<typeof setInterval> | undefined,
  sentFiles: null as Map<number, string> | null,

  onLoad(query) {
    this.sentFiles = new Map()
    const id = routeParam(query.sourceId)
    if (id && ['SESSION', 'LEAVE', 'UNIFORM_REQUEST', 'RETURN_REQUEST', 'LOAN'].includes(query.sourceType || '')) {
      this.linked = query.sourceType + ':' + id
    }
  },
  onShow() { this.visible = true; return this.load() },
  onHide() { this.visible = false; this.revision++; this.loadVersion++; this.cancelCountdown() },
  onUnload() { this.unloaded = true; this.visible = false; this.revision++; this.loadVersion++; this.historyVersion++; this.cancelCountdown(); this.clearSentFiles() },

  async load() {
    const version = ++this.loadVersion
    this.setData({ authenticated: false, ready: false, error: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || user.role === 'observer' || !this.visible || version !== this.loadVersion) return
      if (this.owner && this.owner !== user.id) { wx.reLaunch({ url: '/pages/notifications/index' }); return }
      this.owner = user.id
      this.setData({ authenticated: true })
      const oldSource = this.data.sources[this.data.sourceIndex]?.value
      const requestedSource = this.linked || oldSource
      // Flag also prioritizes linked approval/loan IDs in its bounded list under this parameter.
      const preferredId = routeParam(requestedSource?.split(':')[1])
      const query = preferredId ? '?sessionId=' + preferredId : ''
      const [context, sources, personal] = await Promise.all([
        api<MailContext>('/notifications/context'), api<MailSource[]>('/notifications/remindable' + query),
        api<MailTemplate[]>('/notifications/templates').catch(() => null),
      ])
      if (!this.visible || version !== this.loadVersion) return
      const previous = this.context
      this.context = context
      this.allSources = sources
      this.personal = personal ?? []
      const kinds = mailKinds(context, sources)
      const imageLimits = context.imageLimits ? parseImageLimits(context.imageLimits) : null
      const requested = this.linked ? this.linked.startsWith('SESSION:') ? 'SESSION' : 'REMINDER' : this.data.kind
      const kind = kinds.find(item => item.value === requested)?.value ?? kinds[0]?.value ?? 'NOTICE'
      const allowedIds = new Set(context.members.filter(member => member.hasEmail).map(member => member.id))
      const selectedIds = this.data.selectedIds.filter(id => allowedIds.has(id))
      const options = [emptySource, ...mailSources(kind, sources)]
      const sourceIndex = Math.max(0, options.findIndex(item => item.value === (this.linked || oldSource)))
      if (previous && (kind !== this.data.kind || oldSource !== options[sourceIndex].value || selectedIds.length !== this.data.selectedIds.length
        || previous.imageLimits?.revision !== imageLimits?.revision)) {
        this.invalidate()
      }
      if (this.data.kind !== kind) {
        this.copies[this.data.kind] = { title: this.data.title, body: this.data.body }
        this.setData(this.copies[kind] ?? { title: '', body: '' })
      }
      const groupLabels = { SQUAD: '分队', SQUADRON: '中队', GROUP: '备赛小组' }
      const groups = ['全部范围', ...context.groups.map(group => groupLabels[group.kind] + ' · ' + group.name)]
      this.setData({ ready: true, kind, kinds, sources: options, sourceIndex, selectedIds, groups, groupIndex: 0,
        mailEnabled: context.mailEnabled, from: context.from || '', today: chinaDate(),
        imageLimits, canSetImageLimits: Boolean(imageLimits && user.role === 'admin'), ...(imageLimits ? {} : { images: [] }),
        templateError: personal ? '' : '个人模板读取失败，可重试或使用常用模板。' })
      if (this.linked && !sourceIndex) this.setData({ actionError: '该事项已处理或已超出当前可提醒范围。' })
      this.linked = ''
      this.refreshTemplates()
      this.refreshRecipients()
    } catch (error) {
      if (this.visible && version === this.loadVersion) this.setData({ error: messageOf(error) })
    }
  },
  async addImages() {
    const limit = this.data.imageLimits
    const remaining = maxMailImages - this.data.images.length
    if (!limit || !remaining || this.data.choosingImages || this.data.busy || this.data.seconds) return
    const owner = this.owner
    this.setData({ choosingImages: true, actionError: '' })
    try {
      const selected = await chooseMailImages(remaining)
      if (this.unloaded || owner !== this.owner || !selected.length || !this.data.imageLimits) return
      const images = [...this.data.images]
      for (const file of selected) if (!images.some(item => item.path === file.path)) images.push(file)
      validateImageSizes(images, this.data.imageLimits)
      this.invalidate()
      this.setData({ images })
    } catch (error) {
      if (!this.unloaded) this.setData({ actionError: messageOf(error) })
    } finally { if (!this.unloaded) this.setData({ choosingImages: false }) }
  },
  removeImage(event: Tap) {
    if (this.data.busy || this.data.seconds || this.data.choosingImages) return
    const path = event.currentTarget.dataset.path
    this.invalidate()
    this.setData({ images: this.data.images.filter(item => item.path !== path) })
  },
  showImage(event: Tap) {
    const current = event.currentTarget.dataset.path
    const urls = this.data.images.map(item => item.path)
    if (urls.includes(current)) wx.previewImage({ current, urls })
  },
  async refreshImageLimits() {
    try {
      const limits = parseImageLimits(await api<MailImageLimits>('/notifications/image-settings'))
      if (limits && !this.unloaded) this.setData({ imageLimits: limits })
    } catch {
      // Keep the server's validation message when the settings cannot be refreshed.
    }
  },

  cancelCountdown() {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    if (!this.unloaded && this.data.seconds) this.setData({ seconds: 0 })
  },
  showFeedback() {
    if (this.visible && !this.data.history && (this.data.actionError || this.data.notice)) {
      wx.pageScrollTo({ selector: '#mail-feedback', duration: 200 })
    }
  },
  invalidate() {
    this.cancelCountdown()
    this.revision++
    this.requestId = ''
    this.pending = null
    this.setData({ preview: null, previewSchedule: '', cooling: '', actionError: '', notice: '' })
  },
  chooseKind(event: Tap) {
    const kind = this.data.kinds.find(item => item.value === event.currentTarget.dataset.kind)?.value
    if (!kind || kind === this.data.kind || this.data.busy) return
    this.copies[this.data.kind] = { title: this.data.title, body: this.data.body }
    this.invalidate()
    this.setData({ kind, sources: [emptySource, ...mailSources(kind, this.allSources)], sourceIndex: 0,
      ...(this.copies[kind] ?? { title: '', body: '' }) })
    this.refreshTemplates()
  },
  changeText(event: Input) {
    const field: unknown = event.currentTarget.dataset.field
    if (this.data.busy || (field !== 'title' && field !== 'body') || this.data[field] === event.detail.value) return
    this.invalidate()
    this.setData({ [field]: event.detail.value })
  },
  chooseSource(event: NumberPicker) {
    const index = Number(event.detail.value)
    if (this.data.busy || !this.data.sources[index] || index === this.data.sourceIndex) return
    this.invalidate()
    this.setData({ sourceIndex: index })
  },
  setDue(event: Input) {
    const field: unknown = event.currentTarget.dataset.field
    if (this.data.busy || (field !== 'dueDate' && field !== 'dueTime') || this.data[field] === event.detail.value) return
    this.invalidate()
    this.setData({ [field]: event.detail.value })
  },
  clearDue() {
    if (this.data.busy) return
    this.invalidate()
    this.setData({ dueDate: '' })
  },
  chooseSendMode(event: Tap) {
    const { mode } = event.currentTarget.dataset
    if (this.data.busy || this.data.sendMode === mode || mode !== 'IMMEDIATE' && mode !== 'SCHEDULED') return
    this.invalidate()
    const initial = mode === 'SCHEDULED' && !this.data.scheduleDate ? initialMailSchedule() : {}
    this.setData({ sendMode: mode, today: chinaDate(), ...initial })
  },
  setSchedule(event: Input) {
    const field: unknown = event.currentTarget.dataset.field
    if (this.data.busy || this.data.sendMode !== 'SCHEDULED'
      || field !== 'scheduleDate' && field !== 'scheduleTime' || this.data[field] === event.detail.value) return
    this.invalidate()
    this.setData({ [field]: event.detail.value })
  },

  refreshRecipients() {
    if (!this.context) return
    const members = eligibleMembers(this.context, this.data.search, this.data.groupIndex)
    const selected = new Set(this.data.selectedIds)
    this.setData({ matchedCount: members.length, recipients: members.slice(0, this.data.shown).map(member => ({
      id: member.id, label: member.displayName + (member.email ? ' · ' + member.email : ''), selected: selected.has(member.id),
    })) })
  },
  searchMembers(event: Input) { this.cancelCountdown(); this.setData({ search: event.detail.value, shown: 40 }); this.refreshRecipients() },
  chooseGroup(event: NumberPicker) { this.cancelCountdown(); this.setData({ groupIndex: Number(event.detail.value), shown: 40 }); this.refreshRecipients() },
  moreMembers() { this.setData({ shown: this.data.shown + 40 }); this.refreshRecipients() },
  chooseMembers(event: Tap) {
    if (this.data.busy || !this.context) return
    this.cancelCountdown()
    const { id, action } = event.currentTarget.dataset
    const selected = new Set(this.data.selectedIds)
    const eligible = eligibleMembers(this.context, this.data.search, this.data.groupIndex)
    if (action === 'all') eligible.forEach(member => selected.add(member.id))
    else if (action === 'clear') selected.clear()
    else if (eligible.some(member => member.id === id)) {
      if (selected.has(id)) selected.delete(id)
      else selected.add(id)
    } else return
    if (selected.size > 500) { this.setData({ actionError: '单次邮件最多选择 500 人' }); return }
    this.invalidate()
    this.setData({ selectedIds: [...selected] })
    this.refreshRecipients()
  },

  refreshTemplates() {
    this.setData({ templates: ['选择模板', ...builtIn[this.data.kind].map(item => item.name), ...this.personal.map((item: MailTemplate) => '个人 · ' + item.name)],
      templateIndex: 0, personalSelected: false })
  },
  chooseTemplate(event: NumberPicker) {
    if (this.data.busy) return
    this.cancelCountdown()
    const templateIndex = Number(event.detail.value)
    this.setData({ templateIndex, personalSelected: templateIndex > builtIn[this.data.kind].length })
  },
  selectedTemplate() { return [...builtIn[this.data.kind], ...this.personal][this.data.templateIndex - 1] },
  applyTemplate() {
    const template = this.selectedTemplate()
    if (!template || this.data.busy) return
    this.invalidate()
    this.setData({ title: template.title, body: template.body, notice: '已填入模板，可继续编辑。' })
  },
  async manageTemplate(event: Tap) {
    if (this.data.busy) return
    this.cancelCountdown()
    const action = event.currentTarget.dataset.action
    this.setData({ busy: 'template', templateError: '', notice: '' })
    try {
      if (action === 'reload') this.personal = await api<MailTemplate[]>('/notifications/templates')
      else if (action === 'save') {
        const { title, body } = this.data
        if (!title.trim() && !body.trim()) throw new Error('请先填写主题或正文')
        const name = await new Promise<string | null>(resolve => wx.showModal({ title: '保存个人模板', editable: true,
          placeholderText: '模板名称', success: result => resolve(result.confirm ? (result.content ?? '').trim() : null), fail: () => resolve(null) }))
        if (name === null || !this.visible) return
        if (!name || name.length > 60 || /[\r\n]/.test(name)) throw new Error('请填写不超过 60 字的单行模板名称')
        const saved = await api<MailTemplate>('/notifications/templates', { method: 'POST', data: { name, title, body } })
        this.personal = [saved, ...this.personal]
        if (!this.unloaded) this.setData({ notice: '已保存个人模板。' })
      } else if (action === 'delete') {
        const selected = this.selectedTemplate()
        if (!selected || !this.data.personalSelected || !routeParam(selected.id) ||
          !await confirmAction('删除个人模板', '删除「' + selected.name + '」？') || !this.visible) return
        await api('/notifications/templates/' + selected.id, { method: 'DELETE' })
        this.personal = this.personal.filter((item: MailTemplate) => item.id !== selected.id)
        if (!this.unloaded) this.setData({ notice: '已删除个人模板。' })
      }
      if (!this.unloaded) this.refreshTemplates()
    } catch (error) { if (!this.unloaded) this.setData({ templateError: messageOf(error) }) }
    finally { if (!this.unloaded) this.setData({ busy: '' }) }
  },

  async buildPreview() {
    if (!this.visible || this.data.busy || this.data.choosingImages || !this.data.mailEnabled || !this.data.kinds.some(item => item.value === this.data.kind)) return
    this.cancelCountdown()
    const version = ++this.revision
    this.pending = null
    this.setData({ busy: 'preview', actionError: '', notice: '', preview: null, previewSchedule: '', cooling: '' })
    try {
      const { kind, selectedIds, dueDate, dueTime, sources, sourceIndex, sendMode, scheduleDate, scheduleTime } = this.data
      const source = this.allSources.find((item: MailSource) => item.sourceType + ':' + item.id === sources[sourceIndex]?.value)
      const images = [...this.data.images]
      if (images.length && !this.data.imageLimits) throw new Error('邮件图片设置已更新，请移除图片后重新预览')
      const schedule = sendMode === 'SCHEDULED' ? { date: scheduleDate, time: scheduleTime } : undefined
      const draft = mailDraft(kind, this.data, selectedIds, source, dueDate, dueTime, images.length > 0, schedule)
      const preview = images.length && this.data.imageLimits
        ? await mailImageRequest<MailPreview>('/notifications/preview', draft, images, this.data.imageLimits)
        : await api<MailPreview>('/notifications/preview', { method: 'POST', data: draft })
      const incompatible = draft.scheduledAt ? Date.parse(preview.scheduledAt ?? '') !== Date.parse(draft.scheduledAt) : Boolean(preview.scheduledAt)
      if (incompatible) {
        throw new Error(draft.scheduledAt ? '服务器未确认计划发送时间，无法提交预约' : '发送方式与预览不符，请重新预览')
      }
      const priorId = this.priorSubmission(preview.previewHash)
      const requestId = priorId || this.requestId || await mailRequestId()
      if (!this.visible || version !== this.revision) return
      this.requestId = requestId
      this.pending = { draft, requestId, previewHash: preview.previewHash, images }
      this.setData({ preview, previewSchedule: dateTimeLabel(preview.scheduledAt), cooling: dateTimeLabel(preview.coolingUntil),
        notice: priorId ? '这封邮件上次的提交结果尚待确认。可查看发送记录，重试将使用同一提交编号。' : '' }, () => {
        if (this.visible && this.pending) wx.pageScrollTo({ selector: '#mail-preview', duration: 200 })
      })
    } catch (error) {
      if (this.visible && version === this.revision) this.setData({ actionError: messageOf(error) }, () => this.showFeedback())
      if (!this.unloaded && error instanceof ApiError && error.status === 422) await this.refreshImageLimits()
    }
    finally { if (!this.unloaded) this.setData({ busy: '' }) }
  },
  confirmSend() {
    if (this.timer !== undefined) {
      this.cancelCountdown()
      this.setData({ notice: this.pending?.draft.scheduledAt ? '已撤销本次预约提交。' : '已撤销发送。' })
      return
    }
    const preview = this.data.preview
    const pending = this.pending
    if (!this.visible || !this.data.ready || this.data.history || this.data.busy || !this.data.mailEnabled || !pending || !preview?.emailCount || preview.coolingUntil) return
    if (pending.draft.scheduledAt && Date.parse(pending.draft.scheduledAt) <= Date.now() && !this.priorSubmission(pending.previewHash)) {
      this.invalidate()
      this.setData({ actionError: '计划发送时间已过，请重新选择时间并预览。' }, () => this.showFeedback())
      return
    }
    const deadline = Date.now() + 3000
    this.setData({ seconds: 3, notice: '', actionError: '' })
    const timer = setInterval(() => {
      if (this.timer !== timer || !this.visible || this.pending !== pending) return
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      if (seconds) {
        if (this.data.seconds !== seconds) this.setData({ seconds })
      } else {
        this.cancelCountdown()
        void this.submit(pending)
      }
    }, 200)
    this.timer = timer
  },
  submissionKey(hash: string) { return 'flag-wechat-mail:' + this.owner + ':' + hash },
  priorSubmission(hash: string): string {
    return routeParam(lastMailSubmission(this.submissionKey(hash)))
  },
  async submit(pending: Pending) {
    if (!this.visible || !this.data.ready || this.data.busy || this.pending !== pending || !this.data.mailEnabled) return
    this.setData({ busy: 'sending', actionError: '' })
    const requestId = this.priorSubmission(pending.previewHash) || pending.requestId
    const key = this.submissionKey(pending.previewHash)
    rememberMailSubmission(key, requestId)
    try {
      const data = { ...pending.draft, requestId, previewHash: pending.previewHash }
      if (pending.images.length && !this.data.imageLimits) throw new Error('邮件图片设置已更新，请重新预览')
      const result = pending.images.length && this.data.imageLimits
        ? await mailImageRequest<MailSubmission>('/notifications', data, pending.images, this.data.imageLimits)
        : await api<MailSubmission>('/notifications', { method: 'POST', data })
      forgetMailSubmission(key, requestId)
      if (!this.unloaded) {
        this.invalidate()
        const notice = result.cancelledAt
          ? '已恢复原预约记录，该预约已经取消。' : result.message
        this.setData({ notice, images: [] }, () => this.showFeedback())
      }
    } catch (error) {
      const rejected = error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status)
      if (rejected) forgetMailSubmission(key, requestId)
      if (!this.unloaded) {
        if (rejected) {
          this.pending = null
          this.setData({ preview: null, previewSchedule: '' })
        }
        this.setData({ actionError: messageOf(error) + (this.pending ? '。可查看发送记录，或保留当前预览重试。' : '') }, () => this.showFeedback())
      }
      if (!this.unloaded && error instanceof ApiError && error.status === 422) await this.refreshImageLimits()
    } finally { if (!this.unloaded) this.setData({ busy: '' }) }
  },

  chooseMailView(event: Tap) {
    const view = event.currentTarget.dataset.view
    if (this.data.busy || view !== 'compose' && view !== 'history' || (view === 'history') === this.data.history) return
    return this.toggleHistory()
  },
  toggleHistory() {
    if (!this.data.authenticated || this.data.busy === 'sending' || this.data.historyAction) return
    this.cancelCountdown()
    this.revision++
    this.historyVersion++
    const history = !this.data.history
    this.clearSentFiles()
    this.setData({ history, historyBusy: false, historyNotice: '', sentDetail: null, sentPreview: false })
    if (history) return this.loadHistory(1)
  },
  async loadHistory(page: number) {
    const version = ++this.historyVersion
    this.setData({ historyBusy: true, historyError: '' })
    try {
      const result = await this.fetchHistory(page)
      if (this.unloaded || version !== this.historyVersion) return
      this.setData({ page, ...result })
    } catch (error) { if (!this.unloaded && version === this.historyVersion) this.setData({ historyError: messageOf(error) }) }
    finally { if (!this.unloaded && version === this.historyVersion) this.setData({ historyBusy: false }) }
  },
  changePage(event: Tap) {
    if (this.data.historyBusy) return
    const delta = Number(event.currentTarget.dataset.delta)
    if (delta === 0 || (delta === -1 && this.data.page > 1) || (delta === 1 && this.data.more)) return this.loadHistory(this.data.page + delta)
  },
  async fetchHistory(page: number) {
    const result = await api<{ items: SentMail[]; hasMore: boolean }>('/notifications?box=sent&page=' + page)
    return { more: result.hasMore, records: result.items.map(sentMailRow) }
  },

  clearSentFiles() {
    const files = this.sentFiles
    if (!files) return
    for (const path of files.values()) discardApiTempFile(path)
    files.clear()
  },
  async openSentMail(event: Tap) {
    const id = routeParam(event.currentTarget.dataset.id)
    if (!id || this.data.historyBusy || !this.data.history || !this.data.records.some(row => row.id === id)) return
    const version = ++this.historyVersion
    this.setData({ historyBusy: true, historyError: '', historyNotice: '' })
    try {
      const result = await api<SentMailDetail>('/notifications/' + id)
      if (!this.unloaded && version === this.historyVersion) this.setData({ sentDetail: sentMailDetail(result) })
    } catch (error) {
      if (!this.unloaded && version === this.historyVersion) this.setData({ historyError: messageOf(error) })
    } finally { if (!this.unloaded && version === this.historyVersion) this.setData({ historyBusy: false }) }
  },
  closeSentMail() {
    if (this.data.historyAction) return
    this.historyVersion++
    this.clearSentFiles()
    this.setData({ sentDetail: null, sentPreview: false, historyError: '', historyBusy: false })
  },
  async manageSentMail(event: Tap) {
    const action: unknown = event.currentTarget.dataset.action
    const detail = this.data.sentDetail
    if (!detail || !this.visible || !this.data.history || this.data.historyBusy || this.data.sentPreview
      || action !== 'cancel' && action !== 'retry' || !(action === 'cancel' ? detail.canCancel : detail.canRetry)) return
    const id = routeParam(detail.id)
    if (!id) return
    const version = ++this.historyVersion
    this.setData({ historyBusy: true, historyAction: action, historyError: '', historyNotice: '' })
    try {
      const { title, prompt } = historyActions[action]
      if (!await confirmAction(title, prompt) || !this.visible || version !== this.historyVersion) return
      let historyNotice = ''
      let historyError = ''
      try {
        const result = await api<{ message: string }>('/notifications/' + id + '/' + action, { method: 'POST' })
        historyNotice = result.message
      } catch (error) {
        historyError = messageOf(error)
      }
      if (this.unloaded || version !== this.historyVersion) return
      const [current, history] = await Promise.allSettled([
        api<SentMailDetail>('/notifications/' + id), this.fetchHistory(this.data.page),
      ])
      if (this.unloaded || version !== this.historyVersion) return
      const sentDetail = current.status === 'fulfilled' ? sentMailDetail(current.value)
        : { ...detail, canCancel: false, canRetry: false }
      this.setData({ sentDetail, historyNotice,
        historyError: historyError || (current.status === 'rejected' || history.status === 'rejected' ? '读取最新发送状态失败，请返回发送记录刷新。' : ''),
        ...(history.status === 'fulfilled' ? history.value : {}) })
    } finally {
      if (!this.unloaded && version === this.historyVersion) this.setData({ historyBusy: false, historyAction: '' })
    }
  },
  async showSentImage(event: Tap) {
    const index = Number(event.currentTarget.dataset.position)
    const detail = this.data.sentDetail
    const files = this.sentFiles
    if (!files || !detail?.images?.some(item => item.position === index) || this.data.sentPreview || this.data.historyAction || ![1, 2, 3, 4].includes(index)) return
    const version = this.historyVersion
    this.setData({ sentPreview: true, historyError: '' })
    try {
      let path = files.get(index)
      if (!path) {
        path = await downloadApiFile('/notifications/' + detail.id + '/images/' + index)
        if (this.unloaded || version !== this.historyVersion) { discardApiTempFile(path); return }
        files.set(index, path)
      }
      wx.previewImage({ urls: [path], fail: () => {
        if (this.unloaded || version !== this.historyVersion) return
        files.delete(index)
        discardApiTempFile(path)
        this.setData({ historyError: '图片预览失败，请重新打开' })
      } })
    } catch (error) {
      if (!this.unloaded && version === this.historyVersion) this.setData({ historyError: messageOf(error) })
    } finally { if (!this.unloaded && version === this.historyVersion) this.setData({ sentPreview: false }) }
  },
})
