import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const id = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
const route = suffix => new RegExp('^/api/(?:' + suffix + ')$')

const routes = [
  ['GET', route('health|auth/me|dashboard|visiting|organization|profile|registration/options')],
  ['GET', route('developer/overview|admin/audit-logs|notifications(?:/context|/remindable|/templates)?')],
  ['POST', route('notifications(?:/preview|/templates)?')],
  ['DELETE', route('notifications/templates/' + id)],
  ['GET', route('calendar|training-schedule(?:/' + id + ')?|attendance/(?:mine|scheduling-context|task-candidates|sessions(?:/history|/cancelled|/' + id + ')?)')],
  ['POST', route('attendance/sessions(?:/preview|/batch-preview|/batch)?')],
  ['PUT', route('attendance/sessions/' + id + '/records')],
  ['GET', route('leaves(?:/training-options|/routing-context)?|inbox(?:/summary|/history)?')],
  ['GET', route('assets(?:/permissions|/loan-requests|/return-requests|/loans)?')],
  ['GET', route('members|scoring/(?:summary|members/' + id + '/events)|participation-statistics(?:/task-assignment)?')],
  ['POST', route('members(?:/' + id + '/(?:depart|reactivate))?')],
  ['PATCH', route('(?:organization/)?members/' + id)],
  ['POST', route('auth/login|registration(?:/status|/revise)?|leaves|inbox/read(?:-all)?|assets/loan-requests')],
  ['POST', route('leaves/' + id + '/cancellation-request|assets/loans/' + id + '/(?:return-requests|return)')],
  ['PATCH', route('auth/password|profile')],
  ['PATCH', route('leaves/(?:' + id + '/(?:review|cancel)|cancellation-requests/' + id + '/review)')],
  ['PATCH', route('assets/(?:loan-requests/' + id + '/(?:review|dispatch|cancel)|return-requests/' + id + '/review)')],
]

const loopbacks = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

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
    if (Number(request.headers['content-length']) > 128 * 1024) {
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
    try {
      const body = method !== 'GET' && (request.headers['content-length'] || request.headers['transfer-encoding'])
        ? request : undefined
      const upstreamResponse = await fetch(new URL(url.pathname + url.search, target), {
        method, headers, body, duplex: 'half', redirect: 'manual',
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
      })
      if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
        await upstreamResponse.body?.cancel()
        sendError(response, 502, 'Flag API 返回了重定向，请核对源站地址')
        return
      }
      response.writeHead(upstreamResponse.status, {
        'Content-Type': upstreamResponse.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      })
      if (upstreamResponse.body) await pipeline(Readable.fromWeb(upstreamResponse.body), response)
      else response.end()
    } catch (error) {
      if (response.destroyed) return
      if (response.headersSent) response.destroy()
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
