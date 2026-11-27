import type { User } from './types'
import { scoringScope } from './management-access'

export type SemesterOption = { id: string; name: string; isActive: boolean }
type MemberRow = { id: string; username: string; displayName: string; memberType: string; orgUnit: string | null }

export interface ScoreMember extends MemberRow {
  college: string | null
  score: number; pendingDeduction: number; pendingAddition: number; addition: number; deduction: number
  baseHours: number; baseScore: number
  collegeMultiplier: number; identityCoefficient: number; fixedHours: boolean; volunteerHours: number
}
export interface ReportMember extends MemberRow {
  trainingRecorded: number; trainingAttended: number; trainingAbsent: number; leaveCount: number
  taskRecorded: number; taskAttended: number
}
type TrainingCount = { recorded: number; attended: number; leave: number; absent: number }
type TaskCount = { assigned: number; pending: number; recorded: number; attended: number; lastAssignedOn: string | null }
export interface AssignmentMember extends MemberRow {
  taskCandidate: boolean
  training: Partial<Record<string, TrainingCount>>
  task: Partial<Record<string, TaskCount>>
}
export interface Report<T> { semesters: SemesterOption[]; semesterId: string | null; members: T[] }

export interface ScoreEvent {
  id: string; eventType: string; points: number; description: string | null; occurredOn: string
  createdByName: string | null; reversed: boolean; isPending?: boolean
}

export const memberCategories = [
  { value: '', label: '全部身份' },
  { value: 'reserve', label: '预备役' },
  { value: 'formal', label: '正式役' },
  { value: 'retained', label: '留队' },
  { value: 'retired', label: '已退队' },
]

export function matchesMember(member: MemberRow, keyword: string, category: string) {
  if (category === 'reserve' ? !['reserve_first', 'reserve_second'].includes(member.memberType)
    : category && member.memberType !== category) return false
  const query = keyword.trim().toLowerCase()
  return !query || [member.displayName, member.username, member.orgUnit].some(value => value?.toLowerCase().includes(query))
}

export function reportScopeLabel(user: User) {
  return scoringScope(user) === 'squad' && user.systemAccessLevel !== 'DEVELOPER' ? '所带分队' : '全队'
}

export function trainingRate(attended: number, recorded: number) {
  return recorded ? 100 * attended / recorded : null
}

export function rateLabel(rate: number | null) {
  return rate === null ? '—' : Number(rate.toFixed(1)) + '%'
}

export function assignmentCounts(member: AssignmentMember, period: string, size: string) {
  const training = period ? [member.training[period]] : Object.values(member.training)
  const tasks = size ? [member.task[size]] : Object.values(member.task)
  const attendance = training.reduce<TrainingCount>((total, entry) => ({
    recorded: total.recorded + (entry?.recorded ?? 0),
    attended: total.attended + (entry?.attended ?? 0),
    leave: total.leave + (entry?.leave ?? 0),
    absent: total.absent + (entry?.absent ?? 0),
  }), { recorded: 0, attended: 0, leave: 0, absent: 0 })
  const task = tasks.reduce((total, entry) => ({
    assigned: total.assigned + (entry?.assigned ?? 0),
    pending: total.pending + (entry?.pending ?? 0),
    recorded: total.recorded + (entry?.recorded ?? 0),
    attended: total.attended + (entry?.attended ?? 0),
    last: entry?.lastAssignedOn && entry.lastAssignedOn > total.last ? entry.lastAssignedOn : total.last,
  }), { assigned: 0, pending: 0, recorded: 0, attended: 0, last: '' })
  return { ...member, ...task, total: task.attended + task.pending, attendance }
}

export function eventStatus(event: ScoreEvent) {
  if (event.reversed) return { group: 'reversed', label: '已冲销', tone: '' }
  if (event.isPending) return { group: 'pending', label: event.points < 0 ? '预扣 · 未入账' : '预加 · 未入账', tone: 'warn' }
  return { group: 'posted', label: event.eventType.includes('REVERSAL') ? '冲销 · 已入账' : '已入账', tone: 'ok' }
}
