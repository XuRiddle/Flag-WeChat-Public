import { dateTimeLabel } from './format'
import type { MailImageLimits } from './mail-images'

export type MailKind = 'NOTICE' | 'SESSION' | 'REMINDER'
export type SourceType = 'LEAVE' | 'UNIFORM_REQUEST' | 'RETURN_REQUEST' | 'LOAN' | 'SESSION'
export type MailCopy = { title: string; body: string }
export type MailTemplate = MailCopy & { id: string; name: string }
export type Recipient = { id: string; displayName: string; email: string | null; hasEmail: boolean }
export interface MailContext {
  canCompose: boolean; canNotifySessions: boolean; mailEnabled: boolean; from?: string
  imageLimits?: MailImageLimits
  members: (Recipient & { squadIds: string[]; squadronIds: string[]; groupIds: string[] })[]
  groups: { id: string; name: string; kind: 'SQUAD' | 'SQUADRON' | 'GROUP' }[]
}
export interface MailSource {
  id: string; sourceType: SourceType; label: string
  details?: { name?: string; scheduledAt?: string; date?: string; createdAt?: string; ownerName?: string; leaveType?: string; purpose?: string; items?: string }
}
export interface MailPreview {
  previewHash: string; title: string; body: string; coolingUntil: string | null
  emailCount: number; recipients: Recipient[]
  images?: { position: number; filename: string; contentType: string; size: number }[]
  emailPreview?: { subject: string; text: string; fromAddress: string; personalizedLinks: boolean; recipientName: string }
  sessionSummary?: { totalParticipants: number; approvedLeaveCount: number; recordedLeaveCount: number; missingEmailCount: number }
}
export type MailDraft = {
  title?: string; body?: string; recipientIds?: string[]; sourceType?: SourceType; sourceId?: string
  customTitle?: string; supplement?: string; dueAt?: string
}
export interface SentMail {
  id: string; title: string; createdAt: string; total: number; submitted: number; queued: number; failed: number; uncertain: number
}
export interface SentMailDetail {
  id: string; title: string; body: string
  images?: { position: number; filename: string }[]
}

// Page instances share this module. Keep an unknown submission recoverable during this
// app session even when the device cannot write to its persistent storage.
const pendingMailIds = new Map<string, string>()

export function lastMailSubmission(key: string): unknown {
  const id = pendingMailIds.get(key)
  if (id) return id
  try { return wx.getStorageSync(key) } catch { return '' }
}

export function rememberMailSubmission(key: string, id: string) {
  pendingMailIds.set(key, id)
  try { wx.setStorageSync(key, id) } catch { /* The in-memory ID still covers in-app retries. */ }
}

export function forgetMailSubmission(key: string, id: string) {
  if (lastMailSubmission(key) !== id) return
  pendingMailIds.delete(key)
  try { wx.removeStorageSync(key) } catch { /* A stale key can only recover the same server record. */ }
}

const kindLabels: Record<MailKind, string> = { NOTICE: '普通邮件', SESSION: '场次提醒', REMINDER: '事项催办' }
const sourceLabels: Record<SourceType, string> = { SESSION: '场次', LEAVE: '请假审批', UNIFORM_REQUEST: '物资借用', RETURN_REQUEST: '归还申请', LOAN: '物资催还' }
export function mailKinds(context: MailContext, sources: MailSource[]) {
  const options: MailKind[] = []
  if (context.canCompose) options.push('NOTICE')
  if (context.canNotifySessions) options.push('SESSION')
  if (sources.some(source => source.sourceType !== 'SESSION')) options.push('REMINDER')
  return options.map(value => ({ value, label: kindLabels[value] }))
}

export function mailSources(kind: MailKind, sources: MailSource[]) {
  const options = sources.filter(source => kind !== 'NOTICE' && (source.sourceType === 'SESSION') === (kind === 'SESSION')).map(source => {
    const d = source.details
    const date = dateTimeLabel(d?.scheduledAt || d?.date || d?.createdAt)
    const leaveTypes: Record<string, string> = { PUBLIC: '公假', PRIVATE: '私假', SICK: '病假', PERSONAL: '事假' }
    const label = [sourceLabels[source.sourceType], d?.name || source.label, d?.name && d?.ownerName,
      leaveTypes[d?.leaveType ?? ''], date, d?.purpose, d?.items].filter(Boolean).join(' · ')
    return { value: source.sourceType + ':' + source.id, label }
  })
  const labels = new Set<string>()
  const duplicates = new Set<string>()
  for (const option of options) {
    if (labels.has(option.label)) duplicates.add(option.label)
    labels.add(option.label)
  }
  return options.map(option => duplicates.has(option.label) ? { ...option, label: option.label + ' · 单号 ' + option.value.split(':')[1] } : option)
}

export function eligibleMembers(context: MailContext, query: string, groupIndex: number) {
  const group = context.groups[groupIndex - 1]
  const key = group?.kind === 'SQUAD' ? 'squadIds' : group?.kind === 'GROUP' ? 'groupIds' : 'squadronIds'
  return context.members.filter(member => member.hasEmail && member.displayName.includes(query.trim())
    && (!group || member[key].includes(group.id)))
}

export const builtIn: Record<MailKind, MailTemplate[]> = {
  NOTICE: [
    { id: 'team', name: '队务通知', title: '队务通知', body: '各位队员好，\n\n请查收本次队务安排。有疑问请及时联系负责人。\n\n谢谢配合。' },
    { id: 'materials', name: '资料提交提醒', title: '资料提交提醒', body: '各位队员好，\n\n请按要求核对并提交所需资料。如遇到问题，请告知负责人。\n\n谢谢配合。' },
    { id: 'equipment', name: '物资归还提醒', title: '物资归还提醒', body: '各位队员好，\n\n请核对手头的借用物资，并按约定时间归还。如需调整归还安排，请提前联系负责人。' },
  ],
  SESSION: [
    { id: 'session', name: '集合提醒', title: '', body: '请提前做好准备，按邮件中的场次安排准时集合。' },
    { id: 'outfit', name: '着装与物品提醒', title: '', body: '请在出发前核对本场着装要求和所需物品，如有疑问请提前联系负责人。' },
  ],
  REMINDER: [
    { id: 'review', name: '待办处理提醒', title: '', body: '请查看邮件中的事项信息，并在方便时完成处理。谢谢。' },
    { id: 'follow-up', name: '事项进度跟进', title: '', body: '想跟进一下这项队务的处理进度。如需补充资料，请及时告知。' },
  ],
}

export function mailDraft(kind: MailKind, copy: MailCopy, ids: string[], source: MailSource | undefined, dueDate: string, dueTime: string, hasImages = false): MailDraft {
  const draft: MailDraft = {}
  if (kind !== 'SESSION' && dueDate) {
    const time = new Date(dueDate + 'T' + dueTime + ':00+08:00')
    if (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) throw new Error('截止时间必须晚于当前时间')
    draft.dueAt = time.toISOString()
  }
  const title = copy.title.trim()
  const body = copy.body.trim()
  if (kind === 'NOTICE') {
    if (!title || !body && !hasImages) throw new Error('请填写主题，并填写正文或添加图片')
    if (!ids.length || ids.length > 500) throw new Error('请选择 1 至 500 名收件人')
    return { ...draft, title, body, recipientIds: [...ids].sort() }
  }
  if (!source || (source.sourceType === 'SESSION') !== (kind === 'SESSION')) throw new Error('请选择本次提醒的场次或事项')
  return { ...draft, sourceType: source.sourceType, sourceId: source.id, ...(title ? { customTitle: title } : {}), ...(body ? { supplement: body } : {}) }
}

export async function mailRequestId() {
  const { randomValues } = await wx.getRandomValues({ length: 16 })
  const bytes = new Uint8Array(randomValues)
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
