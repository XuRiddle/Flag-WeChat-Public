import { applyNativeSkin, skinStyle, subscribeSkin } from '../../lib/skin'

const cleanup = new WeakMap<object, () => void>()

Component({
  data: { variables: skinStyle() },
  lifetimes: {
    attached() {
      this.refreshSkin()
      cleanup.set(this, subscribeSkin(() => this.refreshSkin()))
      wx.nextTick(applyNativeSkin)
    },
    detached() {
      cleanup.get(this)?.()
      cleanup.delete(this)
    },
  },
  pageLifetimes: {
    show() {
      this.refreshSkin()
      applyNativeSkin()
    },
  },
  methods: {
    refreshSkin() {
      this.setData({ variables: skinStyle() })
    },
  },
})
