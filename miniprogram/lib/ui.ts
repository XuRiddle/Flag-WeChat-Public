import { currentAccent } from './skin'

export type Tap = WechatMiniprogram.BaseEvent
export type Input = WechatMiniprogram.CustomEvent<{ value: string }>
export type NumberPicker = WechatMiniprogram.CustomEvent<{ value: number | string }>

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

export function feedback(title: string) {
  wx.showToast({ title, icon: 'none', duration: 2200 })
}

export function confirmAction(title: string, content: string) {
  return new Promise<boolean>(resolve => wx.showModal({
    title, content, confirmColor: currentAccent(),
    success: result => resolve(result.confirm),
    fail: () => resolve(false),
  }))
}

export function reviewNote(title: string, required: boolean) {
  return new Promise<string | null>(resolve => wx.showModal({
    title, editable: true, placeholderText: required ? '请填写处理说明' : '可以填写处理说明',
    confirmColor: currentAccent(),
    success: result => resolve(result.confirm ? (result.content ?? '').trim() : null),
    fail: () => resolve(null),
  }))
}

export function routeParam(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : ''
}
