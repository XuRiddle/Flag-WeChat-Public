import { manualWordEnabled } from '../../config'
import { api, ApiError, discardApiTempFile, requireUser } from '../../lib/api'
import { siteOrigin } from '../../lib/artwork'
import { manualChapters, tutorialSteps, type Chapter, type Guide, type TutorialModule, type TutorialStep } from '../../lib/manual'
import { feedback, messageOf, type Input, type Tap } from '../../lib/ui'

function downloadManual() {
  return new Promise<string>((resolve, reject) => wx.downloadFile({
    url: siteOrigin() + '/downloads/flag-user-manual.docx', timeout: 15000,
    success(result) {
      if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath)
      else {
        discardApiTempFile(result.tempFilePath)
        reject(new Error('Word 版手册暂时不可用，请先阅读下方章节'))
      }
    },
    fail: () => reject(new Error('手册下载失败，请检查网络或下载域名设置')),
  }))
}

Page({
  data: {
    manualWordEnabled, loading: true, error: '', busy: '', actionError: '', chapters: [] as Chapter[],
    chapter: 0, search: '', articles: [] as Guide[], expanded: '',
    step: null as TutorialStep | null, index: 0, count: 0, progress: 0,
  },
  steps: [] as TutorialStep[],
  account: '',
  disposed: false,
  documentPath: '',

  onShow() { return this.load() },
  onUnload() {
    this.disposed = true
    if (this.documentPath) discardApiTempFile(this.documentPath)
  },

  async load() {
    if (this.data.busy) return
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser()
      if (!user || this.disposed) return
      const account = JSON.stringify([user.id, user.role, user.memberType, user.systemAccessLevel,
        user.capabilities, user.globalCapabilities, user.capabilityOverrides])
      if (account === this.account) return
      this.account = account
      const chapters = manualChapters(user)
      this.steps = []
      this.setData({ chapters, chapter: 0, articles: chapters[0].items, expanded: '', search: '', step: null, actionError: '' })
    } catch (error) {
      if (!this.disposed) this.setData({ error: messageOf(error) })
    } finally {
      if (!this.disposed) this.setData({ loading: false })
    }
  },

  chooseChapter(event: Tap) {
    const chapter = Number(event.currentTarget.dataset.index)
    const target = this.data.chapters[chapter]
    if (target) this.setData({ chapter, search: '', articles: target.items, expanded: '' })
  },
  searchGuide(event: Input) {
    const { chapters, chapter } = this.data
    const search = event.detail.value
    const key = search.trim().toLowerCase()
    const articles = key ? chapters.flatMap(part => part.items)
      .filter(item => [item.title, ...item.path, item.detail].some(text => text.toLowerCase().includes(key)))
      : chapters[chapter].items
    this.setData({ search, articles, expanded: '' })
  },
  toggleArticle(event: Tap) {
    const id = event.currentTarget.dataset.id
    this.setData({ expanded: this.data.expanded === id ? '' : id })
  },

  async openWord() {
    if (!manualWordEnabled || this.data.busy || this.data.step) return
    this.setData({ busy: 'word', actionError: '' })
    try {
      const filePath = this.documentPath || await downloadManual()
      if (this.disposed) { discardApiTempFile(filePath); return }
      this.documentPath = filePath
      await new Promise<void>((resolve, reject) => wx.openDocument({
        filePath, fileType: 'docx', showMenu: true, success: () => resolve(),
        fail: () => reject(new Error('无法打开 Word 版手册，请重试或阅读下方章节')),
      }))
    } catch (error) {
      if (this.disposed) return
      if (this.documentPath) discardApiTempFile(this.documentPath)
      this.documentPath = ''
      this.setData({ actionError: messageOf(error) })
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },

  async startTutorial() {
    if (this.data.busy || this.data.step || this.data.loading) return
    this.setData({ busy: 'start', actionError: '' })
    try {
      const user = await requireUser()
      if (!user || this.disposed) return
      const context = await api<{ modules: TutorialModule[] }>('/tutorial/context')
      if (this.disposed) return
      this.steps = tutorialSteps(manualChapters(user), Array.isArray(context?.modules) ? context.modules : [], user)
      if (!this.steps.length) throw new Error('当前账号暂无可用教程')
      this.showStep(0)
    } catch (error) {
      if (!this.disposed) this.setData({ actionError: error instanceof ApiError && error.status === 404
        ? '当前小程序服务尚未接入教程，请先阅读下方章节。' : '暂时无法开始教程。' + messageOf(error) })
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },
  showStep(index: number) {
    const count = this.steps.length
    this.setData({ step: this.steps[index], index, count, progress: Math.round(100 * (index + 1) / count), actionError: '' },
      () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
  },
  closeTutorial() {
    this.steps = []
    this.setData({ step: null, actionError: '' })
  },
  async advance(event: Tap) {
    const { step, index, busy } = this.data
    if (!step || busy || Number(event.currentTarget.dataset.index) !== index) return
    const skip = event.currentTarget.dataset.action === 'skip'
    const next = this.steps[index + 1]
    if (!skip && next?.code === step.code) { this.showStep(index + 1); return }
    const moduleCodes = skip ? [...new Set(this.steps.slice(index).map((item: TutorialStep) => item.code))] : [step.code]
    this.setData({ busy: skip ? 'skip' : 'complete', actionError: '' })
    try {
      const result = await api<{ finished: number }>(skip ? '/tutorial/skip' : '/tutorial/complete', { method: 'POST', data: { moduleCodes } })
      if (this.disposed) return
      if (result?.finished !== moduleCodes.length) throw new Error('服务未确认本次教程进度，请重试')
      if (skip || !next) {
        this.closeTutorial()
        feedback(skip ? '已跳过，可在用户手册重新开始' : '教程已完成，进度已保存')
      } else this.showStep(index + 1)
    } catch (error) {
      if (!this.disposed) this.setData({ actionError: '进度未保存。' + messageOf(error) })
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },
})
