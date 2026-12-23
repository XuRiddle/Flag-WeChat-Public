import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const format = await loadLibrary('format')
const access = await loadLibrary('management-access')
const schedule = await loadLibrary('schedule', { format })
const manual = await loadLibrary('manual', { format, schedule, 'management-access': access })
const admin = { id: 'admin', role: 'admin', systemAccessLevel: 'DEVELOPER',
  capabilities: ['attendance.manage', 'member.manage', 'organization.squadron.manage', 'organization.squad.read.managed'] }
const observer = { id: 'visitor', role: 'observer', capabilities: [] }
const tap = dataset => ({ currentTarget: { dataset } })
const next = page => page.advance(tap({ action: 'next', index: page.data.index }))
const skip = page => page.advance(tap({ action: 'skip', index: page.data.index }))
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

async function fixture(user = admin, wx = {}) {
  const calls = [], messages = [], discarded = []
  const state = { user, codes: ['BASICS', 'SELF_SERVICE', 'TRAINING_MANAGEMENT'] }
  const api = {
    ApiError, requireUser: async () => state.user,
    discardApiTempFile: path => discarded.push(path),
    api: async (url, options) => {
      calls.push([url, structuredClone(options?.data?.moduleCodes)])
      if (!options) {
        if (state.contextError) throw state.contextError
        return { shouldAutoStart: true, modules: state.codes.map(code => ({ code, title: code, status: 'COMPLETED' })) }
      }
      if (state.saveError) throw state.saveError
      return { finished: options.data.moduleCodes.length, message: '进度已保存' }
    },
  }
  const page = await loadPage('manual', { manual, api, config: { manualWordEnabled: true }, artwork: { siteOrigin: () => 'https://site.example' },
    ui: { messageOf: error => error.message, feedback: message => messages.push(message) },
  }, { wx: { pageScrollTo() {}, ...wx } })
  await page.onShow()
  return { page, calls, messages, state, discarded }
}

test('手册可独立阅读搜索，教程仅从手册手动开启，相关链接可导航返回', async () => {
  const { page, calls, state } = await fixture()
  assert.equal(page.data.chapters.length, 4)
  page.searchGuide({ detail: { value: ' 调整人员 ' } })
  assert.ok(page.data.articles.some(item => item.id === 'roster' && item.url.endsWith('?kind=TASK')))
  page.toggleArticle(tap({ id: 'roster' }))
  assert.equal(page.data.expanded, 'roster')
  page.chooseChapter(tap({ index: 0 }))
  assert.equal(page.data.search, '')
  assert.equal(calls.length, 0)
  state.contextError = new ApiError('not found', 404)
  await page.startTutorial()
  assert.match(page.data.actionError, /下方章节/)
  assert.equal(page.data.step, null)
  assert.ok(page.data.articles.length > 0)
  const app = JSON.parse(await readFile(new URL('../miniprogram/app.json', import.meta.url), 'utf8'))
  for (const item of page.data.chapters.flatMap(chapter => chapter.items)) {
    if (!item.url) continue
    const target = item.url.split('?')[0].slice(1)
    assert.ok(app.pages.includes(target))
    assert.ok(!app.tabBar.list.some(tab => tab.pagePath === target))
  }
})

test('重播时包含已学模块，每学完一个模块才保存，跳过只写剩余且可重新开始', async () => {
  const { page, calls, state } = await fixture()
  state.codes.push('BASICS', 'NEW_UNKNOWN')
  await Promise.all([page.startTutorial(), page.startTutorial()])
  assert.equal(page.data.step.id, 'home')
  await next(page)
  await page.onShow()
  await page.startTutorial()
  assert.equal(page.data.step.id, 'inbox')
  await next(page)
  assert.equal(calls.length, 1)
  await next(page)
  assert.equal(page.data.step.code, 'SELF_SERVICE')
  await skip(page)
  assert.deepEqual(calls, [['/tutorial/context', undefined], ['/tutorial/complete', ['BASICS']],
    ['/tutorial/skip', ['SELF_SERVICE', 'TRAINING_MANAGEMENT']]])
  assert.equal(page.data.step, null)
  await page.startTutorial()
  assert.equal(page.data.index, 0)
  state.user = observer
  await page.onShow()
  assert.equal(page.data.step, null)
  assert.equal(page.data.chapters.length, 2)
})

test('参观者只看基础教程，进度保存失败可重试，过期点击不能越过下一步', async () => {
  const { page, calls, state } = await fixture(observer)
  await page.startTutorial()
  assert.ok(page.steps.every(item => item.code === 'BASICS' && !item.url))
  await next(page)
  await page.advance(tap({ action: 'next', index: 0 }))
  assert.equal(calls.length, 1)
  state.saveError = new ApiError('网络异常', 0)
  await next(page)
  assert.ok(page.data.step)
  assert.match(page.data.actionError, /进度未保存/)
  state.saveError = null
  await next(page)
  assert.equal(page.data.step, null)
  assert.deepEqual(calls.at(-1), ['/tutorial/complete', ['BASICS']])
})

test('按服务端岗位和本机可用入口组合指引，审核计分人员不会拿到调整任务入口', () => {
  const modules = [{ code: 'TRAINING_MANAGEMENT', title: '训练与计分管理' }]
  const stepsFor = user => manual.tutorialSteps(manual.manualChapters(user), modules, user)
  assert.ok(stepsFor(admin).some(item => item.id === 'roster' && item.url))
  assert.ok(stepsFor(admin).some(item => item.id === 'training-roster' && item.url.endsWith('?kind=TRAINING')))
  assert.ok(stepsFor(admin).some(item => item.id === 'impact' && item.detail.includes('不会发邮件')))
  const scoreOnly = { id: 'member', role: 'member', capabilities: ['score.manage'] }
  assert.ok(!stepsFor(scoreOnly).some(item => item.id === 'roster' || item.url))
  assert.equal(stepsFor(observer).length, 0)
})

test('Word 版从同站公开路径下载，不传登录信息，成功后复用并在离开时清理', async () => {
  const downloads = [], documents = []
  const { page, discarded } = await fixture(admin, {
    downloadFile(options) {
      downloads.push(options)
      options.success({ statusCode: 200, tempFilePath: 'tmp.docx' })
    },
    openDocument(options) { documents.push(options); options.success() },
  })
  await page.openWord()
  await page.openWord()
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].url, 'https://site.example/downloads/flag-user-manual.docx')
  assert.equal(downloads[0].header, undefined)
  assert.equal(documents.length, 2)
  assert.equal(documents[0].fileType, 'docx')
  assert.equal(documents[0].showMenu, true)
  page.onUnload()
  assert.deepEqual(discarded, ['tmp.docx'])
})

test('Word 下载错误无需退出手册，失败响应不会被打开', async () => {
  const { page, discarded } = await fixture(admin, {
    downloadFile: o => o.success({ statusCode: 404, tempFilePath: 'error.html' }),
  })
  await page.openWord()
  assert.match(page.data.actionError, /暂时不可用/)
  assert.deepEqual(discarded, ['error.html'])
  assert.equal(page.data.busy, '')
})

test('操作日志为任务人员调整展示中文动作，即使旧后端只返回代码', async () => {
  const actions = ['attendance.task.roster.update', 'attendance.training.roster.update']
  const page = await loadPage('developer', {
    api: { requireUser: async () => admin, api: async () => ({
      items: actions.map((action, index) => ({ id: String(index), action, actionLabel: action })), total: actions.length,
    }) },
    format, 'management-access': access,
  })
  page.onLoad({ tab: 'logs' })
  await page.onShow()
  assert.equal(page.data.logs[0].action, '调整任务人员')
  assert.equal(page.data.logs[1].action, '调整训练人员')
})
