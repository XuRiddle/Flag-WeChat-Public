import { apiBase, localArtworkSite, remoteArtworkEnabled } from '../config'

const keys = [
  'crimson-cover', 'formation-cover', 'crimson-hero', 'formation-hero',
  'crimson-foreground', 'crimson-ribbons', 'crimson-particles',
  'christmas-header', 'christmas-footer', 'crimson-top-hat', 'crimson-knit', 'dawn-bobble', 'dawn-earflaps',
] as const

type ArtworkKey = typeof keys[number]
type ArtworkPaths = Record<ArtworkKey, string>
type ParticleField = { widthPercent: number; leftPercent: number; leftFadeEndPercent: number; fadeStartPercent: number }
type ArtworkManifest = { paths: ArtworkPaths; particleField: ParticleField | null }
const orbit = [
  { key: 'crimson-ribbons', role: 'ribbons' },
  { key: 'crimson-foreground', role: 'portrait' },
  { key: 'crimson-particles', role: 'particles' },
] as const

let paths: ArtworkPaths | null = null
let particleField: ParticleField | null = null
let online = false
let networkRevision = 0
let lastManifestRequest = -Infinity
const listeners = new Set<() => void>()

export function siteOrigin() {
  const api = apiBase()
  return api.startsWith('https://') ? api.replace(/\/mini\/api$/, '') : localArtworkSite
}

function origin() {
  if (!remoteArtworkEnabled) return ''
  try {
    return siteOrigin()
  } catch {
    return ''
  }
}

export function artworkLayers(name: string) {
  const manifest = paths
  if (!online || !manifest) return []
  const key = keys.find(candidate => candidate === name)
  const layers = name === 'crimson-orbit' ? orbit : key ? [{ key, role: 'image' }] : []
  const site = origin()
  if (!site) return []
  return layers.map(({ key, role }) => ({ src: site + manifest[key], role }))
}

export function artworkParticleStyle() {
  if (!particleField) return ''
  const { widthPercent, leftPercent, leftFadeEndPercent, fadeStartPercent } = particleField
  return `--particle-width:${widthPercent}%;--particle-left:${leftPercent}%;`
    + `--particle-left-fade-end:${leftFadeEndPercent}%;--particle-fade-start:${fadeStartPercent}%;`
}

export function subscribeArtwork(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function notify() { listeners.forEach(listener => listener()) }

function readParticleField(value: unknown): ParticleField | null {
  if (!value || typeof value !== 'object') return null
  const { widthPercent, leftPercent, leftFadeEndPercent, fadeStartPercent } = value as Partial<ParticleField>
  if (typeof widthPercent !== 'number' || !Number.isFinite(widthPercent) || widthPercent < 100 || widthPercent > 200) return null
  if (typeof leftPercent !== 'number' || !Number.isFinite(leftPercent) || leftPercent > 0 || widthPercent + leftPercent < 100) return null
  if (typeof fadeStartPercent !== 'number' || !Number.isFinite(fadeStartPercent) || fadeStartPercent < 0 || fadeStartPercent >= 100) return null
  if (typeof leftFadeEndPercent !== 'number' || !Number.isFinite(leftFadeEndPercent) || leftFadeEndPercent < 0 || leftFadeEndPercent > fadeStartPercent) return null
  return { widthPercent, leftPercent, leftFadeEndPercent, fadeStartPercent }
}

function readManifest(value: unknown): ArtworkManifest | null {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('assets' in value)) return null
  if (!value.assets || typeof value.assets !== 'object' || Array.isArray(value.assets)) return null
  const entries = value.assets as Record<string, unknown>
  const result = {} as ArtworkPaths
  for (const key of keys) {
    const path = entries[key]
    if (typeof path !== 'string' || !/^\/assets\/[A-Za-z0-9_-]+\.webp$/.test(path)) return null
    result[key] = path
  }
  return { paths: result, particleField: readParticleField('particleField' in value ? value.particleField : null) }
}

function refreshManifest() {
  const now = Date.now()
  if (!online || now - lastManifestRequest < 30000) return
  const site = origin()
  if (!site) return
  lastManifestRequest = now
  wx.request({
    url: site + '/mini-artwork.json', timeout: 5000,
    success(response) {
      if (response.statusCode !== 200) return
      const updated = readManifest(response.data)
      if (!updated) return
      const previousStyle = artworkParticleStyle()
      const previous = paths
      const pathsChanged = !previous || keys.some(key => previous[key] !== updated.paths[key])
      paths = updated.paths
      particleField = updated.particleField
      if (pathsChanged || previousStyle !== artworkParticleStyle()) notify()
    },
  })
}

function setConnection(connected: boolean) {
  networkRevision++
  online = connected
  notify()
  refreshManifest()
}

export function watchArtworkNetwork() {
  wx.onNetworkStatusChange(result => setConnection(result.isConnected))
}

export function checkArtworkNetwork() {
  const revision = networkRevision
  wx.getNetworkType({
    success(result) { if (revision === networkRevision) setConnection(result.networkType !== 'none') },
    fail() { if (revision === networkRevision) setConnection(true) },
  })
}
