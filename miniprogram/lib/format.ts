import type { TaskSize, Training, User, Variant } from './types'

const SHANGHAI_OFFSET = 8 * 60 * 60 * 1000

export function chinaDate(offsetDays = 0, now = Date.now()) {
  return new Date(now + SHANGHAI_OFFSET + offsetDays * 86400000).toISOString().slice(0, 10)
}

export function dateLabel(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  return match ? match[1] + '年' + Number(match[2]) + '月' + Number(match[3]) + '日' : date
}

export function dateTimeLabel(source?: string | null) {
  if (!source) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) return dateLabel(source)
  const timestamp = Date.parse(source)
  if (!Number.isFinite(timestamp)) return ''
  const iso = new Date(timestamp + SHANGHAI_OFFSET).toISOString()
  return dateLabel(iso) + ' ' + iso.slice(11, 16)
}

function shanghaiTime(source?: string | null) {
  if (!source) return ''
  const timestamp = Date.parse(source)
  return Number.isFinite(timestamp) ? new Date(timestamp + SHANGHAI_OFFSET).toISOString().slice(11, 16) : ''
}

export function memberLabel(type?: string) {
  const names: Record<string, string> = {
    reserve_first: '预备役', reserve_second: '预备役', reserve: '预备役',
    formal: '正式役', retained: '留队', retired: '退役队员',
  }
  return names[type ?? ''] ?? '队员'
}

export function userLabel(user: User) {
  return user.role === 'observer' ? '参观者' : user.role === 'admin' ? '主席团' : memberLabel(user.memberType)
}

export const taskSizeLabels = { LARGE: '大任务', SMALL: '小任务' } as const

export function trainingLabel(sessionType?: string, period?: string, taskSize?: TaskSize | null) {
  if (sessionType === 'TASK' || period === 'TASK') return taskSize ? taskSizeLabels[taskSize] : '任务'
  const labels: Record<string, string> = { WEEKDAY: '小训练', WEEKEND: '大训练', SPECIAL: '特殊训练' }
  return labels[period ?? ''] ?? '训练'
}

export function trainingCard(item: Training) {
  const start = item.scheduledTime ?? shanghaiTime(item.scheduledAt)
  const end = shanghaiTime(item.endsAt)
  const category = item.targetMemberCategory === 'RESERVE' ? '预备役' : item.targetMemberCategory === 'FORMAL' ? '正式役' : ''
  const target = item.targetGroupName || item.targetSquadronName
  return {
    ...item,
    dayLabel: dateLabel(item.sessionDate),
    timeLabel: start ? start + (end ? '–' + end : '') : '时间待定',
    kindLabel: trainingLabel(item.sessionType, item.trainingPeriod, item.taskSize),
    audience: [target, category].filter(Boolean).join(' · ') || '全队',
    automaticCloseLabel: dateTimeLabel(item.automaticCloseAt),
    automaticSealLabel: dateTimeLabel(item.automaticSealAt),
  }
}

const statuses: Record<string, [string, string]> = {
  PENDING: ['待审批', 'warn'], APPROVED: ['已批准', 'ok'], REJECTED: ['已驳回', 'bad'],
  CANCELLED: ['已撤销', ''], DISPATCHED: ['已出库', 'ok'], COMPLETED: ['已办理', 'ok'],
  BORROWED: ['借用中', 'warn'], PARTIAL: ['部分归还', 'warn'], RETURNED: ['已归还', 'ok'],
  OVERDUE: ['逾期', 'bad'], PRESENT: ['出勤', 'ok'], ABSENT: ['缺勤', 'bad'],
  EXPLAINED_LATE: ['说明情况后迟到', 'warn'], UNEXCUSED_LATE: ['无故迟到', 'warn'],
  TASK_LATE: ['任务迟到', 'warn'], TASK_MISSED_DUE_TO_LATE: ['因迟到缺席任务', 'bad'],
  EARLY_LEAVE: ['早退', 'warn'],
  LEAVE_APPROVED: ['已批准请假', 'warn'], LEAVE_PERSONAL: ['事假', 'warn'], LEAVE_SICK: ['病假', 'warn'],
  PLANNED: ['待开始', ''], OPEN: ['进行中', 'ok'], CLOSED: ['已结束', ''], FINALIZED: ['已封账', ''],
}

export function statusInfo(status: string) {
  const [statusLabel, tone] = statuses[status] ?? ['其他状态', '']
  return { statusLabel, tone }
}

export function variantLabel(variant: Variant) {
  const fits: Record<string, string> = { MEN: '男款', WOMEN: '女款', UNISEX: '通用' }
  return fits[variant.fit] ? fits[variant.fit] + ' · ' + variant.label : variant.label
}

export function canReadSchedule(user: User) {
  return user.role !== 'observer'
    && (user.systemAccessLevel === 'DEVELOPER' || !user.capabilities.includes('attendance.manage'))
}

export function canReviewLeaves(user: User) {
  return user.role === 'admin' || user.capabilities.some(code => code.startsWith('leave.review.'))
}
