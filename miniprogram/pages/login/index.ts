import { api, hasSessionToken, HOME, login, takeLoginNotice } from '../../lib/api'
import { parseLoginAppearance, type LoginAppearance } from '../../lib/login-appearance'
import { currentMode, currentSkin, isDark, modeOptions, selectMode, subscribeSkin } from '../../lib/skin'
import { messageOf, navigationFrame, type Input, type Tap } from '../../lib/ui'

const posterAnimationMs = 480

type Frame = Pick<WechatMiniprogram.BoundingClientRectCallbackResult, 'top' | 'left' | 'width' | 'height'>
type Viewport = { windowWidth: number; windowHeight: number }
type CrimsonPosterStyle = LoginAppearance['crimsonStyle'] | 'static'

function hasSize(frame: Frame | null | undefined): frame is Frame {
  return Boolean(frame && frame.width > 0 && frame.height > 0)
}

function relativeFrame(frame: Frame | null, cover: Frame): Frame | null {
  if (!hasSize(frame)) return null
  // WeChat scales rpx with screen width, so the folded artwork can be placed back after a resize.
  return {
    left: (frame.left - cover.left) / cover.width, top: (frame.top - cover.top) / cover.width,
    width: frame.width / cover.width, height: frame.height / cover.width,
  }
}

function measureFrames(...selectors: string[]): Promise<Array<Frame | null>> {
  return new Promise(resolve => {
    const query = wx.createSelectorQuery()
    for (const selector of selectors) query.select(selector).boundingClientRect()
    query.exec(resolve)
  })
}

function brandFrameStyle(brand: Frame | null) {
  return hasSize(brand) ? `left:${brand.left}px;top:${brand.top}px;width:${brand.width}px;` : ''
}

function coverFrameStyle(cover: Frame, portrait: Frame | null) {
  const { windowWidth, windowHeight } = (wx as typeof wx & { getWindowInfo?: () => Viewport }).getWindowInfo?.() ?? wx.getSystemInfoSync()
  if (windowWidth <= 0 || windowHeight <= 0) return ''
  const styles = [
    `--cover-top:${cover.top}px`, `--cover-left:${cover.left}px`,
    `--cover-right:${windowWidth - cover.left - cover.width}px`,
    `--cover-bottom:${windowHeight - cover.top - cover.height}px`,
  ]
  if (portrait) {
    const fullWidth = windowHeight * 2 / 3
    styles.push(
      `--portrait-x:${cover.left + portrait.left * cover.width - (windowWidth - fullWidth)}px`,
      `--portrait-y:${cover.top + portrait.top * cover.width}px`,
      `--portrait-scale:${portrait.height * cover.width / windowHeight}`,
    )
  }
  return styles.join(';') + ';'
}

Page({
  data: {
    skin: currentSkin(), username: '', password: '', saving: false, error: '',
    mode: currentMode(), dark: isDark(), modeOptions,
    crimsonStyle: 'static' as CrimsonPosterStyle, posterMotionEnabled: false,
    navTop: 28, navBarHeight: 36, navHeight: 72,
    loginReady: false, startupPoster: true,
    posterActive: true, posterExpanded: true, posterFrame: '', posterBrandFrame: '',
    posterTimingStyle: `--poster-duration:${posterAnimationMs}ms;`,
  },
  appearanceLoad: 0,
  stopWatchingSkin: undefined as (() => void) | undefined,
  savedCrimsonStyle: 'static' as CrimsonPosterStyle,
  savedPosterMotionEnabled: false,
  posterVersion: 0,
  posterMeasuring: false,
  posterTimer: undefined as number | undefined,
  posterPortrait: null as Frame | null,

  onLoad() {
    if (hasSessionToken()) {
      wx.reLaunch({ url: HOME })
      return
    }
    this.setData(navigationFrame())
    this.stopWatchingSkin = subscribeSkin(() => this.setData({ mode: currentMode(), dark: isDark() }))
    this.setData({ loginReady: true, error: takeLoginNotice() })
  },
  onResize() { if (this.data.loginReady) this.setData(navigationFrame()) },
  async onShow() {
    if (!this.data.loginReady) return
    wx.hideHomeButton?.({ fail() {} })
    this.setData({ skin: currentSkin() })
    const version = ++this.appearanceLoad
    try {
      const settings = parseLoginAppearance(await api<unknown>('/public/login-appearance', { public: true }))
      if (settings && this.appearanceLoad === version) {
        this.savedCrimsonStyle = settings.crimsonStyle
        this.savedPosterMotionEnabled = settings.miniPosterMotionEnabled ?? true
        const canChangeArtwork = !this.data.posterActive || (this.data.startupPoster && this.data.posterExpanded)
        if (canChangeArtwork && !this.posterMeasuring) {
          this.setData({ crimsonStyle: settings.crimsonStyle, posterMotionEnabled: this.savedPosterMotionEnabled })
        }
      }
    } catch {
      // Old gateways can still display the bundled login artwork.
    }
  },
  onHide() {
    this.appearanceLoad++
    this.cancelPosterTransition()
    if (this.data.posterActive && !(this.data.startupPoster && this.data.posterExpanded)) this.restoreBanner()
  },
  onUnload() {
    this.stopWatchingSkin?.()
    this.appearanceLoad++
    this.cancelPosterTransition()
  },
  fallbackArtwork() {
    this.savedCrimsonStyle = 'static'
    this.setData({ crimsonStyle: 'static' })
  },

  async openPoster() {
    if (this.data.posterActive || this.posterMeasuring || this.data.saving) return
    this.posterMeasuring = true
    const version = ++this.posterVersion
    await new Promise<void>(resolve => wx.hideKeyboard({ complete: () => resolve() }))
    if (version !== this.posterVersion) return
    const [cover, portrait, brand] = await measureFrames('.login-cover-slot', '.cover-portrait', '.cover-brand')
    if (version !== this.posterVersion) return
    this.posterMeasuring = false
    this.posterPortrait = hasSize(cover) ? relativeFrame(portrait, cover) : null
    const frame = hasSize(cover) ? coverFrameStyle(cover, this.posterPortrait) : ''
    const brandFrame = brandFrameStyle(brand)

    // Show the full-size scene through the banner's original clip before starting the reveal.
    this.setData({ posterActive: true, posterFrame: frame, posterBrandFrame: brandFrame }, () => {
      if (version !== this.posterVersion) return
      this.posterTimer = setTimeout(() => {
        this.posterTimer = undefined
        if (version === this.posterVersion) this.setData({ posterExpanded: true })
      }, 32)
    })
  },

  async closePoster() {
    if (!this.data.loginReady || !this.data.posterExpanded || this.posterMeasuring) return
    this.posterMeasuring = true
    const version = ++this.posterVersion
    const { startupPoster, posterBrandFrame } = this.data
    const selectors = startupPoster ? ['.cover-portrait-probe', '.cover-brand'] : []
    const [cover, portrait, brand] = await measureFrames('.login-cover-slot', ...selectors)
    if (version !== this.posterVersion) return
    this.posterMeasuring = false
    if (startupPoster && hasSize(cover)) {
      this.posterPortrait = relativeFrame(portrait, cover)
    }
    const frame = hasSize(cover) ? coverFrameStyle(cover, this.posterPortrait) : ''
    this.setData({
      posterExpanded: false, posterFrame: frame || this.data.posterFrame,
      posterBrandFrame: startupPoster ? brandFrameStyle(brand) : posterBrandFrame,
    }, () => {
      if (version !== this.posterVersion) return
      this.posterTimer = setTimeout(() => {
        this.posterTimer = undefined
        if (version === this.posterVersion) this.restoreBanner()
      }, posterAnimationMs + 32)
    })
  },

  cancelPosterTransition() {
    this.posterVersion++
    this.posterMeasuring = false
    if (this.posterTimer !== undefined) clearTimeout(this.posterTimer)
    this.posterTimer = undefined
  },

  restoreBanner() {
    this.posterPortrait = null
    this.setData({
      startupPoster: false, posterActive: false, posterExpanded: false, posterFrame: '', posterBrandFrame: '',
      crimsonStyle: this.savedCrimsonStyle, posterMotionEnabled: this.savedPosterMotionEnabled,
    })
  },

  chooseMode(event: Tap) {
    if (this.data.saving || this.data.posterActive) return
    selectMode(event.currentTarget.dataset.mode)
  },
  usernameInput(event: Input) { this.setData({ username: event.detail.value, error: '' }) },
  passwordInput(event: Input) { this.setData({ password: event.detail.value, error: '' }) },

  async submit() {
    if (this.data.saving || this.data.posterActive || this.posterMeasuring) return
    const username = this.data.username.trim()
    const password = this.data.password
    if (username.length < 3 || password.length < 6) {
      this.setData({ error: '请输入完整的队员账号和密码' })
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      await login(username, password)
      this.setData({ password: '' })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
