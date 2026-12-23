import { pathToFileURL } from 'node:url'

const id = 'c8e2d8fb-e0f3-4d19-a33b-68af22a31635'
const rosterPaths = ['training', 'task'].map(kind => '/attendance/sessions/' + id + '/' + kind + '-roster')
const publicReads = [
  '/health', '/registration/options', '/public/organization-catalog', '/public/login-appearance',
  '/public/seasonal-effects', '/public/christmas-decor',
]
const reviewPaths = ['/annual-review', '/annual-review/photos/' + id + '/image']
const groups = {
  GET: [
    ...publicReads, '/auth/me', '/dashboard', '/visiting', '/profile', '/tutorial/context', ...reviewPaths,
    '/organization', '/organization/catalog', '/organization/appointments',
    '/squads', '/squad-memberships/context', '/training-groups', '/training-groups/candidates',
    '/developer/overview', '/developer/login-appearance', '/developer/seasonal-effects', '/developer/christmas-decor',
    '/developer/organization-schema', '/admin/audit-logs', '/calendar', '/training-schedule', '/training-schedule/' + id,
    '/attendance/mine', '/attendance/scheduling-context', '/attendance/task-candidates',
    '/attendance/sessions', '/attendance/sessions/history', '/attendance/sessions/cancelled',
    '/attendance/sessions/' + id, '/attendance/sessions/' + id + '/deletion-preview', ...rosterPaths,
    '/attendance/sessions/' + id + '/summary', '/attendance/automation-settings', '/attendance/automation-settings/tasks',
    '/leaves', '/leaves/training-options', '/leaves/routing-context', '/inbox', '/inbox/summary', '/inbox/history',
    '/assets', '/assets/permissions', '/assets/loan-requests', '/assets/return-requests', '/assets/loans',
    '/members', '/scoring/summary', '/scoring/members/' + id + '/events',
    '/participation-statistics', '/participation-statistics/task-assignment',
    '/notifications', '/notifications/context', '/notifications/remindable', '/notifications/templates', '/notifications/image-settings',
    '/notifications/' + id, '/notifications/' + id + '/images/1', '/notifications/' + id + '/images/4',
    '/semesters', '/scoring/config', '/scoring/training-config', '/reports/backup.json',
  ],
  POST: [
    '/auth/login', '/registration', '/registration/status', '/registration/revise', '/tutorial/complete', '/tutorial/skip',
    '/developer/organization-schema/departments', '/developer/organization-schema/positions',
    '/organization/squadrons', '/squads', '/training-groups',
    '/squad-memberships/squads/' + id + '/applications', '/squad-memberships/exit-requests',
    '/notifications/' + id + '/cancel', '/notifications/' + id + '/retry',
    '/notifications', '/notifications/preview', '/notifications/templates',
    '/attendance/sessions', '/attendance/sessions/preview', '/attendance/sessions/batch', '/attendance/sessions/batch-preview',
    '/attendance/sessions/' + id + '/audience-preview', '/attendance/sessions/' + id + '/cancel', ...rosterPaths.map(path => path + '-preview'),
    '/leaves', '/leaves/' + id + '/cancellation-request',
    '/inbox/read', '/inbox/read-all', '/assets/loan-requests',
    '/assets/loans/' + id + '/return-requests', '/assets/loans/' + id + '/return',
    '/members', '/members/' + id + '/depart', '/members/' + id + '/reactivate', '/semesters',
  ],
  PATCH: [
    '/auth/password', '/auth/preferences', '/profile', '/attendance/automation-settings', '/attendance/automation-settings/tasks',
    '/attendance/sessions/' + id, '/attendance/sessions/' + id + '/audience', ...rosterPaths,
    '/organization/squadrons/' + id + '/configuration', '/squads/' + id, '/training-groups/' + id, '/training-groups/' + id + '/seal',
    '/organization/squadrons/' + id,
    ...['join-requests', 'exit-requests'].flatMap(kind => ['cancel', 'review'].map(action => '/squad-memberships/' + kind + '/' + id + '/' + action)),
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
  DELETE: ['/attendance/sessions/' + id, '/notifications/templates/' + id, '/training-groups/' + id],
}

export const miniRoutes = Object.entries(groups).flatMap(([method, paths]) => paths.map(path => ({ method, path })))

// Compatibility checks never change the production allowlist.
const newerReads = new Set([...reviewPaths, ...rosterPaths, '/attendance/sessions/' + id + '/summary', '/attendance/automation-settings/tasks'])
const extendedReads = new Set([
  ...newerReads, '/squads', '/squad-memberships/context', '/training-groups', '/training-groups/candidates',
  '/attendance/automation-settings', '/tutorial/context',
  '/public/organization-catalog', '/public/login-appearance', '/public/seasonal-effects', '/public/christmas-decor',
  '/organization/catalog', '/organization/appointments',
  '/developer/login-appearance', '/developer/seasonal-effects', '/developer/christmas-decor', '/developer/organization-schema',
  '/notifications/image-settings', '/notifications/' + id + '/images/1', '/notifications/' + id + '/images/4',
])

async function checkRoutes() {
  const [address = '', option, ...extra] = process.argv.slice(2)
  const local = address === '--local'
  const base = local ? 'http://127.0.0.1:3001/api' : address.replace(/\/+$/, '')
  if ((!local && !/^https:\/\/(?:[a-z\d-]+\.)+[a-z][a-z\d-]*\/mini\/api$/i.test(base))
    || (option && !['--v02', '--core'].includes(option)) || extra.length) {
    throw new Error('请指定本队 HTTPS 网关，例如 https://team.example.org/mini/api [--v02 | --core]')
  }
  if (local) {
    let response
    try {
      response = await fetch(base + '/health', { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    } catch (error) {
      throw new Error('本机 3001 端口无法连接，请在小程序目录运行 docker compose up -d 或 npm run api', { cause: error })
    }
    await response.body?.cancel()
    if (response.status !== 200) throw new Error('本地网关未能连接 Flag API，请核对 3000 端口和 Docker 网络')
  }
  const skip = option === '--core' ? extendedReads : option === '--v02' ? newerReads : null
  const reads = skip ? groups.GET.filter(path => !skip.has(path)) : groups.GET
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
  console.log((local ? '本地小程序' : '匿名 HTTPS') + ' 路由通过 ' + passed + ' / ' + reads.length + ' 项')
  if (passed !== reads.length) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await checkRoutes()
