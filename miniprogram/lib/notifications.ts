import { dateTimeLabel } from './format'
import type { MailImageLimits } from './mail-images'

export type MailKind = 'NOTICE' | 'SESSION' | 'REMINDER'
export type MailSendMode = 'IMMEDIATE' | 'SCHEDULED'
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
  scheduledAt?: string | null
  emailCount: number; recipients: Recipient[]
  images?: { position: number; filename: string; contentType: string; size: number }[]
  emailPreview?: { subject: string; text: string; fromAddress: string; personalizedLinks: boolean; recipientName: string }
  sessionSummary?: { totalParticipants: number; approvedLeaveCount: number; recordedLeaveCount: number; missingEmailCount: number }
}
export type MailDraft = {
  title?: string; body?: string; recipientIds?: string[]; sourceType?: SourceType; sourceId?: string
  customTitle?: string; supplement?: string; dueAt?: string; scheduledAt?: string
}
type MailSchedule = { scheduledAt?: string | null; cancelledAt?: string | null }
export type MailSubmission = MailSchedule & { message: string }
export interface SentMail extends MailSchedule {
  id: string; title: string; createdAt: string; total: number; submitted: number; queued: number; failed: number; uncertain: number
}
type SentRecipient = {
  id: string; displayName: string; email: string | null; emailStatus: string; emailReason: string | null; attempts: number
}
export interface SentMailDetail extends MailSchedule {
  id: string; title: string; body: string; canCancel?: boolean
  images?: { position: number; filename: string }[]
  recipients?: SentRecipient[]
}

const mailStatusLabels: Record<string, [string, string]> = {
  NOT_REQUESTED: ['历史记录：未申请邮件', ''], QUEUED: ['排队中', 'warn'], SENDING: ['发送中', 'warn'],
  SUBMITTED: ['已提交邮件服务器', 'ok'], FAILED: ['发送失败', 'bad'], UNKNOWN: ['结果不确定', 'warn'], SKIPPED: ['已跳过', ''],
}
const mailReasonLabels: Record<string, string> = {
  SCHEDULE_CANCELLED: '定时预约已取消', REMINDER_COOLDOWN: '同一事项近期已投递', NO_EMAIL: '未填写有效邮箱',
  EMAIL_CHANGED: '邮箱已变更', ACKNOWLEDGED: '队员已知悉', SEMESTER_INACTIVE: '原学期已停用',
  SENDER_INACTIVE: '发送人已停用或离队', RECIPIENT_INACTIVE: '收件人已停用或离队',
  SOURCE_RESOLVED: '事项已处理或权限已变化', ROUTING_CHANGED: '负责人已变化', SCOPE_CHANGED: '管理范围已变化',
  PARTICIPATION_EXEMPT: '已请假或无需参加', SESSION_CHANGED: '场次安排已变更',
  SMTP_AUTH: '发件邮箱认证失败', SMTP_REJECTED: '邮件服务器拒绝接收', SMTP_TEMPORARY: '邮件服务器暂时拒绝',
  SMTP_CONNECTION: '邮件服务连接失败', SMTP_UNCERTAIN: '连接中断，邮件可能已经发出',
}

function scheduleLabels(item: MailSchedule) {
  return { scheduledLabel: dateTimeLabel(item.scheduledAt), cancelledLabel: dateTimeLabel(item.cancelledAt) }
}

export function sentMailRow(row: SentMail) {
  return { ...row, ...scheduleLabels(row), time: dateTimeLabel(row.createdAt) }
}

export function sentMailDetail(detail: SentMailDetail) {
  const recipients = (detail.recipients ?? []).map(row => {
    const [status, tone] = mailStatusLabels[row.emailStatus] ?? ['未知状态', '']
    return { ...row, status, tone, reason: mailReasonLabels[row.emailReason ?? ''] ?? '' }
  })
  const canRetry = !detail.cancelledAt && recipients.some(row => row.emailStatus === 'FAILED' && Number.isInteger(row.attempts) && row.attempts < 6)
  return { ...detail, ...scheduleLabels(detail), canCancel: detail.canCancel === true && !detail.cancelledAt, canRetry, recipients }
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

const shanghaiOffset = 8 * 60 * 60 * 1000

function shanghaiMailInstant(date: string, time: string) {
  const local = date + 'T' + time
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null
  const instant = new Date(local + ':00+08:00')
  if (!Number.isFinite(instant.getTime()) || new Date(instant.getTime() + shanghaiOffset).toISOString().slice(0, 16) !== local) return null
  return instant.toISOString()
}

export function initialMailSchedule() {
  const local = new Date(Date.now() + shanghaiOffset + 60 * 60 * 1000).toISOString()
  return { scheduleDate: local.slice(0, 10), scheduleTime: local.slice(11, 16) }
}

export function mailDraft(kind: MailKind, copy: MailCopy, ids: string[], source: MailSource | undefined,
  dueDate: string, dueTime: string, hasImages = false, schedule?: { date: string; time: string }): MailDraft {
  const draft: MailDraft = {}
  if (kind !== 'SESSION' && dueDate) {
    const dueAt = shanghaiMailInstant(dueDate, dueTime)
    if (!dueAt || Date.parse(dueAt) <= Date.now()) throw new Error('截止时间必须晚于当前时间')
    draft.dueAt = dueAt
  }
  if (schedule) {
    const scheduledAt = shanghaiMailInstant(schedule.date, schedule.time)
    if (!scheduledAt || Date.parse(scheduledAt) <= Date.now()) throw new Error('请选择晚于当前时间的计划发送时间（北京时间）')
    if (draft.dueAt && scheduledAt >= draft.dueAt) throw new Error('计划发送时间必须早于邮件截止时间')
    draft.scheduledAt = scheduledAt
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
