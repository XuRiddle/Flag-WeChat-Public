// 开发版连接本机。体验版与正式版使用微信公众平台登记的 HTTPS API。
export const endpoints = {
  develop: 'http://127.0.0.1:3001/api',
  trial: '',
  release: '',
}

export function apiBase(): string {
  const version = wx.getAccountInfoSync().miniProgram.envVersion
  const endpoint = endpoints[version ?? 'release'].trim().replace(/\/+$/, '')
  if (version === 'develop' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/api$/i.test(endpoint)) return endpoint
  if (/^https:\/\/(?:[a-z\d-]+\.)+[a-z][a-z\d-]*(?:\/mini)?\/api$/i.test(endpoint)) return endpoint
  throw new Error('当前版本还未配置可用的 HTTPS API')
}
