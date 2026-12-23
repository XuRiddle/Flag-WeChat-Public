import { api, ApiError, discardApiTempFile, downloadApiFile, requireUser } from '../../lib/api'
import { reviewSlides, type AnnualReview } from '../../lib/annual-review'
import { messageOf, type NumberPicker, type Tap } from '../../lib/ui'

Page({
  data: {
    loading: true, error: '', year: 0, years: [] as number[], yearIndex: 0, displayName: '', theme: 'ink',
    slides: [] as ReturnType<typeof reviewSlides>, current: 0, path: '', photoError: '', playing: false,
  },
  generation: 0,
  timer: undefined as number | undefined,
  account: '',
  start: null as WechatMiniprogram.TouchDetail | null,

  onShow() { return this.load() },
  onHide() {
    this.stop()
    this.release()
    this.setData({ loading: true, slides: [], path: '', displayName: '', years: [] })
  },
  onUnload() { this.stop(); this.release() },
  async onPullDownRefresh() {
    try { await this.load() } finally { wx.stopPullDownRefresh() }
  },

  // A photo can finish after a swipe, a year change or leaving the page.
  release() {
    this.generation++
    this.start = null
    if (this.data.path) discardApiTempFile(this.data.path)
  },

  async load() {
    this.stop()
    this.release()
    const generation = this.generation
    this.setData({ loading: true, error: '', slides: [], path: '', photoError: '', displayName: '' })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || generation !== this.generation) return
      if (user.id !== this.account) {
        this.account = user.id
        this.setData({ year: 0, years: [], current: 0 })
      }
      const year = this.data.year
      const review = await api<AnnualReview>('/annual-review' + (year ? '?year=' + year : ''))
      if (generation !== this.generation) return
      const slides = reviewSlides(review)
      const current = slides[this.data.current] ? this.data.current : 0
      this.setData({
        slides, current, theme: review.theme, displayName: review.displayName,
        year: review.year, years: review.years, yearIndex: Math.max(0, review.years.indexOf(review.year)), loading: false,
      })
      await this.loadPhoto()
    } catch (error) {
      if (generation === this.generation) this.setData({ loading: false,
        error: error instanceof ApiError && error.status === 404 ? '当前服务暂未开放年度回顾。' : messageOf(error) })
    }
  },
  chooseYear(event: NumberPicker) {
    const yearIndex = Number(event.detail.value)
    const year = this.data.years[yearIndex]
    if (!year || year === this.data.year) return
    this.setData({ year, yearIndex, current: 0 })
    return this.load()
  },
  chooseChapter(event: NumberPicker) { return this.showSlide(Number(event.detail.value)) },
  previous() { return this.showSlide(this.data.current - 1) },
  next() { return this.showSlide((this.data.current + 1) % this.data.slides.length) },
  async showSlide(current: number, automatic = false) {
    if (!automatic) this.stop()
    if (!this.data.slides[current] || current === this.data.current) return
    this.release()
    this.setData({ current, path: '', photoError: '' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    const pending = this.loadPhoto()
    const generation = this.generation
    await pending
    if (automatic && generation === this.generation && this.data.playing) this.schedule()
  },
  stop() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    if (this.data.playing) this.setData({ playing: false })
  },
  togglePlay() {
    if (this.data.playing) return this.stop()
    if (this.data.slides.length < 2) return
    this.setData({ playing: true })
    if (this.data.current + 1 === this.data.slides.length) return this.showSlide(0, true)
    this.schedule()
  },
  schedule() {
    if (this.data.current + 1 === this.data.slides.length) return this.stop()
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.showSlide(this.data.current + 1, true), 6500)
  },
  touchStart(event: WechatMiniprogram.TouchEvent) {
    this.start = event.touches.length === 1 ? event.touches[0] : null
  },
  touchEnd(event: WechatMiniprogram.TouchEvent) {
    const start = this.start
    this.start = null
    const end = event.changedTouches[0]
    if (!start || !end || end.identifier !== start.identifier) return
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(end.clientY - start.clientY)) return
    return this.showSlide(this.data.current + (dx < 0 ? 1 : -1))
  },

  async loadPhoto() {
    const slide = this.data.slides[this.data.current]
    if (slide?.kind !== 'photos') return
    const generation = ++this.generation
    this.setData({ photoError: '' })
    try {
      const path = await downloadApiFile('/annual-review/photos/' + slide.photoId + '/image')
      if (generation !== this.generation) { discardApiTempFile(path); return }
      this.setData({ path })
    } catch (error) {
      if (generation === this.generation) this.setData({ photoError: error instanceof ApiError && error.status === 403
        ? '这张照片已不可见，请刷新回顾。' : '照片暂时无法加载，可以重试或继续翻页。' })
    }
  },
  onImageError(event: Tap) {
    if (!this.data.path || event.currentTarget.dataset.path !== this.data.path) return
    this.stop()
    this.release()
    this.setData({ path: '', photoError: '照片未能显示，请重试。' })
  },
})
