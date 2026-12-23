import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { createMiniApi } from '../server/mini-api.mjs'
import { miniRoutes } from '../scripts/check-https.mjs'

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

test('客户端路由按原方法通过本地和 HTTPS 网关，数据快照保留下载头', async t => {
  const config = await readFile(new URL('../deploy/mini-api.caddy', import.meta.url), 'utf8')
  const rules = [...config.matchAll(/@flagMini\w+ \{\s*method (\w+)\s*(header X-HTTP-Method-Override PATCH\s*)?path_regexp "([^"]+)"/g)]
    .map(([, method, override, pattern]) => ({ method: override ? 'PATCH' : method, path: new RegExp(pattern) }))
  const endpoint = await fixture(t, (request, response) => {
    if (request.url === '/api/reports/backup.json') response.setHeader('Content-Disposition', 'attachment; filename="backup.json"')
    response.end(JSON.stringify({ method: request.method, path: request.url }))
  })
  for (const { method, path } of miniRoutes) {
    const route = '/api' + path
    assert.ok(rules.some(rule => rule.method === method && rule.path.test(route)), 'Caddy ' + method + ' ' + path)
    const response = await fetch(endpoint + route, method === 'PATCH'
      ? { method: 'POST', headers: { 'X-HTTP-Method-Override': 'PATCH' } } : { method })
    assert.equal(response.status, 200, '本地 ' + method + ' ' + path)
    assert.deepEqual(await response.json(), { method, path: route })
    if (path === '/reports/backup.json') assert.match(response.headers.get('content-disposition') ?? '', /attachment/)
  }
})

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
    ['/api/annual-review', { method: 'POST' }],
    ['/api/annual-review/photos/invalid/image', {}],
    ['/api/developer/annual-review', {}],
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

test('年度回顾图片按原字节返回，保留鉴权和禁止缓存', async t => {
  const image = await readFile(new URL('../miniprogram/assets/formation-cover.jpg', import.meta.url))
  const endpoint = await fixture(t, (request, response) => {
    if (request.headers.authorization !== 'Bearer synthetic-fixture') {
      response.writeHead(403)
      response.end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'image/jpeg' })
    response.end(image)
  })
  const url = endpoint + '/api/annual-review/photos/d97c4b78-bcd8-4cee-bae3-5818bd1bc519/image'
  assert.equal((await fetch(url)).status, 403)
  const response = await fetch(url, { headers: { Authorization: 'Bearer synthetic-fixture' } })
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), image)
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
    ['GET', '/api/attendance/sessions/' + id + '/deletion-preview'],
    ['POST', '/api/attendance/sessions/' + id + '/cancel', JSON.stringify({ reason: '联调示例' })],
    ['DELETE', '/api/attendance/sessions/' + id, JSON.stringify({ confirmation: '删除任务', revision: 'a'.repeat(64) })],
  ]
  for (const [method, path, body] of calls) {
    const result = await fetch(endpoint + path, { method, headers, body })
    assert.equal(result.status, 200, path)
    await result.arrayBuffer()
  }
  assert.deepEqual(seen, calls.map(([method, path, body]) => [method, path, headers.Authorization, body ?? '']))
  const prevented = await fetch(endpoint + '/api/attendance/sessions/' + id + '/cancel', { method: 'DELETE', headers })
  assert.equal(prevented.status, 404)
  assert.equal(seen.length, calls.length)
})

test('组织与外观设置精确对应 Caddy 的请求方法，客户端 PATCH 通过 POST 转发', async t => {
  const received = []
  const endpoint = await fixture(t, (request, response) => {
    received.push([request.method, request.url])
    request.resume()
    response.end('{}')
  })
  const config = await readFile(new URL('../deploy/mini-api.caddy', import.meta.url), 'utf8')
  const production = [...config.matchAll(/@flagMini\w+ \{\s*method (\w+)\s*(header X-HTTP-Method-Override PATCH\s*)?path_regexp "([^"]+)"/g)]
    .map(([, method, override, pattern]) => ({ method: override ? 'PATCH' : method, path: new RegExp(pattern) }))
  const id = 'd97c4b78-bcd8-4cee-bae3-5818bd1bc519'
  const tests = [
    ['GET', '/api/public/organization-catalog', true], ['GET', '/api/public/seasonal-effects', true],
    ['GET', '/api/public/login-appearance', true], ['GET', '/api/organization/catalog', true],
    ['GET', '/api/organization/appointments', true], ['GET', '/api/developer/organization-schema', true],
    ['POST', '/api/developer/organization-schema/departments', true], ['POST', '/api/developer/organization-schema/positions', true],
    ['PATCH', '/api/developer/organization-schema/departments/' + id, true],
    ['PATCH', '/api/developer/organization-schema/positions/P_ABCDEFGHIJKL012345678', true],
    ['PATCH', '/api/organization/members/' + id + '/appointments', true],
    ['PATCH', '/api/developer/seasonal-effects', true], ['PATCH', '/api/developer/login-appearance', true],
    ['PATCH', '/api/notifications/image-settings', true], ['DELETE', '/api/attendance/sessions/' + id, true],
    ['POST', '/api/attendance/sessions/' + id + '/cancel', true],
    ['GET', '/api/attendance/sessions/' + id + '/deletion-preview', true],
    ['GET', '/api/attendance/sessions/' + id + '/task-roster', true],
    ['POST', '/api/attendance/sessions/' + id + '/task-roster-preview', true],
    ['PATCH', '/api/attendance/sessions/' + id + '/task-roster', true],
    ['GET', '/api/tutorial/context', true], ['POST', '/api/tutorial/complete', true], ['POST', '/api/tutorial/skip', true],
    ['GET', '/api/tutorial/skip', false], ['POST', '/api/tutorial/context', false], ['PATCH', '/api/tutorial/complete', false],
    ['GET', '/api/attendance/sessions/invalid/task-roster', false],
    ['GET', '/api/attendance/sessions/' + id + '/task-roster-preview', false],
    ['POST', '/api/attendance/sessions/' + id + '/task-roster', false],
    ['PATCH', '/api/attendance/sessions/' + id + '/task-roster-preview', false],
    ['DELETE', '/api/attendance/sessions/' + id + '/task-roster', false],
    ['GET', '/api/attendance/sessions/' + id + '/training-roster', true],
    ['POST', '/api/attendance/sessions/' + id + '/training-roster-preview', true],
    ['PATCH', '/api/attendance/sessions/' + id + '/training-roster', true],
    ['GET', '/api/attendance/sessions/invalid/training-roster', false],
    ['GET', '/api/attendance/sessions/' + id + '/training-roster-preview', false],
    ['POST', '/api/attendance/sessions/' + id + '/training-roster', false],
    ['PATCH', '/api/attendance/sessions/' + id + '/training-roster-preview', false],
    ['DELETE', '/api/attendance/sessions/' + id + '/training-roster', false],
    ['POST', '/api/organization/members/' + id + '/appointments', false],
    ['PATCH', '/api/public/seasonal-effects', false], ['GET', '/api/developer/organization-schema/departments', false],
    ['PATCH', '/api/developer/organization-schema/positions/not_a_code', false],
    ['DELETE', '/api/attendance/sessions/not-an-id', false],
  ]
  for (const [method, path, allowed] of tests) {
    assert.equal(production.some(rule => rule.method === method && rule.path.test(path)), allowed, method + ' ' + path)
    const count = received.length
    const headers = method === 'PATCH' ? { 'X-HTTP-Method-Override': 'PATCH' } : {}
    const res = await fetch(endpoint + path, { method: method === 'PATCH' ? 'POST' : method, headers })
    assert.equal(res.status, allowed ? 200 : 404, method + ' ' + path)
    await res.text()
    assert.equal(received.length - count, allowed ? 1 : 0)
    if (allowed) assert.deepEqual(received.at(-1), [method, path])
  }
})

test('图片邮件可以超过普通请求大小，其他 POST 与过大的邮件仍被拒绝', async t => {
  const forwarded = []
  const endpoint = await fixture(t, async (request, response) => {
    let bytes = 0
    for await (const chunk of request) bytes += chunk.length
    forwarded.push({ url: request.url, bytes })
    response.end('{}')
  })
  const multipart = { 'Content-Type': 'multipart/form-data; boundary=fixture' }
  const body = Buffer.alloc(160 * 1024)
  const success = await fetch(endpoint + '/api/notifications/preview', { method: 'POST', headers: multipart, body })
  assert.equal(success.status, 200)
  await success.text()
  assert.deepEqual(forwarded, [{ url: '/api/notifications/preview', bytes: body.length }])
  for (const [path, headers, payload] of [
    ['/api/notifications/templates', multipart, body],
    ['/api/notifications/preview', { 'Content-Type': 'application/json' }, body],
    ['/api/notifications/preview', multipart, Buffer.alloc(12 * 1024 * 1024 + 1)],
  ]) {
    const failure = await fetch(endpoint + path, { method: 'POST', headers, body: payload })
    assert.equal(failure.status, 413, path)
    await failure.text()
  }
  assert.equal(forwarded.length, 1)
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
    ['GET', '/api/annual-review?year=2026'],
    ['GET', '/api/annual-review/photos/' + id + '/image'],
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
    ['POST', '/api/organization/squadrons/invalid'],
    ['POST', '/api/attendance/automation-settings'],
    ['POST', '/api/notifications/invalid/cancel'],
    ['POST', '/api/auth/preferences'],
    ['DELETE', '/api/training-groups/not-an-id'],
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
