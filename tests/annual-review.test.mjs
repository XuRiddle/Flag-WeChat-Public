import assert from 'node:assert/strict'
import test from 'node:test'
import { loadLibrary, loadPage } from './page-fixture.mjs'

const ui = await loadLibrary('ui', { skin: {} })
const format = await loadLibrary('format')
const review = await loadLibrary('annual-review', { ui, format })
const id = '8303464c-ebcf-457f-8702-46ca032adae0'
const pick = value => ({ detail: { value: String(value) } })
const data = {
  year: 2026, years: [2026, 2025], theme: 'dawn', displayName: '测试队员', message: '明年见',
  sections: ['cover', 'months', 'training', 'highlights', 'tasks', 'duties', 'photos', 'closing'],
  training: { attended: 8, recorded: 10, days: 7, firstDate: '2026-03-04', lastDate: '2026-05-01', leave: 1, absent: 1 },
  tasks: { attended: 2, recorded: 3, days: 1, firstDate: '2026-03-08', lastDate: '2026-03-08' },
  months: [0, 0, 4, 3, 1, 0, 0, 0, 0, 0, 0, 0],
  duties: { published: 9, recorded: 6, reviewed: 7, issued: 11 },
  highlights: { longestWeeks: 4, busiestDate: '2026-03-04', busiestCount: 2 },
  photos: [{ id, caption: '合影' }],
}

class ApiError extends Error {
  constructor(status) { super(String(status)); this.status = status }
}

async function fixture(clock = {}) {
  const calls = [], downloads = [], discarded = []
  const state = {
    user: { id: 'member' }, read: async () => data,
    download: async () => 'temporary.jpg',
  }
  const api = {
    ApiError,
    requireUser: async opts => { assert.ok(opts.memberOnly); return state.user },
    api: path => { calls.push(path); return state.read(path) },
    downloadApiFile: path => { downloads.push(path); return state.download(path) },
    discardApiTempFile: path => discarded.push(path),
  }
  const page = await loadPage('annual-review', { api, ui, 'annual-review': review }, { wx: { pageScrollTo() {} }, ...clock })
  return { page, calls, downloads, discarded, state }
}

test('按服务端授权顺序翻页，隐藏章节不会进入页面数据，空年度不会产生虚假比例', () => {
  const slides = structuredClone(review.reviewSlides(data))
  assert.deepEqual(slides.map(item => item.kind), data.sections)
  assert.equal(slides[1].active, 3)
  assert.equal(slides[1].bars.length, 12)
  assert.equal(slides[1].bars[2].height, 100)
  assert.equal(slides[1].bars[3].height, 75)
  assert.equal(slides[2].dates, '从 3月4日 到 5月1日')
  assert.equal(slides[2].share, 80)
  assert.equal(slides[3].date, '3月4日')
  assert.equal(slides[4].share, 66.7)
  assert.equal(slides[4].dates, '3月8日')
  assert.equal(slides[5].duties[3].count, 11)
  const empty = structuredClone(review.reviewSlides({
    ...data, sections: ['training', 'months', 'training', 'unknown'],
    training: { recorded: 0, attended: 0, firstDate: null, lastDate: null }, months: Array(12).fill(0),
  }))
  assert.deepEqual(empty.map(item => item.kind), ['training', 'months'])
  assert.equal(empty[0].share, 0)
  assert.ok(empty[1].bars.every(bar => bar.height === 0 && !bar.peak))
  assert.ok(!JSON.stringify(empty).includes(id))
  assert.equal(review.reviewSlides({ ...data, sections: ['photos'], photos: [{ id: '../other' }] }).length, 0)
})

test('进入页面、滑动、跳转目录及切年时读取本人回顾，权限变化后清空旧页', async () => {
  const { page, state, calls, downloads } = await fixture()
  await page.onShow()
  assert.equal(page.data.current, 0)
  assert.equal(page.data.theme, 'dawn')
  assert.equal(downloads.length, 0)
  const swipe = async (x, y) => {
    page.touchStart({ touches: [{ clientX: 180, clientY: 100, identifier: 1 }] })
    await page.touchEnd({ changedTouches: [{ clientX: x, clientY: y, identifier: 1 }] })
  }
  await swipe(100, 300)
  assert.equal(page.data.current, 0)
  await swipe(100, 101)
  assert.equal(page.data.current, 1)
  await page.chooseChapter(pick(7))
  assert.equal(page.data.slides[page.data.current].message, '明年见')
  await page.next()
  assert.equal(page.data.current, 0)
  state.read = async () => ({ ...data, year: 2025, sections: [] })
  await page.chooseYear(pick(1))
  assert.equal(page.data.year, 2025)
  assert.equal(page.data.slides.length, 0)
  assert.equal(downloads.length, 0)
  assert.deepEqual(calls, ['/annual-review', '/annual-review?year=2025'])
  page.onHide()
  state.user = { id: 'new' }
  state.read = async () => { throw new ApiError(404) }
  await page.onShow()
  assert.equal(calls.at(-1), '/annual-review')
  assert.match(page.data.error, /暂未开放/)
  state.user = null
  await page.onShow()
  assert.equal(calls.length, 3)
})

test('照片按需获取，失败可重试，离页与过期响应均清理临时文件', async () => {
  const { page, state, downloads, discarded } = await fixture()
  await page.onShow()
  const pending = Promise.withResolvers()
  state.download = () => pending.promise
  const loading = page.chooseChapter(pick(6))
  assert.deepEqual(downloads, ['/annual-review/photos/' + id + '/image'])
  await page.next()
  pending.resolve('stale.jpg')
  await loading
  assert.deepEqual(discarded, ['stale.jpg'])
  assert.equal(page.data.path, '')
  state.download = async () => { throw new ApiError(403) }
  await page.previous()
  assert.match(page.data.photoError, /不可见/)
  state.download = async () => 'shown.jpg'
  await page.loadPhoto()
  assert.equal(page.data.path, 'shown.jpg')
  page.onImageError({ currentTarget: { dataset: { path: 'stale.jpg' } } })
  assert.equal(page.data.photoError, '')
  page.onHide()
  assert.equal(page.data.slides.length, 0)
  assert.equal(page.data.path, '')
  assert.deepEqual(discarded, ['stale.jpg', 'shown.jpg'])
})

test('旧年度响应晚到也不能覆盖后一次读取', async () => {
  const { page, state } = await fixture()
  await page.onShow()
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  state.read = path => {
    if (!path.includes('2025')) return data
    started.resolve()
    return pending.promise
  }
  const delayed = page.chooseYear(pick(1))
  await started.promise
  await page.chooseYear(pick(0))
  pending.resolve({ ...data, year: 2025 })
  await delayed
  assert.equal(page.data.year, 2026)
  assert.equal(page.data.error, '')
})

test('自动播放由用户开启，等待照片加载，手动翻页、末页或离开时停止', async () => {
  let tick
  const { page, state } = await fixture({
    setTimeout: fn => { tick = fn; return 1 },
    clearTimeout: () => { tick = undefined },
  })
  state.read = async () => ({ ...data, sections: ['cover', 'photos', 'closing'] })
  await page.onShow()
  assert.equal(tick, undefined)
  const pending = Promise.withResolvers()
  state.download = () => pending.promise
  await page.togglePlay()
  const advance = tick
  tick = undefined
  const loading = advance()
  assert.equal(page.data.current, 1)
  assert.equal(tick, undefined)
  pending.resolve('loaded.jpg')
  await loading
  await tick()
  assert.equal(page.data.current, 2)
  assert.equal(page.data.playing, false)
  await page.togglePlay()
  assert.equal(page.data.current, 0)
  await page.next()
  assert.equal(tick, undefined)
  assert.equal(page.data.playing, false)
  await page.togglePlay()
  page.onHide()
  assert.equal(tick, undefined)
  assert.equal(page.data.playing, false)
})
