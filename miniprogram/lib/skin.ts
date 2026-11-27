export type SkinId = 'crimson-documentary' | 'dawn-formation'
const storageKey = 'flag-wechat-skin'
const defaultSkin: SkinId = 'crimson-documentary'
const tabRoutes = new Set(['pages/index/index', 'pages/training/index', 'pages/assets/index', 'pages/account/index'])

const palettes = {
  'crimson-documentary': {
    bg: '#fcf7f0', ink: '#262020', muted: '#6f6160', surface: '#fffefa', raised: '#fffdf9',
    control: '#fffdfb', line: '#ecdcd3', divider: '#f0e4db', 'control-border': '#e1cec6',
    accent: '#b7192e', 'accent-ink': '#9a2535', 'accent-tint': '#f8ebe4', 'accent-line': '#e5cdc4',
    segment: '#efe5dc', subtle: '#f3ece4', 'subtle-ink': '#564745', chevron: '#a48b83', tap: '#fff2ec',
    hero: '#f7e7df', 'hero-fade': 'rgba(247, 231, 223, .86)', 'hero-ink': '#671c26',
    'hero-meta': '#671c26', 'hero-border': '#edcec9', cover: '#741f31', 'cover-meta': '#fff2e9',
  },
  'dawn-formation': {
    bg: '#f3f4f2', ink: '#172b3b', muted: '#5f707e', surface: '#fffefd', raised: '#f9fcfd',
    control: '#fcfefe', line: '#dce5ea', divider: '#e3edf1', 'control-border': '#bfd2dd',
    accent: '#123e61', 'accent-ink': '#0a2c49', 'accent-tint': '#e6f0f5', 'accent-line': '#bed1df',
    segment: '#e4edf2', subtle: '#edf4f7', 'subtle-ink': '#3d5364', chevron: '#748b9b', tap: '#eaf5fb',
    hero: '#102d46', 'hero-fade': 'rgba(16, 45, 70, .86)', 'hero-ink': '#fffdf7',
    'hero-meta': '#f4d18b', 'hero-border': '#102d46', cover: '#15344e', 'cover-meta': '#e4eff5',
  },
}

export const skinOptions: Array<{ id: SkinId; label: string; primary: string; secondary: string }> = [
  { id: 'crimson-documentary', label: '赤旗纪实', primary: '#b7192e', secondary: '#f8ebe4' },
  { id: 'dawn-formation', label: '晨曦方阵', primary: '#123e61', secondary: '#d5e2ed' },
]

const isSkin = (value: unknown): value is SkinId => value === 'crimson-documentary' || value === 'dawn-formation'

function readSkin(): SkinId {
  try {
    const saved: unknown = wx.getStorageSync(storageKey)
    if (isSkin(saved)) return saved
  } catch {
    // A newly installed or reset app can render with the default skin.
  }
  return defaultSkin
}

let selected = readSkin()
const listeners = new Set<() => void>()

export function currentSkin() { return selected }
export function currentAccent() { return palettes[selected].accent }

export function skinStyle() {
  return Object.entries(palettes[selected]).map(([key, value]) => '--flag-' + key + ':' + value).join(';')
}

export function subscribeSkin(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function selectSkin(value: unknown) {
  if (!isSkin(value) || value === selected) return false
  wx.setStorageSync(storageKey, value)
  selected = value
  listeners.forEach(listener => listener())
  return true
}

export function applyNativeSkin() {
  const route = getCurrentPages().slice(-1)[0]?.route
  if (!route) return
  const palette = palettes[selected]
  wx.setNavigationBarColor({ frontColor: '#000000', backgroundColor: palette.bg })
  wx.setBackgroundColor({ backgroundColor: palette.bg, backgroundColorTop: palette.bg, backgroundColorBottom: palette.bg })
  if (tabRoutes.has(route)) {
    wx.setTabBarStyle({ color: palette.muted, selectedColor: '#b7192e', backgroundColor: palette.raised, borderStyle: 'white' })
  }
}
