import { currentChristmasDecor, subscribeChristmasDecor } from '../../lib/christmas-decor'
import { currentSkin, subscribeSkin } from '../../lib/skin'

const art = {
  'crimson-documentary': ['crimson-top-hat', 'crimson-knit'],
  'dawn-formation': ['dawn-bobble', 'dawn-earflaps'],
}
const cleanups = new WeakMap<object, () => void>()

Component({
  properties: { variant: { type: Number, value: 0, observer() { this.refresh() } } },
  data: { artwork: '' },
  lifetimes: {
    attached() {
      this.refresh()
      const watchDecor = subscribeChristmasDecor(() => this.refresh())
      const watchSkin = subscribeSkin(() => this.refresh())
      cleanups.set(this, () => { watchDecor(); watchSkin() })
    },
    detached() { cleanups.get(this)?.(); cleanups.delete(this) },
  },
  methods: {
    refresh() {
      const artwork = currentChristmasDecor()?.snowmenEnabled ? art[currentSkin()][this.data.variant === 1 ? 1 : 0] : ''
      if (artwork !== this.data.artwork) this.setData({ artwork })
    },
  },
})
