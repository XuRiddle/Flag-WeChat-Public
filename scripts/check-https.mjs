import { pathToFileURL } from 'node:url'

const id = 'c8e2d8fb-e0f3-4d19-a33b-68af22a31635'
const publicReads = [
  '/health', '/registration/options', '/public/organization-catalog', '/public/login-appearance',
  '/public/seasonal-effects', '/public/christmas-decor',
]
const groups = {
  GET: [
    ...publicReads, '/auth/me', '/dashboard', '/visiting', '/profile',
    '/organization', '/organization/catalog', '/organization/appointments',
    '/developer/overview', '/developer/login-appearance', '/developer/seasonal-effects', '/developer/christmas-decor',
    '/developer/organization-schema', '/admin/audit-logs', '/calendar', '/training-schedule', '/training-schedule/' + id,
    '/attendance/mine', '/attendance/scheduling-context', '/attendance/task-candidates',
    '/attendance/sessions', '/attendance/sessions/history', '/attendance/sessions/cancelled',
    '/attendance/sessions/' + id, '/attendance/sessions/' + id + '/deletion-preview',
    '/leaves', '/leaves/training-options', '/leaves/routing-context', '/inbox', '/inbox/summary', '/inbox/history',
    '/assets', '/assets/permissions', '/assets/loan-requests', '/assets/return-requests', '/assets/loans',
    '/members', '/scoring/summary', '/scoring/members/' + id + '/events',
    '/participation-statistics', '/participation-statistics/task-assignment',
    '/notifications', '/notifications/context', '/notifications/remindable', '/notifications/templates', '/notifications/image-settings',
    '/notifications/' + id, '/notifications/' + id + '/images/1', '/notifications/' + id + '/images/4',
    '/semesters', '/scoring/config', '/scoring/training-config', '/reports/backup.json',
  ],
  POST: [
    '/auth/login', '/registration', '/registration/status', '/registration/revise',
    '/developer/organization-schema/departments', '/developer/organization-schema/positions',
    '/notifications', '/notifications/preview', '/notifications/templates',
    '/attendance/sessions', '/attendance/sessions/preview', '/attendance/sessions/batch', '/attendance/sessions/batch-preview',
    '/attendance/sessions/' + id + '/cancel', '/leaves', '/leaves/' + id + '/cancellation-request',
    '/inbox/read', '/inbox/read-all', '/assets/loan-requests',
    '/assets/loans/' + id + '/return-requests', '/assets/loans/' + id + '/return',
    '/members', '/members/' + id + '/depart', '/members/' + id + '/reactivate', '/semesters',
  ],
  PATCH: [
    '/auth/password', '/profile',
    '/developer/login-appearance', '/developer/seasonal-effects', '/developer/christmas-decor',
    '/developer/organization-schema/departments/' + id, '/developer/organization-schema/positions/P_TEST',
    '/organization/members/' + id + '/appointments', '/organization/members/' + id, '/members/' + id,
    '/notifications/image-settings', '/scoring/config/' + id, '/scoring/training-config/' + id,
    ...['activate', 'start-review', 'resume', 'close'].map(action => '/semesters/' + id + '/' + action),
    '/leaves/' + id + '/review', '/leaves/' + id + '/cancel', '/leaves/cancellation-requests/' + id + '/review',
    '/assets/loan-requests/' + id + '/review', '/assets/loan-requests/' + id + '/dispatch', '/assets/loan-requests/' + id + '/cancel',
    '/assets/return-requests/' + id + '/review',
  ],
  PUT: ['/attendance/sessions/' + id + '/records'],
  DELETE: ['/attendance/sessions/' + id, '/notifications/templates/' + id],
}

export const miniRoutes = Object.entries(groups).flatMap(([method, paths]) => paths.map(path => ({ method, path })))

// Flag-Public 的 069 版已实现其余 GET 路由。
const extendedReads = new Set([
  '/public/organization-catalog', '/public/login-appearance', '/public/seasonal-effects', '/public/christmas-decor',
  '/organization/catalog', '/organization/appointments',
  '/developer/login-appearance', '/developer/seasonal-effects', '/developer/christmas-decor', '/developer/organization-schema',
  '/notifications/image-settings', '/notifications/' + id + '/images/1', '/notifications/' + id + '/images/4',
])

async function checkHttps() {
  const [address = '', option, ...extra] = process.argv.slice(2)
  const base = address.replace(/\/+$/, '')
  const core = option === '--core'
  if (!/^https:\/\/(?:[a-z\d-]+\.)+[a-z][a-z\d-]*\/mini\/api$/i.test(base) || (option && !core) || extra.length) {
    console.error('用法：npm run check:https -- https://team.example.org/mini/api [--core]（请换成本队域名）')
    process.exitCode = 1
    return
  }
  const reads = core ? groups.GET.filter(path => !extendedReads.has(path)) : groups.GET
  let passed = 0
  for (let i = 0; i < reads.length; i += 4) {
    const batch = reads.slice(i, i + 4)
    const results = await Promise.all(batch.map(async path => {
      const expected = publicReads.includes(path) ? 200 : 401
      try {
        const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' } })
        const isJson = res.headers.get('content-type')?.startsWith('application/json')
        if (res.status !== expected || !isJson) {
          await res.body?.cancel()
          return path + ' 返回 ' + res.status + '，预期 ' + expected + ' JSON'
        }
        if (path === '/health') {
          const health = await res.json()
          if (health.status !== 'ok') return path + ' 未报告服务正常'
        } else await res.body?.cancel()
        return null
      } catch (error) {
        return path + ' 连接失败（' + (error.cause?.code ?? error.message) + '）'
      }
    }))
    for (const result of results) {
      if (result) console.error(result)
      else passed++
    }
  }
  console.log('匿名 HTTPS 路由通过 ' + passed + ' / ' + reads.length + ' 项')
  if (passed !== reads.length) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await checkHttps()
