import { api, ApiError } from './api'

export const christmasSwitches = [
  { key: 'headerEnabled', label: '页眉装饰' }, { key: 'footerEnabled', label: '页脚装饰' },
  { key: 'overlayEnabled', label: '圣诞浮屏' }, { key: 'snowmenEnabled', label: '模块雪人' },
  { key: 'lightsEnabled', label: '彩灯效果' },
] as const

export const christmasFields = [
  { key: 'trimScale', label: '装饰大小', min: 70, max: 130 },
  { key: 'density', label: '浮屏密度', min: 10, max: 100 },
  { key: 'speed', label: '浮屏速度', min: 20, max: 200 },
] as const

export interface ChristmasDecor {
  revision: number
  headerEnabled: boolean
  footerEnabled: boolean
  overlayEnabled: boolean
  snowmenEnabled?: boolean
  lightsEnabled: boolean
  trimScale: number
  density: number
  speed: number
}

export function parseChristmasDecor(value: unknown): ChristmasDecor | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Partial<ChristmasDecor>
  if (!Number.isInteger(input.revision) || input.revision! < 1 || input.revision! > 2147483647) return null
  for (const { key } of christmasSwitches) {
    if (key === 'snowmenEnabled' && input[key] === undefined) continue
    if (typeof input[key] !== 'boolean') return null
  }
  for (const { key, min, max } of christmasFields) {
    const number = input[key]
    if (number === undefined || !Number.isInteger(number) || number < min || number > max) return null
  }
  return {
    revision: input.revision!, headerEnabled: input.headerEnabled!, footerEnabled: input.footerEnabled!,
    overlayEnabled: input.overlayEnabled!, lightsEnabled: input.lightsEnabled!,
    trimScale: input.trimScale!, density: input.density!, speed: input.speed!,
    ...(input.snowmenEnabled === undefined ? {} : { snowmenEnabled: input.snowmenEnabled }),
  }
}

let current: ChristmasDecor | null = null
let polling: ReturnType<typeof setInterval> | undefined
let generation = 0
let pending = false
const listeners = new Set<() => void>()

export function currentChristmasDecor() { return current }

export function subscribeChristmasDecor(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function publishChristmasDecor(settings: ChristmasDecor | null) {
  if (current?.revision === settings?.revision && current?.snowmenEnabled === settings?.snowmenEnabled) return
  if (current && settings && current.revision > settings.revision) return
  current = settings
  listeners.forEach(listener => listener())
}

async function refresh() {
  if (pending) return
  pending = true
  const request = generation
  const previous = current
  try {
    const settings = parseChristmasDecor(await api<unknown>('/public/christmas-decor', { public: true }))
    if (settings && request === generation) publishChristmasDecor(settings)
  } catch (error) {
    if (request === generation && current === previous && error instanceof ApiError && error.status === 404) publishChristmasDecor(null)
  } finally {
    if (request === generation) pending = false
  }
}

export function startChristmasDecor() {
  if (polling !== undefined) return
  void refresh()
  polling = setInterval(() => { void refresh() }, 30000)
}

export function stopChristmasDecor() {
  if (polling !== undefined) clearInterval(polling)
  polling = undefined
  generation++
  pending = false
}

export type SnowmanVariant = 0 | 1

export function selectSnowmanSlot<T extends string>(slots: readonly T[]) {
  return { slot: slots[Math.floor(Math.random() * slots.length)], variant: (Math.random() < 0.5 ? 0 : 1) as SnowmanVariant }
}
