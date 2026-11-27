import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { loadPage } from './page-fixture.mjs'

test('原生 navigator 的查询参数使用微信可识别的分隔符，静态目标已注册', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const config = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  for (const page of config.pages) {
    const wxml = await readFile(new URL(page + '.wxml', root), 'utf8')
    for (const [, url] of wxml.matchAll(/\burl="([^"]+)"/g)) {
      assert.ok(!url.includes('&amp;'), page + ' ' + url)
      if (url.startsWith('/')) assert.ok(config.pages.includes(url.slice(1).split('?')[0]), page + ' ' + url)
    }
  }
})

test('考勤消息按账号跳转到计分或个人考勤', async () => {
  let role = 'admin'
  const page = await loadPage('inbox', {
    api: {
      requireUser: async () => ({ role }),
      api: async () => ({ items: [{ type: 'ATTENDANCE', link: '/scoring' }] }),
    },
    format: { dateTimeLabel: () => '' }, ui: { routeParam: () => '' },
  })
  await page.onShow()
  assert.equal(page.data.visible[0].url, '/pages/scoring/index')
  role = 'member'
  await page.onShow()
  assert.equal(page.data.visible[0].url, '/pages/attendance/index')
})
