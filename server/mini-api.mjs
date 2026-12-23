import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const id = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
const positionCode = '[A-Z][A-Z0-9_]{0,39}'
const route = suffix => new RegExp('^/api/(?:' + suffix + ')$')

const routes = [
  ['GET', route('health|auth/me|dashboard|visiting|organization|profile|registration/options')],
  ['GET', route('tutorial/context')],
  ['GET', route('annual-review(?:/photos/' + id + '/image)?')],
  ['POST', route('tutorial/(?:complete|skip)')],
  ['GET', route('public/(?:seasonal-effects|login-appearance|christmas-decor|organization-catalog)|organization/(?:catalog|appointments)|developer/(?:seasonal-effects|login-appearance|christmas-decor|organization-schema)')],
  ['POST', route('developer/organization-schema/(?:departments|positions)')],
  ['GET', route('squads|squad-memberships/context|training-groups(?:/candidates)?')],
  ['POST', route('organization/squadrons|squads|training-groups')],
  ['PATCH', route('organization/squadrons/' + id + '(?:/configuration)?|squads/' + id + '|training-groups/' + id + '(?:/seal)?')],
  ['POST', route('squad-memberships/(?:squads/' + id + '/applications|exit-requests)')],
  ['PATCH', route('squad-memberships/(?:join-requests|exit-requests)/' + id + '/(?:cancel|review)')],
  ['DELETE', route('training-groups/' + id)],
  ['PATCH', route('developer/(?:seasonal-effects|login-appearance|christmas-decor|organization-schema/(?:departments/' + id + '|positions/' + positionCode + '))|organization/members/' + id + '/appointments')],
  ['GET', route('developer/overview|admin/audit-logs|notifications(?:/context|/remindable|/templates|/image-settings)?')],
  ['GET', route('notifications/' + id + '(?:/images/[1-4])?')],
  ['POST', route('notifications(?:/preview|/templates)?')],
  ['POST', route('notifications/' + id + '/(?:cancel|retry)')],
  ['PATCH', route('notifications/image-settings')],
  ['DELETE', route('notifications/templates/' + id)],
  ['GET', route('calendar|training-schedule(?:/' + id + ')?|attendance/(?:mine|scheduling-context|task-candidates|sessions(?:/history|/cancelled|/' + id + ')?)')],
  ['GET', route('attendance/sessions/' + id + '/(?:deletion-preview|summary|(?:task|training)-roster)')],
  ['GET', route('attendance/automation-settings(?:/tasks)?')],
  ['PATCH', route('attendance/automation-settings(?:/tasks)?')],
  ['POST', route('attendance/sessions/' + id + '/(?:cancel|audience-preview|(?:task|training)-roster-preview)')],
  ['PATCH', route('attendance/sessions/' + id + '(?:/audience|/(?:task|training)-roster)?')],
  ['DELETE', route('attendance/sessions/' + id)],
  ['POST', route('attendance/sessions(?:/preview|/batch-preview|/batch)?')],
  ['PUT', route('attendance/sessions/' + id + '/records')],
  ['GET', route('leaves(?:/training-options|/routing-context)?|inbox(?:/summary|/history)?')],
  ['GET', route('assets(?:/permissions|/loan-requests|/return-requests|/loans)?')],
  ['GET', route('members|scoring/(?:summary|members/' + id + '/events)|participation-statistics(?:/task-assignment)?')],
  ['GET', route('semesters|scoring/(?:config|training-config)|reports/backup\\.json')],
  ['POST', route('semesters')],
  ['PATCH', route('semesters/' + id + '/(?:activate|start-review|resume|close)|scoring/(?:config|training-config)/' + id)],
  ['POST', route('members(?:/' + id + '/(?:depart|reactivate))?')],
  ['PATCH', route('(?:organization/)?members/' + id)],
  ['POST', route('auth/login|registration(?:/status|/revise)?|leaves|inbox/read(?:-all)?|assets/loan-requests')],
  ['POST', route('leaves/' + id + '/cancellation-request|assets/loans/' + id + '/(?:return-requests|return)')],
  ['PATCH', route('auth/(?:password|preferences)|profile')],
  ['PATCH', route('leaves/(?:' + id + '/(?:review|cancel)|cancellation-requests/' + id + '/review)')],
  ['PATCH', route('assets/(?:loan-requests/' + id + '/(?:review|dispatch|cancel)|return-requests/' + id + '/review)')],
]

const loopbacks = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const mailUpload = route('notifications(?:/preview)?')
const businessSnapshot = route('reports/backup\\.json')

function sendError(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify({ statusCode: status, message }))
}

export function createMiniApi({
  upstream = 'http://127.0.0.1:3000',
  trustLocalProxy = false,
} = {}) {
  const target = new URL(upstream)
  if (target.username || target.password || target.pathname !== '/' || target.search || target.hash
    || (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)))) {
    throw new Error('FLAG_UPSTREAM 须为 HTTPS 源站，或本机 HTTP 源站，仅填写协议、主机及可选端口')
  }

  return createServer({ requestTimeout: 15000, headersTimeout: 8000 }, async (request, response) => {
    if (!request.url?.startsWith('/api/')) {
      sendError(response, 404, '小程序接口不存在')
      return
    }
    const url = new URL('http://local' + request.url)
    const override = request.headers['x-http-method-override']
    if (override !== undefined && (request.method !== 'POST' || override !== 'PATCH')) {
      sendError(response, 405, '不支持该请求方法')
      return
    }
    const method = override ?? request.method
    if (!routes.some(([allowedMethod, path]) => allowedMethod === method && path.test(url.pathname))) {
      sendError(response, 404, '小程序接口不存在')
      return
    }
    const isMailUpload = method === 'POST' && mailUpload.test(url.pathname) && /^multipart\/form-data(?:;|$)/i.test(request.headers['content-type'] ?? '')
    const isSnapshot = method === 'GET' && businessSnapshot.test(url.pathname)
    const limit = isMailUpload ? 12 * 1024 * 1024 : 128 * 1024
    if (Number(request.headers['content-length']) > limit) {
      sendError(response, 413, '提交内容过大')
      return
    }

    const headers = { Accept: 'application/json' }
    if (typeof request.headers.authorization === 'string') headers.Authorization = request.headers.authorization
    if (typeof request.headers['content-type'] === 'string') headers['Content-Type'] = request.headers['content-type']

    const remoteAddress = request.socket.remoteAddress
    const forwarded = request.headers['x-forwarded-for']
    // When enabled, the HTTPS reverse proxy is the only external route to this loopback listener.
    const clientIp = trustLocalProxy && loopbacks.has(remoteAddress) && typeof forwarded === 'string'
      ? forwarded.split(',').pop().trim() : remoteAddress
    if (clientIp && isIP(clientIp)) headers['X-Forwarded-For'] = clientIp

    const abort = new AbortController()
    response.once('close', () => abort.abort())
    let overLimit = false
    async function* boundedBody() {
      let bytes = 0
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length
        if (bytes > limit) {
          overLimit = true
          throw new Error('Request body exceeds forwarding limit')
        }
        yield chunk
      }
    }
    try {
      const body = method !== 'GET' && (request.headers['content-length'] || request.headers['transfer-encoding'])
        ? boundedBody() : undefined
      const upstreamResponse = await fetch(new URL(url.pathname + url.search, target), {
        method, headers, body, duplex: 'half', redirect: 'manual',
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(isSnapshot ? 55000 : isMailUpload ? 40000 : 10000)]),
      })
      if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
        await upstreamResponse.body?.cancel()
        sendError(response, 502, 'Flag API 返回了重定向，请核对源站地址')
        return
      }
      const responseHeaders = {
        'Content-Type': upstreamResponse.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      }
      const attachment = isSnapshot && upstreamResponse.headers.get('content-disposition')
      if (attachment) responseHeaders['Content-Disposition'] = attachment
      response.writeHead(upstreamResponse.status, responseHeaders)
      if (upstreamResponse.body) await pipeline(Readable.fromWeb(upstreamResponse.body), response)
      else response.end()
    } catch (error) {
      if (response.destroyed) return
      if (response.headersSent) response.destroy()
      else if (overLimit) { sendError(response, 413, '提交内容过大'); request.resume() }
      else sendError(response, error.name === 'TimeoutError' ? 504 : 502, 'Flag API 暂时无法连接')
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.FLAG_MINI_API_PORT ?? 3001)
  const server = createMiniApi({
    upstream: process.env.FLAG_UPSTREAM,
    trustLocalProxy: process.env.FLAG_TRUST_LOCAL_PROXY === '1',
  })
  server.listen(port, '127.0.0.1', () => console.log('Flag mini API: http://127.0.0.1:' + port + '/api'))
}
