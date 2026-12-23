import { applyNativeSkin, skinStyle, subscribeSkin } from '../../lib/skin'
import { currentSeasonalSettings, seasonalParticles, subscribeSeasonalSettings } from '../../lib/seasonal-effects'
import { currentChristmasDecor, subscribeChristmasDecor } from '../../lib/christmas-decor'

const cleanup = new WeakMap<object, () => void>()
const visible = new WeakSet<object>()

Component({
  properties: {
    navigation: Object,
    navigationTitle: String,
    tabPage: { type: Boolean, value: false },
    hideHolidayHeader: { type: Boolean, value: false },
    hideMotionOverlays: { type: Boolean, value: false },
  },
  data: {
    variables: skinStyle(), particles: seasonalParticles(null), effect: '', effectOpacity: 0,
    holidayParticles: seasonalParticles(null), holidayHeader: false, holidayFooter: false, holidayLights: false, trimScale: 100,
  },
  lifetimes: {
    attached() {
      visible.add(this)
      this.refreshSkin()
      this.refreshEffects()
      const unsubscribeSkin = subscribeSkin(() => this.refreshSkin())
      const unsubscribeEffects = subscribeSeasonalSettings(() => this.refreshEffects())
      this.refreshHoliday()
      const unsubscribeHoliday = subscribeChristmasDecor(() => this.refreshHoliday())
      cleanup.set(this, () => { unsubscribeSkin(); unsubscribeEffects(); unsubscribeHoliday() })
      wx.nextTick(applyNativeSkin)
    },
    detached() {
      visible.delete(this)
      cleanup.get(this)?.()
      cleanup.delete(this)
    },
  },
  pageLifetimes: {
    show() {
      const alreadyVisible = visible.has(this)
      visible.add(this)
      this.refreshSkin()
      if (!alreadyVisible) { this.refreshEffects(); this.refreshHoliday() }
      applyNativeSkin()
    },
    hide() {
      visible.delete(this)
      if (this.data.particles.length || this.data.holidayParticles.length) this.setData({ particles: [], holidayParticles: [] })
    },
  },
  methods: {
    refreshSkin() {
      this.setData({ variables: skinStyle() })
    },
    refreshEffects() {
      if (!visible.has(this)) return
      const settings = currentSeasonalSettings()
      this.setData({ particles: seasonalParticles(settings), effect: settings?.effect ?? '', effectOpacity: (settings?.opacity ?? 0) / 100 })
    },
    refreshHoliday() {
      if (!visible.has(this)) return
      const config = currentChristmasDecor()
      this.setData({
        holidayHeader: config?.headerEnabled ?? false, holidayFooter: config?.footerEnabled ?? false,
        holidayLights: config?.lightsEnabled ?? false, trimScale: config?.trimScale ?? 100,
        holidayParticles: seasonalParticles(config?.overlayEnabled ? {
          revision: config.revision, enabled: true, effect: 'snow', density: config.density,
          speed: config.speed, size: 80, opacity: 80, wind: 32,
        } : null, Date.now() + 9300),
      })
    },
  },
})
