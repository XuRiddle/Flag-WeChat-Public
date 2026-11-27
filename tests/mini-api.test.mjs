import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { createMiniApi } from '../server/mini-api.mjs'

async function listen(server, t) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function fixture(t, handler) {
  const upstream = await listen(createServer(handler), t)
  return listen(createMiniApi({ upstream }), t)
}

test('wx.request 的 POST 转回 PATCH，并保留认证头、请求体和业务校验错误', async t => {
  const endpoint = await fixture(t, async (request, response) => {
    const body = []
    for await (const chunk of request) body.push(chunk)
    response.writeHead(409, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      method: request.method, path: request.url, auth: request.headers.authorization,
      override: request.headers['x-http-method-override'] ?? null,
      data: JSON.parse(Buffer.concat(body).toString()), message: '书院信息已变更，请刷新个人资料',
    }))
  })
  const result = await fetch(endpoint + '/api/profile', {
    method: 'POST',
    headers: { 'X-HTTP-Method-Override': 'PATCH', 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-fixture' },
    body: JSON.stringify({ college: '第一书院', expectedRevision: 1 }),
  })
  assert.equal(result.status, 409)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await result.json(), {
    method: 'PATCH', path: '/api/profile', auth: 'Bearer synthetic-fixture', override: null,
    data: { college: '第一书院', expectedRevision: 1 }, message: '书院信息已变更，请刷新个人资料',
  })
})

test('限定转发范围和改写方式，拒绝无效路径', async t => {
  let forwarded = 0
  const endpoint = await fixture(t, (_request, response) => {
    forwarded += 1
    response.end('{}')
  })
  const cases = [
    ['/api/admin', {}],
    ['/api/profile', { method: 'POST' }],
    ['/api/auth/login', { method: 'POST', headers: { 'X-HTTP-Method-Override': 'PATCH' } }],
    ['/api/auth/login', { method: 'POST', headers: { 'X-HTTP-Method-Override': 'DELETE' } }],
    ['/api/inbox', { headers: { 'X-HTTP-Method-Override': 'PATCH' } }],
    ['/api/leaves/invalid/review', { method: 'POST', headers: { 'X-HTTP-Method-Override': 'PATCH' } }],
    ['/api/%E0%A4%A', {}],
  ]
  for (const [path, options] of cases) {
    const result = await fetch(endpoint + path, options)
    assert.ok([404, 405].includes(result.status), path)
    await result.arrayBuffer()
  }
  assert.equal(forwarded, 0)
  assert.throws(() => createMiniApi({ upstream: 'http://public.example.com' }), /本机 HTTP/)
  assert.throws(() => createMiniApi({ upstream: 'https://public.example.com/api' }), /仅填写/)
})

test('保留查询参数，采用本机来源地址，不跟随上游重定向', async t => {
  const endpoint = await fixture(t, (request, response) => {
    if (request.url === '/api/auth/me') {
      response.writeHead(302, { Location: 'https://redirect.example.com/' })
      response.end()
      return
    }
    response.end(JSON.stringify({ path: request.url, forwarded: request.headers['x-forwarded-for'] }))
  })
  const result = await fetch(endpoint + '/api/inbox?filter=unread', { headers: { 'X-Forwarded-For': '192.0.2.1' } })
  assert.deepEqual(await result.json(), { path: '/api/inbox?filter=unread', forwarded: '127.0.0.1' })
  const redirect = await fetch(endpoint + '/api/auth/me')
  assert.equal(redirect.status, 502)
  assert.match((await redirect.json()).message, /重定向/)
})

test('日程与考勤只转发已接入的小程序路由', async t => {
  const id = 'd97c4b78-bcd8-4cee-bae3-5818bd1bc519'
  const seen = []
  const endpoint = await fixture(t, async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    seen.push([request.method, request.url, request.headers.authorization, Buffer.concat(chunks).toString()])
    response.end('{}')
  })
  const headers = { Authorization: 'Bearer synthetic-fixture', 'Content-Type': 'application/json' }
  const requestBody = JSON.stringify({ expectedRevision: 2, records: [{ userId: id, status: 'ABSENT' }] })
  const calls = [
    ['GET', '/api/calendar?from=2026-11-23&to=2026-11-29'],
    ['GET', '/api/attendance/task-candidates'],
    ['GET', '/api/attendance/scheduling-context'],
    ['GET', '/api/attendance/sessions/history'],
    ['GET', '/api/attendance/sessions/cancelled'],
    ['POST', '/api/attendance/sessions/preview', '{}'],
    ['POST', '/api/attendance/sessions', '{}'],
    ['POST', '/api/attendance/sessions/batch-preview', '{}'],
    ['POST', '/api/attendance/sessions/batch', '{}'],
    ['PUT', '/api/attendance/sessions/' + id + '/records', requestBody],
  ]
  for (const [method, path, body] of calls) {
    const result = await fetch(endpoint + path, { method, headers, body })
    assert.equal(result.status, 200, path)
    await result.arrayBuffer()
  }
  assert.deepEqual(seen, calls.map(([method, path, body]) => [method, path, headers.Authorization, body ?? '']))
  const prevented = await fetch(endpoint + '/api/attendance/sessions/' + id + '/cancel', {
    method: 'POST', headers, body: '{}',
  })
  assert.equal(prevented.status, 404)
  assert.equal(seen.length, calls.length)
})

test('计分只读，队员管理仅转发已接入的资料与归档操作', async t => {
  const id = 'd97c4b78-bcd8-4cee-bae3-5818bd1bc519'
  const received = []
  const endpoint = await fixture(t, (request, response) => {
    received.push([request.method, request.url, request.headers.authorization])
    request.resume()
    response.end('{}')
  })
  const authorization = 'Bearer synthetic-fixture'
  const calls = [
    ['GET', '/api/scoring/summary'],
    ['GET', '/api/scoring/members/' + id + '/events'],
    ['GET', '/api/participation-statistics?semesterId=' + id],
    ['GET', '/api/participation-statistics/task-assignment?semesterId=' + id],
    ['GET', '/api/members'],
    ['POST', '/api/members'],
    ['PATCH', '/api/members/' + id],
    ['PATCH', '/api/organization/members/' + id],
    ['POST', '/api/members/' + id + '/depart'],
    ['POST', '/api/members/' + id + '/reactivate'],
  ]
  for (const [method, path] of calls) {
    const headers = { Authorization: authorization }
    if (method === 'PATCH') headers['X-HTTP-Method-Override'] = 'PATCH'
    const response = await fetch(endpoint + path, { headers, method: method === 'PATCH' ? 'POST' : method })
    assert.equal(response.status, 200, path)
    await response.text()
  }
  assert.deepEqual(received, calls.map(([method, path]) => [method, path, authorization]))

  for (const [method, path] of [
    ['POST', '/api/scoring/events'],
    ['POST', '/api/members/' + id + '/password/reset'],
    ['POST', '/api/members/not-a-uuid/depart'],
    ['POST', '/api/members/import/confirm'],
    ['POST', '/api/organization/squadrons'],
  ]) {
    const response = await fetch(endpoint + path, { method })
    assert.equal(response.status, 404, path)
    await response.text()
  }
  assert.equal(received.length, calls.length)
})

test('本地网关与 Caddy 按相同方法开放邮件、个人模板和开发者页面所用接口', async t => {
  const received = []
  const endpoint = await fixture(t, (request, response) => {
    received.push([request.method, request.url, request.headers.authorization])
    request.resume()
    response.end('{}')
  })
  const config = await readFile(new URL('../deploy/mini-api.caddy', import.meta.url), 'utf8')
  const production = [...config.matchAll(/@flagMini\w+ \{\s*method (\w+)\s*path_regexp "([^"]+)"/g)]
    .map(([, method, pattern]) => ({ method, path: new RegExp(pattern) }))
  const template = '/api/notifications/templates/437c83c0-d465-431f-83c1-d6d02cd38c04'
  for (const [method, path, allowed] of [
    ['GET', '/api/developer/overview', true], ['GET', '/api/admin/audit-logs?offset=20&limit=20', true],
    ['GET', '/api/notifications?box=sent&page=2', true], ['GET', '/api/notifications/context', true],
    ['GET', '/api/notifications/remindable', true], ['GET', '/api/notifications/templates', true],
    ['POST', '/api/notifications/preview', true], ['POST', '/api/notifications', true],
    ['POST', '/api/notifications/templates', true], ['DELETE', template, true],
    ['DELETE', '/api/notifications/templates', false], ['POST', '/api/admin/audit-logs', false],
    ['GET', '/api/notifications/preferences', false],
  ]) {
    const route = path.split('?')[0]
    assert.equal(production.some(rule => rule.method === method && rule.path.test(route)), allowed, method + ' ' + route)
    const count = received.length
    const response = await fetch(endpoint + path, { method, headers: { Authorization: 'Bearer test-fixture' } })
    assert.equal(response.status, allowed ? 200 : 404, method + ' ' + route)
    await response.text()
    assert.equal(received.length, allowed ? count + 1 : count)
    if (allowed) assert.deepEqual(received[count], [method, path, 'Bearer test-fixture'])
  }
})

test('注册的页面和 TabBar 图标均能在小程序目录解析', async () => {
  const root = new URL('../miniprogram/', import.meta.url)
  const config = JSON.parse(await readFile(new URL('app.json', root), 'utf8'))
  assert.equal(new Set(config.pages).size, config.pages.length)
  for (const page of config.pages) {
    for (const extension of ['json', 'ts', 'wxml']) {
      assert.ok((await readFile(new URL(page + '.' + extension, root))).length > 0)
    }
  }
  for (const tab of config.tabBar.list) {
    assert.ok(config.pages.includes(tab.pagePath))
    for (const icon of [tab.iconPath, tab.selectedIconPath]) {
      const png = await readFile(new URL(icon, root))
      assert.equal(png.subarray(1, 4).toString(), 'PNG')
      assert.ok(png.length < 40 * 1024)
    }
  }
})
