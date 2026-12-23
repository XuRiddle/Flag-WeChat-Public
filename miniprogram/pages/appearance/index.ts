import { api, ApiError, requireUser } from '../../lib/api'
import { parseSeasonalSettings, publishSeasonalSettings, seasonalFields, seasonalKinds, type SeasonalSettings } from '../../lib/seasonal-effects'
import { christmasFields, christmasSwitches, parseChristmasDecor, publishChristmasDecor, type ChristmasDecor } from '../../lib/christmas-decor'
import { crimsonStyles, parseLoginAppearance, type LoginAppearance } from '../../lib/login-appearance'
import { canManageDeveloperSettings } from '../../lib/management-access'
import { confirmAction, feedback, messageOf, type NumberPicker, type Tap } from '../../lib/ui'

const sections = [
  { id: 'login', label: '登录页外观', path: '/developer/login-appearance', parse: parseLoginAppearance },
  { id: 'seasonal', label: '季节浮屏', path: '/developer/seasonal-effects', parse: parseSeasonalSettings },
  { id: 'christmas', label: '节日装饰', path: '/developer/christmas-decor', parse: parseChristmasDecor },
] as const
type Section = typeof sections[number]
type Config = LoginAppearance | SeasonalSettings | ChristmasDecor
type Toggle = WechatMiniprogram.CustomEvent<{ value: boolean }>

function changedValues(base: Config, draft: Config) {
  const original = { ...base } as Record<string, unknown>
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => key !== 'revision' && original[key] !== value))
}

function publish(config: Config) {
  if ('effect' in config) publishSeasonalSettings(config)
  if ('trimScale' in config) publishChristmasDecor(config)
}

Page({
  active: true,
  reading: false,
  saved: null as Config | null,
  data: {
    sections, sectionId: 'login', authorized: false, loading: true, saving: false, error: '', actionError: '',
    dirty: false, conflict: false, draft: null as Config | null,
    seasonalKinds, kindIndex: 0, seasonalFields, christmasFields, christmasSwitches, crimsonStyles, crimsonIndex: 0,
  },

  onLoad(options) {
    const section = sections.find(item => item.id === options?.section) ?? sections[0]
    this.setData({ sectionId: section.id })
    return this.load()
  },
  onUnload() { this.active = false },
  async onPullDownRefresh() {
    try {
      if (this.data.conflict) await this.reloadConflict()
      else if (!this.data.dirty || await confirmAction('重新读取设置', '重新读取会放弃当前修改。')) await this.load()
    } finally { wx.stopPullDownRefresh() }
  },
  section(): Section { return sections.find(item => item.id === this.data.sectionId) ?? sections[0] },

  async load() { await this.read(false) },
  async reloadConflict() { await this.read(true) },
  async read(preserve: boolean) {
    if (this.reading || this.data.saving) return
    const section = this.section()
    const previous = this.data.draft
    const changes = preserve && this.saved && previous ? changedValues(this.saved, previous) : {}
    this.reading = true
    this.setData({ loading: true, error: '', actionError: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || !this.active) return
      if (!canManageDeveloperSettings(user)) {
        this.setData({ authorized: false })
        this.install(null)
        throw new Error('当前账号无权维护全站外观')
      }
      this.setData({ authorized: true })
      let config: Config | null
      try {
        config = section.parse(await api<unknown>(section.path))
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error
        if (!this.active) return
        if (preserve) throw new Error('当前服务无法读取此设置，已保留修改。')
        this.install(null)
        return
      }
      if (!this.active) return
      if (!config) throw new Error('返回的外观配置无效，请重新读取')
      const next = config
      publish(next)
      const editableChanges = Object.fromEntries(Object.entries(changes).filter(([key]) => key in next))
      this.install(next, { ...next, ...editableChanges })
      if (preserve) feedback('已读取最新配置，请核对修改')
    } catch (error) {
      if (this.active) this.setData(preserve ? { actionError: messageOf(error) } : { error: messageOf(error) })
    } finally {
      this.reading = false
      if (this.active) this.setData({ loading: false })
    }
  },

  install(saved: Config | null, draft = saved) {
    this.saved = saved
    this.setData({ conflict: false, actionError: '' })
    this.setDraft(draft)
  },
  setDraft(draft: Config | null) {
    const dirty = Boolean(this.saved && draft && Object.keys(changedValues(this.saved, draft)).length)
    if (dirty !== this.data.dirty) {
      if (dirty) wx.enableAlertBeforeUnload?.({ message: '当前修改尚未保存，确定离开吗？' })
      else wx.disableAlertBeforeUnload?.()
    }
    this.setData({
      draft, dirty,
      kindIndex: draft && 'effect' in draft ? seasonalKinds.findIndex(item => item.code === draft.effect) : 0,
      crimsonIndex: draft && 'crimsonStyle' in draft ? crimsonStyles.findIndex(item => item.code === draft.crimsonStyle) : 0,
    })
  },

  async chooseSection(event: Tap) {
    const section = sections.find(item => item.id === event.currentTarget.dataset.id)
    if (!section || section.id === this.data.sectionId || this.reading || this.data.saving) return
    if (this.data.dirty && !await confirmAction('切换外观栏目', '当前修改尚未保存，确认放弃并切换？')) return
    if (!this.active || this.reading || this.data.saving) return
    this.install(null)
    this.setData({ sectionId: section.id })
    await this.load()
  },
  update(key: string, value: unknown) {
    const { draft, saving } = this.data
    if (!draft || !(key in draft) || saving || this.reading) return
    this.setDraft({ ...draft, [key]: value })
  },
  toggle(event: Toggle) {
    const key = event.currentTarget.dataset.key
    if (key === 'enabled' || key === 'miniPosterMotionEnabled' || christmasSwitches.some(item => item.key === key)) {
      this.update(key, event.detail.value)
    }
  },
  chooseNumber(event: NumberPicker) {
    const fields = this.data.sectionId === 'christmas' ? christmasFields : seasonalFields
    const field = fields.find(item => item.key === event.currentTarget.dataset.key)
    const value = Number(event.detail.value)
    if (field && Number.isInteger(value) && value >= field.min && value <= field.max) this.update(field.key, value)
  },
  chooseKind(event: NumberPicker) {
    const kind = seasonalKinds[Number(event.detail.value)]
    if (kind) this.update('effect', kind.code)
  },
  chooseCrimson(event: NumberPicker) {
    const style = crimsonStyles[Number(event.detail.value)]
    if (style) this.update('crimsonStyle', style.code)
  },
  discard() {
    if (this.data.saving || this.reading) return
    if (this.data.conflict) return this.load()
    this.install(this.saved)
  },

  async save() {
    const { draft, dirty, saving, conflict } = this.data
    if (!draft || !dirty || saving || conflict || this.reading) return
    const section = this.section()
    const { revision, ...details } = draft
    this.setData({ saving: true, actionError: '' })
    try {
      const result = section.parse(await api<unknown>(section.path, { method: 'PATCH', data: { ...details, expectedRevision: revision } }))
      if (!result) throw new Error('保存结果无效，请重新读取')
      publish(result)
      if (this.active) { this.install(result); feedback('设置已保存') }
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflict: error instanceof ApiError && error.status === 409 })
    } finally { if (this.active) this.setData({ saving: false }) }
  },
})
