import { dateLabel, statusInfo, trainingCard } from './format'
import type { SessionType, Training, User } from './types'

const DAY_MS = 86400000
export const weekdays = [
  { value: 1, label: '周一' }, { value: 2, label: '周二' }, { value: 3, label: '周三' },
  { value: 4, label: '周四' }, { value: 5, label: '周五' }, { value: 6, label: '周六' }, { value: 0, label: '周日' },
]

export function isoDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : ''
}

export function shiftDays(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10)
}

export function weekdayFor(date: string) {
  return new Date(date + 'T00:00:00Z').getUTCDay()
}

export function startOfWeek(date: string) {
  return shiftDays(date, -((weekdayFor(date) + 6) % 7))
}

// switchTab cannot carry a query. Consume the selected day once when the calendar appears.
let requestedDay = ''
export function openScheduleDay(date: string) {
  requestedDay = isoDate(date)
  wx.switchTab({
    url: '/pages/training/index',
    fail() {
      requestedDay = ''
      wx.showToast({ title: '暂时无法打开日程', icon: 'none' })
    },
  })
}

export function takeScheduleDay() {
  const day = requestedDay
  requestedDay = ''
  return day
}

export function monthDay(date: string) {
  return Number(date.slice(5, 7)) + '月' + Number(date.slice(8, 10)) + '日'
}

export function dayHeading(date: string) {
  return dateLabel(date) + ' · ' + weekdays[(weekdayFor(date) + 6) % 7].label
}

export function sessionKind(session: Pick<Training, 'sessionType' | 'trainingPeriod'>): SessionType {
  return session.sessionType === 'TASK' || session.trainingPeriod === 'TASK' ? 'TASK' : 'TRAINING'
}

export function attendanceAccess(user: User) {
  const managedRead = user.role !== 'observer' && user.capabilities.includes('attendance.read.managed')
  const write = user.role !== 'observer' && user.capabilities.includes('attendance.manage')
  const squadRecords = user.role !== 'observer' && user.capabilities.includes('attendance.records.manage.squad')
  return { read: managedRead || write || squadRecords, write, editRecords: write || squadRecords }
}

export function scheduleCard(item: Training) {
  const card = trainingCard(item)
  const kind = sessionKind(item)
  const status = item.finalizedAt && item.status !== 'CANCELLED' ? 'FINALIZED' : item.status ?? ''
  const labels: Record<string, string> = { PLANNED: '已安排', OPEN: '登记中', CLOSED: '已关闭', CANCELLED: '已取消' }
  const info = statusInfo(status)
  return {
    ...card, kind, sessionStatus: status, statusLabel: labels[status] ?? info.statusLabel, tone: info.tone,
    audience: kind === 'TASK' ? '出任务名单' : card.audience,
  }
}

export type ScheduleCard = ReturnType<typeof scheduleCard>

export function compareSchedule(left: Training, right: Training) {
  return left.sessionDate.localeCompare(right.sessionDate)
    || (left.scheduledTime ?? left.scheduledAt ?? 'ZZ').localeCompare(right.scheduledTime ?? right.scheduledAt ?? 'ZZ')
}
