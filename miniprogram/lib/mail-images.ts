import { api } from './api'
import { mailRequestId } from './notifications'

const mib = 1024 * 1024
export const maxMailImages = 4
export type MailImageLimits = { revision: number; maxImageMiB: number; maxTotalMiB: number; maxConfigurableMiB: number }
export type MailImage = { path: string; name: string; size: number }

export function parseImageLimits(value: MailImageLimits | null | undefined): MailImageLimits | null {
  if (!value || ![value.revision, value.maxImageMiB, value.maxTotalMiB, value.maxConfigurableMiB].every(n => Number.isInteger(n) && n > 0)
    || value.maxImageMiB > value.maxTotalMiB || value.maxTotalMiB > value.maxConfigurableMiB || value.maxConfigurableMiB > 11) return null
  return value
}

export function validateImageSizes(files: MailImage[], limits: MailImageLimits) {
  if (files.length > maxMailImages) throw new Error('每封邮件最多添加 4 张图片')
  if (files.some(file => !Number.isInteger(file.size) || file.size <= 0 || file.size > limits.maxImageMiB * mib)) {
    throw new Error('单张图片上限为 ' + limits.maxImageMiB + ' MiB，请更换图片')
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > limits.maxTotalMiB * mib) {
    throw new Error('这封邮件的图片总上限为 ' + limits.maxTotalMiB + ' MiB，请移除部分图片')
  }
}

export function chooseMailImages(count: number): Promise<MailImage[]> {
  return new Promise((resolve, reject) => wx.chooseMessageFile({
    type: 'image', count,
    success: result => resolve(result.tempFiles.map(({ path, name, size }) => ({ path, name, size }))),
    fail: error => /cancel/i.test(error.errMsg) ? resolve([]) : reject(new Error('无法选择图片，请在微信真机上重试')),
  }))
}

function readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath: path,
    success: result => typeof result.data === 'string' ? reject(new Error('图片格式无效')) : resolve(new Uint8Array(result.data)),
    fail: () => reject(new Error('图片临时文件已失效，请重新选择')),
  }))
}

function mime(bytes: Uint8Array) {
  const is = (prefix: number[]) => prefix.every((value, index) => value === bytes[index])
  if (is([255, 216, 255])) return { mime: 'image/jpeg', ext: 'jpg' }
  if (is([137, 80, 78, 71, 13, 10, 26, 10])) return { mime: 'image/png', ext: 'png' }
  if (is([71, 73, 70, 56, 55, 97]) || is([71, 73, 70, 56, 57, 97])) return { mime: 'image/gif', ext: 'gif' }
  throw new Error('邮件仅支持 JPG、PNG 或 GIF 图片')
}

function utf8(text: string) {
  const ascii = encodeURIComponent(text)
  const bytes = new Uint8Array(ascii.length)
  let length = 0
  for (let i = 0; i < ascii.length; i++) {
    if (ascii[i] === '%') {
      bytes[length++] = parseInt(ascii.slice(i + 1, i + 3), 16)
      i += 2
    } else bytes[length++] = ascii.charCodeAt(i)
  }
  return bytes.subarray(0, length)
}

export async function mailImageRequest<T>(path: '/notifications/preview' | '/notifications', draft: Record<string, unknown>,
  files: MailImage[], limits: MailImageLimits) {
  validateImageSizes(files, limits)
  const boundary = 'FlagMini' + (await mailRequestId()).replace(/-/g, '')
  const parts = [utf8('--' + boundary + '\r\nContent-Disposition: form-data; name="draft"\r\n\r\n' + JSON.stringify(draft) + '\r\n')]
  let total = 0
  for (const [index, file] of files.entries()) {
    const bytes = await readFile(file.path)
    total += bytes.byteLength
    if (bytes.byteLength > limits.maxImageMiB * mib || total > limits.maxTotalMiB * mib) throw new Error('图片大小已变化或超出邮件限制，请重新选择')
    const type = mime(bytes)
    parts.push(utf8('--' + boundary + '\r\nContent-Disposition: form-data; name="images"; filename="image-' + (index + 1) + '.' + type.ext
      + '"\r\nContent-Type: ' + type.mime + '\r\n\r\n'), bytes, utf8('\r\n'))
  }
  parts.push(utf8('--' + boundary + '--\r\n'))
  const data = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) { data.set(part, offset); offset += part.length }
  return api<T>(path, { method: 'POST', data: data.buffer, contentType: 'multipart/form-data; boundary=' + boundary, timeout: 45000 })
}
