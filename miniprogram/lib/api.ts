import { apiBase } from '../config'
import type { User } from './types'

const TOKEN_KEY = 'flag-wechat-access-token'
const LOGIN = '/pages/login/index'
const PASSWORD = '/pages/password/index'
export const HOME = '/pages/index/index'

function storedToken() {
  try { return String(wx.getStorageSync(TOKEN_KEY) || '') } catch { return '' }
}
let token = storedToken()
let sessionCheck: Promise<User> | null = null
let redirectTarget = ''
let loginNotice = ''

export function hasSessionToken() { return Boolean(token) }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function setToken(next: string) {
  token = next
  sessionCheck = null
  try {
    if (next) wx.setStorageSync(TOKEN_KEY, next)
    else wx.removeStorageSync(TOKEN_KEY)
  } catch {
    // Continue using the current in-memory session when local storage is unavailable.
  }
}

function resetTo(url: string) {
  if (redirectTarget === url || getCurrentPages().slice(-1)[0]?.route === url.slice(1)) return
  redirectTarget = url
  wx.reLaunch({ url, complete: () => { if (redirectTarget === url) redirectTarget = '' } })
}

function errorMessage(body: unknown) {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = (body as { message: unknown }).message
    if (typeof message === 'string' && message) return message
    if (Array.isArray(message) && message.length) return message.join('；')
  }
  return 'Flag 服务暂时无法完成请求，请稍后重试'
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  data?: Record<string, unknown> | ArrayBuffer
  contentType?: string
  timeout?: number
  public?: boolean
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const base = apiBase()
  const requestToken = options.public ? '' : token
  if (!options.public && !requestToken) {
    resetTo(LOGIN)
    throw new ApiError('请先登录', 401)
  }
  const method = options.method ?? 'GET'
  const header: Record<string, string> = { Accept: 'application/json' }
  if (options.data) header['Content-Type'] = options.contentType ?? 'application/json'
  if (requestToken) header.Authorization = 'Bearer ' + requestToken
  if (method === 'PATCH') header['X-HTTP-Method-Override'] = 'PATCH'

  return new Promise((resolve, reject) => {
    wx.request({
      url: base + path,
      method: method === 'PATCH' ? 'POST' : method,
      header,
      data: options.data,
      timeout: options.timeout ?? 12000,
      success(response) {
        if (requestToken && requestToken !== token) {
          reject(new ApiError('登录状态已更新，请重试', 401))
          return
        }
        if (response.statusCode >= 200 && response.statusCode < 300) {
          resolve(response.data as T)
          return
        }
        const message = errorMessage(response.data)
        const incorrectCurrentPassword = path === '/auth/password' && message === '当前密码不正确'
        if (requestToken && response.statusCode === 401 && !incorrectCurrentPassword) {
          loginNotice = message
          setToken('')
          resetTo(LOGIN)
        } else if (requestToken && response.statusCode === 403 && /首次登录.*修改.*密码/.test(message)) {
          resetTo(PASSWORD)
        }
        reject(new ApiError(message, response.statusCode))
      },
      fail() {
        reject(new ApiError('无法连接 Flag 服务，请检查网络或开发者工具中的本地 API 设置', 0))
      },
    })
  })
}

export async function login(username: string, password: string) {
  const result = await api<{ accessToken: string; mustChangePassword: boolean }>('/auth/login', {
    method: 'POST', public: true, data: { username, password },
  })
  setToken(result.accessToken)
  resetTo(result.mustChangePassword ? PASSWORD : HOME)
}

export function discardApiTempFile(path: string) {
  if (path) wx.getFileSystemManager().unlink({ filePath: path })
}

export async function downloadApiFile(path: string, timeout = 12000): Promise<string> {
  const requestToken = token
  if (!requestToken) {
    resetTo(LOGIN)
    throw new ApiError('请先登录', 401)
  }
  const url = apiBase() + path
  return new Promise((resolve, reject) => wx.downloadFile({
    url, timeout, header: { Authorization: 'Bearer ' + requestToken },
    success(result) {
      if (requestToken !== token || result.statusCode !== 200 || !result.tempFilePath) {
        discardApiTempFile(result.tempFilePath)
        if (requestToken === token && result.statusCode === 401) {
          setToken('')
          resetTo(LOGIN)
        }
        reject(new ApiError(result.statusCode === 403 ? '当前账号无权下载此文件' : '文件下载失败', result.statusCode))
        return
      }
      resolve(result.tempFilePath)
    },
    fail() { reject(new ApiError('文件下载失败，请检查网络和小程序下载合法域名', 0)) },
  }))
}

function readSession() {
  if (!sessionCheck) {
    const pending = api<{ user: User }>('/auth/me').then(({ user }) => user)
    sessionCheck = pending
    const clear = () => { if (sessionCheck === pending) sessionCheck = null }
    pending.then(clear, clear)
  }
  return sessionCheck
}

export async function requireUser(options: { passwordPage?: boolean; memberOnly?: boolean } = {}) {
  if (!token) {
    resetTo(LOGIN)
    return null
  }
  const user = await readSession()
  if (user.mustChangePassword && !options.passwordPage) {
    resetTo(PASSWORD)
    return null
  }
  if (user.role === 'observer' && options.memberOnly) {
    wx.showToast({ title: '访客账号仅可浏览', icon: 'none' })
    resetTo(HOME)
    return null
  }
  return user
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const result = await api<{ accessToken: string; message: string }>('/auth/password', {
    method: 'PATCH', data: { currentPassword, newPassword },
  })
  setToken(result.accessToken)
  resetTo(HOME)
  wx.showToast({ title: '密码已更新', icon: 'success' })
}

export function takeLoginNotice() {
  const notice = loginNotice
  loginNotice = ''
  return notice
}

export function logout() {
  loginNotice = ''
  setToken('')
  resetTo(LOGIN)
}
