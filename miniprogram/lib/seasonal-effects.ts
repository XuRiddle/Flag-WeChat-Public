import { api, ApiError } from './api'

export const seasonalKinds = [
  { code: 'snow', label: '飘雪', glyph: '❄' },
  { code: 'ginkgo', label: '银杏叶', glyph: '' },
  { code: 'maple', label: '枫叶', glyph: '' },
] as const

export type SeasonalEffect = typeof seasonalKinds[number]['code']
export const seasonalFields = [
  { key: 'density', label: '密度', min: 10, max: 100 },
  { key: 'speed', label: '飘落速度', min: 20, max: 200 },
  { key: 'size', label: '大小', min: 50, max: 180 },
  { key: 'opacity', label: '不透明度', min: 10, max: 100 },
  { key: 'wind', label: '风向与风力', min: -100, max: 100 },
] as const

export type SeasonalField = typeof seasonalFields[number]['key']
export type SeasonalSettings = Record<SeasonalField, number> & {
  revision: number
  enabled: boolean
  effect: SeasonalEffect
}

export function parseSeasonalSettings(value: unknown): SeasonalSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Partial<SeasonalSettings>
  if (!Number.isInteger(input.revision) || input.revision! < 1 || input.revision! > 2147483647
    || typeof input.enabled !== 'boolean' || !seasonalKinds.some(kind => kind.code === input.effect)) return null
  for (const { key, min, max } of seasonalFields) {
    const number = input[key]
    if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) return null
  }
  return input as SeasonalSettings
}

let current: SeasonalSettings | null = null
let polling: ReturnType<typeof setInterval> | undefined
let generation = 0
let pending = false
const animationStartedAt = Date.now()
const listeners = new Set<(value: SeasonalSettings | null) => void>()

export function currentSeasonalSettings() { return current }

export function subscribeSeasonalSettings(listener: (value: SeasonalSettings | null) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function publishSeasonalSettings(settings: SeasonalSettings | null) {
  if (current?.revision === settings?.revision) return
  if (current && settings && current.revision > settings.revision) return
  current = settings
  listeners.forEach(listener => listener(current))
}

async function refresh() {
  if (pending) return
  pending = true
  const request = generation
  try {
    const settings = parseSeasonalSettings(await api<unknown>('/public/seasonal-effects', { public: true }))
    if (settings && request === generation) publishSeasonalSettings(settings)
  } catch (error) {
    if (request === generation && error instanceof ApiError && error.status === 404) publishSeasonalSettings(null)
  } finally {
    if (request === generation) pending = false
  }
}

export function startSeasonalEffects() {
  if (polling !== undefined) return
  void refresh()
  polling = setInterval(() => { void refresh() }, 30000)
}

export function stopSeasonalEffects() {
  if (polling !== undefined) clearInterval(polling)
  polling = undefined
  generation++
  pending = false
}

function particleRandom() {
  // The same particle must keep its shape and timing when another page draws it.
  let seed = 0x572a37e3
  return () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 0x100000000
  }
}

export function seasonalParticles(settings: SeasonalSettings | null, now = Date.now()) {
  if (!settings?.enabled) return []
  const glyph = seasonalKinds.find(kind => kind.code === settings.effect)?.glyph ?? ''
  const count = Math.round(6 + settings.density * 0.22)
  const elapsed = Math.max(0, now - animationStartedAt)
  const random = particleRandom()
  const delay = (duration: number) => -((elapsed + Math.floor(random() * duration)) % duration)
  return Array.from({ length: count }, (_, index) => {
    const left = 2 + (index + random()) / count * 96
    const fallDuration = Math.round((11000 + random() * 12000) * 100 / settings.speed)
    const fallDelay = delay(fallDuration)
    const size = (14 + random() * 19) * settings.size / 100
    const drift = Math.round(settings.wind * 1.5 + (random() - 0.5) * 64)
    const opacity = 0.5 + random() * 0.5
    const sway = Math.round(5 + random() * 18)
    const tilt = Math.round(7 + random() * (settings.effect === 'snow' ? 19 : 45))
    const swayDuration = Math.round(3000 + random() * 4500)
    const swayDelay = delay(swayDuration)
    return {
      id: index, glyph,
      style: 'left:' + left.toFixed(2) + '%;--particle-size:' + size.toFixed(1) + 'rpx;--particle-drift:' + drift + 'rpx;'
        + 'opacity:' + opacity.toFixed(2) + ';animation-duration:' + fallDuration + 'ms;animation-delay:' + fallDelay + 'ms;',
      swayStyle: '--particle-sway:' + sway + 'rpx;--particle-tilt:' + tilt + 'deg;'
        + 'animation-duration:' + swayDuration + 'ms;animation-delay:' + swayDelay + 'ms;',
    }
  })
}
