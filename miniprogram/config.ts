// 开发版连接本机。体验版与正式版使用微信公众平台登记的 HTTPS API。
export const endpoints = {
  develop: 'http://127.0.0.1:3001/api',
  trial: '',
  release: '',
}

// 如需加载高清素材，可启用自建站点的素材清单。
export const remoteArtworkEnabled = false
// 部署本队 Word 版手册后，可在「用户手册」显示下载按钮。
export const manualWordEnabled = false
export const localArtworkSite = 'http://127.0.0.1:5173'

export function apiBase(): string {
  const version = wx.getAccountInfoSync().miniProgram.envVersion
  const endpoint = (version === 'develop' ? endpoints.develop : version === 'trial' ? endpoints.trial : endpoints.release)
    .trim().replace(/\/+$/, '')
  if (version === 'develop' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/api$/i.test(endpoint)) return endpoint
  if (/^https:\/\/(?:[a-z\d-]+\.)+[a-z][a-z\d-]*\/mini\/api$/i.test(endpoint)) return endpoint
  throw new Error('当前版本还未配置可用的 HTTPS API')
}
