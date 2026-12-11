import { artworkLayers, artworkParticleStyle, subscribeArtwork } from '../../lib/artwork'
import type { Tap } from '../../lib/ui'

type Layer = { key: string; role: string; src: string }
type Upgrade = {
  unsubscribe: () => void
  attempt: number
  artwork: string
  signature: string
  loaded: Set<string>
  phase: 'fallback' | 'loading' | 'ready' | 'failed'
  timer?: number
}

const upgrades = new WeakMap<object, Upgrade>()

function cancelTimer(state: Upgrade) {
  if (state.timer !== undefined) clearTimeout(state.timer)
  state.timer = undefined
}

Component({
  properties: {
    artwork: { type: String, value: '', observer() { this.refreshArtwork() } },
    fallback: { type: String, value: '' },
    mode: { type: String, value: 'aspectFit' },
    motion: { type: Boolean, value: false },
  },
  data: { layers: [] as Layer[], ready: false, particleStyle: '' },
  lifetimes: {
    attached() {
      const unsubscribe = subscribeArtwork(() => this.refreshArtwork())
      upgrades.set(this, { unsubscribe, attempt: 0, artwork: '', signature: '', loaded: new Set(), phase: 'fallback' })
      this.refreshArtwork()
    },
    detached() {
      const state = upgrades.get(this)
      if (state) { cancelTimer(state); state.unsubscribe() }
      upgrades.delete(this)
    },
  },
  methods: {
    refreshArtwork() {
      const state = upgrades.get(this)
      if (!state) return
      const name = this.properties.artwork
      const particleStyle = name === 'crimson-orbit' ? artworkParticleStyle() : ''
      if (particleStyle !== this.data.particleStyle) this.setData({ particleStyle })
      const layers = artworkLayers(name)
      const signature = layers.map(layer => layer.src).join('|')
      if (state.artwork === name) {
        if (state.phase === 'ready') return
        if (state.signature === signature && state.phase !== 'failed') return
      }

      cancelTimer(state)
      const attempt = ++state.attempt
      state.artwork = name
      state.signature = signature
      state.loaded.clear()
      state.phase = layers.length ? 'loading' : 'fallback'
      this.setData({ layers: layers.map(layer => ({ ...layer, key: attempt + '-' + layer.role })), ready: false })
      if (state.phase === 'loading') {
        state.timer = setTimeout(() => { if (state.phase === 'loading') this.failUpgrade(attempt) }, 12000)
      }
    },
    loadLayer(event: Tap) {
      const state = upgrades.get(this)
      const key = event.currentTarget.dataset.key
      if (!state || state.phase !== 'loading' || !this.data.layers.some(layer => layer.key === key)) return
      state.loaded.add(key)
      if (state.loaded.size !== this.data.layers.length) return
      cancelTimer(state)
      state.phase = 'ready'
      this.setData({ ready: true })
    },
    layerError(event: Tap) {
      const state = upgrades.get(this)
      if (state && this.data.layers.some(layer => layer.key === event.currentTarget.dataset.key)) this.failUpgrade(state.attempt)
    },
    failUpgrade(attempt: number) {
      const state = upgrades.get(this)
      if (!state || state.attempt !== attempt || state.phase === 'fallback' || state.phase === 'failed') return
      cancelTimer(state)
      state.phase = 'failed'
      this.setData({ layers: [], ready: false })
    },
    fallbackError() {
      if (!this.data.ready) this.triggerEvent('fallbackerror')
    },
  },
})
