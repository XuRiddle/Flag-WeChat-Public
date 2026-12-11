export const crimsonStyles = [
  { code: 'trio-reveal', label: '三人依次出现' },
  { code: 'ribbon-orbit', label: '单人持旗与飘带' },
] as const

export type LoginAppearance = {
  revision: number
  crimsonStyle: typeof crimsonStyles[number]['code']
  dawnStyle: 'group-static'
  miniPosterMotionEnabled?: boolean
}

export function parseLoginAppearance(value: unknown): LoginAppearance | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const settings = value as Partial<LoginAppearance>
  if (!Number.isInteger(settings.revision) || settings.revision! < 1 || settings.revision! > 2147483647
    || !crimsonStyles.some(style => style.code === settings.crimsonStyle) || settings.dawnStyle !== 'group-static') return null
  const appearance = { revision: settings.revision!, crimsonStyle: settings.crimsonStyle!, dawnStyle: settings.dawnStyle }
  if (!Object.prototype.hasOwnProperty.call(settings, 'miniPosterMotionEnabled')) return appearance
  const { miniPosterMotionEnabled } = settings
  return typeof miniPosterMotionEnabled === 'boolean' ? { ...appearance, miniPosterMotionEnabled } : null
}
