export type SkinId = 'crimson-documentary' | 'dawn-formation'
export type ColorMode = 'light' | 'dark' | 'auto' | 'system'
export const modeOptions: Array<{ value: ColorMode; label: string }> = [
  { value: 'light', label: '白昼' }, { value: 'dark', label: '黑夜' },
  { value: 'auto', label: '自动' }, { value: 'system', label: '跟随系统' },
]
const modeKey = 'flag-wechat-color-mode'
const storageKey = 'flag-wechat-skin'
const defaultSkin: SkinId = 'crimson-documentary'
export const primaryTabs = [
  { route: 'pages/index/index', label: '主页', icon: 'home' },
  { route: 'pages/training/index', label: '训练', icon: 'training' },
  { route: 'pages/assets/index', label: '物资', icon: 'assets' },
  { route: 'pages/account/index', label: '我的', icon: 'account' },
]

const palettes = {
  'crimson-documentary': {
    bg: '#fcf7f0', ink: '#2b2021', muted: '#746364', surface: '#fffefd', raised: '#fffdf9',
    control: '#fffcfa', line: '#efe4de', divider: '#f0e7e3', 'control-border': '#e6d8d1',
    accent: '#b7192e', 'accent-ink': '#a01e34', 'accent-tint': '#fbebeb', 'accent-line': '#e7c7cb',
    segment: '#f0e7e3', subtle: '#f6f1ee', 'subtle-ink': '#614f50', chevron: '#9a8585', tap: '#f9eeec',
    'icon-filter': 'none', 'quiet-icon-filter': 'brightness(0) invert(43%)',
    hero: '#f7e7df', 'hero-fade': 'rgba(247, 231, 223, .86)', 'hero-ink': '#671c26',
    'hero-meta': '#671c26', 'hero-border': '#edcec9', cover: '#741f31', 'cover-meta': '#fff2e9',
  },
  'dawn-formation': {
    bg: '#f3f4f2', ink: '#172b3b', muted: '#586d7c', surface: '#ffffff', raised: '#f9fcfd',
    control: '#f9fbfc', line: '#e3e9ec', divider: '#e6ecef', 'control-border': '#d3dfe7',
    accent: '#123e61', 'accent-ink': '#164e75', 'accent-tint': '#e7f0f6', 'accent-line': '#b9d2e2',
    segment: '#e2eaef', subtle: '#eef3f5', 'subtle-ink': '#405565', chevron: '#748898', tap: '#eaf5fb',
    'icon-filter': 'brightness(0) saturate(100%) invert(24%) sepia(34%) saturate(1276%) hue-rotate(162deg)',
    'quiet-icon-filter': 'brightness(0) invert(41%)',
    hero: '#102d46', 'hero-fade': 'rgba(16, 45, 70, .86)', 'hero-ink': '#fffdf7',
    'hero-meta': '#f4d18b', 'hero-border': '#102d46', cover: '#15344e', 'cover-meta': '#e4eff5',
  },
}

export const skinOptions: Array<{ id: SkinId; label: string; primary: string; secondary: string }> = [
  { id: 'crimson-documentary', label: '赤旗纪实', primary: '#b7192e', secondary: '#f8ebe4' },
  { id: 'dawn-formation', label: '晨曦方阵', primary: '#123e61', secondary: '#d5e2ed' },
]

const isSkin = (value: unknown): value is SkinId => value === 'crimson-documentary' || value === 'dawn-formation'

function storedPreference(key: string): unknown {
  try {
    return wx.getStorageSync(key)
  } catch {
    return undefined
  }
}

const savedSkin = storedPreference(storageKey)
let selected = isSkin(savedSkin) ? savedSkin : defaultSkin
const savedMode = storedPreference(modeKey)
let preference: ColorMode = modeOptions.find(option => option.value === savedMode)?.value ?? 'light'
let timer: ReturnType<typeof setTimeout> | undefined
let active = false
let systemDark = false
const listeners = new Set<() => void>()

// 可填本队经纬度以启用日出日落计算。不读取设备位置。
type CampusLocation = { latitude: number; longitude: number }
const campusLocation: CampusLocation | null = null

export function campusIsDark(time: number, location: CampusLocation | null = campusLocation) {
  const date = new Date(time)
  if (!location || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90
    || !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180) {
    return date.getHours() < 6 || date.getHours() >= 18
  }
  const year = date.getUTCFullYear()
  const yearStart = Date.UTC(year, 0, 1)
  const radians = Math.PI / 180
  const phase = 2 * Math.PI * (time - yearStart - 43200000) / (Date.UTC(year + 1, 0, 1) - yearStart)
  const correction = 229.18 * (0.000075 + 0.001868 * Math.cos(phase) - 0.032077 * Math.sin(phase)
    - 0.014615 * Math.cos(2 * phase) - 0.040849 * Math.sin(2 * phase))
  const declination = 0.006918 - 0.399912 * Math.cos(phase) + 0.070257 * Math.sin(phase)
    - 0.006758 * Math.cos(2 * phase) + 0.000907 * Math.sin(2 * phase)
    - 0.002697 * Math.cos(3 * phase) + 0.00148 * Math.sin(3 * phase)
  const longitude = location.longitude
  const latitude = location.latitude * radians
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes()
  const hourAngle = ((minutes + correction) / 4 + longitude - 180) * radians
  const elevationSine = Math.sin(latitude) * Math.sin(declination)
    + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)
  return elevationSine < Math.sin(-0.833 * radians)
}

function resolveDark() {
  if (preference === 'system') return systemDark
  if (preference === 'auto') return campusIsDark(Date.now())
  return preference === 'dark'
}

let dark = resolveDark()
function paletteForDisplay() {
  const palette = palettes[selected]
  if (!dark) return palette
  const crimson = selected === 'crimson-documentary'
  return {
    ...palette, bg: crimson ? '#1e1719' : '#101a25', ink: '#f5f0eb', muted: '#bdb6b6',
    surface: crimson ? '#2a2124' : '#182735', raised: crimson ? '#31262a' : '#1d3040',
    control: crimson ? '#211a1d' : '#13212e', line: crimson ? '#4a383e' : '#314554',
    divider: crimson ? '#423339' : '#2b3e4d', 'control-border': crimson ? '#695059' : '#476070',
    accent: crimson ? '#bd304b' : '#286797', 'accent-ink': crimson ? '#ffacb6' : '#9bd2ff',
    'accent-tint': crimson ? '#41252c' : '#1c354a', 'accent-line': crimson ? '#75434e' : '#43617b',
    segment: crimson ? '#3a2c30' : '#233747', subtle: crimson ? '#392d31' : '#243848',
    'subtle-ink': '#dedbe0', chevron: '#bcb5b7', tap: crimson ? '#492d36' : '#294358',
    'quiet-icon-filter': 'brightness(0) invert(73%)',
    'icon-filter': crimson ? 'brightness(0) invert(78%) sepia(45%) saturate(625%) hue-rotate(300deg)'
      : 'brightness(0) invert(83%) sepia(33%) saturate(703%) hue-rotate(174deg)',
    ...(crimson ? { hero: '#53212e', 'hero-fade': 'rgba(83,33,46,.86)', 'hero-ink': '#fff3ed',
      'hero-meta': '#f6c9c9', 'hero-border': '#733344' } : {}),
  }
}

export function currentMode() { return preference }
export function isDark() { return dark }
export function currentSkin() { return selected }
export function currentAccent() { return paletteForDisplay().accent }

export function skinStyle() {
  const states = dark
    ? { 'warning-bg': '#433522', 'warning-ink': '#ffd198', 'ok-bg': '#183b34', 'ok-ink': '#8be0be',
        'danger-bg': '#4a2630', 'danger-ink': '#ffb2bd' }
    : { 'warning-bg': '#fff2db', 'warning-ink': '#7d4a11', 'ok-bg': '#e6f4ed', 'ok-ink': '#236345',
        'danger-bg': '#fce9eb', 'danger-ink': '#9a243b' }
  return Object.entries({ ...paletteForDisplay(), ...states }).map(([key, value]) => '--flag-' + key + ':' + value).join(';')
}

export function subscribeSkin(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function refreshDisplay(force = false) {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  const next = resolveDark()
  if (force || next !== dark) {
    dark = next
    listeners.forEach(listener => listener())
    if (active) applyNativeSkin()
  }
  if (active && preference === 'auto') timer = setTimeout(refreshDisplay, 60000)
}

export function setSkinVisible(visible: boolean) {
  active = visible
  if (visible) {
    const device = wx as typeof wx & { getAppBaseInfo?: () => { theme?: string } }
    systemDark = (device.getAppBaseInfo?.() ?? wx.getSystemInfoSync()).theme === 'dark'
  }
  refreshDisplay(visible)
}

export function systemThemeChanged(theme: string) {
  systemDark = theme === 'dark'
  if (preference === 'system') refreshDisplay()
}

function storePreference(key: string, value: SkinId | ColorMode) {
  try {
    wx.setStorageSync(key, value)
  } catch {
    // Keep the choice in memory for this session if WeChat storage is unavailable.
  }
  refreshDisplay(true)
}

export function selectSkin(value: unknown) {
  if (!isSkin(value) || value === selected) return false
  selected = value
  storePreference(storageKey, selected)
  return true
}

export function selectMode(value: unknown) {
  const mode = modeOptions.find(option => option.value === value)?.value
  if (!mode || mode === preference) return false
  preference = mode
  storePreference(modeKey, preference)
  return true
}

export function applyNativeSkin() {
  const page = getCurrentPages().slice(-1)[0]
  const route = page?.route
  if (!route) return
  const palette = paletteForDisplay()
  wx.setNavigationBarColor({ frontColor: dark ? '#ffffff' : '#000000', backgroundColor: palette.bg })
  wx.setBackgroundColor({ backgroundColor: palette.bg, backgroundColorTop: palette.bg, backgroundColorBottom: palette.bg })
  if (primaryTabs.some(tab => tab.route === route)) {
    if (typeof page.getTabBar === 'function') {
      page.getTabBar()?.setData({ route, variables: skinStyle() })
    } else {
      wx.setTabBarStyle({ color: palette.muted, selectedColor: palette['accent-ink'], backgroundColor: palette.raised, borderStyle: dark ? 'black' : 'white' })
    }
  }
}
